#!/usr/bin/env node
// relva: the Relva command line.   relva run|build|check|effects|layout|profile|steps|c file.rv
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check, compile, few, formatError, lineCol, describeEffects, effectText } from '../src/relva.js';
import { gccOptions } from '../src/emit_c.js';
import { emitJs } from '../src/emit_js.js';
import { asLib, libName } from '../src/emit_lib.js';
import { explainLayout, layoutText } from '../src/show_layout.js';
import { stepsText } from '../src/show_steps.js';
import { readLooks, whereabouts, countLooks, profileText } from '../src/show_profile.js';
import { fileLoader } from '../src/disk.js';
import { kept } from '../src/kept.js';
import { runWasm } from '../src/run.js';
import { serve } from '../src/lsp.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
  rtc = path.join(root, 'runtime/rt.c');
let args = process.argv.slice(2);
const dd = args.indexOf('--'),
  given = dd < 0 ? [] : args.splice(dd).slice(1),
  at = args.indexOf('-o'),
  out0 = at < 0 ? null : args.splice(at, 2)[1];
const flags = args.filter(a => a.startsWith('--')),
  [cmd, file, ...more] = args.filter(a => !a.startsWith('--')),
  flag = f => flags.includes(f);
if (cmd === 'lsp' && !file) {
  serve();
  await new Promise(() => {});
} // it runs until the editor ends it. Some editors add `--stdio`, which is how it talks anyway
const HELP_WANTED = ['--help', '-h', 'help'].find(w => w === cmd || flag(w)),
  VERSION_WANTED = flag('--version');
const odd =
  HELP_WANTED || VERSION_WANTED
    ? null
    : flags.find(f => !['--wasm', '--checked', '--paranoid', '--js', '--lib'].includes(f));
if (odd) {
  console.error(`I don't know the option ${odd}`);
  process.exit(2);
}
const HELP = `Relva 0.20.1

  relva run file.rv            compile to native code and run it
  relva run file.rv -- a b     give the program some words: \`args()\` is ["a", "b"]
  relva run file.rv --wasm     run it as WebAssembly instead
  relva build file.rv -o out   make a native program
  relva build file.rv --js     make file.js, so that a page or Node can call its \`pub fn\`s
  relva build file.rv --lib    make libfile.a and file.h, so that C and C++ can call its \`pub fn\`s
  relva check file.rv          look for mistakes only
  relva effects file.rv        show what every function reads and changes, and what deletions take along
  relva layout file.rv         show which fields lie side by side in memory, and why
  relva profile file.rv        run it, and show which lines take the time (on Linux)
  relva steps file.rv [name]   print the simple steps that a program, or one of its functions, is made of
  relva c file.rv              print the generated C
  relva lsp                    a language server, for editors: it shows mistakes while you type

  --checked   stop when a whole number overflows (off by default, like Rust's release mode)
  --paranoid  native build with every memory detector on, and a leak check at exit`;
if (VERSION_WANTED) {
  console.log(HELP.split('\n')[0]);
  process.exit(0);
}
if (HELP_WANTED || !cmd || !file) {
  console.log(HELP);
  process.exit(HELP_WANTED || !cmd ? 0 : 2);
}
if (more.length && cmd !== 'steps') {
  console.error(`I don't know what to do with \`${more[0]}\`. Words for the program itself go after \`--\``);
  process.exit(2);
}
if (flag('--js') && !['build', 'layout'].includes(cmd)) {
  console.error('`--js` goes with `build`: relva build ' + file + ' --js');
  process.exit(2);
}
if (flag('--lib') && cmd !== 'build') {
  console.error('`--lib` goes with `build`: relva build ' + file + ' --lib');
  process.exit(2);
}
if (flag('--lib') && flag('--js')) {
  console.error('one at a time, please: `--js` for JavaScript or `--lib` for C and C++');
  process.exit(2);
}
if (!fs.existsSync(file)) {
  console.error(`there is no file ${file}`);
  process.exit(2);
}
if (cmd === 'build' && !file.endsWith('.rv')) {
  console.error(
    `error: a program has to end in \`.rv\`, so that what is made from it gets another name\n   = try: rename it to \`${path.basename(file).replace(/\.\w+$/, '')}.rv\``,
  );
  process.exit(2);
}
const src = fs.readFileSync(file, 'utf8'),
  from = { name: file, load: fileLoader(file) },
  bail = es => {
    const [first, more] = few(es, 20);
    for (const e of first) console.error(formatError(src, e, file) + '\n');
    if (more) console.error(`${more}\n`);
    process.exit(1);
  };
