// A question over a table that follows a back list gives the same answer as one that asks every row.
//   node tests/follow.mjs [first seed] [how many programs] [every n-th also natively, under memory detectors]
// Each random program is compiled twice, with and without that step. What it prints, and where and why it stops, has to
// be the same. The conditions stand in any order. Some of them print, stop the program or draw random numbers, and some
// loops change the link, the table or the row that they ask about.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check, compile, formatError } from '../src/relva.js';
import { gccOptions } from '../src/emit_c.js';
import { followLinks } from '../src/follow.js';
import { instantiate } from '../src/host.js';
import { dice } from './random/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)),
  load = f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))),
  runtimes = [load('../runtime/rt.wasm'), load('rt-check.wasm')],
  from = +(process.argv[2] || 1),
  n = +(process.argv[3] || 600),
  every = +(process.argv[4] || 0);

function program(seed) {
  const { R, pick, chance } = dice(seed, 2654435761),
    relink = { p: chance(35), g: chance(35), up: chance(35) }, // which links the program changes after a row was made
    listed = { p: chance(85), g: chance(85), up: chance(85) }; // which links have a back list
  let uid = 0;
  const v = c => c + uid++;

  // what a row can be compared with: `kind` is the table, and `scope` holds the variables that are there
  function row(kind, scope) {
    const here = scope.filter(x => x.kind === kind),
      ways = [...here.map(x => () => x.name), ...here.map(x => () => x.name)];
    if (kind === 'P') for (const x of scope) if (x.kind === 'M') ways.push(() => `${x.name}.p`);
    if (kind === 'P') for (const x of scope) if (x.kind === 'S') ways.push(() => `${x.name}.at`);
    if (kind === 'P') for (const x of scope) if (x.kind === 'G') ways.push(() => `${x.name}.boss`);
    if (chance(4)) return `first(${kind})!`;
    return ways.length ? pick(ways)() : `first(${kind})!`;
  }
  const field = { P: 'p', G: 'g', M: 'up' };
  function link(m, scope) {
    const kind = pick(['P', 'P', 'G', 'G', 'M']),
      own = { P: `${m}.p`, G: `first(G)!`, M: m }[kind], // a row that comes from the loop itself
      other = scope.filter(x => x.kind === 'M').map(x => x.name),
      r = chance(8) && other.length && kind !== 'P' ? `${pick(other)}.${field[kind]}` : chance(5) && kind !== 'P' ? 'none' : chance(6) ? own : row(kind, scope),
      op = chance(94) ? '==' : '!=';
    return chance(70) ? `${m}.${field[kind]} ${op} ${r}` : `${r} ${op} ${m}.${field[kind]}`;
  }
  function atom(m, scope, deep) {
    const k = R(9),
      ways = [
        () => `${m}.n < ${R(12)}`,
        () => `${m}.n * ${1 + R(3)} + ${R(5)} > ${R(20)}`,
        () => `${m}.n % ${2 + R(3)} == ${R(2)}`,
        () => `${m}.s == "${pick(['a', 'b'])}"`,
        () => `(${link(m, scope)} or ${m}.n == ${k})`,
        () => `not (${m}.n == ${k})`,
        () => `${m}.g == none`,
        () => `small(${m}.n)`,
        () => `${m}.x < ${R(5)}.5`,
        () => `len(${m}.s) == 1`,
        () => `low(${m})`,
      ];
    if (chance(30)) ways.push(() => `xs[${m}.n] > ${R(3)}`, () => `${60 + R(60)} / ${m}.n > ${R(9)}`, () => `${20 + R(60)} % ${m}.n < ${R(5)}`, () => `${m}.g!.k < ${R(5)}`, () => `${m}.n * ${1 + R(3)}_000_000_000_000_000_000 > 5`);
    if (chance(10)) ways.push(() => `loud(${m})`, () => `rand_int(3) > 0`);
    const other = scope.filter(x => x.kind === 'M').map(x => x.name);
    if (other.length) ways.push(() => `${pick(other)}.p == ${row('P', scope)}`); // it asks about another row of the same table
    if (deep) {
      const w = v('w'),
        inner = [...scope, { name: m, kind: 'M' }];
      ways.push(() => `any(${conds(w, inner, false)} for ${w} in M)`, () => `count(${w} for ${w} in M where ${conds(w, inner, false)}) ${pick(['<', '>', '=='])} ${R(4)}`);
    }
    return pick(ways)();
  }
  function conds(m, scope, deep) {
    const all = Array.from({ length: R(3) }, () => atom(m, scope, deep && chance(35)));
    for (let i = chance(88) ? 1 : 0, j = chance(12) ? 1 : 0; i + j > 0; i ? i-- : j--) all.splice(R(all.length + 1), 0, link(m, scope));
    return all.length ? all.join(' and ') : 'true';
  }
  // what stands after `where`, sometimes with a name for what it finds
  function where(m, scope) {
    if (chance(82)) return conds(m, scope, true);
    const u = v('u'),
      more = [...scope, { name: u, kind: 'M' }];
    return chance(50) ? `${conds(m, scope, false)} and let ${u} = ${m}.up and ${conds(m, more, false)}` : `let ${u} = ${m}.up and ${conds(m, more, false)}`;
  }
  function question(scope) {
    const m = v('m'),
      w = () => (chance(90) ? ` where ${where(m, scope)}` : ''),
      num = pick([`${m}.n`, `${m}.n * 2`, `${m}.p.k`, `1`]),
      ways = [
        () => `any(${conds(m, scope, true)} for ${m} in M${w()})`,
        () => `any(${conds(m, scope, true)} for ${m} in M)`,
        () => `all(${atom(m, scope, true)} for ${m} in M${w()})`,
        () => `count(${m} for ${m} in M${w()})`,
        () => `count(${m} for ${m} in M where ${link(m, scope)})`,
        () => `sum(${num} for ${m} in M${w()})`,
        () => `sum(${m}.x for ${m} in M${w()})`,
        () => `(min(${num} for ${m} in M${w()}) ?? -1)`,
        () => `(max(${m}.x for ${m} in M${w()}) ?? -1.5)`,
        () => `(first(${m} for ${m} in M${w()})?.id ?? -1)`,
        () => `(argmax(${m}.n for ${m} in M${w()})?.id ?? -1)`,
        () => `[${m}.id for ${m} in M${w()}]`,
        () => `[${m}.id for ${m} in M${w()} order by ${m}.n${chance(50) ? ' desc' : ''}]`,
        () => `[${m}.id + q.k for q in P for ${m} in M where ${conds(m, [...scope, { name: 'q', kind: 'P' }], false)}]`,
        () => `any(${conds(m, [...scope, { name: 'q', kind: 'P' }], false)} for q in P for ${m} in M)`,
        () => `sum(${m}.n for q in G where q.k < 3 for ${m} in M where ${conds(m, [...scope, { name: 'q', kind: 'G' }], false)})`,
      ];
    return pick(ways)();
  }

  const scope = [
      { name: 'p', kind: 'P' },
      { name: 'g', kind: 'G' },
      { name: 'm', kind: 'M' },
      { name: 's', kind: 'S' },
    ],
    params = 'p: P, g: G, m: M, s: Spot, xs: [int]',
    asks = [],
    walks = [];
  let src = `table P { k: int, name: text = "x"${listed.p ? ', ms: back M.p' : ''} }
table G { k: int, boss: P${listed.g ? ', ms: back M.g' : ''} }
table M { id: int, n: int, x: float, s: text, p: P, g: G? = none, up: M? = none${listed.up ? ', subs: back M.up' : ''} }
struct Spot { at: P, k: int }
fn small(n: int) -> bool = n < 4
fn low(m: M) -> bool = m.n < 6 and m.p.k < 5
fn loud(m: M) -> bool { print("saw", m.id); return m.n % 2 == 0 }
`;
  for (let i = 0, k = 3 + R(4); i < k; i++) {
    asks.push(i);
    src += `fn ask${i}(${params}) -> text = "{${question(scope)}}"\n`;
  }
  for (let i = 0, k = 2 + R(3); i < k; i++) {
    const w = v('w'),
      inner = [...scope, { name: 'cur', kind: 'P' }],
      acts = [() => `print("at", ${w}.id)`, () => `n += ${w}.n`, () => `${w}.n = (${w}.n + 1) % 9`, () => `if n > 40 { break }`, () => `if ${w}.n == 3 { continue }`];
    if (chance(30)) acts.push(...Array(4).fill(() => pick(['cur = g.boss', 'cur = m.p', `cur = ${w}.up?.p ?? p`])));
    if (chance(20)) acts.push(...Array(4).fill(() => pick(['g.boss = p', 'g.boss = m.p', 'g.boss = cur'])));
    if (chance(25)) acts.push(() => `if len(M) < 60 { new M(100 + len(M), n % 9, 0.5, "a", ${pick(['p', `${w}.p`])}, g, ${pick(['none', w])}) }`);
    if (chance(20)) acts.push(() => `delete ${w}`);
    if (relink.p) acts.push(() => `if ${w}.n > 4 { ${w}.p = ${pick(['p', 'cur', 's.at'])} }`);
    if (relink.g) acts.push(() => `if ${w}.n > 4 { ${w}.g = ${pick(['g', 'none'])} }`);
    if (relink.up) acts.push(() => `if ${w}.n > 4 { ${w}.up = ${pick(['m', 'none'])} }`);
    const last = chance(25) ? `\n    n += attempt { delete ${w}; commit; reject len(M) + count(x for x in M where x.p == p) }` : '';
    walks.push(i);
    src += `fn walk${i}(${params}) -> int {\n  var cur = p; var n = 0\n  for ${w} in M where ${where(w, inner)} {\n    ${Array.from({ length: 1 + R(3) }, () => pick(acts)()).join('\n    ')}${last}\n  }\n  return n\n}\n`;
  }
  src += `seed(${seed})
let xs = [${Array.from({ length: chance(75) ? 12 : 6 }, () => R(5)).join(', ')}]
for i in 0..5 { new P(i) }
for i in 0..4 { new G(i, first(p for p in P where p.k == (i * 3) % 5)!) }
for i in 0..${8 + R(30)} { new M(i, rand_int(9)${chance(15) ? '' : ' + 1'} - ${chance(15) ? 1 : 0}, float(rand_int(50)) / 7.0, if rand_int(2) == 0 { "a" } else { "b" }, first(p for p in P where p.k == rand_int(5)) ?? first(P)!, if rand_int(3) == 0 { none } else { first(g for g in G where g.k == rand_int(4)) }, first(m for m in M where m.id == rand_int(20))) }
for round in 0..${2 + R(3)} {
`;
  const args = () => 'p, g, m, Spot(p, 1), xs',
    pickers = '    let ps = [p for p in P]; let gs = [g for g in G]; let ms = [m for m in M]\n    if len(ps) == 0 or len(gs) == 0 or len(ms) == 0 { break }\n    let p = ps[rand_int(len(ps))]; let g = gs[rand_int(len(gs))]; let m = ms[rand_int(len(ms))]\n';
  src += `  {\n${pickers}`.replace('  {\n', '  if true {\n');
  for (const i of asks) src += `    print("ask${i}", ask${i}(${args()}))\n`;
  for (const i of walks) if (chance(70)) src += `    print("walk${i}", walk${i}(${args()}))\n`;
  // the same questions in a world that is only tried, with and without a `commit`
  const i = pick(asks),
    gone = pick(['delete ms[len(ms) / 2]', 'delete ps[0]', 'delete gs[len(gs) - 1]', 'for x in M where x.n < 3 { delete x }']),
    change = relink.g ? 'for x in M where x.n == 2 { x.g = gs[0] }' : relink.p ? 'for x in M where x.n == 2 { x.p = ps[0] }' : 'for x in M where x.n == 2 { x.n = 5 }';
  src += `    print("tried", attempt { ${change}; ${gone}; ${pick(['', 'cascade(); '])}reject ask${i}(${args()}) })\n`;
  src += `    print("tried for real", attempt { ${change}; ${gone}; commit; reject if let p = p { if let g = g { if let m = m { ask${pick(asks)}(p, g, m, Spot(p, 1), xs) } else { "no m" } } else { "no g" } } else { "no p" } })\n`;
  if (relink.p) src += '    for x in M where x.n % 4 == 1 { x.p = ps[rand_int(len(ps))] }\n';
  if (relink.g) src += '    for x in M where x.n % 4 == 2 { x.g = if x.id % 3 == 0 { none } else { gs[rand_int(len(gs))] } }\n';
  if (relink.up) src += '    for x in M where x.n % 4 == 3 { x.up = ms[rand_int(len(ms))] }\n';
  src += '    if len(M) < 60 { new M(200 + round, 4, 1.25, "b", p, g, m) }\n';
  if (chance(80)) src += `    ${pick(['delete m', 'delete p', 'delete g'])}\n  }\n  commit\n}\n`;
  else src += '  }\n}\n';
  return src + 'print("done", len(M))\n';
}

