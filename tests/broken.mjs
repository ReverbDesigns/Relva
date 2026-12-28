// Whatever somebody types: a clear error in the right place, or a program that runs, or stops with a message of its own.   node tests/broken.mjs [first seed] [how many] [every n-th natively]
// Takes the programs in tests/*.txt and examples/, and changes one to three words, numbers or signs, mostly for others of the same kind (random/changes.mjs).
// For each: the compiler doesn't throw or hang, and every error has words and a place. What still compiles does the same on the normal runtime, on the one that overwrites freed memory, and in the
// playground's debugger, leaks nothing, and stops only with Relva's own messages. `relva effects`, `relva layout`, `relva lsp` and the emitters for C and JavaScript get through all of them as well.
// A changed program may run forever. So everything happens in workers, and one that takes too long is thrown away.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { check, compile, formatError, lineCol, describeEffects, effectText } from '../src/relva.js';
import { instantiate, Stop } from '../src/host.js';
import { traceRecorder } from '../src/trace.js';
import { explainLayout, layoutText } from '../src/show_layout.js';
import { gccOptions } from '../src/emit_c.js';
import { highlight } from '../web/highlight.js';
import { dice } from './random/common.mjs';
import { change } from './random/changes.mjs';
import { makeTypes } from './random/types.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');

// ---- the programs to start from: { name, src, load, good }
export function originals() {
  const out = [];
  for (const f of fs.readdirSync(here).filter(f => f.endsWith('.txt')).sort())
    for (const c of fs.readFileSync(path.join(here, f), 'utf8').split(/^=== /m).slice(1)) {
      const [name, ...body] = c.split('\n'), code = body.filter(l => !/^\/\/[>!0x$~]/.test(l)).join('\n').trimEnd() + '\n', [src, ...more] = code.split(/^\/\/@ /m);
      const files = new Map(more.map(m => [m.slice(0, m.indexOf('\n')).trim(), m.slice(m.indexOf('\n') + 1)]));
      out.push({ name: `${f}: ${name.trim()}`, src, load: p => files.get(p) ?? null });
    }
  for (const f of fs.readdirSync(path.join(root, 'examples'), { recursive: true }).map(String).filter(f => f.endsWith('.rv')).sort()) {
    const dir = path.dirname(path.join(root, 'examples', f));
    out.push({ name: `examples/${f}`, src: read(`examples/${f}`), load: p => { try { return fs.readFileSync(path.join(dir, p), 'utf8'); } catch { return null; } } });
  }
  for (const p of out) p.good = check(p.src, { load: p.load }).ok;
  return out;
}
// Program number `seed`. One of six has odd types, which often hold each other in a circle (random/types.mjs), and half of those stay as they are. Three of four others were right before the change
export function broken(all, seed) {
  const { R, pick } = dice(seed, 2654435761);
  if (seed % 10 === 9) return { name: 'words in any order', src: soup(R, pick), load: () => null, changes: [], seed, opt: { leaks: true } };
  for (;;) {
    const odd = R(6) === 0, from = odd ? { name: 'odd types', src: makeTypes(R, pick), load: () => null } : pick(all.filter(p => p.good === (R(4) > 0)));
    const c = odd && R(2) ? { src: from.src, changes: [] } : change(from.src, R, [1, 1, 2, 3][R(4)]);
    if (c) return { ...from, ...c, seed, opt: { checked: !R(4), leaks: true, sweeps: R(3) ? undefined : 1, tidy: R(3) ? undefined : 0, long: R(3) ? undefined : 4 } };
  }
}

// Words and signs of this language and of others, in lines, with brackets that seldom fit. The parser has to get to the end of it
const WORDS = 'let var fn table struct enum if else for while match in return new delete commit attempt reject par and or not none true mut const pub use pure where order by a b xs T Dog int text class def function impl interface switch case default try catch finally except elif do import package type static void this self 1 2.5 "a" "{a}" "{a b}" "{" \'x\' \'ab\' = == => -> := === != && || ++ -- ** + - * / % < > <= . , : ; ? ! & | @ $ # // /* */ :: .. ..= ` “ ” 12ab 1. "'.split(' '),
  PAIRS = '( ) [ ] { }'.split(' ');
