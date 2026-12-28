// With `--checked`, no whole number gets too large without a word: every operation with numbers at the edge of its type,
// and sums in a `par for` on 1 to 4 processors. Without `--checked`, such sums have to go on from the other edge.
// All are compared with JavaScript's BigInt, which has no edge.
//   node tests/checked.mjs [first seed] [how many random sums]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gccOptions } from '../src/emit_c.js';
import { instantiate } from '../src/host.js';
import { compile, formatError } from '../src/relva.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-checked-'));
const runtime = new WebAssembly.Module(fs.readFileSync(path.join(root, 'runtime/rt.wasm')));
const STOPPED = 'too big';
let bad = 0;
let seed = +(process.argv[2] ?? 1) * 7919 + 1;
const R = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = a => a[R(a.length)];

const run = (exe, args, threads = 1) =>
  new Promise(done => {
    let out = '';
    let err = '';
    const p = spawn(exe, args, { env: { ...process.env, OMP_NUM_THREADS: String(threads), OMP_DYNAMIC: 'FALSE' } });
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8');
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('close', () => done(answer(out, err)));
  });
const answer = (out, err) => (/too big for its type/.test(err) ? STOPPED : (out + err).trim());

async function build(name, src, checked = true) {
  const say = r => r.errors.map(e => formatError(src, e)).join('\n');
  const w = compile(src, { checked });
  assert.ok(w.ok, w.ok || say(w));
  const c = compile(src, { checked, target: 'c', runtime: path.join(root, 'runtime/rt.c') });
  const f = path.join(dir, name);
  fs.writeFileSync(`${f}.c`, c.c);
  const err = await new Promise(done => {
    let e = '';
    const p = spawn('gcc', [...gccOptions(false), '-o', f, `${f}.c`, '-lm']);
    p.stderr.on('data', d => (e += d));
    p.on('close', code => done(code ? e : ''));
  });
  assert.equal(err, '');
  const wasm = args => {
    let out = '';
    try {
      instantiate(runtime, w.bytes, w.data, { args, write: s => (out += s) }).main();
    } catch (e) {
      return answer(out, e.message);
    }
    return answer(out, '');
  };
  return { wasm, native: (args, threads) => run(f, args, threads) };
}
// `jobs` at a time, because starting a program is mostly waiting
async function each(list, f, jobs = 4) {
  let i = 0;
  await Promise.all(Array.from({ length: jobs }, async () => { while (i < list.length && bad < 5) await f(list[i++]); }));
}
function same(what, how, got, want) {
  if (got === want) return;
  bad++;
  console.log(`${what}, ${how}: ${got}, and it should be ${want}`);
}

// ---- every operation at the edges
const TYPES = {
  int: { least: -(1n << 63n), most: (1n << 63n) - 1n, more: [-(1n << 32n), 3037000500n, 1n << 62n] },
  i32: { least: -(1n << 31n), most: (1n << 31n) - 1n, more: [-65536n, 46341n, 1n << 30n] },
  byte: { least: 0n, most: 255n, more: [16n, 128n] },
};
const floor = (a, b) => (a % b !== 0n && a < 0n !== b < 0n ? a / b - 1n : a / b);
const OPS = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => (b ? floor(a, b) : null),
  '%': (a, b) => (b ? a - floor(a, b) * b : null),
};
let asked = 0;
await each(Object.entries(TYPES), async ([type, { least, most, more }]) => {
  const values = [...new Set([least, least + 1n, -7n, -2n, -1n, 0n, 1n, 2n, 7n, most - 1n, most, ...more])].filter(v => v >= least);
  // the smallest `int` can't be written down as one number
  const whole = v => (v === -(1n << 63n) ? '(-9223372036854775807 - 1)' : `${v}`);
  const lit = v => (type === 'int' ? whole(v) : `${type}(${whole(v)})`);
  const asks = [];
  let arms = '';
  for (const op of Object.keys(OPS)) {
    arms += `if op == ${asks.length} { print(a ${op} b) }\n`;
    asks.push([op, null]);
    for (const b of values) {
      if (b === 0n && (op === '/' || op === '%')) continue;
      arms += `if op == ${asks.length} { print(a ${op} ${lit(b)}) }\n`; // a number that the compiler knows takes other ways
      asks.push([op, b]);
    }
  }
  const src = `let words = args()\nlet op = words[0].to_int() ?? -1\nlet all = [${values.map(lit).join(', ')}]\nlet a = all[words[1].to_int() ?? 0]\nlet b = all[words[2].to_int() ?? 0]\n${arms}`;
  const p = await build(type, src);
  const list = asks.flatMap(([op, known], k) =>
    values.flatMap((a, i) => (known === null ? values.map((b, j) => [op, k, a, i, b, j]) : [[op, k, a, i, known, 0]])),
  );
  await each(list, async ([op, k, a, i, b, j]) => {
    const x = OPS[op](a, b);
    if (x === null) return;
    const want = x < least || x > most ? STOPPED : `${x}`;
    const args = [k, i, j].map(String);
    const what = `${type}: ${a} ${op} ${b}`;
    asked++;
    same(what, 'WebAssembly', p.wasm(args), want);
    same(what, 'native', await p.native(args), want);
  });
}, 3);