// what random programs hardly ever show: sums that are added up in blocks, and numbers that get too large, or a
// division by 0, in one order only or for a row that isn't asked for. These are compiled with `checked`
const FIXED = [
  `table P { k: int, ms: back M.p }
table M { x: float, p: P }
let a = new P(1); let b = new P(2)
for i in 0..20_000 { new M(float(i) / 7.0 + 0.1, if i % 3 == 0 { b } else { a }) }
var s = 0.0
par for m in M where m.p == a { s += m.x }
print(s, sum(m.x for m in M where m.p == a))
`,
  `table P { k: int, ms: back M.p }
table M { n: int, p: P }
let a = new P(1); let b = new P(2)
new M(1, a); new M(9, b)
print(count(m for m in M where m.p == a and m.n * 3_000_000_000_000_000_000 > 5))
print(count(m for m in M where m.n * 3_000_000_000_000_000_000 > 5 and m.p == a))
`,
  // the table has -9, 9, 9 for `a`, and the list 9, 9, -9. The many other rows make the list worth following
  `table P { k: int, ms: back M.p }
table M { n: int, p: P }
let a = new P(1); let b = new P(2)
let x = new M(-9_000_000_000_000_000_000, b)
new M(9_000_000_000_000_000_000, a); new M(9_000_000_000_000_000_000, a)
for i in 0..100 { new M(0, b) }
x.p = a
print(sum(m.n for m in M where m.p == a))
`,
  // and here 9, 9, -9 against 9, -9, 9
  `table P { k: int, ms: back M.p }
table M { n: int, p: P }
let a = new P(1); let b = new P(2)
new M(9_000_000_000_000_000_000, a); let x = new M(9_000_000_000_000_000_000, b); new M(-9_000_000_000_000_000_000, a)
for i in 0..100 { new M(0, b) }
x.p = a
print(sum(m.n for m in M where m.p == a))
`,
  // the sum that gets too large belongs to a row of `b`
  `table P { k: int, ms: back M.p }
table M { n: int, p: P }
table N { n: int, of: M }
let a = new P(1); let b = new P(2)
new M(1, a); let x = new M(2, b)
new N(9_000_000_000_000_000_000, x); new N(9_000_000_000_000_000_000, x)
print(count(m for m in M where sum(y.n for y in N where y.of == m) >= 0 and m.p == a))
`,
  // a function that stops before it comes to its value
  `table P { k: int, ms: back M.p }
table M { n: int, p: P }
fn odd(n: int) -> bool { let k = 12 / n; n < 5 }
let a = new P(1); let b = new P(2)
new M(1, a); new M(0, b)
print(count(m for m in M where odd(m.n) and m.p == a))
`,
];
const options = seed => ({ checked: seed % 5 === 0 || seed < from, leaks: true, tidy: seed & 2 ? 0 : undefined, long: seed & 4 ? 4 : undefined });
function result(rt, r) {
  let o = '',
    x;
  try {
    x = instantiate(rt, r.bytes, r.data, { write: t => (o += t) });
    x.main();
    return `${o}\nleaks ${x.fini()}`;
  } catch (e) {
    if (e.line === undefined) throw e;
    return `${o}\nstopped in line ${e.line}: ${e.message}`;
  }
}
let same = -FIXED.length, // only the random ones count
  bad = 0,
  refused = 0,
  followed = 0,
  stops = 0,
  native = 0;
