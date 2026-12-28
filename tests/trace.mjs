// Run the same program with and without tracing. Inspect the snapshots only after
// execution, when rollback, compaction and cleanup have already invalidated pointers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../src/relva.js';
import { instantiate } from '../src/host.js';
import { traceRecorder } from '../src/trace.js';

const read = file => readFileSync(new URL(file, import.meta.url));
const runtime = new WebAssembly.Module(read('../runtime/rt.wasm'));
const example = name => read('../examples/' + name + '.rv').toString();
function run(src, on = runtime) {
  let output;
  for (const trace of [false, true]) {
    const c = compile(src, { trace, leaks: true });
    assert.ok(c.ok, c.errors.map(e => e.message).join('\n'));
    const module = new WebAssembly.Module(c.bytes);
    const asks = WebAssembly.Module.imports(module).some(i => i.name === 'split');
    if (!trace) {
      assert.ok(!WebAssembly.Module.imports(module).some(i => i.name === 'rt_trace'));
      assert.equal(WebAssembly.Module.exports(module).some(i => i.kind === 'global'), asks); // only workers need them
    } else assert.ok(!asks); // a recording has one order
    const log = trace && traceRecorder(structuredClone(c.prog.trace));
    let text = '';
    const p = instantiate(on, c.bytes, c.data, { trace: log?.capture, write: s => { text += s; } });
    p.main();
    assert.equal(p.fini(), 0);
    if (!trace) output = text;
    else {
      assert.equal(text, output);
      return structuredClone(log.result);
    }
  }
}

const demo = run(example('rollback')).steps;
const start = demo.find(s => s.kind === 'Attempt');
const rejected = demo.at(-2), restored = demo.at(-1);
assert.equal(rejected.kind, 'Reject');
assert.equal(example('rollback').split('\n')[rejected.line - 1].trim(), 'reject');
assert.equal(restored.line, rejected.line);
assert.equal(restored.kind, 'Restore');
assert.equal(rejected.state[0][0].pending, true);
assert.equal(rejected.state[1][0].pending, true);
assert.deepEqual(rejected.state[2].map(r => r.cells[1]), ['Train #2', 'Train #1']);
assert.deepEqual(restored.state, start.state);
assert.equal(restored.state[2][0].cells[1], 'Train #1');

const rota = run(example('whatif')).steps;
assert.deepEqual(run(example('whatif').replace('par for', 'for')).steps, rota);
assert.deepEqual(rota.filter(s => s.kind === 'Restore').map(s => s.answer), ['976', '936', '912']);
assert.equal(rota.find(s => s.kind === 'Reject').state[0][1].cells[3], '[Shift #2, Shift #4, Shift #10]');
for (const s of rota.filter(s => s.kind === 'Attempt')) assert.deepEqual(s.state, rota[s.end].state);

const cities = run(example('cities')).steps;
assert.equal(cities.at(-2).kind, 'Cascade');
assert.equal(cities.at(-2).state[1].filter(r => r.pending).length, 2);
assert.equal(cities.at(-1).kind, 'Commit');
assert.equal(cities.at(-1).state[2][0].cells[1], 'none');
assert.equal(cities.at(-1).state[2][1].cells[1], 'City #3'); // the same number as before the commit
assert.deepEqual(cities.at(-2).state[1].map(r => r.why), ['City #1', undefined, 'City #1']);
assert.equal(cities.at(-2).state[0][0].why, undefined); // deleted by the program itself

const nested = run(`
table A { n: int }
let a = new A(1)
attempt {
  a.n = 2
  attempt { a.n = 3 }
  attempt { a.n = 4; reject } else { a.n += 5 }
  print("invisible")
  reject
}
print(a.n)`).steps;
assert.deepEqual(nested.filter(s => ['Keep', 'Restore'].includes(s.kind)).map(s =>
  [s.kind, s.depth, s.state[0][0].cells[0]]), [['Keep', 2, '3'], ['Restore', 2, '3'], ['Restore', 1, '1']]);