const windows = process.platform === 'win32',
  mac = process.platform === 'darwin';
// Everything native is made in a folder of its own, under short names, and then put in its place. The assembler and the
// linker for Windows know only the letters of the language that Windows is set to, so a path like
// C:\\Users\\Łukasz\\... may stop them. That goes for their own files too, which then go into a folder that everybody
// has.
let box;
const inBox = f => {
  if (!box) {
    box = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-'));
    process.on('exit', () => fs.rmSync(box, { recursive: true, force: true, maxRetries: 9 }));
  }
  return path.join(box, f);
};
const aside = windows && /[^ -~]/.test(os.tmpdir()) && process.env.PUBLIC,
  tool = (cmd, ...args) =>
    spawnSync(cmd, args, {
      cwd: box,
      encoding: 'utf8',
      env: { ...process.env, ...(aside ? { TMP: aside, TEMP: aside } : {}) },
    });
export function build(c, name, paranoid, lib, extra = []) {
  // `lib`: '.a', or '.so', '.dylib' and '.dll'. Returns where the result is, or null if there is no gcc
  if (mac && spawnSync('xcode-select', ['-p']).status) return null; // a Mac without Apple's tools has a `gcc` that only opens a window which offers them
  const made = inBox(name);
  fs.writeFileSync(inBox('program.c'), c);
  const r = tool(
    'gcc',
    ...gccOptions(paranoid, lib),
    ...extra,
    ...(lib === '.a'
      ? ['-c']
      : lib
        ? [
            '-shared',
            ...(windows ? ['-Wl,--out-implib,for-visual-c.lib'] : mac ? [`-Wl,-install_name,@rpath/${name}`] : []),
          ]
        : []),
    '-o',
    name,
    'program.c',
    ...(lib === '.a' ? [] : windows ? ['-lm'] : ['-lm', '-pthread']),
  );
  if (r.error?.code === 'ENOENT') return null;
  if (r.status) {
    console.error(r.stderr);
    process.exit(3);
  }
  return made;
}
function put(made, out, mode = fs.statSync(made).mode) {
  try {
    if (fs.lstatSync(out, { throwIfNoEntry: false })?.isFile()) fs.rmSync(out);
    fs.writeFileSync(out, fs.readFileSync(made), { mode });
  } catch (e) {
    console.error(
      `${path.relative('.', out)} can't be written${windows && e.code === 'EPERM' ? '. Is it still running?' : `: ${e.message}`}`,
    );
    process.exit(3);
  }
}
// `--js` and `--lib` keep the `pub fn`s, even if the program never calls them. So `layout` and `steps` show them too
const withPub = () => (check(src, from).files[0].ast?.items.some(d => d.k === 'Fn' && d.pub) ? 'C' : false);
const noGcc = `gcc was not found, and making a native program needs it${mac ? '. `xcode-select --install` brings it' : ''}`;
if (cmd === 'check') {
  const r = check(src, from);
  if (!r.ok) bail(r.errors);
  console.log('no mistakes found');
} else if (cmd === 'effects') {
  const r = check(src, from);
  if (!r.ok) bail(r.errors);
  for (const e of describeEffects(r.ck)) console.log(effectText(e));
  for (const [i, h] of r.hints.entries()) {
    const { line } = lineCol(h.file?.text ?? src, h.pos);
    console.log(`${i ? '' : '\n'}${h.file?.name ?? file}:${line}  ${h.message}\n  ${h.hint}`);
  }
} else if (cmd === 'layout') {
  const r = compile(src, { ...from, ...(flag('--js') ? { js: true } : { js: withPub(), target: 'c', runtime: rtc }) });
  if (!r.ok) bail(r.errors);
  console.log(layoutText(explainLayout(r.prog, r.files)));
} else if (cmd === 'profile') {
  if (process.platform !== 'linux') {
    console.error('`relva profile` works on Linux only so far');
    process.exit(3);
  }
  const r = compile(src, { ...from, target: 'c', checked: flag('--checked'), runtime: rtc, lines: true });
  if (!r.ok) bail(r.errors);
  // names and lines for every place in the program, and a way from each function back to the one that called it
  const see = [
      '-DRELVA_PROFILE',
      '-g1',
      '-fno-omit-frame-pointer',
      '-mno-omit-leaf-frame-pointer',
      '-fno-optimize-sibling-calls',
    ],
    made = build(r.c, 'program', false, null, see);
  if (!made) {
    console.error(noGcc);
    process.exit(3);
  }
  const to = inBox('looks');
  fs.writeFileSync(to, '');
  // without some of gcc's tricks, a program that calls itself often needs a larger stack than otherwise
  const roomy = 'ulimit -s 262144 2>/dev/null; exec "$0" "$@"',
    x = spawnSync('sh', ['-c', roomy, made, ...given], {
      stdio: 'inherit',
      env: { ...process.env, RELVA_PROFILE: to },
    });
  process.exitCode = x.status ?? 139;
  if (x.signal) console.error(`stopped by ${x.signal}`);
  const read = fs.readFileSync(to);
  if (!read.length) {
    console.error("the program couldn't write down where it was");
    process.exit(3);
  }
  const seen = readLooks(read),
    found = whereabouts(made, fs.readFileSync(made), [...new Set(seen.looks.flatMap(l => [...l]))], seen.begin);
  if (!found) {
    console.error("addr2line wasn't found. It usually comes with gcc, in a package called binutils");
    process.exit(3);
  }
  // to the error output, so that what the program prints stays by itself
  console.error('\n' + profileText(countLooks(seen.looks, found, r.prog, r.files), seen, r.files));
} else if (cmd === 'steps') {
  const as = { js: withPub(), target: flag('--wasm') ? 'wasm' : 'c', checked: flag('--checked'), runtime: rtc },
    r = compile(src, { ...from, ...as });
  if (!r.ok) bail(r.errors);
  const { text, missing } = stepsText(r.prog, r.files, r.ck.ty, more);
  if (missing.length) {
    console.error(`nothing here is called \`${missing[0]}\`, or the program never calls it`);
    process.exit(1);
  }
  console.log(text);
} else if (cmd === 'run' && flag('--wasm')) asWasm();
else if (cmd === 'build' && flag('--js')) buildJs();
else if (cmd === 'build' && flag('--lib')) buildLib();
else if (cmd === 'run' || cmd === 'build' || cmd === 'c') {
  const r = compile(src, { ...from, target: 'c', checked: flag('--checked'), leaks: flag('--paranoid'), runtime: rtc });
  if (!r.ok) bail(r.errors);
  if (cmd === 'c') console.log(r.c);
  else {
    const old = kept(r.c, gccOptions(flag('--paranoid')), path.dirname(rtc)),
      start = f =>
        spawnSync(f, given, {
          stdio: 'inherit',
          env: mac && flag('--paranoid') ? { MallocNanoZone: '0', ...process.env } : process.env,
        }); // without that word, a Mac greets every program with memory detectors with a warning
    let made = old.find(),
      x = made && cmd === 'run' ? start(made) : null;
    if (!made || x?.error) {
      // it was never made, or it can't start from there, because the disk forbids that or somebody has just removed it
      made = build(r.c, windows ? 'program.exe' : 'program', flag('--paranoid'));
      if (made) old.keep(made);
      x = made && cmd === 'run' ? start(made) : null;
    }
    if (made && cmd === 'build') {
      const out = path.resolve(out0 || path.basename(file, '.rv'));
      put(made, windows && !/\.exe$/i.test(out) ? out + '.exe' : out, 0o777); // less what `umask` takes away, as gcc does
    } else if (made) {
      process.exitCode = x.status ?? 139;
      if (x.signal) console.error(`stopped by ${x.signal}`);
    } else if (cmd === 'build') {
      console.error(noGcc);
      process.exit(3);
    } else {
      console.error('(' + noGcc + ', so this runs as WebAssembly)');
      asWasm();
    }
  }
} else {
  console.log(HELP);
  process.exitCode = 2;
}
function buildJs() {
  const r = compile(src, { ...from, js: true, checked: flag('--checked') });
  if (!r.ok) bail(r.errors);
  const name = path.basename(file),
    read = f => fs.readFileSync(path.join(root, f)),
    stop = (m, h) => {
      console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`);
      process.exit(1);
    };
  const without = r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join('');
  if (!r.prog.js) stop('JavaScript can call none of the functions marked `pub`' + without);
  const x = emitJs(
    {
      js: r.prog.js,
      bytes: r.bytes,
      data: r.data,
      files: r.files.map(f => f.name.split('/').pop()),
      leftOut: r.ck.leftOut,
      trials: r.trials,
    },
    {
      name,
      glue: read('src/glue.js').toString(),
      crew: read('src/crew.js').toString(),
      runtime: read('runtime/rt.wasm'),
      base64: b => Buffer.from(b).toString('base64'),
    },
  );
  if (x.error) stop(x.error, x.hint);
  const out = path.resolve(out0 || name.replace(/\.rv$/, '.js'));
  if (!/\.m?js$/.test(out)) stop('the file that JavaScript loads has to end in `.js` or `.mjs`');
  fs.writeFileSync(out, x.text);
  fs.writeFileSync(out.replace(/\.(m?)js$/, '.d.$1ts'), x.dts);
  console.log(
    `${path.relative('.', out)}, ${(x.text.length / 1024).toFixed(0)} KB. JavaScript can call ${r.prog.js.doors.map(d => d.name).join(', ')}${without}`,
  );
  const own = /\.js$/.test(out) && kindOf(path.dirname(out));
  if (own?.type === 'commonjs')
    console.log(
      `Node won't load it as it is, because ${path.relative('.', own.at)} says "type": "commonjs". Make it "module" there, or build with \`-o ${path.basename(out, '.js')}.mjs\` and give the file that imports it the ending .mjs too. Web pages don't mind`,
    );
}
// what the nearest package.json says about files that end in `.js`
function kindOf(dir) {
  for (let up; dir !== up; up = dir, dir = path.dirname(dir)) {
    const at = path.join(dir, 'package.json');
    if (fs.existsSync(at))
      try {
        return { at, type: JSON.parse(fs.readFileSync(at, 'utf8')).type };
      } catch {
        return null;
      }
  }
  return null;
}
function buildLib() {
  // the name of the file says what kind of library it is and what all its names begin with
  const stop = (m, h) => {
      console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`);
      process.exit(1);
    },
    own = path.basename(file, '.rv'),
    out = path.resolve(out0 || `lib${libName(own)}.a`),
    [, base, kind] =
      path
        .basename(out)
        .match(
          windows
            ? /^(?:lib)?(.+?)(\.a|\.dll)$/i
            : mac
              ? /^(?:lib)?(.+?)(\.a|\.dylib|\.so)$/
              : /^(?:lib)?(.+?)(\.a|\.so)$/,
        ) ??
      stop(
        `a library has to end in \`.a\`, which becomes a part of the program, or in \`${windows ? '.dll' : mac ? '.dylib' : '.so'}\`, which stays a file of its own`,
      ),
    name = libName(base);
  if (!fs.existsSync(path.dirname(out))) stop(`there is no folder \`${path.dirname(out0)}\``);
  const r = compile(src, {
    ...from,
    lib: asLib(name),
    checked: flag('--checked'),
    leaks: flag('--paranoid'),
    runtime: rtc,
  });
  if (!r.ok) bail(r.errors);
  const without = r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join('');
  if (!r.lib) stop('C can call none of the functions marked `pub`' + without);
  if (r.lib.error) stop(r.lib.error, r.lib.hint);
  const made = build(r.c, kind === '.a' ? name + '.o' : path.basename(out), flag('--paranoid'), kind);
  if (!made) stop(noGcc.replace('native program', 'library'));
  if (kind === '.a') {
    const x = tool('ar', mac ? 'rcs' : 'rcsD', 'all.a', name + '.o');
    if (x.error || x.status) stop('`ar`, which comes with gcc, could not put the library together', x.stderr);
  }
  put(kind === '.a' ? inBox('all.a') : made, out);
  const other = kind !== '.a' && windows ? path.join(path.dirname(out), name + '.lib') : null;
  if (other) put(inBox('for-visual-c.lib'), other);
  const h = path.join(path.dirname(out), name + '.h');
  fs.writeFileSync(h, r.header);
  const near = f => path.relative('.', f),
    so = near(out);
  console.log(
    `${so}, ${(fs.statSync(out).size / 1024).toFixed(0)} KB, and ${near(h)}. C and C++ can call ${r.prog.js.doors.map(d => d.name).join(', ')}${without}\nfor example: gcc main.c ${so}${kind === '.a' ? ' -lm' : windows ? `, or with Visual C++: cl main.c ${near(other)}` : ` -Wl,-rpath,${mac ? '@loader_path' : "'$ORIGIN'"}`}${flag('--paranoid') && !windows ? ' -fsanitize=address,undefined' : ''}`,
  );
}
function asWasm() {
  const r = compile(src, { ...from, checked: flag('--checked'), leaks: flag('--paranoid') });
  if (!r.ok) bail(r.errors);
  runWasm(r, given);
}
