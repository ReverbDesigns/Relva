// `order by` with up to four keys gives the order that a plain merge sort for each key gives, the last key first.
//   node tests/sort.mjs [first seed] [how many programs] [every n-th also natively, under memory detectors]
// That is how it was done before the later keys sorted only what is equal so far, and `model` below still does it that
// way, step for step: a NaN is neither less nor more than anything, so there the steps decide what comes out. The keys
// have all types, with many equal values, and the lists have lengths around 8 and its doublings, because blocks of 8 are
// sorted first. The programs also ask in an `attempt` that changes the keys, and in `par for`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js';
import { gccOptions } from '../src/emit_c.js';
import { instantiate } from '../src/host.js';
import { dice } from './random/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)),
  load = f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))),
  runtimes = [load('../runtime/rt.wasm'), load('rt-check.wasm')],
  from = +(process.argv[2] || 1),
  n = +(process.argv[3] || 300),
  every = +(process.argv[4] || 0);

// one key: blocks of 8 by insertion, then merges of twice the length each time
function sortBy(a, key, desc) {
  const n = a.length,
    less = (x, y) => key[x] < key[y];
  let b = a.slice();
  for (let i = 0; i < n; i += 8)
    for (let j = i + 1; j < Math.min(i + 8, n); j++) {
      const v = a[j];
      let h = j;
      while (h > i && (desc ? less(a[h - 1], v) : less(v, a[h - 1]))) a[h] = a[--h];
      a[h] = v;
    }
  for (let s = 8; s < n; s *= 2) {
    for (let i = 0; i < n; i += 2 * s) {
      const m = Math.min(i + s, n),
        z = Math.min(m + s, n);
      let x = i,
        y = m,
        o = i;
      while (x < m && y < z) b[o++] = (desc ? less(a[x], a[y]) : less(a[y], a[x])) ? a[y++] : a[x++];
      while (x < m) b[o++] = a[x++];
      while (y < z) b[o++] = a[y++];
    }
    for (let i = 0; i < n; i++) a[i] = b[i];
  }
  return a;
}
const model = (rows, keys) => {
  let a = rows.map((_, i) => i);
  for (const { of, desc } of [...keys].reverse())
    a = sortBy(
      a,
      rows.map(r => of(r)),
      desc,
    );
  return a.map(i => rows[i].id);
};

const TYPES = ['int', 'float', 'i32', 'f32', 'byte', 'bool', 'text'],
  SIZES = [0, 1, 2, 3, 7, 8, 9, 10, 15, 16, 17, 24, 31, 32, 33, 63, 64, 65, 100, 127, 128, 129, 150],
  TEXTS = ['', 'a', 'ab', 'b', 'B', 'é', 'aa', 'a longer text than sixteen', 'a longer text than sixteem', '日本'],
  utf8 = s => Buffer.from(s).toString('latin1'); // texts are compared by their bytes
let nans = 0,
  asked = 0;