export function soup(R, pick) {
  let out = '', deep = 0;
  for (let i = 0, n = 10 + R(150); i < n; i++) {
    if (R(5) === 0) { const b = pick(PAIRS); deep = Math.max(0, deep + ('([{'.includes(b) ? 1 : -1)); out += b + (R(2) ? ' ' : ''); }
    else if (R(6) === 0) out += '\n' + '  '.repeat(R(4) ? deep : R(5));
    else out += pick(WORDS) + (R(8) ? ' ' : '');
  }
  return out;
}

// ---- one program. `say` tells what is going on, in case this never ends
const MEMORY = 1024; // pages of 64 KB
// The same runtime, but it runs out of memory early. Its memory section says "no limit, at least 2 pages"
const small = f => {
  const b = fs.readFileSync(path.join(root, f)), at = b.indexOf(Buffer.from([5, 3, 1, 0, 2]));
  if (at < 0) throw new Error(`the memory of ${f} looks different now`);
  return new WebAssembly.Module(Buffer.concat([b.subarray(0, at), Buffer.from([5, 5, 1, 1, 2, (MEMORY & 127) | 128, MEMORY >> 7]), b.subarray(at + 5)]));
};
class Enough extends Error {} // it prints and prints
const PRINTED = 100_000;

function badError(e, src) {
  const text = e.file?.text ?? src;
  if (typeof e.message !== 'string' || !e.message.trim()) return 'an error without words';
  if (/undefined|\[object|NaN|\bnull\b|\$|Infinity/.test(e.message + (e.hint ?? '')) && !/undefined|NaN|null|\$|Infinity/.test(text)) return `strange words: ${e.message} / ${e.hint}`;
  if (e.message.includes('nested too deeply') && text.length < 2000) return 'something goes round in circles, and that was taken for a program that is nested too deeply';
  if (e.hint != null && (typeof e.hint !== 'string' || !e.hint.trim())) return `an empty hint: ${e.message}`;
  if (!Number.isInteger(e.pos) || e.pos < 0 || e.pos > text.length) return `no place: ${e.message} (${e.pos})`;
  const { line, col } = lineCol(text, e.pos);
  if (line > text.split('\n').length || col < 1 || !formatError(src, e).includes(e.message)) return `a place that doesn't exist: ${e.message}`;
}
function run(rt, r, { trace } = {}) {
  let out = '', stop = null, leak = 0;
  const log = trace && traceRecorder(structuredClone(r.prog.trace));
  const write = s => { out += s; if (out.length > PRINTED) throw new Enough(); };
  try {
    const p = instantiate(rt, r.bytes, r.data, { write, trace: log?.capture, clock: () => 0 });
    p.screen(320, 200);
    p.main();
    if (p.frame && !trace) for (const t of [0, 0.02, 1]) p.frame(t);
    leak = p.fini();
  } catch (e) {
    if (e instanceof Stop) stop = `${e.message} (line ${e.line})`;
    else if (e instanceof Enough) stop = 'enough';
    else throw e;
  }
  if (log) structuredClone(log.result);
  return { out: out.slice(0, PRINTED), stop, leak, vague: stop === 'enough' || /^(out of memory|too much recursion)/.test(stop ?? '') };
}
class Refused extends Error {
  constructor(errors) { super('refused'); this.errors = errors; }
}
export function examine(p, runtimes, say) {
  const { src, load, opt } = p, bad = [];
  let step = 'check';
  const at = (what, f) => { step = what; say(what); return f(); };
  try {
    at('highlight', () => highlight(src));
    const c = at('check', () => check(src, { load }));
    for (const e of c.errors) { const why = badError(e, src); if (why) bad.push(['error', why]); }
    if (!c.ok) {
      if (!c.errors.length) bad.push(['check', 'refused without a reason']);
      return { bad, refused: c.errors[0]?.message ?? '?' };
    }
    at('hints', () => c.hints.forEach(h => { const why = badError(h, src); if (why) bad.push(['hint', why]); }));
    at('effects', () => describeEffects(c.ck).map(effectText).join('\n'));
    // each step needs a little more or less room than the one before. So if a program is close to the limit, a later one may be the first to give up
    const make = more => {
      const r = compile(src, { load, ...more });
      if (!r.ok) throw new Refused(r.errors);
      return r;
    };
    const r = at('compile', () => make(opt));
    at('layout', () => { const l = make({ target: 'c' }); return layoutText(explainLayout(l.prog, l.files)); });
    at('emit C', () => make({ ...opt, target: 'c' }).c.length);
    at('emit JavaScript', () => compile(src, { load, js: true })); // it may refuse a program that has nothing for JavaScript to call
    const d = at('debugger, compile', () => make({ trace: true, leaks: true, checked: opt.checked }));
    const a = at('run', () => run(runtimes[0], r)), b = at('run, checking', () => run(runtimes[1], r));
    const same = (x, y) => (x.vague || y.vague ? x.out.startsWith(y.out) || y.out.startsWith(x.out) : x.out === y.out && x.stop === y.stop);
    if (!same(a, b)) bad.push(['checking runtime', `${JSON.stringify([a.out.slice(-200), a.stop])}\n  and not ${JSON.stringify([b.out.slice(-200), b.stop])}`]);
    for (const [how, x] of [['run', a], ['run, checking', b]]) if (x.leak) bad.push([how, `leaks ${x.leak} blocks`]);
    if (a.stop?.startsWith('stopped ') && !src.includes('stopped')) bad.push(['run', 'stopped without a reason']);
    if (!d.prog.frame) {
      const t = at('run, debugger', () => run(runtimes[0], d, { trace: true }));
      if (!same(a, t)) bad.push(['debugger', `${JSON.stringify([a.out.slice(-200), a.stop])}\n  and not ${JSON.stringify([t.out.slice(-200), t.stop])}`]);
      if (t.leak) bad.push(['debugger', `leaks ${t.leak} blocks`]);
    }
    return { bad, stop: a.stop, out: a.out, vague: a.vague, native: !a.vague && !b.vague && !r.prog.frame };
  } catch (e) {
    if (e instanceof Refused) {
      const why = !e.errors[0]?.message.includes('nested too deeply') ? `refused after all: ${e.errors[0]?.message}` : badError(e.errors[0], src);
      return { bad: why ? [...bad, [step, why]] : bad, refused: e.errors[0]?.message ?? '?' };
    }
    return { bad: [...bad, [step, `${e.stack?.split('\n').slice(0, 6).join('\n') ?? e}`]] };
  }
}

// ---- by hand: what nobody finds by changing a word. Each with the words its first error has to have, nothing if it has to run, or `null` if both are fine
const deep = (n, a, mid, b = '') => a.repeat(n) + mid + b.repeat(n);
const ODD = [
  ['nothing at all', ''],
  ['a comment without an end', '//'],
  ['an invisible mark in front, as some editors write it', '\ufeffprint(1)'],
  ['lines that end as on Windows', 'let a = 1\r\nif a == 1 {\r\n  print("one") // yes\r\n}\r\n'],
  ['a number without its exponent', 'print(1e+)', 'stops after the `e`'],
  ['a number that is too large', 'print(1e400)', 'does not fit in a `float`'],
  ['the largest hexadecimal number', 'assert(0xffff_ffff_ffff_ffff == -1)'],
  ['one that is larger', 'print(0x1_0000_0000_0000_0000)', 'does not fit in an `int`'],
  ['half a character', 'print("\\u{D800}")', 'write unicode as'],
  ['a character with a slip', 'print("\\u{12zz}")', 'write unicode as'],
  ['a character without an end', 'print("\\u{12', 'write unicode as'],
  ['a zero in the middle', 'print(1)\0', "can't be seen (U+0000)"],
  ['a space that isn\'t one', 'print(1)\u00a0', "can't be seen (U+00A0)"],
  ['quotes from a word processor', 'print(\u201chi\u201d)', 'the character `\u201c`'],
  ['a dash in place of a minus', 'print(2 \u2013 1)', 'the character `\u2013`'],
  ['a letter from another language', 'let gr\u00f6\u00dfe = 1', "can't have `\u00f6` in it"],
  ['a picture as a name', 'let \u{1F600} = 1', "can't have `\u{1F600}` in it"],
  ['a picture as a character', "print('\u{1F600}')", "looks like 'a'"],
  ...[
    ['brackets', n => `print(${deep(n, '(', '1', ')')})`], ['lists', n => `let a = ${deep(n, '[', '1', ']')}`], ['calls', n => `fn f(x: int) -> int = x\nprint(${deep(n, 'f(', '1', ')')})`], ['types', n => `fn f(a: ${deep(9 * n, '[', 'int', ']')}) {}`],
    ['`if`s', n => deep(n, 'if true {\n', 'print(1)\n', '}\n')], ['`else if`s', n => `let x = 5\nif x == 1 { print(1) }${deep(n, ' else if x == 2 { print(2) }', '')}`], ['a sum', n => `print(${deep(n, '1 + ', '1')})`], ['a long text', n => `print("a"${deep(n, ' + "b"', '')})`],
    ['`not`s', n => `print(${deep(3 * n, 'not ', 'true')})`], ['`and`s', n => `print(true${deep(n, ' and true', '')})`], ['texts in texts', n => `print("${deep(n, '{"', 'x', '"}')}")`],
  ].flatMap(([what, f]) => [[`200 ${what}`, f(what === 'types' ? 20 : 200)], [`too many ${what}`, f(what === 'brackets' ? 60_000 : 12_000), 'nested too deeply'], ...[500, 900, 1500, 2500].map(n => [`${n} ${what}`, f(n), null])]), // somewhere in between, only a later step has to give up
  ['a key that contains itself', 'struct At { x: int, y: At }\ntable Cell { at: At key }', 'contains itself'],
  ['two that contain each other, as a key', 'struct A { b: B }\nenum B { Is(a: A), Not }\ntable T { k: B? key }', 'contains itself'],
  ['a key with nothing in it', 'struct A { }\ntable T { k: A key }', 'holds nothing'],
  ['1,500 functions that nobody has written, in a file with as many others', Array.from({ length: 1500 }, (_, i) => `fn some_name_${i}(a: int) -> int {\n  return other_${i}(a)\n}\nprint(some_name_${i}(1))\n`).join(''), 'no function called'],
  ['a function with ever new types', 'fn f(x) { f([x]) }\nf(1)', 'calls itself with another type'],
  ['two of them', 'fn f(x) { g([x]) }\nfn g(x) { f(x) }\nf(1)', 'calls itself with another type'],
  ['names that mean something in JavaScript', 'fn toString(constructor) = constructor + 1\nlet __proto__ = toString(1)\nlet hasOwnProperty = __proto__\nassert(hasOwnProperty == 2)'],
  ['a type that only JavaScript knows', 'let a: toString = 1', 'no type called'],
  ['a `new` without a name, and a line that can not end either', 'new\ntrue { }', 'expected a table name after'],
  ['a class with a struct in it', 'class A {\n  struct B { x: int }\n  pub enum C { D }\n  pub fn f() { a b }\n}', '`'],
  ...[')', ']', '}', 'print(1))', 'if true { ) }', 'fn f() { ] }', 'match 1 { ) }', 'table T { ) }', 'enum E { ] }', 'let a = [)', 'f(]', '(}'].map(s => [`a closing bracket for nothing: ${s}`, s, '`']),
];

// The ones by hand have the numbers -1, -2 and so on
const program = (all, seed) => (seed < 0 ? { name: ODD[-1 - seed][0], src: ODD[-1 - seed][1], load: () => null, changes: [], opt: { leaks: true } } : broken(all, seed));

if (!isMainThread) {
  const all = originals(), runtimes = ['runtime/rt.wasm', 'tests/rt-check.wasm'].map(small);
  parentPort.on('message', seed => parentPort.postMessage({ done: examine(program(all, seed), runtimes, step => parentPort.postMessage({ step })) }));
  parentPort.postMessage({ ready: true });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const from = +(process.argv[2] || 1), n = +(process.argv[3] || 1500), every = +(process.argv[4] || 40);
  const all = originals(), sum = { refused: 0, ran: 0, stopped: 0, long: 0, native: 0, edited: 0 }, cores = Math.min(4, os.availableParallelism()), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-b-')), jobs = [];
  const todo = ODD.map((_, i) => -1 - i); // these first, and then the random ones
  let bad = 0, next = from;
  const report = (seed, how, why) => {
    if (bad++ < 12) {
      const p = program(all, seed), f = path.join(os.tmpdir(), `broken-${seed}.rv`);
      fs.writeFileSync(f, p.src);
      console.log(seed < 0 ? `FAIL ${p.name} [${how}]   ${f}\n  ${why}` : `FAIL seed ${seed} [${how}] ${p.name}, ${p.changes.map(c => `${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`).join(', ')}   ${f}\n  ${why}`);
    }
  };
  // The time for a random program that runs is short, because many never end. The compiler and the programs by hand get much more, so that a busy computer isn't taken for a mistake
  const RUN = 1500, COMPILE = 60_000;
  const crew = () => new Promise(finished => {
    let w, seed = null, step = '', timer = null;
    const go = () => {
      clearTimeout(timer);
      if (!todo.length && next >= from + n) { w.terminate(); return finished(); }
      seed = todo.length ? todo.shift() : next++; step = 'start'; w.postMessage(seed); limit();
    };
    const limit = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { const s = step; w.removeAllListeners(); w.terminate(); if (s.startsWith('run') && seed >= 0) sum.long++; else report(seed, s, 'takes forever'); hire(); }, step.startsWith('run') && seed >= 0 ? RUN : COMPILE);
    };
    const hire = () => {
      w = new Worker(fileURLToPath(import.meta.url));
      w.on('message', m => {
        if (m.ready) return go();
        if (m.step) { step = m.step; return limit(); }
        const r = m.done;
        for (const [how, why] of r.bad) report(seed, how, why);
        if (seed < 0) {
          const want = ODD[-1 - seed][2], got = r.refused ?? r.stop ?? undefined;
          if (!r.bad.length && want !== null && (want === undefined ? got !== undefined : !got?.includes(want))) report(seed, 'by hand', `${got ?? 'it ran'}, and not: ${want ?? 'it runs'}`);
        } else if (r.refused) sum.refused++; else if (!r.bad.length) { sum.ran++; if (r.stop && !r.vague) sum.stopped++; if (r.native && sum.ran % every === 0) jobs.push([seed, r]); }
        go();
      });
      w.on('error', e => { report(seed, step, `the worker broke: ${e.stack ?? e}`); hire(); });
    };
    hire();
  });
  const sh = (c, a, ms) => new Promise(r => {
    const p = spawn(c, a, { cwd: tmp, timeout: ms, killSignal: 'SIGKILL' }); let out = '', err = '';
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8'); p.stdout.on('data', d => { out += d; if (out.length > 2 * PRINTED) p.kill('SIGKILL'); }); p.stderr.on('data', d => { err += d; }); p.on('close', (code, sig) => r({ out, err, code, sig }));
  });
  const native = async () => {
    while (jobs.length) {
      const [seed, r] = jobs.shift(), p = broken(all, seed), f = path.join(tmp, `n${seed}`);
      fs.writeFileSync(f + '.c', compile(p.src, { ...p.opt, load: p.load, target: 'c', runtime: path.join(root, 'runtime/rt.c') }).c);
      const g = await sh('gcc', [...gccOptions(true), '-o', f, f + '.c', '-lm'], 120_000);
      if (g.code) { report(seed, 'gcc', g.err.slice(0, 900)); continue; }
      const x = await sh(f, [], 10_000);
      if (x.sig) continue; // too slow with all detectors on
      const stop = x.code === 101 ? x.err.trim() : '';
      if (x.code && x.code !== 101) report(seed, `memory detectors, exit ${x.code}`, x.err.slice(0, 1500));
      else if (!/out of memory|too much recursion/.test(stop) && (x.out !== r.out || !!stop !== !!r.stop || (stop && !stop.includes(r.stop.replace(/ \(line \d+\)$/, ''))))) report(seed, 'native', `${JSON.stringify([r.out.slice(-200), r.stop])}\n  and not ${JSON.stringify([x.out.slice(-200), stop])}`);
      else sum.native++;
      for (const e of ['', '.c']) fs.rmSync(f + e, { force: true });
    }
  };
  // The language server has many of these files open at once, and looks at all of them again after each change
  const editor = async seeds => {
    const p = spawn(process.execPath, [path.join(root, 'bin/relva.js'), 'lsp'], { cwd: tmp }), said = new Map(); let rest = Buffer.alloc(0), broke = '', wake = () => {};
    const send = (method, params) => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method, params })); p.stdin.write(`Content-Length: ${b.length}\r\n\r\n`); p.stdin.write(b); };
    p.stderr.on('data', d => { broke += d; }); p.on('close', () => { broke ||= 'it ended'; wake(); });
    p.stdin.on('error', () => {}); // on Windows, the last words to a server that was just stopped arrive as an error. One that breaks by itself is noticed by `close`
    p.stdout.on('data', d => {
      rest = Buffer.concat([rest, d]);
      for (let at; (at = rest.indexOf('\r\n\r\n')) >= 0;) {
        const to = at + 4 + Number(/Content-Length: (\d+)/.exec(rest.toString('latin1', 0, at))[1]); if (rest.length < to) break;
        const m = JSON.parse(rest.toString('utf8', at + 4, to)); rest = rest.subarray(to);
        if (m.method === 'window/logMessage') { broke = m.params.message; wake(); } else if (m.method === 'textDocument/publishDiagnostics') { said.set(m.params.uri, m.params); wake(); }
      }
    });
    for (let i = 0; i < seeds.length && !broke; i += 60) {
      const files = seeds.slice(i, i + 60).map(seed => ({ seed, uri: `untitled:${seed}`, text: broken(all, seed).src })); said.clear();
      for (const f of files) send('textDocument/didOpen', { textDocument: { uri: f.uri, version: 1, text: f.text } });
      const t = setTimeout(() => { broke ||= 'no answer'; wake(); }, COMPILE);
      while (!broke && files.some(f => !said.has(f.uri))) await new Promise(r => { wake = r; });
      clearTimeout(t);
      for (const f of files) {
        const ds = said.get(f.uri)?.diagnostics, lines = f.text.split('\n'); if (!ds) continue;
        const r = check(f.text, { name: 'untitled.rv', load: () => null }), want = new Set([...r.errors, ...(r.hints ?? [])].map(e => e.message)), got = new Set(ds.map(d => d.message.split('\n')[0]));
        const off = ds.find(({ range: { start: a, end: b } }) => a.line !== b.line || a.line >= lines.length || a.character > lines[a.line].length || b.character < a.character);
        if (off) report(f.seed, 'lsp', `marks a place that isn't there: ${JSON.stringify(off)}`); else if ([...want].some(m => !got.has(m))) report(f.seed, 'lsp', `didn't show: ${[...want].filter(m => !got.has(m)).join(' / ')}`); else sum.edited++;
        send('textDocument/didClose', { textDocument: { uri: f.uri } });
      }
      if (broke) report(files.find(f => !said.has(f.uri))?.seed ?? files[0].seed, 'lsp', broke);
    }
    p.removeAllListeners('close'); if (p.exitCode === null && p.signalCode === null) { const closed = new Promise(r => p.once('close', r)); p.kill(); await closed; } // it works in the folder that goes next
  };
  await Promise.all(Array.from({ length: cores }, crew));
  await Promise.all([native(), native(), editor(Array.from({ length: Math.ceil(n / 3) }, (_, i) => from + 3 * i))]);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
  console.log(`${ODD.length} programs by hand, and ${n} broken ones: ${sum.refused} refused with a reason and a place, ${sum.ran} ran on both runtimes and in the debugger, ${sum.stopped} of them until they stopped with a message, ${sum.long} took too long, ${sum.native} also ran natively under memory detectors; the editor's server went through ${sum.edited}; ${bad} problems`);
  process.exit(bad ? 1 : 0);
}