const why = new Map(),
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-f-')),
  say = (seed, src, text) => {
    fs.writeFileSync(`/tmp/follow-${seed}.rv`, src);
    console.log(`seed ${seed}, /tmp/follow-${seed}.rv: ${text}`);
    bad++;
  };
// where a field would help, and where nobody has to be told
{
  const src = `table P { k: int }
table Q { k: int, ms: back M.q }
table M { n: int, x: float, p: P, q: Q }
fn a(p: P) -> bool = any(m.n > 3 and m.p == p for m in M)
fn b(q: Q) -> int = count(m for m in M where m.q == q)
fn c(p: P) -> float = sum(m.x for m in M where m.p == p)
fn d(p: P) { for m in M where p == m.p { print(m.n) } }
let p = new P(1)
print(count(m for m in M where m.p == p))
for i in 0..3 { print(count(m for m in M where m.p == p and m.n > i)) }
`,
    lines = check(src).hints.map(h => src.slice(0, h.pos).split('\n').length),
    f = path.join(tmp, 'hints.rv');
  if (lines.join() !== '4,7,10') say('hints', src, `they are in the lines ${lines}, and not in 4, 7 and 10`);
  fs.writeFileSync(f, src);
  const x = spawnSync(process.execPath, [path.join(here, '../bin/relva.js'), 'effects', f], { encoding: 'utf8' });
  if (!x.stdout.includes(`${f}:4  this looks at every row of \`M\`\n  with a field such as \`ms: back M.p\` in \`P\`, it looks`)) say('hints', src, `relva effects says ${x.stdout}${x.stderr}`);
  // no field has two names, and no name is taken
  const two = `table P { k: int, ms: int = 0 }
table Q { k: int }
table M { n: int, p: P, q: Q, r: Q }
fn a(p: P) -> int = count(m for m in M where m.p == p)
fn b(q: Q) -> int = count(m for m in M where m.q == q)
fn c(q: Q) -> int = count(m for m in M where m.r == q and m.n > 1) + count(m for m in M where m.r == q)
`,
    names = check(two).hints.map(h => h.hint.match(/`(\w+): back M\.(\w)`/).slice(1).join(' ')).join(', ');
  if (names !== 'ms_by_p p, ms q, ms_by_r r, ms_by_r r') say('hints', two, `they suggest ${names}`);
}
for (let seed = from - FIXED.length; seed < from + n && bad < 5; seed++) {
  const src = seed < from ? FIXED[from - 1 - seed] : program(seed),
    plain = compile(src, { ...options(seed), links: false });
  if (!plain.ok) {
    refused++;
    const e = plain.errors[0],
      m = e.message.replace(/`[^`]*`/g, '`_`');
    why.set(m, [(why.get(m)?.[0] ?? 0) + 1, formatError(src, e)]);
    continue;
  }
  const c = check(src);
  followed += followLinks(c.ck, options(seed));
  const quick = compile(src, options(seed));
  let fine = true,
    first;
  for (const rt of runtimes) {
    const a = result(rt, plain),
      b = result(rt, quick);
    first ??= b;
    if (a !== b || /leaks [^0]/.test(a)) {
      const x = a.split('\n'),
        y = b.split('\n'),
        i = x.findIndex((l, k) => l !== y[k]);
      say(seed, src, `line ${i + 1} of what it prints\n  every row:  ${x[i]}\n  back lists: ${y[i]}`);
      fine = false;
      break;
    }
  }
  if (!fine) continue;
  if (/stopped/.test(first)) stops++;
  if (every && seed % every === 0) {
    const f = path.join(tmp, 's' + seed);
    fs.writeFileSync(f + '.c', compile(src, { ...options(seed), target: 'c', runtime: path.join(here, '../runtime/rt.c') }).c);
    const g = spawnSync('gcc', [...gccOptions(true), '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }),
      x = g.status ? null : spawnSync(f, [], { encoding: 'utf8', maxBuffer: 1e9 }),
      out = first.replace(/\n(leaks|stopped) .*$/, '');
    if (!x || x.stdout !== out || /runtime error|AddressSanitizer/.test(x.stderr)) say(seed, src, `natively: ${x ? `${x.stderr.slice(0, 900)}` : g.stderr.slice(0, 900)}`);
    else native++;
    for (const e of ['', '.c', '.exe']) fs.rmSync(f + e, { force: true, maxRetries: 9 });
  }
  same++;
}
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
if (process.env.WHY) for (const [m, [k, x]] of [...why].sort((a, b) => b[1][0] - a[1][0])) console.log(k, m, '\n' + x);
if (!bad && (same < n * 0.6 || followed < same || stops < same / 50)) {
  console.log(`these programs test too little: ${refused} of ${n} were refused, ${followed} questions followed links, ${stops} programs stopped`);
  bad++;
}
console.log(`${same} of ${n - refused} random programs do the same with and without back lists. ${followed} of their questions follow links, and ${stops} programs stop with the same mistake${every ? `; ${native} also natively, under memory detectors` : ''}`);
process.exit(bad ? 1 : 0);
