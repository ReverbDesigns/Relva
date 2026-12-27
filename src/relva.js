// Relva: the compiler's front door.
import { parse, formatError, lineCol, fileAt, RelvaError, tooDeep, nested, deepest } from './syntax.js';
import { Checker, describeEffects, effectText } from './check.js';
import { wishes } from './follow.js';
import { lower } from './lower.js';
import { lowerTraced } from './trace_lower.js';
import { emitC } from './emit_c.js';
import { emitWasm } from './emit_wasm.js';
export { formatError, lineCol, describeEffects, effectText };

// which fields the compiler decided to keep side by side in memory
export function describeLayout(prog) {
  const out = new Map();
  for (const S of prog.stores) {
    if (S.table.pool) continue;
    const cols = S.cols.filter(c => !c.name.includes('$$')).map(c => c.name.split('$').slice(1).join('.'));
    if (!out.has(S.table.name)) out.set(S.table.name, []);
    if (cols.length) out.get(S.table.name).push(cols);
  }
  return [...out].map(([table, groups]) => ({ table, groups }));
}
// the number of the file and the line that a place is in
const place = (files, pos) => {
  const i = fileAt(files, pos);
  return [i, lineCol(files[i].text, pos - files[i].base).line];
};
// The other lines that an error may be about, in words: "`total` is in line 3"
function alsoIn(files, e) {
  const here = place(files, e.pos ?? 0),
    said = new Map();
  for (const [name, pos] of e.see ?? []) {
    const [i, line] = pos ? place(files, pos) : here,
      file = i === here[0] ? '' : ` of ${files[i].name.split(/[\\/]/).pop()}`;
    if (file || line !== here[1]) said.set(name, `${/`/.test(name) ? name : `\`${name}\``} is in line ${line}${file}`);
  }
  return [...said.values()].join(', and ');
}
// an error with the file and the place in it
const placed = (files, e) => {
  const also = alsoIn(files, e);
  if (also) e.also = also;
  const i = fileAt(files, e.pos ?? 0);
  return i ? Object.assign(e, { pos: e.pos - files[i].base, file: { name: files[i].name, text: files[i].text } }) : e;
};
const tooDeepIn = files => placed(files, nested(deepest(files.map(f => f.ast).filter(Boolean))));
// `load` finds the text of a file that a program uses: it gets the path, seen from the main file, and returns null if
// there is none
export function check(src, { name = 'main.rv', load = null, js = false } = {}) {
  const files = [{ name, path: name.split(/[\\/]/).pop(), text: src, base: 0 }],
    home = name.slice(0, name.length - files[0].path.length);
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      f.ast = parse(f.text, f.base);
      for (const u of f.ast.items) if (u.k === 'Use') u.from = open(f, u);
    }
    const ck = new Checker(files);
    ck.forJs = js;
    ck.run();
    return {
      ok: !ck.errors.length,
      errors: ck.errors
        .filter(e => !e.silent)
        .sort((a, b) => a.pos - b.pos)
        .map(e => placed(files, e)),
      // where a `back` field would make a question faster. Nobody has to do anything about it
      get hints() {
        if (ck.errors.length) return [];
        try {
          return wishes(ck).map(e => placed(files, e));
        } catch (e) {
          if (tooDeep(e)) return [];
          throw e;
        }
      },
      ck,
      files,
    };
  } catch (e) {
    if (tooDeep(e)) return { ok: false, errors: [tooDeepIn(files)], files };
    if (!(e instanceof RelvaError)) throw e;
    return { ok: false, errors: [placed(files, e)], files };
  }
  function open(f, u) {
    const bad = (m, h) => {
      throw new RelvaError(m, u.pathPos, h);
    };
    if (/^[\\/]|\\|^\w+:|\0/.test(u.path))
      bad(
        'write this path with `/`, starting from the folder this file is in',
        'for example `"shapes.rv"` or `"../lib/shapes.rv"`',
      );
    if (!u.path.endsWith('.rv'))
      bad(
        'a file you use has to end in `.rv`',
        `try \`"${u.path
          .split('/')
          .pop()
          .replace(/\.\w+$/, '')}.rv"\``,
      );
    const parts = f.path.split('/').slice(0, -1);
    for (const p of u.path.split('/'))
      if (p === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (p && p !== '.') parts.push(p);
    let path = parts.join('/');
    if (load?.real) path = load.real(path);
    const have = files.find(x => x.path === path);
    if (have) return have;
    if (!load)
      bad("this program is on its own here, so it can't use other files", 'run it on your computer with `relva run`');
    const text = load(path);
    if (text === null) bad(`I can't find \`${home + path}\``);
    if (files.length > 126) bad('a program can have at most 127 files');
    const last = files[files.length - 1],
      x = { name: home + path, path, text, base: last.base + last.text.length + 1 };
    files.push(x);
    return x;
  }
}
// `js` keeps the functions that JavaScript (true) or C ('C') may call, and describes them in `prog.js` for emit_js.js.
// `lib` does the same for C. It comes from `asLib` in emit_lib.js, so that the page doesn't have to carry it
export function compile(src, options = {}) {
  const { name, load, js, lib } = options,
    r = check(src, { name, load, js: lib ? 'C' : js });
  if (!r.ok) return r;
  delete r.hints; // it asks the program as it was before anything is changed in it
  try {
    return { ...r, ...translate(r, options) };
  } catch (e) {
    if (!tooDeep(e)) throw e;
    return { ok: false, errors: [tooDeepIn(r.files)], files: r.files };
  }
}
function translate(
  { ck, files },
  {
    target = 'wasm',
    trace = false,
    checked = false,
    leaks = false,
    runtime,
    sweeps,
    tidy,
    long,
    few,
    links,
    lib,
    lines,
  },
) {
  if (lib) target = 'c';
  const build = trace && target === 'wasm' ? lowerTraced : lower,
    prog = build(ck, files, { ptr: target === 'c' ? 8 : 4, checked, leaks, sweeps, tidy, long, few, links });
  if (lib) {
    if (!prog.js) return { prog, lib: null };
    const own = files.map(f => f.name.split(/[\\/]/).pop()),
      x = lib(prog.js, own[0]);
    return { prog, lib: x, ...(x.error ? {} : { header: x.header, c: emitC(prog, { runtime, files: own, lib: x }) }) };
  }
  if (target === 'wasm') return { prog, ...emitWasm(prog) };
  return {
    prog,
    c: emitC(prog, { runtime, files: files.map(f => f.name), lines: lines && (pos => place(files, pos)) }),
  };
}
