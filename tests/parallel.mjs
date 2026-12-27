// Random `par for` loops.   node tests/parallel.mjs [first seed] [how many loops]
// Many of them are refused, which is fine. Each one that compiles has to give the same answer on 1, 2, 3 and 4 threads as in WebAssembly, where the rows take turns. Loops with trials also have workers there, and on Linux a detector for data races watches them once.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate } from '../src/host.js'; import { hire, split } from '../src/crew.js'; import { dice } from './random/common.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), rt = new WebAssembly.Module(fs.readFileSync(path.join(here, '../runtime/rt.wasm'))), rtc = path.join(here, '../runtime/rt.c'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-p-'));
const from = +(process.argv[2] || 1), n = +(process.argv[3] || 600), ROWS = 20000, BATCH = 24;
// Every third loop also tries things in an `attempt`, or builds text and lists. Its workers have worlds of their own, and start with the first row.
// A world with links in every direction, functions that read, change, delete and ask, and a fingerprint of everything that depends on the order of the rows
const WORLD = `table K { v: int, w: float, z: int = 0 }
table P { no: int, a: int, b: int, c: i32, f: float, g: f32, on: bool, up: P?, k: K, m: int = 0, js: back J.p }
table J { p: P, n: int }
struct S { a: int, b: int, f: float }
fn bump(p: P, n: int) { p.a += n }
fn bump_up(p: P, n: int) { if let q = p.up { q.b += n } }
fn add(mut x: int, n: int) { x += n }
fn addf(mut x: float, n: float) { x += n }
fn peek(p: P) -> int = p.a * 2 + int(p.on)
fn peek_up(p: P) -> int { if let q = p.up { return q.a }; return -1 }
fn asks(p: P) -> bool = doomed(p.up)
fn drop_it(p: P) { delete p }
fn mix(a: int, b: int) -> int = (a * 31 + b) % 1000003
fn ahead(p: P, n: int) -> int = attempt {
  new J(p, n); p.a += n; print("trying", n)
  if let q = p.up { q.m -= n; for j in [j for j in q.js] { if j.n % 2 == 0 { j.p = p } else { delete j } }; if n % 5 == 0 { delete q } }
  let went = if n % 3 == 0 { cascade() } else { 0 }
  reject sum(j.n * j.p.no for j in p.js where not doomed(j)) % 1000 + (p.up?.no ?? 9) + went * 7
}
fn ahead2(p: P) -> float = attempt { bump_up(p, 7); if p.no % 3 == 0 { p.up = none }; let s = ["{j.n}" for j in p.js].join("-"); reject float(ahead(p, len(s))) * 0.3 }
fn begin(more: bool) -> int {
  clear P; clear K; clear J; commit
  let ks = [new K(i * 3 % 11, float(i) * 0.37) for i in 0..37]
  var ps = [new P(i, i * 7 % 101, i % 13, i32(i % 17), float(i % 97) * 0.1, f32(i % 31) * 0.3, i % 3 == 0, none, ks[i % 37]) for i in 0..${ROWS}]
  for p in P { if p.no % 5 > 0 { p.up = ps[p.no * 7919 % ${ROWS}] } }
  if more { for i in 0..${ROWS} { new J(ps[i * 17 % ${ROWS}], i % 10) } }
  for p in P where p.no % 11 == 4 { delete p }
  return ps.len
}
fn finger(s: S) {
  var h = 7; var fs = 0.0
  for p in P { h = mix(h, p.a); h = mix(h, p.b); h = mix(h, int(p.c)); h = mix(h, p.m + int(p.on)); h = mix(h, int(doomed(p))); fs = fs * 0.999 + p.f + float(p.g) }
  for k in K { h = mix(h, k.z) }
  for p in P { for j in p.js { h = mix(h, j.n + p.no) } }
  print(h, fs, s.a, s.b, s.f, len(P))
}
`;
function loop(seed) {
  const { R, pick, chance } = dice(seed, 2971215073), ints = ['p.a', 'p.b', 'p.no', 'p.m', 'p.k.v', 's0'], floats = ['p.f', 'p.k.w', 'float(p.g)'], tries = seed % 3 === 0; let id = 0;
  const int = d => { const k = R(d > 2 ? 9 : 24); return k < 9 ? pick([...ints, ...ints, String(R(9))]) : k < 14 ? `(${int(d + 1)} ${pick(['+', '-', '*'])} ${int(d + 1)}) % ${7 + R(90)}` : k === 14 ? 'int(p.c)' : k === 15 ? `peek(p)` : k === 16 ? 'peek_up(p)' : k === 17 ? '(p.up?.a ?? 3)' : k === 18 ? '(p.up?.no ?? 5)' : k === 19 ? `mix(${int(d + 1)}, ${int(d + 1)})` : k === 20 ? 'sum(q.v for q in K)' : k === 21 ? `count(q for q in K where q.v > ${R(9)})` : k === 22 ? '(p.up?.up?.b ?? 1)' : 't'; };
  const float = d => { const k = R(d > 2 ? 4 : 10); return k < 4 ? pick(floats) : k < 7 ? `(${float(d + 1)} ${pick(['+', '-', '*'])} ${float(d + 1)}) * 0.5` : k === 7 ? `float(${int(d + 1)})` : k === 8 ? '(p.up?.f ?? 0.5)' : `sqrt(abs(${float(d + 1)}))`; };
  const cond = d => { const k = R(14); return k < 6 ? `${int(d + 1)} % ${2 + R(4)} == ${R(2)}` : k === 6 ? 'p.on' : k === 7 ? `${float(d + 1)} > ${R(5)}.5` : k === 8 ? 'doomed(p)' : k === 9 ? 'doomed(p.up)' : k === 10 ? 'asks(p)' : k === 11 ? `(${cond(d + 1)} ${pick(['and', 'or'])} ${cond(d + 1)})` : k === 12 ? 'p.up == none' : `any(q.v == ${int(d + 1)} for q in K)`; };
  const trial = d => { const k = R(8); return k < 2 ? `p.m = ahead(p, ${int(0)} % 10)` : k === 2 ? `total += ahead(p, p.no % 4)` : k === 3 ? `${pick(['sum += ', 'p.f = '])}ahead2(p)` : k === 4 ? `p.m = len("{p.a}:{${int(0)}}")` : k === 5 ? `attempt { ${body(d + 1)}; if ${cond(0)} { reject } }${chance(40) ? ` else { ${body(d + 1)} }` : ''}` : `${pick(['p.m = ', 'total += ', 'p.b = '])}attempt { ${pick(['delete p', 'if let q = p.up { q.m += 3 }', 'new J(p, 3)', 'delete p; p.m += cascade()', 'bump_up(p, 2)'])}; ${body(d + 1)}; reject ${int(0)} }`; };
  const stmt = d => {
    if (tries && d < 3 && chance(25)) return trial(d);
    const k = R(d > 2 ? 26 : 40); if (k < 9) return `${pick(['p.a', 'p.b', 'p.m', 'p.m', 'p.m'])} ${pick(['=', '+=', '='])} ${int(0)}`; if (k < 12) return `p.f ${pick(['=', '+='])} ${float(0)}`; if (k === 12) return `p.c = i32(${int(0)} % 100)`; if (k === 13) return `p.g = f32(${float(0)})`; if (k === 14) return 'p.on = not p.on';
    if (k < 18) return `${pick(['total', 'total', 'other'])} += ${int(0)}`; if (k < 20) return `sum += ${float(0)}`; if (k === 20) return pick(['bump(p, 3)', `bump(p, ${int(0)})`, 'bump_up(p, 1)', 'add(mut p.m, 2)', 'add(mut p.b, p.a)', 'add(mut total, 1)', 'addf(mut p.f, 0.5)', 'addf(mut sum, 0.5)']);
    if (k === 21) return pick(['total = total + 1', 'last = p.no', 'if let q = p.up { q.a += 1 }', 'p.k.z += 1', 'p.k.z = p.no', 'total -= 1']); if (k === 22) return 'delete p'; if (k === 23) return 'drop_it(p)'; if (k === 24) return 'if let q = p.up { p.m += q.no }'; if (k === 25) return `${pick(['x', 'y'])} ${pick(['=', '+='])} ${int(0)}`;
    if (k < 31) return `if ${cond(0)} { ${body(d + 1)} }${chance(40) ? ` else { ${body(d + 1)} }` : ''}`; if (k === 31) return `if ${cond(0)} { continue }`; if (k < 35) { const i = `i${id++}`; ints.push(i); const b = body(d + 1); ints.pop(); return `for ${i} in 0..${1 + R(4)} { ${chance(30) ? `if ${i} == 2 { break }; ` : ''}${b} }`; }
    if (k === 35) return `for q in K where q.v == ${int(0)} { ${pick(['p.m += q.v', 'x += 1', 'total += q.v'])} }`; if (k === 36) return `var w${id} = ${int(0)}; w${id} += p.no % 3; p.m = w${id++}`; if (k === 37) return `u = ${float(0)}`; if (k === 38) return `p.m = count(q for q in P where q.a == ${R(50)} and q.no < 50)`; return `p.b = max(${int(0)}, ${int(0)})`;
  };
  const body = d => Array.from({ length: 1 + R(d ? 2 : 4) }, () => stmt(d)).join('; '), asks = [chance(35) && (chance(20) ? pick(['total % 7 < 5', 'other > 0', 'sum < 1000.0', 'last < 900']) : cond(0)), chance(25) && 'let above = p.up'].filter(Boolean), where = asks.length ? ` where ${asks.join(' and ')}` : ''; if (where.includes('let')) ints.push('above.no', 'above.a'); const x = int(2); ints.push('x', 'y'); floats.push('u'); const b = body(0);
  return `fn work${seed}() {\n  let rows = begin(${tries})\n  let s0 = rows % 7\n  let t = ${R(9)}\n  var total = 0; var other = 5; var last = 0; var sum = 0.25\n  par for p in P${where} { var x = ${x}; var y = p.a; var u = p.f; ${b} }\n  finger(S(total + last, other, sum))\n}\n`;
}
const good = [], trials = []; let refused = 0; const why = new Map();
for (let seed = from; seed < from + n; seed++) {
  const src = loop(seed), r = compile(`${WORLD}${src}work${seed}()\n`); if (r.ok) (seed % 3 ? good : trials).push([seed, src]);
  else { const m = r.errors[0].message; if (!/can't run in parallel|workers can't|can't be used in a `par for`|can't leave an `attempt`/.test(m)) { console.log(`seed ${seed}: an odd refusal\n${formatError(WORLD + src, r.errors[0])}`); process.exit(1); } refused++; const k = m.replace(/`[^`]*`/g, '`_`'); why.set(k, (why.get(k) || 0) + 1); }
}
const crew = hire(4); crew.always = true; if (!await crew.up) { console.log('the workers for WebAssembly could not be started'); process.exit(1); }
let bad = 0, races = 0; const batches = [good, trials].flatMap(g => Array.from({ length: Math.ceil(g.length / BATCH) }, (_, i) => g.slice(i * BATCH, (i + 1) * BATCH)));
for (let i = 0; i < batches.length && bad < 5; i++) {
  const part = batches[i], src = WORLD + part.map(p => p[1]).join('') + part.map(p => `work${p[0]}()`).join('\n') + '\n', r = compile(src); let want = ''; instantiate(rt, r.bytes, r.data, { write: s => { want += s; } }).main(); want = want.trimEnd().split('\n');
  const same = (got, how) => { got = got.trimEnd().split('\n'); part.forEach(([seed, s], k) => { if (got[k] !== want[k] && bad < 5) { bad++; console.log(`seed ${seed}, ${how}: ${got[k]}\n  one row at a time: ${want[k]}\n${s}`); } }); };
  if (r.trials) for (const most of [2, 3, 4, 4]) { let got = ''; instantiate(rt, r.bytes, r.data, { write: s => { got += s; }, split: (it, world) => split(() => crew, r.trials, it, world, most) }).main(); same(got, `${most} workers in WebAssembly`); }
  const f = path.join(tmp, 'p' + i); const c = compile(src, { target: 'c', runtime: rtc }).c, often = re => c.split(re).length; fs.writeFileSync(f + '.c', c);
  if (often(/#pragma omp ordered/) !== often(/#pragma omp parallel for .*\) ordered/)) { bad++; console.log(`${part.length} programs from seed ${part[0][0]}: an \`omp ordered\` outside a loop that has an order`); break; } // each such loop has one
  const g = spawnSync('gcc', [...gccOptions(false).map(o => o === '-O3' ? '-O1' : o), '-DRELVA_SPLIT_NOW=rt_cores()', '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }); if (g.status) { console.log(g.stderr.slice(0, 800)); process.exit(1); }
  for (const threads of [1, 2, 3, 4, 2, 4]) { same(spawnSync(f, [], { encoding: 'utf8', env: { ...process.env, OMP_NUM_THREADS: String(threads) } }).stdout, `${threads} threads`); if (bad) break; }
  if (r.trials && process.platform === 'linux' && !bad) { // with fewer rows, because the detector is slow
    const few = src.replaceAll(String(ROWS), '600'), r = compile(few); let want = ''; instantiate(rt, r.bytes, r.data, { write: s => { want += s; } }).main(); fs.writeFileSync(f + '.c', compile(few, { target: 'c', runtime: rtc }).c);
    const g = spawnSync('gcc', [...gccOptions(false).filter(o => o !== '-fopenmp').map(o => o === '-O3' ? '-O1' : o), '-g', '-fsanitize=thread', '-DRELVA_SPLIT_NOW=3', '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }), go = (...a) => spawnSync(a[0], a.slice(1), { encoding: 'utf8' });
    if (/cannot find.*tsan/.test(g.stderr)) console.log('no libtsan here, so nobody looks for data races'); else if (g.status) { bad++; console.log(g.stderr.slice(0, 800)); }
    else { let x = go(f); if (/unexpected memory mapping/.test(x.stderr)) x = go('setarch', '-R', f); if (x.stdout !== want || x.stderr) { bad++; console.log(`${part.length} programs from seed ${part[0][0]}, under the detector: ${x.stderr.slice(0, 3000) || 'another answer'}`); } else races += part.length; }
  }
  fs.rmSync(f, { force: true }); fs.rmSync(f + '.c'); // on Windows, gcc calls it p0.exe
}
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 }); if (process.argv[4]) console.log([...why].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${c} ${k}`).join('\n'));
console.log(`${good.length + trials.length} of ${n} random parallel loops were accepted, ${trials.length} of them with trials, ${bad ? `and at least ${bad} of them depend on the threads` : 'and all of them give the same answer on 1, 2, 3 and 4 threads and in WebAssembly'}${races ? `. No data races in ${races} of them` : ''}`); process.exit(bad ? 1 : 0);
