// Costs have to follow what a program changes, not how large its tables are. Each limit is many times what the work takes, and far below what it took before 0.03.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { instantiate } from '../src/host.js'; import { gccOptions } from '../src/emit_c.js';
const here = path.dirname(fileURLToPath(import.meta.url)), rt = new WebAssembly.Module(fs.readFileSync(path.join(here, '../runtime/rt.wasm'))); let bad = 0, n = 0;
// 1,600 back lists of n rows, with the first row and the one in the middle of each 16th. How long does the same take with either?
const linedUp = n => `table T { js: back J.t }
table J { t: T?, n: int }
for i in 0..1600 { new T() }
for k in 0..${n} { for t in T { new J(t, k) } }
let all = [j for j in J]
let ends = [all[i * 16] for i in 0..100]; let middles = [all[${n / 2} * 1600 + i * 16] for i in 0..100]`, ENDS_TO_MIDDLES = `
fn least(js: [J]) -> float { var x = 1e9; for r in 0..30 { let t = clock(); for i in 0..300 { out(js) }; x = min(x, clock() - t) }; return x }
print(least(ends) / least(middles) * 100.0)`;
// each program prints the milliseconds that count
const CASES = [
  ['delete a chain of 40,000 rows in the worst order', 60, 0, `
table Root { n: int }
enum Up { Top(r: Root), Under(n: Node) }
table Node { up: Up }
let root = new Root(0)
for i in 0..40_000 { new Node(Top(root)) }
let all = [n for n in Node]
for i in 0..39_999 { all[i].up = Under(all[i + 1]) }
delete root
let t = clock()
commit
print((clock() - t) * 1000.0)
assert(len(Node) == 0)`],
  ['a constant list of 10,000 numbers, looked at 20,000 times', 10, 0, `
const nums = [${Array.from({ length: 10000 }, (_, i) => (i * 7) % 101).join(', ')}]
fn at(i: int) -> int = nums[i % nums.len]
let t = clock()
var s = 0
for i in 0..20_000 { s += at(i) }
print((clock() - t) * 1000.0)
assert(s == 999_900)`],
  ['10,000 payments between a million accounts', 150, 0, `
table Account { id: int key, cents: int, name: text = "someone" }
table Payment { from_acct: Account, to_acct: Account, cents: int }
for i in 0..1_000_000 { new Account(i, 100) }
let a = Account[5]!
attempt { a.cents += 0 }
let t = clock()
for i in 0..10_000 { attempt { let x = Account[i * 97]!; let y = Account[999_999 - i]!; x.cents -= 5; y.cents += 5; new Payment(x, y, 5); if i % 3 == 0 { reject } } }
print((clock() - t) * 1000.0)
assert(sum(a.cents for a in Account) == 100_000_000 and len(Payment) == 6666)`],
  ['finding rows by numbers that go up by one, next to numbers in no order', 50, 0, `
table Up { id: int key, n: int }
table Mixed { id: int key, n: int }
for i in 0..500_000 { new Up(i + 1, i % 10); new Mixed(i * 7919 % 1_000_003, i % 10) }
fn up(m: int) -> int { var k = 1; var s = 0; for i in 0..m { k = (k * 1103515245 + 12345) % 2147483648; s += Up[k / 64 % 500_000 + 1]!.n }; return s }
fn mixed(m: int) -> int { var k = 1; var s = 0; for i in 0..m { k = (k * 1103515245 + 12345) % 2147483648; s += Mixed[k / 64 % 500_000 * 7919 % 1_000_003]!.n }; return s }
var a = 1e9
var b = 1e9
for r in 0..7 { var t = clock(); let x = up(200_000); a = min(a, clock() - t); t = clock(); let y = mixed(200_000); b = min(b, clock() - t); assert(x == y) }
print(a / b * 100.0)`, '%'],
  ['the same after the second row was deleted, so that every row behind it moved by one', 50, 0, `
table Up { id: int key, n: int }
table Mixed { id: int key, n: int }
for i in 0..500_000 { new Up(i, i % 10); new Mixed(i * 7919 % 1_000_003, i % 10) }
delete Up[1]!
delete Mixed[7919]!
commit
fn up(m: int) -> int { var k = 1; var s = 0; for i in 0..m { k = (k * 1103515245 + 12345) % 2147483648; s += Up[k / 64 % 499_998 + 2]!.n }; return s }
fn mixed(m: int) -> int { var k = 1; var s = 0; for i in 0..m { k = (k * 1103515245 + 12345) % 2147483648; s += Mixed[(k / 64 % 499_998 + 2) * 7919 % 1_000_003]!.n }; return s }
var a = 1e9
var b = 1e9
for r in 0..7 { var t = clock(); let x = up(200_000); a = min(a, clock() - t); t = clock(); let y = mixed(200_000); b = min(b, clock() - t); assert(x == y) }
print(a / b * 100.0)`, '%'],
  ['a step of a whole table that is taken back, next to the same step without `attempt`', 370, 0, `
table Unit { x: float, y: float, vx: float, vy: float, hp: int }
fn step() { for u in Unit { u.x += u.vx * 0.01; u.y += u.vy * 0.01; u.hp -= 1 } }
fn plain(m: int) { for i in 0..m { step() } }
fn ahead(m: int) { for i in 0..m { attempt { step(); reject } } }
for i in 0..1000 { new Unit(float(i), 1.0, 2.0, 3.0, 100) }
var a = 1e9
var b = 1e9
for r in 0..15 { var t = clock(); plain(1000); a = min(a, clock() - t); t = clock(); ahead(1000); b = min(b, clock() - t) }
print(b / a * 100.0)`, '%'],
  ['2,000 rejected rows in a table of a million keys', 60, 0, `
table Word { spelling: int key, n: int }
for i in 0..1_000_000 { new Word(i, i) }
let t = clock()
for i in 0..2_000 { attempt { new Word(2_000_000 + i, 0); reject } }
print((clock() - t) * 1000.0)
assert(len(Word) == 1_000_000 and Word[2_000_005] == none and Word[999_999]!.n == 999_999)`],
  ['a list that grows by one in each of 100,000 attempts', 250, 0, `
var log: [int] = []
let t = clock()
for i in 0..100_000 { attempt { log.push(i); if i % 2 == 0 { reject } } }
print((clock() - t) * 1000.0)
assert(log.len == 50_000)`],
  ['200 commits with nothing left to do, after deletions that were rejected', 40, 0, `
table Row { n: int }
for i in 0..1_000_000 { new Row(i) }
let all = [r for r in Row]
let t = clock()
for i in 0..200 { attempt { delete all[i]; reject }; commit }
print((clock() - t) * 1000.0)
assert(len(Row) == 1_000_000 and all[5].n == 5)`],
  ['20 MB of output after an attempt, without piling up memory', 3000, 2, `
attempt { print("one") }
let t = clock()
let long = "0123456789".repeat(100)
for i in 0..20_000 { print(long) }
print()
print((clock() - t) * 1000.0)`],
  ['300,000 attempts inside one attempt, without piling up memory', 1500, 8, `
table Row { n: int, t: text, xs: [int] }
for i in 0..100 { new Row(0, "a", [1, 2, 3]) }
let rows = [r for r in Row]
let t = clock()
attempt { for i in 0..300_000 { attempt { let r = rows[i % 100]; r.n += 1; r.t = "b"; r.xs[0] = i; if i % 7 < 3 { reject } } }; reject }
print((clock() - t) * 1000.0)
assert(all(r.n == 0 and r.t == "a" and r.xs == [1, 2, 3] for r in Row))`],
  ['300,000 answers out of rejected attempts, without piling up memory', 1500, 8, `
table Row { n: int, t: text, xs: [int] }
for i in 0..100 { new Row(0, "a", [1, 2, 3]) }
let rows = [r for r in Row]
fn look(r: Row, i: int) -> [int] = attempt { r.n += 1; r.t += "b"; r.xs.push(i); if i % 7 < 3 { reject [] }; reject r.xs }
var most = 0
let t = clock()
for i in 0..300_000 { most += look(rows[i % 100], i).len }
print((clock() - t) * 1000.0)
assert(most == 685_712 and all(r.n == 0 and r.t == "a" and r.xs == [1, 2, 3] for r in Row))`],
  ['700,000 rows leave a back list of 100,000: from anywhere, as a try, and always the first one', 1000, 0, `
table T { no: int key, js: back J.t }
table J { t: T, n: int }
fn roll(mut s: int, n: int) -> int { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n }
for i in 0..2 { new T(i) }
for i in 0..100_000 { new J(T[0]!, i) }
let all = [j for j in J]
let a = T[0]!
let b = T[1]!
fn ask(j: J, to: T) -> int = attempt { j.t = to; reject len(to.js) }
var s = 3
var c = 0
let t = clock()
for i in 0..200_000 { let j = all[roll(mut s, 100_000)]; j.t = if j.t == a { b } else { a } }
for i in 0..200_000 { let j = all[roll(mut s, 100_000)]; let to = if j.t == a { b } else { a }; c += ask(j, to) - len(to.js) }
for i in 0..300_000 { if let j = first(a.js) { j.t = b } else { for j in [j for j in b.js] { j.t = a } } }
print((clock() - t) * 1000.0)
assert(c == 200_000 and len(a.js) + len(b.js) == 100_000 and sum(j.n for t in T for j in t.js) == 4_999_950_000)`],
  ['300,000 changes to back lists, in attempts of their own and then inside one more, without piling up memory', 1500, 4, `
table T { no: int key, js: back J.t }
table J { t: T, n: int }
fn roll(mut s: int, n: int) -> int { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n }
for i in 0..100 { new T(i) }
for i in 0..5000 { new J(T[i % 100]!, i) }
let all = [j for j in J]
fn go(all: [J], m: int) { var s = 3; for i in 0..m { let j = all[roll(mut s, 5000)]; let to = T[roll(mut s, 100)]!; attempt { j.t = to; if i % 3 == 0 { reject } } } }
let t = clock()
go(all, 300_000)
let was = [[j.n for j in t.js] for t in T]
attempt { go(all, 300_000); reject }
print((clock() - t) * 1000.0)
assert(was == [[j.n for j in t.js] for t in T] and sum(j.n for t in T for j in t.js) == 12_497_500)`],
  ['2,000 previews of a deletion among 300,000 rows with back lists', 200, 0, `
table Team { no: int, jobs: back Job.team }
table Job { team: Team, before: Job?, next: back Job.before }
for i in 0..100_000 { new Team(i) }
for t in Team { let a = new Job(t, none); new Job(t, a) }
let teams = [t for t in Team where t.no % 50 == 7]
fn ask(t: Team) -> int = attempt { delete t; let n = cascade(); reject n + sum(d.emptied for d in doomed()) }
var c = 0
let t = clock()
for x in teams { c += ask(x) }
print((clock() - t) * 1000.0)
assert(len(teams) == 2000 and c == 4000)`],
  ['2,000 tries that take away one of two teams, with one of 300,000 members', 20, 0, `
table Team { no: int, members: back P.team }
table P { no: int, team: Team? }
let red = new Team(0)
let blue = new Team(1)
let ada = new P(0, red)
for i in 1..300_000 { new P(i, blue) }
var s = 0
s += attempt { delete red; commit; reject ada!.team?.no ?? 7 }
let t = clock()
for k in 0..2000 { s += attempt { delete red; let n = sum(d.emptied for d in doomed()); commit; reject n * 10 + (ada!.team?.no ?? 7) } }
print((clock() - t) * 1000.0)
assert(s == 34_007 and ada.team == red)`],
  ['2,000 times the question what goes with the last of 300,000 teams', 20, 0, `
table Team { no: int key, members: back P.team }
table P { no: int, team: Team? }
for i in 0..300_000 { new P(i, new Team(i)) }
let last = Team[299_999]!
var s = 0
s += attempt { delete last; reject 0 }
let t = clock()
for k in 0..2000 { s += attempt { delete last; reject sum(d.emptied for d in doomed()) } }
print((clock() - t) * 1000.0)
assert(s == 2000)`],
  ['a commit of one row in a table of a million with a key', 100, 0, `
table A { no: int key, x: int }
for i in 0..1_000_000 { new A(i * 7 + i % 3, i) }
var best = 1e9
var s = 0
for k in 0..9 { let i = k * 9000 + 5; delete A[i * 7 + i % 3]!; let t = clock(); commit; best = min(best, clock() - t) }
print(best * 1000.0)
for a in A { if A[a.no] == a { s += 1 } }
assert(s == len(A) and len(A) == 999_991 and A[5 * 7 + 2] == none)`],
  ['200 rows move 100,000 times between 300,000 rows with a back list each', 100, 0, `
table Place { no: int, units: back Unit.at }
table Unit { at: Place }
fn roll(mut s: int, n: int) -> int { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 4) % n }
for i in 0..300_000 { new Place(i) }
let places = [p for p in Place]
for i in 0..200 { new Unit(places[i]) }
let units = [u for u in Unit]
fn go(units: [Unit], places: [Place], m: int) { var s = 3; for i in 0..m { units[roll(mut s, 200)].at = places[roll(mut s, 300_000)] } }
let t = clock()
go(units, places, 100_000)
print((clock() - t) * 1000.0)
assert(sum(len(p.units) for p in Place) == 200 and all(u.at.no >= 0 and first(u.at.units) != none for u in Unit))`],
  ['3 million changes to back lists in one attempt, also with others inside it, without piling up memory', 2500, 4, `
table T { no: int key, js: back J.t }
table J { t: T, n: int }
fn roll(mut s: int, n: int) -> int { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n }
for i in 0..20 { new T(i) }
for i in 0..3000 { new J(T[i % 20]!, i) }
let all = [j for j in J]
fn go(all: [J], m: int, start: int) { var s = start; for i in 0..m { all[roll(mut s, 3000)].t = T[roll(mut s, 20)]! } }
fn lists() -> [[int]] = [[j.n for j in t.js] for t in T]
let t = clock()
let was = lists()
attempt { go(all, 1_500_000, 3); reject }
assert(was == lists())
attempt {
  go(all, 500_000, 4); let one = lists()
  attempt { go(all, 500_000, 5); reject }
  assert(one == lists())
  attempt { go(all, 500_000, 6) }
  assert(one != lists())
  reject
}
print((clock() - t) * 1000.0)
assert(was == lists() and sum(j.n for t in T for j in t.js) == 4_498_500)`],
  // Node and browsers only swap in fast code when a function is called again, and the main program is called once
  ['a busy loop in the main program, next to the same loop in a function that is called often', 200, 0, `
table P { x: float, v: float }
fn step() { for p in P { p.x += p.v * 0.01 } }
for i in 0..20_000 { new P(float(i), 0.5) }
for i in 0..3000 { step() }
let t0 = clock()
for i in 0..3000 { step() }
let t1 = clock()
for i in 0..3000 { for p in P { p.x += p.v * 0.01 } }
print((clock() - t1) / (t1 - t0) * 100.0)`, '%'],
  ['a loop over more numbers than an `int` can count, next to a shorter one', 125, 0, `
var h = 1; var g = 1
let t0 = clock()
for i in 0..5_000_000_000_000_000_000 { h = h * 31 + (i & 7) * h + 1; if i == 200_000_000 { break } }
let t1 = clock()
for i in -5_000_000_000_000_000_000..5_000_000_000_000_000_000 { g = g * 31 + (i & 7) * g + 1; if i == -4_999_999_999_800_000_000 { break } }
print((clock() - t1) / (t1 - t0) * 100.0)
assert(g == h)`, '%'],
  ['a rule that asks a whole table, with and without a `back` list to follow, in % of the time', 5, 0, `
table User { n: int, groups: back Member.user }
table Group { n: int }
table Member { user: User, of: Group }
table Guest { user: User, of: Group }
fn member(u: User, g: Group) -> bool = any(m.user == u and m.of == g for m in Member)
fn guest(u: User, g: Group) -> bool = any(m.user == u and m.of == g for m in Guest)
let us = [new User(i) for i in 0..2_000]; let gs = [new Group(i) for i in 0..100]
for i in 0..6_000 { let u = us[i * 7 % 2_000]; let g = gs[i * 31 % 100]; new Member(u, g); new Guest(u, g) }
fn members(us: [User], gs: [Group]) -> int = sum(if member(us[i * 13 % 2_000], gs[i % 100]) { 1 } else { 0 } for i in 0..2_000)
fn guests(us: [User], gs: [Group]) -> int = sum(if guest(us[i * 13 % 2_000], gs[i % 100]) { 1 } else { 0 } for i in 0..2_000)
var a = 1e9; var b = 1e9
for r in 0..5 { var t = clock(); let x = members(us, gs); a = min(a, clock() - t); t = clock(); let y = guests(us, gs); b = min(b, clock() - t); assert(x == y) }
print(a / b * 100.0)`, '%'],
  ['a trial with a `commit` that deletes the last of 500,000 rows, next to one with the first', 300, 0, `
table Team { n: int, jobs: back Job.team }
table Job { n: int, team: Team, notes: back Note.on }
table Note { on: Job? }
for i in 0..500_000 { new Team(i) }
let a = first(t for t in Team)!; let b = first(t for t in Team where t.n == 499_999)!
for i in 0..100_000 { let j = new Job(i, if i == 0 { a } else if i == 99_999 { b } else { first(Team)! }); if i % 9 == 0 { new Note(j) } }
new Job(-1, a)
fn left(t: Team) -> int = attempt { delete t; commit; reject len(Team) + len(Job) }
fn many(t: Team, n: int) -> int { var s = 0; for i in 0..n { s += left(t) }; return s }
let c = first(t for t in Team where t.n == 1)!
var x = 1e9; var y = 1e9; many(c, 2_000)
for r in 0..5 { var t = clock(); many(c, 3_000); x = min(x, clock() - t); t = clock(); many(b, 3_000); y = min(y, clock() - t) }
print(y / x * 100.0)`, '%'],
  ['a try that takes the first of 50 rows out of 100 back lists, next to one that takes the 26th', 70, 0, `
${linedUp(50)}
fn out(js: [J]) -> int = attempt { for j in js { j.t = none }; reject 1 }
${ENDS_TO_MIDDLES}`, '%'],
  ['a try that takes a row out of 100 back lists of 56 and puts it back: the first one, next to the 29th', 200, 0, `
${linedUp(56)}
fn out(js: [J]) -> int = attempt { for j in js { if let t = j.t { j.t = none; j.t = t } }; reject 1 }
${ENDS_TO_MIDDLES}`, '%'],
];
for (const [name, limit, mb, src, unit = 'ms'] of CASES) {
  let best = Infinity, mem = 0; for (let k = 0; k < 3 && best > limit; k++) {
    const r = compile(src + `\nlet round = ${k}`); if (!r.ok) { console.log(r.errors.map(e => formatError(src, e)).join('\n')); process.exit(1); } // never the same program twice: Node would remember its fast code
    let out = ''; const p = instantiate(rt, r.bytes, r.data, { write: s => { out += s; } }); p.main(); best = Math.min(best, parseFloat(out.trimEnd().split('\n').pop())); mem = p.memory() / 2 ** 20; }
  const ok = best <= limit && (!mb || mem <= mb); n++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${best.toFixed(1)} ${unit}, at most ${limit}${mb ? `; ${mem.toFixed(0)} MB, at most ${mb}` : ''}`);
}
// The compiler has to keep up with long programs as well. A few of them are there only because each once took ten times as long or more.
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n'), LONG = [
  ['8,000 functions', 5000, many(8000, i => `fn go${i}(a: int) -> int { let b = a + ${i}\n return b * 2 }`) + '\nvar s = 0\n' + many(8000, i => `s += go${i}(s % 7)`) + '\nprint(s)'],
  ['14,000 structs', 2000, many(14000, i => `struct S${i} { a: int, b: int }`) + '\nprint(S1(1, 2))'],
  ['a choice of 12,000 variants', 600, `enum E { ${many(12000, i => `V${i},`)} }\nfn f(e: E) -> bool = e == V7\nprint(f(V1))`],
];
for (const [name, limit, src] of LONG) {
  let best = Infinity; for (let k = 0; k < 3 && best > limit; k++) { const t = performance.now(), r = compile(src); if (!r.ok) { console.log(formatError(src, r.errors[0])); process.exit(1); } best = Math.min(best, performance.now() - t); }
  n++; if (best > limit) bad++; console.log(`${best <= limit ? 'ok  ' : 'FAIL'} compiling ${name}: ${best.toFixed(0)} ms, at most ${limit}`);
}
// A list as long as this one didn't even start in WebAssembly, because each of its values was a step of the program
for (const [what, item] of [['numbers', i => i], ['bytes', i => `byte(${i})`]]) { let out = ''; const src = `let xs = [${Array.from({ length: 100_000 }, (_, i) => item(i % 101)).join(', ')}]\nprint(xs.len, sum(int(x) for x in xs))`, r = compile(src); instantiate(rt, r.bytes, r.data, { write: s => { out += s; } }).main(); const ok = out === '100000 4999545\n'; n++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} a list of 100,000 ${what} in the program${ok ? '' : `: ${out}`}`); }
// Natively, no two of 24 columns may begin at the same place within a page, or within 256 MB. Processors sort their fast memory by those parts of an address, and a loop over such columns was eleven times slower on one from AMD.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-cost-')), names = Array.from({ length: 24 }, (_, i) => `a${i}`), c = compile(`table T { ${names.map(a => `${a}: int`).join(', ')} }\nnew T(${names.map(() => 1).join(', ')})\nfor t in T { ${names.map(a => `t.${a} += 1`).join('; ')} }\nprint(sum(${names.map(a => `t.${a}`).join(' + ')} for t in T))`, { target: 'c', runtime: path.join(here, '../runtime/rt.c') }).c;
fs.writeFileSync(path.join(dir, 'columns.c'), `#define main program\n${c}\n#undef main\nint main(int n, char **a) { program(n, a); ${names.map(a => `printf("%zu\\n", (size_t)T$${a});`).join(' ')} return 0; }`);
const g = spawnSync('gcc', [...gccOptions(false), '-o', path.join(dir, 'columns'), path.join(dir, 'columns.c'), '-lm'], { encoding: 'utf8' });
if (g.error) console.log('gcc was not found, so nobody looked where columns begin'); else {
  const [sum, ...at] = spawnSync(path.join(dir, 'columns'), { encoding: 'utf8' }).stdout.trim().split('\n').map(BigInt), ok = sum === 48n && at.length === 24 && [[6n, 12n], [12n, 28n]].every(([lo, hi]) => new Set(at.map(a => a % (1n << hi) >> lo)).size === 24);
  n++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} 24 columns begin at 24 different places${ok ? '' : `: ${g.stderr}${at.map(a => a.toString(16)).join(' ')}`}`);
}
// A small commit corrects the key index in place, and a large one builds it anew. That is counted, because how the two compare in time depends on the computer: `nd$A` is how many rows the commit takes out.
const index = compile(`table A { no: int key, x: int }
for i in 0..20_000 { new A(i * 7 + i % 3, i) }
for i in 0..50 { delete A[i * 70 + i * 10 % 3]!; commit }
for a in A { if a.x % 9 == 8 { delete a } }
commit
for a in A { assert(A[a.no] == a) }
print(len(A))`, { target: 'c', runtime: path.join(here, '../runtime/rt.c') }).c, start = /^static .*\btb\$A\$rehash\(i32 l0\) \{$/m;
if (!g.error) {
  fs.writeFileSync(path.join(dir, 'index.c'), `static int anew[99], times;\n#define main program\n${index.replace(start, x => `${x} if (nd$A && times < 99) anew[times++] = nd$A;`)}\n#undef main\nint main(int n, char **a) { program(n, a); for (int i = 0; i < times; i++) printf("%d\\n", anew[i]); return 0; }`);
  const b = spawnSync('gcc', [...gccOptions(false), '-o', path.join(dir, 'index'), path.join(dir, 'index.c'), '-lm'], { encoding: 'utf8' }), [left, ...took] = b.status ? [] : spawnSync(path.join(dir, 'index'), { encoding: 'utf8' }).stdout.trim().split('\n').map(Number), ok = start.test(index) && took.length === 1 && took[0] > 2000 && left === 19950 - took[0];
  n++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} of 50 small commits and a large one, only the large one builds the key index anew${ok ? '' : `: ${b.stderr}it was built anew for ${took.length} commits, which took out ${took.join(', ')} rows`}`);
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 });
console.log(`${n - bad} of ${n} costs stay in proportion`); process.exit(bad ? 1 : 0);
