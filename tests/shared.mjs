// Trials that share a sum give the same answers as trials that each go through the whole table.
//   node tests/shared.mjs [first seed] [how many programs] [every n-th also natively, on several threads and under detectors]
// Each random program is compiled twice, with and without src/shared.js, and has to print the same. In its trials rows are changed, added, deleted, relinked and hidden by a `commit`, with trials inside of trials, some of which succeed. Between the trials the program changes its tables for good.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate } from '../src/host.js'; import { hire, split } from '../src/crew.js'; import { dice } from './random/common.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), load = f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))), runtimes = [load('../runtime/rt.wasm'), load('rt-check.wasm')], rtc = path.join(here, '../runtime/rt.c');
const from = +(process.argv[2] || 1), n = +(process.argv[3] || 400), every = +(process.argv[4] || 0);

function program(seed) {
  const { R, pick, chance } = dice(seed, 2654435761), large = seed % 4 === 0, size = large ? 300 + R(900) : 3 + R(40), hides = chance(45); let uid = 0;
  const v = c => c + uid++;
  // ---- the sums. Some can't be shared, because they look at other rows, at text or at floats
  const num = m => pick([() => `${m}.n`, () => `${m}.n * ${2 + R(5)} - ${m}.at.a`, () => `${m}.at.a`, () => `int(${m}.i)`, () => `int(${m}.b) + ${m}.n`, () => `int(${m}.x)`, () => `max(${m}.n, ${R(6)})`, () => `${m}.n % ${2 + R(5)}`, () => `(${m}.n & 6)`, () => `-${m}.n`, () => `${m}.note`, () => `int(${m}.x * 0.5 + ${m}.at.w)`])();
  const cond = m => pick([() => `${m}.n % ${2 + R(4)} == ${R(2)}`, () => `${m}.on`, () => `not ${m}.on`, () => `${m}.kind == ${pick(['Red', 'Green', 'Blue'])}`, () => `${m}.kind != Red`, () => `${m}.g == none`, () => `${m}.up != none`, () => `${m}.up == ${m}`, () => `${m}.x > ${R(5)}.5`, () => `${m}.at.w < 0.${R(10)}`, () => `${m}.b < ${R(9)}`, () => `${m}.n > ${R(8)}`, () => `${m}.i != ${R(4)}`, () => `${m}.note == 0`])();
  const conds = m => { let s = cond(m); for (let k = R(3); k > 0; k--) s = `${s} ${pick(['and', 'or'])} ${cond(m)}`; return s; };
  const sum = () => { const m = v('m'), w = chance(55) ? ` where ${conds(m)}` : '';
    return pick([() => `sum(${num(m)} for ${m} in M${w})`, () => `sum(${num(m)} for ${m} in M${w})`, () => `count(${m} for ${m} in M where ${conds(m)})`, () => `count(${m} for ${m} in M where ${conds(m)})`, () => `int(sum(${m}.i for ${m} in M${w}))`, () => `int(sum(${m}.b for ${m} in M${w}))`, () => `sum(${m}.v * ${1 + R(3)} for ${m} in N)`, () => `count(${m} for ${m} in N where ${m}.v > ${R(5)})`, () => `sum(${m}.n for ${m} in P)`, () => `count(${m} for ${m} in P where ${m}.k + ${m}.n > ${R(9)})`,
      () => `sum(${m}.p.n + ${m}.n for ${m} in M)`, () => `count(${m} for ${m} in M where ${m}.s == "a")`, () => `int(sum(${m}.x for ${m} in M) * 8.0)`])(); };
  const totals = Array.from({ length: 2 + R(3) }, (_, i) => i), many = 3 + R(3), rounds = 1 + R(2); let src = `enum Kind { Red, Green, Blue }
struct Spot { a: int, w: float }
table P { k: int, n: int = 0, ms: back M.p${chance(60) ? ', gs: back M.g' : ''} }
table M { id: int${chance(60) ? ' key' : ''}, n: int, i: i32, b: byte, on: bool, x: float, s: text, kind: Kind, at: Spot, p: P, g: P? = none, up: M? = none, note: int = 0${chance(50) ? ', subs: back M.up' : ''}${chance(50) ? ', ns: back N.m' : ''} }
table N { m: M, v: int }
fn kind(n: int) -> Kind = if n % 3 == 0 { Red } else if n % 3 == 1 { Green } else { Blue }
fn add(n: int, p: P) -> M = new M(1_000_000 + len(M) * 1000 + n, n, i32(n % 7), byte(n % 250), n % 2 == 0, float(n) / 3.0, "s{n}", kind(n), Spot(n % 11, 0.25), p)
fn bump(mut a: int, by: int) { a += by }
fn finger() -> int { var h = len(M) * 7 + len(N) + len(P); for m in M { h = h * 31 + m.id + m.n * 3 + int(m.i) + int(m.b) * 5 + int(m.x * 16.0) + len(m.s) + m.at.a + int(m.at.w * 64.0) + m.p.k + (m.g?.k ?? -1) + (m.up?.id ?? -2) + m.note + (if m.on { 17 } else { 0 }) + (if m.kind == Red { 19 } else if m.kind == Blue { 23 } else { 0 }) }; for y in N { h = h * 31 + y.m.id + y.v }; for p in P { h = h * 31 + p.k + p.n * 7 + len(p.ms) }; return h }
`;
  for (const i of totals) src += `fn total${i}() -> int = ${sum()}${chance(30) ? ` + ${sum()}` : ''}\n`;
  const look = () => `h = h * 31 + ${chance(45) ? `total${pick(totals)}()` : sum()}`;
  // ---- what a trial does. `r` is a row of M and `q` one of P. After a `commit` both may be gone
  const change = (r, q) => pick([
    () => `${r}.n = z + ${R(20)}`, () => `${r}.n += ${1 + R(5)}`, () => `bump(mut ${r}.n, z)`, () => `${r}.at.a -= ${1 + R(9)}`, () => `${r}.at = Spot(z, 0.${R(10)})`, () => `${r}.i = i32(z)`, () => `${r}.b = byte(z)`, () => `${r}.on = not ${r}.on`, () => `${r}.x = ${r}.x * 1.5 + 1.0`, () => `${r}.kind = kind(z)`, () => `${r}.s = "a"`, () => `${r}.note += 1`, () => `${q}.n += z`,
    () => `${r}.p = ${q}`, () => `${r}.g = ${pick(['none', q])}`, () => `${r}.up = ${pick(['none', r])}`, () => `for y in M where y.p == ${q} { y.n -= 1 }`, () => `for y in M where y.id % ${3 + R(9)} == 1 { y.on = false; y.g = ${q} }`, () => `for y in M { y.at.w = 0.5 }`,
    () => `add(z + ${R(9)}, ${q})`, () => `add(z, ${q})`, () => `{ let y = add(z, ${q}); y.up = ${r}; y.n = 5; new N(y, z) }`.replace(/^\{ (.*) \}$/, 'if true { $1 }'), () => `new N(${r}, z)`, () => `for y in N where y.m == ${r} { y.v += 3 }`,
    () => `delete ${r}`, () => `delete y for y in M where y.n % 7 == 3`, () => `for y in N where y.v == 2 { delete y }`, () => `h += cascade()`])();
  const trials = [], loops = [];
  // a piece of a trial. `t.commits` notes whether there is a `commit` in it
  const steps = (r, q, deep, t) => { let s = ''; for (let k = 1 + R(4); k > 0; k--) {
    if (chance(12) && deep < 2) { const a = `a${uid++}`; s += pick([() => `let ${a} = attempt { ${steps(r, q, deep + 1, {}).replaceAll('h = h', 'h = h')}; ${look()}; reject h }\nh = h * 31 + ${a}\n`, () => `attempt { ${steps(r, q, deep + 1, {})}; if h % 3 == 0 { reject }; ${look()} } else { ${look()} }\n`, () => `attempt { ${change(r, q)}; ${change(r, q)} }\n`])(); }
    else if (chance(14) && loops.length && deep < 2) { const l = pick(loops); if (l.commits) t.commits = true; s += `h = h * 31 + loop${l.i}(${r}, ${q}, z + ${R(3)})\n`; }
    else s += change(r, q) + '\n';
    if (chance(35)) s += look() + '\n';
  } return s; };
  for (let i = 0; i < many; i++) {
    const t = { i, commits: hides && chance(40) }; let s = steps('r', 'q', 0, t);
    if (t.commits && !s.includes('commit')) s += `${look()}\n${chance(60) ? 'delete ' + pick(['r', 'q', 'y for y in M where y.n % 3 == 1']) + '\n' : ''}commit\n${look()}\nfor y in M where y.id % 4 == 2 { y.n += z }\n${chance(50) ? `if let c = first(P) { add(z, c) }\n` : ''}${chance(40) ? `delete y for y in M where y.on\n${look()}\ncommit\n` : ''}`;
    src += `fn try${i}(r: M, q: P, z: int) -> int = attempt {\nvar h = 1\n${s}${look()}\n${chance(50) ? look() + '\n' : ''}reject h\n}\n`; trials.push(t);
    // loops around it, some of which change something for good
    const x = pick(trials), ask = (r, q, z) => `try${x.i}(${r}, ${q}, ${z})`, w = v('w'), par = !x.commits && chance(50), lasts = chance(30) ? pick([`${w}.note = z`, `${w}.n += 1`, `q.n += 1`]) : '', l = { i: loops.length, commits: x.commits }, few = large ? ` where ${w}.id % 29 == ${R(5)}` : '';
    src += `fn loop${l.i}(r: M, q: P, z: int) -> int {\nvar h = 0\n` + pick([
      () => `for ${w} in M${few} { h = h * 7 + ${ask(w, 'q', 'z')}; ${lasts} }\n`, () => par ? `par for ${w} in M${few} { h += ${ask(w, 'q', `${w}.id % 5 + z`)}; ${lasts.startsWith('q') ? '' : lasts.replace(`${w}.n += 1`, `${w}.note = ${ask(w, 'q', 'z')}`)} }\n` : `for i in 0..6 { h = h * 7 + ${ask('r', 'q', 'i')} }\n`,
      () => `par for ${w} in M${few} { h += ${x.commits ? `${w}.n + total0()` : ask(w, `${w}.p`, 'z')} }\n`, () => `let ys = [${ask(w, 'q', 'z')} for ${w} in M${few}]; for y in ys { h = h * 7 + y }\n`, () => `h = sum(${ask(w, 'q', 'z')} for ${w} in M${few}) + count(${w} for ${w} in P where ${ask('r', w, `${w}.k`)} % 2 == 0)\n`,
      () => `var i = 0\nwhile i < 9 { i += 1; if i == 7 { break }; if i == 3 { continue }; h = h * 7 + ${ask('r', 'q', 'i')} }\n`, () => `for i in 0..9 { if h % 5 == 4 { return h }; h = h * 7 + ${ask('r', 'q', 'i')} }\n`, () => `for i in 0..3 { for ${w} in P { h = h * 7 + ${ask('r', w, 'i')} + ${ask('r', 'q', '2')}; ${lasts.startsWith('q') ? lasts : ''} }; h += total0() }\n`,
      () => `for ${w} in [x for x in q.ms] { h = h * 7 + ${ask(w, 'q', 'z')} + total0() }\n`])() + `return h\n}\n`; loops.push(l);
  }
  src += `seed(${seed})
for i in 0..${2 + R(6)} { new P(i, i * 3) }
let ps = [p for p in P]
for i in 0..${size} { let m = new M(i, rand_int(30), i32(rand_int(9) - 4), byte(rand_int(256)), rand_int(2) == 0, float(rand_int(90)) / 7.0, if i % 3 == 0 { "a" } else { "b" }, kind(rand_int(9)), Spot(rand_int(20) - 9, float(rand_int(10)) / 10.0), ps[rand_int(len(ps))]); if rand_int(2) == 0 { m.g = ps[rand_int(len(ps))] }; if rand_int(3) == 0 { new N(m, rand_int(9)) } }
for m in M where m.id % 3 == 1 { m.up = first(y for y in M where y.id == m.id / 2) }
let start = finger()
for round in 0..${rounds} {
let ms = [m for m in M]; let qs = [p for p in P]
if len(ms) == 0 or len(qs) == 0 { break }
let r = ms[rand_int(len(ms))]; let q = qs[rand_int(len(qs))]
`;
  for (const l of loops) { src += `print("loop${l.i}", loop${l.i}(r, q, ${R(9)}), finger())\n`; if (chance(40)) src += pick([`r.n += 3`, `for m in M where m.id % 5 == 2 { m.n -= 2; m.on = not m.on }`, `add(${R(40)}, q)`, `r.g = q`, `print(total0())`]) + '\n'; }
  // loops of the main program, with changes that last around and inside of them
  for (let k = 1 + R(3); k > 0; k--) { const t = pick(trials), w = v('w'); src += pick([() => `for i in 0..5 { print(try${t.i}(r, q, i)); ${pick(['r.n += 1', 'add(i, q)', 'q.n += 1', 'r.note = i', ''])} }\n`, () => `print([try${t.i}(${w}, q, 2) for ${w} in M${large ? ` where ${w}.id % 31 == 3` : ''}])\n`, () => `print([try${t.i}(r, ${w}, 3) + total0() for ${w} in P])\n`])(); }
  src += `print(finger())\n${chance(70) ? pick(['delete r', 'delete m for m in M where m.n % 4 == 1', 'if len(P) > 2 { delete q }']) + '\n' : ''}}\ncommit\nprint("end", finger(), total0())\n`;
  return src;
}