function program(seed) {
  const { R, pick, chance } = dice(seed, 2654435761),
    some = chance(40), // is there a NaN anywhere?
    cols = Array.from({ length: 5 }, (_, i) => ({ name: 'k' + i, t: pick(TYPES), few: pick([1, 2, 3, 10, 1000]), nan: some ? pick([0, 0, 2, 30]) : 0 })),
    size = pick(SIZES.slice(8));
  const value = c => {
    const v = R(c.few);
    if (c.t === 'text') return [JSON.stringify(TEXTS[v % 10]), utf8(TEXTS[v % 10])];
    if (c.t === 'bool') return [String(v % 2 === 1), v % 2];
    if (c.t === 'byte') return [`byte(${(v * 37) % 256})`, (v * 37) % 256];
    if (c.t === 'i32') return [`i32(${v % 2 ? -v * 1000003 : v})`, v % 2 ? -v * 1000003 : v];
    if (c.t === 'int') {
      const w = v === 0 ? 9223372036854775807n : v === 1 ? -9223372036854775807n : v % 2 ? BigInt(-v) : 9007199254740992n + BigInt(v);
      return [String(w), w];
    }
    const nan = chance(c.nan);
    if (nan) nans++;
    const [s, x] = nan ? ['0.0 / 0.0', NaN] : v === 0 ? ['0.0', 0] : v === 1 ? ['-0.0', -0] : [`${v % 2 ? '-' : ''}${v}.5`, (v + 0.5) * (v % 2 ? -1 : 1)];
    return [c.t === 'f32' ? `f32(${s})` : s, x];
  };
  const rows = [],
    make = [];
  for (let id = 0; id < size; id++) {
    const v = cols.map(value);
    rows.push({ id, ...Object.fromEntries(cols.map((c, i) => [c.name, v[i][1]])) });
    make.push(`new R(${id}, ${v.map(x => x[0]).join(', ')})`);
  }
  const keys = () =>
      Array.from({ length: pick([1, 2, 2, 3, 3, 4]) }, () => {
        const c = pick(cols),
          desc = chance(35);
        return { text: `r.${c.name}${desc ? ' desc' : ''}`, of: r => r[c.name], desc };
      }),
    by = ks => ks.map(k => k.text).join(', '),
    want = [],
    code = [],
    print = (text, answer) => {
      code.push(`print(${text})`);
      want.push(`[${answer.join(', ')}]`);
      asked++;
    };
  for (let i = 0; i < 8; i++) {
    const ks = keys(),
      m = pick(SIZES);
    if (chance(70)) {
      const f = `r.id < ${m}`;
      print(`[r.id for r in R where ${f} order by ${by(ks)}]`, model(rows.filter(r => r.id < m), ks));
    } else print(`[r.id for r in [r for r in R order by r.id desc] order by ${by(ks)}]`, model([...rows].reverse(), ks));
  }
  // in a trial, every key moves on to the next row
  const ks = keys(),
    turned = rows.map((r, i) => ({ ...rows[(i + 1) % size], id: r.id }));
  code.push(`fn tried() -> [int] = attempt {
  let all = [r for r in R]
${cols.map(c => `  let old_${c.name} = [r.${c.name} for r in R]`).join('\n')}
  for i in 0..len(all) { ${cols.map(c => `all[i].${c.name} = old_${c.name}[(i + 1) % len(all)]`).join('; ')} }
  reject [r.id for r in R order by ${by(ks)}]
}`);
  print('tried()', model(turned, ks));
  print(`[r.id for r in R order by ${by(ks)}]`, model(rows, ks));
  // and on several threads at once
  const kp = keys(),
    hash = m => model(rows.filter(r => r.id < m), kp).reduce((h, x) => BigInt.asIntN(64, h * 31n + BigInt(x)), 7n);
  code.push(`fn hash(m: int) -> int { var h = 7; for x in [r.id for r in R where r.id < m order by ${by(kp)}] { h = h * 31 + x }; return h }
for i in 0..60 { new Q(i * 3) }
par for q in Q { q.h = hash(q.m) }`);
  print('[q.h for q in Q]', Array.from({ length: 60 }, (_, i) => hash(i * 3)));
  const src = `table R { id: int, ${cols.map(c => `${c.name}: ${c.t}`).join(', ')} }
table Q { m: int, h: int = 0 }
${make.join('\n')}
${code.join('\n')}
`;
  return { src, want: want.join('\n') + '\n' };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-sort-'));
let bad = 0,
  same = 0,
  native = 0;
const say = (seed, src, what) => {
  bad++;
  const f = path.join(os.tmpdir(), `sort-${seed}.rv`);
  fs.writeFileSync(f, src);
  console.log(`seed ${seed}, ${what}\n  the program: ${f}`);
};
const differs = (got, want) => {
  const x = want.split('\n'),
    y = got.split('\n'),
    i = x.findIndex((l, k) => l !== y[k]);
  return `line ${i + 1} of what it prints\n  the model: ${x[i]?.slice(0, 400)}\n  Relva:     ${y[i]?.slice(0, 400)}`;
};
for (let seed = from; seed < from + n && bad < 5; seed++) {
  const { src, want } = program(seed),
    r = compile(src, { leaks: true });
  if (!r.ok) {
    say(seed, src, `it is refused: ${formatError(src, r.errors[0])}`);
    continue;
  }
  const wrong = runtimes
    .map(rt => {
      let out = '';
      const x = instantiate(rt, r.bytes, r.data, { write: s => (out += s) });
      x.main();
      const left = x.fini();
      return out !== want ? differs(out, want) : left ? `it leaks ${left}` : null;
    })
    .find(Boolean);
  if (wrong) {
    say(seed, src, wrong);
    continue;
  }
  if (every && seed % every === 0) {
    const f = path.join(tmp, 's' + seed);
    fs.writeFileSync(f + '.c', compile(src, { target: 'c', runtime: path.join(here, '../runtime/rt.c') }).c);
    const g = spawnSync('gcc', [...gccOptions(true), '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }),
      x = g.status ? null : spawnSync(f, [], { encoding: 'utf8', maxBuffer: 1e9 });
    if (!x || x.status || x.stdout !== want) say(seed, src, `natively: ${x ? `${x.stderr.slice(0, 900)} ${differs(x.stdout, want)}` : g.stderr.slice(0, 900)}`);
    else native++;
    for (const e of ['', '.c', '.exe']) fs.rmSync(f + e, { force: true, maxRetries: 9 });
  }
  same++;
}
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
console.log(`${same} of ${n} random programs sort like the model, ${asked} lists in all, with ${nans} NaNs among the keys${every ? `; ${native} also natively, under memory detectors` : ''}`);
process.exit(bad ? 1 : 0);
