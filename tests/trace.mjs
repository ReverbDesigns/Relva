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
function run(src) {
  let output;
  for (const trace of [false, true]) {
    const c = compile(src, { trace, leaks: true });
    assert.ok(c.ok, c.errors.map(e => e.message).join('\n'));
    const module = new WebAssembly.Module(c.bytes);
    if (!trace) {
      assert.ok(!WebAssembly.Module.imports(module).some(i => i.name === 'rt_trace'));
      assert.ok(!WebAssembly.Module.exports(module).some(i => i.kind === 'global'));
    }
    const log = trace && traceRecorder(structuredClone(c.prog.trace));
    let text = '';
    const p = instantiate(runtime, c.bytes, c.data, { trace: log?.capture, write: s => { text += s; } });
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

const answers = run(`
struct Cell { flag: bool, n: int }
table Data { label: text, cells: [Cell] }
let d = new Data("Où", [Cell(true, 9007199254740993)])
print(attempt { d.label = "🍞"; reject d.label })
print(attempt { reject d.cells })
print(attempt { reject 1.5 })`).steps.filter(s => s.kind === 'Reject');
assert.deepEqual(answers.map(s => s.answer), ['"🍞"', '[Cell(flag: true, n: 9007199254740993)]', '1.5']);
assert.equal(run('print(42)').steps.length, 0);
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
assert.ok(large.limit);
assert.ok(large.steps.length <= 100);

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
console.log('Speculative debugger checks passed');