// a `commit` in a trial: the rows are gone, whoever stays keeps the number it had, and `reject` brings everybody back
const sold = run(`
table House { name: text, leases: back Lease.of }
table Lease { of: House, rent: int }
table Note { on: Lease? }
fn sell(h: House) { delete h; commit }
let elm = new House("elm"); let oak = new House("oak")
let l = new Lease(elm, 20); new Lease(oak, 5); new Note(l)
print(attempt { sell(elm); new Lease(oak!, 7); reject sum(l.rent for l in Lease) })
sell(elm)
print(sum(l.rent for l in Lease))`).steps;
const gone = sold.filter(s => s.kind === 'Commit'), asked = sold.find(s => s.kind === 'Attempt'), back = sold.find(s => s.kind === 'Restore');
assert.deepEqual(gone.map(s => [s.depth, s.state.map(t => t.map(r => r.id))]), [[1, [[2], [2], [1]]], [0, [[2], [2], [1]]]]);
assert.deepEqual(gone[0].state, gone[1].state);
assert.equal(gone[0].state[0][0].cells[1], '[Lease #2]'); assert.equal(gone[0].state[2][0].cells[0], 'none');
assert.deepEqual(back.state, asked.state); assert.equal(back.answer, '12');
assert.deepEqual(sold.find(s => s.kind === 'Reject').state[1].map(r => r.id), [2, 3]);