// What random programs hardly ever show: rounds of a loop that really run at the same time, inside of a trial, and questions that change nothing. These run natively in any case
const FIXED = [
  `table M { n: int, a: int = 0 }
fn total() -> int = sum(m.n for m in M where m.n % 3 != 1)
fn ask(r: M, z: int) -> int = attempt { r.n += z; new M(z); par for m in M { m.a = total() % 7 + m.n }; reject sum(m.a for m in M) + total() }
for i in 0..9000 { new M(i % 17) }
print([ask(first(M)!, z) for z in 0..3])
`,
  `table M { n: int, a: int = 0 }
fn total() -> int = sum(m.n for m in M)
fn one(r: M, z: int) -> int = attempt { r.n += z; reject total() }
fn ask(r: M, z: int) -> int = attempt { r.n += z; let y = new M(100); y.n += z; var h = 0; par for m in M { h += one(m, z) * (m.n + 1) }; reject h + total() }
for i in 0..200 { new M(i % 17) }
print([ask(m, m.n) for m in M where m.n > 13])
`,
  `table M { n: int, a: int = 0 }
fn total() -> int = sum(m.n for m in M)
fn calm(z: int) -> int { var h = 0; for i in 0..3 { h = h * 3 + attempt { reject total() + i * z } }; return h }
fn ask(r: M, z: int) -> int = attempt { r.n += z; let y = new M(100); y.n += z; let h = calm(z); y.n += 1; r.n += 1; reject h * 5 + calm(2) }
for i in 0..25 { new M(i) }
print([ask(m, m.n) for m in M], calm(1))
for i in 0..3 { print(ask(first(M)!, i), calm(i)) }
`,
];
const crew = hire(4); crew.always = true; if (!await crew.up) { console.log('the workers for WebAssembly could not be started'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-s-')), why = new Map(); let bad = 0, refused = 0, ran = 0, sharing = 0, sums = 0, native = 0, races = 0, stops = 0;
const run = (rt, r, more = {}) => { let o = '', x; try { x = instantiate(rt, r.bytes, r.data, { write: t => (o += t), ...more }); x.main(); return `${o}leaks ${x.fini()}`; } catch (e) { if (e.line === undefined) throw e; return `${o}stopped in line ${e.line}: ${e.message}`; } };
for (let seed = from - FIXED.length; seed < from + n && bad < 5; seed++) {
  const fixed = seed < from, src = fixed ? FIXED[from - 1 - seed] : program(seed), opt = { leaks: true, tidy: seed & 2 ? 0 : undefined, long: seed & 1 ? 4 : undefined }, plain = compile(src, { ...opt, shared: false });
  if (!plain.ok) { refused++; const m = plain.errors[0].message.replace(/`[^`]*`/g, '`_`'); why.set(m, [(why.get(m)?.[0] ?? 0) + 1, formatError(src, plain.errors[0])]); continue; }
  const how = { ...opt, shared: !fixed && seed % 8 === 4 ? true : 'always' }, quick = compile(src, how), here = quick.prog.funcs.filter(f => /^sum\$\d+$/.test(f.name)).length, want = run(runtimes[0], plain); // now and then only where it saves time, as for everybody else
  const same = (got, what) => { if (got === want) return true; bad++; const f = path.join(os.tmpdir(), `shared-${seed}.rv`), a = got.split('\n'), b = want.split('\n'), i = Math.max(0, b.findIndex((x, i) => x !== a[i])); fs.writeFileSync(f, src); console.log(`seed ${seed}, ${what}: line ${i + 1} is\n  ${a[i]?.slice(0, 1500)}, and without sharing\n  ${b[i]?.slice(0, 300)}. ${f}`); return false; };
  if (!fixed) ran++; if (here && !fixed) sharing++; if (!fixed) sums += here; if (/leaks [^0]/.test(want)) same('', 'leaks without sharing'); if (/stopped in/.test(want)) stops++;
  if (!runtimes.every((rt, i) => same(run(rt, quick), i ? 'on the checking runtime' : 'in WebAssembly'))) continue;
  if (quick.trials?.length && !same(run(runtimes[0], quick, { split: (it, world) => split(() => crew, quick.trials, it, world, 2 + (seed % 3)) }), 'with workers in WebAssembly')) continue;
  if (!fixed && (!every || seed % every)) continue;
  const f = path.join(tmp, 's' + seed), out = want.replace(/(leaks|stopped) .*$/, ''); fs.writeFileSync(f + '.c', compile(src, { ...how, target: 'c', runtime: rtc }).c);
  for (const [what, flags, threads] of [['natively', [...gccOptions(false).map(o => (o === '-O3' ? '-O2' : o)), '-DRELVA_SPLIT_NOW=rt_cores()'], [1, 4]], ['under the detectors for memory', [...gccOptions(true), '-DRELVA_SPLIT_NOW=3'], [1]], ...(process.platform === 'linux' && (fixed ? src.length < 500 && !src.includes('9000') : seed % (every * 3) === 0) ? [['under the detector for data races', [...gccOptions(false).filter(o => o !== '-fopenmp').map(o => (o === '-O3' ? '-O1' : o)), '-g', '-fsanitize=thread', '-DRELVA_SPLIT_NOW=3'], [1]]] : [])]) {
    const g = spawnSync('gcc', [...flags, '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }); if (g.status) { console.log(seed, g.stderr.slice(0, 900)); bad++; break; }
    for (const t of threads) { const env = { ...process.env, OMP_NUM_THREADS: String(t) }; let x = spawnSync(f, [], { encoding: 'utf8', maxBuffer: 1e9, env }); if (/unexpected memory mapping/.test(x.stderr)) x = spawnSync('setarch', ['-R', f], { encoding: 'utf8', maxBuffer: 1e9, env }); const err = /stopped at/.test(x.stderr) && stops ? '' : x.stderr; same(x.stdout + err + want.slice(out.length), `${what}, ${t} threads`); if (what.startsWith('under')) races++; }
  }
  native++; for (const e of ['', '.c', '.exe']) fs.rmSync(f + e, { force: true, maxRetries: 9 });
}
for (const w of crew.all) w.terminate(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
if (process.env.WHY) for (const [m, [k, x]] of [...why].sort((a, b) => b[1][0] - a[1][0])) console.log(k, m, '\n' + x);
console.log(`${ran} random programs ran, ${bad ? `and at least ${bad} give another answer if trials share sums` : 'with the same answers whether trials share sums or not'}. ${sharing} of them share ${sums} sums. ${stops} stopped with an error, ${native} also ran natively, with ${races} runs under detectors, and ${refused} were refused`);
process.exitCode = bad || !ran ? 1 : 0;