// ---- sums in a `par for`: some large numbers far apart, and a sum that is already near the edge
const many = +(process.argv[3] ?? 60);
const ROWS = 9000; // from 8192 on, a loop may use several processors
const sums = Array.from({ length: many }, () => {
  const type = pick(['int', 'int', 'i32']);
  const { least, most } = TYPES[type];
  const some = () => pick([most, least + 1n, most / 2n, -(most / 2n), most - 3n, 1n, -1n, 2n, -2n, BigInt(R(1000)) - 500n]);
  const two = R(2) === 0; // each row adds a second number
  const cells = new Map(Array.from({ length: 1 + R(6) }, () => [pick([0, R(ROWS), R(ROWS), ROWS - 1]), two ? [some(), some()] : [some()]]));
  return { type, start: some(), cells, float: R(3) === 0, two, tries: R(2) === 0 };
});
const text = sums
  .map(({ type, start, cells, float, two, tries }, i) => {
    const of = v => (type === 'int' ? `${v}` : `${type}(${v})`);
    const [field, second] = type === 'int' ? ['n', 'n2'] : ['m', 'm2'];
    const one = tries ? `attempt { reject r.${field} }` : `r.${field}`;
    return `if which == ${i} {
  ${[...cells].map(([r, [v, w]]) => `R[${r}]!.${field} = ${of(v)}${two ? `; R[${r}]!.${second} = ${of(w)}` : ''}`).join('; ')}
  var s = ${of(start)}; var f = 0.0
  par for r in R { s += ${one}${two ? `; s += r.${second}` : ''}${float ? '; f += 0.1' : ''} }
  print(s${float ? ', f' : ''})
}
`;
  })
  .join('');
const p = await build('sums', `table R { id: int key, n: int = 0, m: i32 = i32(0), n2: int = 0, m2: i32 = i32(0) }
let which = args()[0].to_int() ?? -1
for i in 0..${ROWS} { new R(i) }
${text}`);
let stops = 0;
await each(sums, async ({ type, start, cells, float, two, tries }) => {
  const i = sums.findIndex(s => s.cells === cells);
  const { least, most } = TYPES[type];
  let s = start;
  for (const v of [...cells].sort((a, b) => a[0] - b[0]).flatMap(c => c[1])) {
    s += v;
    if (s < least || s > most) { s = null; break; }
  }
  stops += s === null;
  const args = [String(i)];
  const first = p.wasm(args);
  const what = `sum ${i} (${type}, from ${start}, ${[...cells].map(([r, v]) => `row ${r}: ${v.join(' and ')}`).join(', ')}${tries ? ', in an `attempt`' : ''})`;
  same(what, 'WebAssembly', first.split(' ')[0], s === null ? STOPPED.split(' ')[0] : `${s}`);
  for (const threads of [1, 2, 3, 4]) same(what, `${threads} threads`, await p.native(args, threads), first); // with a sum of floats next to it, that one stays the same too
}, 2);

// ---- the same without `--checked`, where a sum that gets too large goes on from the other edge
const wrapped = (type, v) => {
  const { least, most } = TYPES[type];
  const size = most - least + 1n;
  return ((((v - least) % size) + size) % size) + least;
};
const loops = [];
for (const type of Object.keys(TYPES))
  for (const rows of [1, 8192, 8193, 20000])
    for (const tries of [false, true]) {
      const [a, b, start] = [R(200), R(200), R(200)].map(BigInt);
      const far = type === 'int' ? 1n << 61n : type === 'i32' ? 1n << 29n : 1n;
      let sum = start;
      for (let i = 0n; i < BigInt(rows); i++) sum += (i % 3n) * a * far + b;
      loops.push({ type, rows, tries, a: wrapped(type, a * far), b, start, want: `${wrapped(type, sum)}` });
    }
const q = await build(
  'wrapped',
  `table R { i: int }
let which = args()[0].to_int() ?? -1
${loops
  .map(({ type, rows, tries, a, b, start }, i) => {
    const of = v => (type === 'int' ? (v === TYPES.int.least ? '(-9223372036854775807 - 1)' : `${v}`) : `${type}(${v})`);
    const one = `${type === 'int' ? 'r.i % 3' : `${type}(r.i % 3)`} * ${of(a)}`;
    return `if which == ${i} {
  for i in 0..${rows} { new R(i) }
  var s = ${of(start)}
  par for r in R { s += ${tries ? `attempt { reject ${one} }` : one}; s += ${of(b)} }
  print(s)
}`;
  })
  .join('\n')}`,
  false,
);
await each(loops, async ({ type, rows, tries, want }) => {
  const i = loops.findIndex(l => l.type === type && l.rows === rows && l.tries === tries);
  const what = `sum of ${rows} rows without --checked (${type}${tries ? ', in an `attempt`' : ''})`;
  same(what, 'WebAssembly', q.wasm([String(i)]), want);
  for (const threads of [1, 2, 3, 4]) same(what, `${threads} threads`, await q.native([String(i)], threads), want);
}, 2);

fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 });
console.log(`${bad} problems in ${asked} operations at the edge of their type, and in ${many} sums on 1 to 4 processors, ${stops} of which get too large on the way. ${loops.length} more sums go on from the other edge`);
process.exit(bad ? 1 : 0);