const answers = run(`
struct Cell { flag: bool, n: int }
table Data { label: text, cells: [Cell] }
let d = new Data("Où", [Cell(true, 9007199254740993)])
print(attempt { d.label = "🍞"; reject d.label })
print(attempt { reject d.cells })
print(attempt { reject 1.5 })`).steps.filter(s => s.kind === 'Reject');
assert.deepEqual(answers.map(s => s.answer), ['"🍞"', '[Cell(flag: true, n: 9007199254740993)]', '1.5']);
assert.equal(run('print(42)').steps.length, 0);
const numbers = run(`table N { a: float, b: f32, c: float?, d: [f32] }
new N(2.0, 0.1, -0.0, [16777216.0, 1e10, 0.3])
new N(1.0 / 0.0, 1.5, 1e21, [])
new N(0.0 / 0.0, 3.4028234e38, 1e-7, [-1.0 / 0.0])`).steps.at(-1).state[0];
assert.deepEqual(numbers.map(r => r.cells), [['2.0', '0.1', '-0.0', '[16777216.0, 10000000000.0, 0.3]'], ['inf', '1.5', '1e+21', '[]'], ['nan', '3.4028235e+38', '1e-7', '[-inf]']]);
const holes = run(`
table T { js: back J.t }
table J { t: T }
let t = new T()
let other = new T()
let jobs = [new J(t) for i in 0..60]
attempt { jobs[0].t = other; reject }`).steps;
assert.match(holes.at(-2).state[0][0].cells[0], /^\[J #2,/);
assert.match(holes.at(-1).state[0][0].cells[0], /^\[J #1, J #2,/);
const large = run('table A { x: int }\nfor i in 0..1000 { new A(i) }\nprint(len(A))');
assert.match(large.limit, /too much to record/);
assert.ok(large.steps.length <= 100);
const quiet = run('var i = 0\nwhile i < 20000 { i += 1 }\nprint(i)');
assert.equal(quiet.steps.length, 0);
assert.match(quiet.limit, /without changing a table/);

// Why a row goes: through a struct, along a chain, and with a second deletion that has its own reason.
const chain = run(`
struct Seat { train: Train, n: int }
table Station { name: text }
table Train { stop: Station }
table Rider { seat: Seat, friend: Rider? = none }
let a = new Station("a")
let t = new Train(a)
let r = new Rider(Seat(t, 1))
let lone = new Rider(Seat(new Train(new Station("b")), 2), r)
attempt { delete a; cascade(); delete lone; reject }`).steps.at(-2);
assert.deepEqual(chain.state.map(t => t.map(r => r.pending ? r.why ?? 'deleted' : 'stays')),
  [['deleted', 'stays'], ['Station #1', 'stays'], ['Train #1', 'deleted']]);

// A row keeps its number through many deletions, commits and attempts, and a link keeps showing the same row.
const moves = run(`
table A { n: int, next: A? = none }
var made = 0
seed(7)
for round in 0..25 {
  for i in 0..4 { made += 1; let old = first(a for a in A); new A(made, next: old) }
  attempt { new A(-1); for a in A { if rand_int(2) == 0 { delete a } }; cascade(); reject }
  for a in A { if rand_int(3) == 0 { delete a } }
  commit
}`);
let commits = 0;
for (const [i, s] of moves.steps.entries()) {
  for (const row of s.state[0]) assert.ok(row.cells[0] === String(row.id) || row.cells[0] === '-1');
  if (s.kind !== 'Commit') continue;
  commits++;
  const before = new Map(moves.steps[i - 1].state[0].map(r => [r.id, r])), here = new Set(s.state[0].map(r => 'A #' + r.id));
  for (const row of s.state[0]) {
    const link = before.get(row.id).cells[1];
    assert.equal(row.cells[1], here.has(link) ? link : 'none');
  }
}
assert.ok(commits > 5);
const again = run(`
table A { n: int }
attempt { new A(1); attempt { new A(2); reject }; attempt { new A(2) }; reject }
new A(1)`).steps.at(-1);
assert.deepEqual(again.state[0].map(r => r.id), [1]);
// While a function has a field as `mut`, its column still holds what was there before the call, and that memory may be used again.
const checking = new WebAssembly.Module(read('rt-check.wasm'));
const lent = `
struct Box { items: [text], n: int }
table Team { name: text, tags: [text], box: Box }
fn deep(mut s: text) { s = "{s}!"; let more = "{s} and {s}"; s = more }
fn change(mut s: text, mut tags: [text], n: int) {
  tags = ["one {n}", "two {n}"]
  s = "{s} was {n}"
  tags.push(s)
  attempt { new Team("new {n}", tags, Box([s], n)); if n > 1 { change(mut s, mut tags, n - 1); reject } }
  deep(mut tags[0])
}
let a = new Team("a {1}", ["x {1}"], Box(["y {1}"], 1))
let b = new Team("b {2}", ["z {2}"], Box(["w {2}"], 2))
change(mut a.name, mut a.box.items, 3)
change(mut b.name, mut b.tags, 1)
print(a.name, a.box.items, b.name, b.tags)`;
const held = run(lent, checking).steps;
const atCall = held.findIndex(s => s.line === 6), back1 = held.findIndex(s => s.line === 14), back2 = held.findIndex(s => s.line === 15);
for (const s of held.slice(0, back1)) if (s.line !== 12) assert.deepEqual(s.state[0][0].cells, ['"a 1"', '["x 1"]', 'Box(items: ["y 1"], n: 1)']);
assert.ok(atCall === -1 || atCall > 0);
assert.match(held[back1].state[0][0].cells[2], /^Box\(items: \["one 3! and one 3!", "two 3", "a 1 was 3"\]/);
for (const s of held.slice(back1, back2)) assert.deepEqual(s.state[0][1].cells.slice(0, 2), ['"b 2"', '["z 2"]']);
assert.deepEqual(held[back2].state[0][1].cells.slice(0, 2), ['"b 2 was 1"', '["one 1! and one 1!", "two 1", "b 2 was 1"]']);
// One such call inside another, for a field of its own. The outer field stays lent after the inner call.
const inner = run(`table A { xs: [text], n: int }
table B { ys: [text] }
fn low(mut ys: [text]) { ys = ["low {len(ys)}"]; let junk = ["{ys}", "{ys}"]; first(A)!.n += len(junk) }
fn high(mut xs: [text]) { xs = ["high {len(xs)}"]; low(mut first(B)!.ys); let junk = ["{xs}", "{xs}"]; first(A)!.n += len(junk) }
new A(["a {1}"], 0)
new B(["b {1}"])
high(mut first(A)!.xs)`, checking).steps.map(s => s.state.map(t => t[0]?.cells.join(' ')));
assert.deepEqual(inner.slice(-4), [['["a 1"] 2', '["b 1"]'], ['["a 1"] 2', '["low 1"]'], ['["a 1"] 4', '["low 1"]'], ['["high 1"] 4', '["low 1"]']]);
const kinds = run(`enum E { Num(n: int), Word(w: text, f: float), Both(a: float, w: text?, n: int) }
table T { e: E }
new T(Num(1))
new T(Word("w", 2.5))
new T(Both(0.5, none, 3))
new T(Both(0.5, "x", 4))`).steps.at(-1).state[0];
assert.deepEqual(kinds.map(r => r.cells[0]), ['Num(1)', 'Word("w", 2.5)', 'Both(0.5, none, 3)', 'Both(0.5, "x", 4)']);
console.log('Speculative debugger checks passed');
