// Calling programs from JavaScript.   node tests/js.mjs [first seed] [how many random programs]
import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { fileURLToPath } from 'node:url'; import v8 from 'node:v8'; import vm from 'node:vm'; import { Worker } from 'node:worker_threads';
import { check, compile, formatError } from '../src/relva.js'; import { emitJs } from '../src/emit_js.js'; import { fileLoader } from '../src/disk.js'; import { dice } from './random/common.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), read = f => fs.readFileSync(path.join(here, f)), glue = read('../src/glue.js').toString(), crew = read('../src/crew.js').toString(), b64 = b => Buffer.from(b).toString('base64'), RUNTIMES = { normal: read('../runtime/rt.wasm'), checking: read('rt-check.wasm') };
v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc'), told = new FinalizationRegistry(tell => tell()), collect = async () => { // really throws away the rows that nothing refers to, and waits until Node has reported an object that was forgotten just now
  let heard = false; (() => told.register({}, () => heard = true))(); for (let i = 0; i < 3 || !heard && i < 200; i++) { await new Promise(i < 20 ? setImmediate : r => setTimeout(r, 5)); gc(); } await new Promise(setImmediate);
};
// `$end` gives the number of memory blocks that are still in use after the program let go of everything, `$places` how many places for rows JavaScript has taken so far
const load = async (src, runtime = 'normal', more = {}) => {
  const r = compile(src, { js: true, leaks: true, ...more }); if (!r.ok) throw new Error(r.errors.map(e => formatError(src, e)).join('\n')); const x = emitJs({ js: r.prog.js, bytes: r.bytes, data: r.data, files: r.files.map(f => f.name), leftOut: r.ck.leftOut, trials: r.trials }, { name: 'test.rv', crew, glue: glue.replace('return Object.freeze(world);', 'world.$end = () => { P.fini(); return Number(rt.rt_blocks()) - (data.length ? 1 : 0); }; world.$places = () => rt.rt_root_count(); return Object.freeze(world);'), runtime: RUNTIMES[runtime], base64: b64 });
  if (x.error) throw new Error(x.error); return { ...await import('data:text/javascript;base64,' + b64(x.text)), dts: x.dts };
};
let n = 0, bad = 0; const test = async (name, f) => { for (const runtime of Object.keys(RUNTIMES)) { n++; try { await f((src, more) => load(src, runtime, more)); } catch (e) { bad++; console.log(`FAIL ${name} [${runtime} runtime]\n${String(e.stack).split('\n').slice(0, 14).join('\n')}\n`); break; } } }, says = (f, kind, text) => assert.throws(f, e => { if (e.name === kind && e.message.includes(text)) return true; throw new Error(`wanted ${kind} with "${text}", got ${e.name}: ${e.message}`); });

await test('the short way for plain values says and does the same as the long one', async load => {
  const { start } = await load(`pub table Cat { name: text, age: int }
table Mouse { of: Cat? }
pub fn cat(age: int) -> Cat { let c = new Cat("Tom", age); new Mouse(c); return c }
pub fn age(c: Cat) -> int = c.age
pub fn older(c: Cat, by: int) -> int { c.age += by; return c.age }
pub fn mix(a: int, b: float, c: bool, d: i32, e: byte, f: f32) -> float = float(a) + b + (if c { 1.0 } else { 0.0 }) + float(d) + float(e) + float(f)
pub fn pair(c: Cat, a: int) -> Two = Two(a, c.age > a)
struct Two { n: int, old: bool }
pub fn away(c: Cat) { delete c; commit }
pub fn first_goes() -> bool { if let c = first(Cat) { delete c; commit; return true }; return false }
pub fn say(n: int) -> int { print("say {n}"); return n }
pub fn half(n: int) -> int { print("before"); assert(n % 2 == 0); return n / 2 }
pub fn deep(n: int) -> int { if n == 0 { return 0 }; return deep(n - 1) + 1 }`), out = []; let again = null; const w = await start({ print: l => { out.push(l); again?.(); } }), a = w.cat(3), b = w.cat(5);
  for (let i = 0; i < 300; i++) { assert.equal(w.age(a), 3); assert.equal(w.age(b), 5); } assert.equal(w.mix(1, 2.5, true, -4, 200, 0.5), 201); assert.deepEqual(w.pair(b, 4), { n: 4, old: true });
  assert.ok(Object.is(w.older(a, -0), 3)); assert.equal(w.older(a, 1n), 4); assert.equal(w.older(a, -(2 ** 40)), 4 - 2 ** 40); assert.equal(w.older(a, 2 ** 40 - 1), 3);
  says(() => w.older(b, 9007199254740989), 'RangeError', '9007199254740994 is too large for a JavaScript number'); assert.equal(w.older(b, -9007199254740989), 5); // the number did change, and the message has every digit
  says(() => w.age(a, 1), 'TypeError', '`age` takes 1 value, but got 2'); says(() => w.age(), 'TypeError', 'age: `c` needs a Cat, but got undefined'); says(() => w.older(a, 1.5), 'TypeError', 'older: `by` needs a whole number, but got 1.5'); says(() => w.older(a, '1'), 'TypeError', 'older: `by` needs a whole number, but got "1"');
  says(() => w.mix(1, 2, 1, 1, 1, 1), 'TypeError', 'mix: `c` needs true or false, but got 1'); says(() => w.mix(1, 2, true, 1, 256, 1), 'TypeError', 'mix: `e` needs a whole number from 0 to 255, but got 256'); says(() => w.age({ name: 'Tom', age: 3 }), 'TypeError', 'age: `c` needs a Cat, but got an object');
  for (let c = a.constructor; typeof c === 'function' && c !== Function.prototype; c = Object.getPrototypeOf(c)) assert.deepEqual(Object.getOwnPropertyNames(c).filter(k => !['length', 'name', 'prototype'].includes(k)), []); says(() => w.age(new a.constructor()), 'TypeError', 'age: `c` needs a Cat, but got an object'); // no page gets behind a row, or makes one
  const other = await start(); says(() => other.age(a), 'TypeError', 'age: `c` needs a Cat, but got a Cat of another world');
  assert.equal(w.first_goes(), true); assert.equal(a.gone, true); assert.equal(b.gone, false); assert.equal(w.age(b), 5); assert.equal(b.age, 5); says(() => w.age(a), 'Gone', 'age: `c`: this Cat is gone'); assert.equal(w.cat(8).age, 8); assert.equal(w.age(b), 5); // the rows moved
  again = () => { again = null; w.away(b); }; assert.equal(w.say(7), 7); assert.equal(b.gone, true); assert.deepEqual(out, ['say 7']); // a print that calls the program again
  assert.equal(w.deep(1000), 1000); assert.equal(w.half(4), 2); says(() => w.half(3), 'Stopped', 'this assert is false (line 12 of main.rv)'); assert.deepEqual(out, ['say 7', 'before', 'before']); says(() => w.say(1), 'Stopped', 'this world stopped earlier, so it takes no more calls: this assert is false (line 12 of main.rv)');
  says(() => other.deep(1e8), 'Stopped', 'too much recursion: a function kept calling itself'); says(() => other.deep(1), 'Stopped', 'this world stopped earlier, so it takes no more calls: too much recursion: a function kept calling itself');
});

await test('values of every kind, there and back', async load => {
  const { start } = await load(`struct Spot { x: float, y: float }
enum Color { Red, Green }
enum Shape { Dot, Circle(at: Spot, r: float), Path(points: [Spot], name: text?) }
enum Tree { Leaf(n: int), Fork(kids: [Tree]) }
pub fn shape(s: Shape) -> Shape = s
pub fn tree(t: Tree) -> Tree = t
pub fn count_leaves(t: Tree) -> int { return match t { Leaf(_) => 1, Fork(kids) => sum(count_leaves(k) for k in kids) } }
pub fn show_all(a: [[int]], b: text?, c: Color, d: [bool?], e: byte, f: [Color], g: f32, h: i32) -> [text] = ["{a}", "{b}", "{c}", "{d}", "{e}", "{f}", "{g}", "{h}"]
pub fn color(n: int) -> Color? { if n == 0 { return Red }; if n == 1 { return Green }; return none }
pub fn total(xs: [float]) -> float = sum(x for x in xs)
pub fn big(n: int) -> int = n + 1
pub fn nothing() { }`); const w = await start();
  const circle = { kind: 'Circle', at: { x: 1, y: 2.5 }, r: 3 }, line = { kind: 'Path', points: [{ x: 0, y: 1 }, { x: -1, y: 1e300 }], name: 'Zoë 🐸' }, tree = { kind: 'Fork', kids: [{ kind: 'Leaf', n: 1 }, { kind: 'Fork', kids: [] }, { kind: 'Fork', kids: [{ kind: 'Leaf', n: -2 }] }] };
  for (const s of [{ kind: 'Dot' }, circle, line, { ...line, name: null, points: [] }]) assert.deepEqual(w.shape(s), s); assert.deepEqual(w.tree(tree), tree); assert.equal(w.count_leaves(tree), 2);
  assert.deepEqual(w.show_all([[1, 2], [], [-3]], 'hé', 'Green', [true, null, false], 200, ['Red', 'Green'], 0.5, -7), ['[[1, 2], [], [-3]]', 'hé', 'Green', '[true, none, false]', '200', '[Red, Green]', '0.5', '-7']);
  assert.equal(w.show_all([], undefined, 'Red', [], 0, [], NaN, 0)[1], 'none'); assert.deepEqual([w.color(0), w.color(1), w.color(2)], ['Red', 'Green', null]); assert.equal(w.total(new Float64Array([0.5, 1.5])), 2); assert.equal(w.nothing(), undefined);
  assert.equal(w.big(9007199254740990), 9007199254740991); says(() => w.big(9007199254740991), 'RangeError', '9007199254740992 is too large for a JavaScript number'); assert.equal(w.big(-9007199254740992n), -9007199254740991); assert.equal(w.$end(), 0);
});
await test('a value that does not fit is refused, and says where', async load => {
  const { start } = await load(`struct Spot { x: float, y: float }
enum Shape { Dot, Circle(at: Spot, r: float) }
table Item { id: int }
pub fn item(id: int) -> Item = new Item(id)
pub fn f(i: Item?, id: int, s: Shape, t: text, l: [[int]], b: byte, c: i32, d: bool) -> int = 1`); const w = await start(), i = w.item(1), dot = { kind: 'Dot' }, ok = [i, 1, dot, 'a', [[1]], 1, 1, true], other = (await start()).item(1);
  assert.equal(w.f(...ok), 1); const no = (k, v, text) => says(() => w.f(...ok.with(k, v)), 'TypeError', text);
  no(0, {}, 'f: `i` needs an Item, but got an object'); no(0, other, 'f: `i` needs an Item, but got an Item of another world'); no(2, i, 'needs one of Dot, Circle'); no(1, 1.5, 'f: `id` needs a whole number, but got 1.5'); no(1, '1', 'got "1"'); no(1, 2 ** 53, 'needs a whole number'); no(1, 2n ** 63n, 'needs a whole number'); no(1, undefined, 'got undefined');
  no(2, { kind: 'Square' }, 'f: `s`.kind needs one of Dot, Circle, but got "Square"'); no(2, 'Dot', 'f: `s` needs an object whose `kind` is one of Dot, Circle, but got "Dot"'); no(2, { kind: 'Circle', at: { x: 1, y: 1 }, r: 1, R: 2 }, 'f: `s`: a Circle has no `R`'); no(2, { kind: 'Circle', at: { x: 1 }, r: 1 }, 'f: `s`.at.y needs a number, but got undefined'); no(2, { kind: 'Circle', at: { x: 1, y: 1, z: 1 }, r: 1 }, 'f: `s`.at: a Spot has no `z`'); no(3, 5, 'f: `t` needs text, but got 5'); no(3, 'a\ud800', 'broken characters');
  no(4, [[1], [2, 'x']], 'f: `l`[1][1] needs a whole number, but got "x"'); no(4, 'ab', 'needs a list, but got "ab"'); no(5, 256, 'from 0 to 255'); no(6, 2 ** 31, '32 bits'); no(7, 1, 'needs true or false, but got 1'); says(() => w.f(...ok, 1), 'TypeError', '`f` takes 8 values, but got 9'); assert.equal(w.$end(), 0);
});
await test('a row that is gone gives its place to the next one', async load => {
  const { start } = await load(`pub table P { n: int }
pub fn make(n: int) -> P = new P(n)
pub fn drop(p: P) { delete p; commit }
pub fn read(p: P?) -> int = p?.n ?? -1
pub fn div(n: int) -> int = 1 / n`), w = await start(), kept = [0, 1, 2].map(n => w.make(n)), lost = [];
  for (let i = 3; i < 3000; i++) { const p = w.make(i); if (i % 5) lost.push(p); if (i % 700 === 0) { kept.push(p); continue; } w.drop(p); if (i % 3 === 0) assert.equal(p.gone, true); } // all in one turn, so no garbage is collected in between
  assert.ok(w.$places() < 12, `${w.$places()} places for ${kept.length} rows`); const right = () => { assert.deepEqual(kept.map(p => p.n), [0, 1, 2, 700, 1400, 2100, 2800]); assert.ok(lost.every(p => kept.includes(p) || (p.gone && w.read(p) === -1))); }; right();
  const more = [5, 6, 7].map(n => w.make(n)); right(); lost.length = 0; await collect(); right(); w.drop(more[1]); const last = w.make(8); right(); assert.deepEqual([more[0].n, more[1].gone, more[2].n, last.n], [5, true, 7, 8]); says(() => more[1].n, 'Gone', 'this P is gone'); assert.ok(w.$places() < 16);
  says(() => w.div(null), 'TypeError', 'needs a whole number'); assert.equal(w.div(1), 1); says(() => w.div(0), 'Stopped', 'division by zero'); says(() => w.div(null), 'Stopped', 'takes no more calls: division by zero'); says(() => w.div(1, 2), 'Stopped', 'takes no more calls');
});
await test('rows stay right, or say that they are gone', async load => {
  const { start, Gone } = await load(`pub table Team { name: text, captain: Player?, players: back Player.team, tags: [text] }
pub table Player { id: int key, name: text, team: Team, friends: [Player], best: Player? }
table Secret { code: int }
pub fn team(name: text) -> Team = new Team(name, tags: [name, "x"])
pub fn join(id: int, name: text, team: Team) -> Player { let p = new Player(id, name, team, [q for q in Player], none); if team.captain == none { team.captain = p }; return p }
pub fn leave(p: Player) { delete p; commit }
pub fn close(t: Team) { delete t; commit }
pub fn player(id: int) -> Player? = Player[id]
pub fn name_of(p: Player?) -> text { if let q = p { return q.name }; return "nobody" }
pub fn how_many(ps: [Player?]) -> int = count(p for p in ps where p != none)
pub fn secret() -> Secret = new Secret(42)
pub fn both(p: Player) -> [Team?] = [p.team, none]`); const w = await start(), red = w.team('red'), blue = w.team('blue'), ada = w.join(7, 'Ada', red), bob = w.join(8, 'Bob', red), cy = w.join(9, 'Cy', blue);
  assert.equal(red.captain, ada); assert.deepEqual(red.players.map(p => p.name), ['Ada', 'Bob']); assert.deepEqual(red.tags, ['red', 'x']); assert.equal(cy.friends[1], bob); assert.equal(w.player(8), bob); assert.equal(w.player(1), null); assert.deepEqual(w.both(bob), [red, null]);
  w.leave(ada); assert.equal(ada.gone, true); assert.equal(red.captain, null); assert.equal(red.players[0], bob); assert.deepEqual(cy.friends, [bob]); assert.equal(bob.name, 'Bob'); assert.equal(cy.team, blue); assert.equal(w.name_of(ada), 'nobody'); assert.equal(w.name_of(), 'nobody'); assert.equal(w.how_many([ada, bob, null, cy]), 2);
  says(() => ada.name, 'Gone', 'this Player is gone, so it has no `name` any more'); says(() => w.leave(ada), 'Gone', 'leave: `p`: this Player is gone'); assert.throws(() => ada.name, Gone);
  const again = w.join(7, 'Ada', blue); assert.equal(ada.gone, true); assert.notEqual(again, ada); assert.equal(again.name, 'Ada'); w.close(red); assert.deepEqual([red.gone, bob.gone, cy.gone, again.gone, blue.players.length], [true, true, false, false, 2]);
  says(() => { cy.name = 'x'; }, 'TypeError', "JavaScript can't change `name` of a Player"); says(() => { cy.score = 1; }, 'TypeError', 'not extensible'); assert.equal(String(cy), '[object Player]'); says(() => JSON.stringify(cy), 'TypeError', "a Player can't become JSON, because `team` leads to other rows"); const s = w.secret(); assert.equal(s.gone, false); says(() => s.code, 'TypeError', '`Secret` is private to the program'); assert.equal(w.$end(), 0);
});
await test('a commit that is only tried leaves the rows that JavaScript holds alone', async load => {
  const { start } = await load(`pub table Team { name: text, players: back Player.team }
pub table Player { id: int key, name: text, team: Team, friends: [Player], best: Player? }
pub fn team(name: text) -> Team = new Team(name)
pub fn join(id: int, name: text, team: Team) -> Player = new Player(id, name, team, [q for q in Player], first(Player))
pub fn close(t: Team) { delete t; commit }
pub fn left_if_closed(t: Team, more: [Player]) -> [text] = attempt { close(t); new Player(7, "new", first(Team)!); reject ["{len(Team)} {len(Player)} {len(more)}"] + ["{p.name} {len(p.friends)} {p.best?.name}" for p in Player] }
pub fn stays(t: Team) -> [Player] = attempt { close(t); reject [p for p in Player] }
pub fn left() -> [text] = ["{len(Team)} {len(Player)}"] + ["{p.name} {len(p.friends)} {p.best?.name}" for p in Player]`); const w = await start(), red = w.team('red'), blue = w.team('blue'), ada = w.join(7, 'Ada', red), bob = w.join(8, 'Bob', blue), cy = w.join(9, 'Cy', red), di = w.join(10, 'Di', blue);
  const right = () => { assert.deepEqual([red, blue, ada, bob, cy, di].map(r => r.gone), Array(6).fill(false)); assert.deepEqual(red.players, [ada, cy]); assert.deepEqual(di.friends, [ada, bob, cy]); assert.equal(di.best, ada); assert.equal(cy.name, 'Cy'); assert.equal(w.left()[0], '2 4'); };
  for (let i = 0; i < 40; i++) { right(); assert.deepEqual(w.left_if_closed(red, [ada, bob, cy, di]), ['1 3 2', 'Bob 0 none', 'Di 1 none', 'new 0 none']); right(); assert.deepEqual(w.stays(red), [bob, di]); assert.deepEqual(w.stays(blue), [ada, cy]); }
  w.close(red); assert.deepEqual([red, blue, ada, bob, cy, di].map(r => r.gone), [true, false, true, false, true, false]); assert.deepEqual(di.friends, [bob]); assert.equal(di.best, null); assert.deepEqual(w.stays(blue), []); assert.deepEqual(w.left(), ['1 2', 'Bob 0 none', 'Di 1 none']); assert.equal(w.$end(), 0);
});
await test('printing, random numbers, files, words and input', async load => {
  const { start } = await load(`print("ready", args(), input().trim())
pub fn say(n: int) { for i in 0..n { print("line", i) }; attempt { print("never"); reject } }
pub fn dice() -> [int] = [rand_int(1000) for i in 0..5]
pub fn copy(from: text, to: text) -> bool { if let t = read_file(from) { return write_file(to, t + "!") and append_file(to, "?") }; return false }`);
  const said = [], files = new Map([['a.txt', 'héllo']]), w = await start({ print: l => { said.push(l); if (l === 'line 0') said.push(`dice ${w.dice().length}`); }, args: ['x', 'y z'], input: ' typed\n', files, seed: 5 }), v = await start({ print() {}, seed: 5 });
  w.say(2); assert.deepEqual(said, ['ready ["x", "y z"] typed', 'line 0', 'dice 5', 'line 1']); v.dice(); assert.deepEqual(w.dice(), v.dice()); assert.equal(w.copy('a.txt', 'b.txt'), true); assert.equal(files.get('b.txt'), 'héllo!?'); assert.equal(w.copy('none.txt', 'c.txt'), false); await assert.rejects(start({ files: {} }), /needs a Map/); await assert.rejects(start({ seed: 1.5 }), /whole number/); assert.equal(w.$end(), 0);
});
await test('a mistake closes the world, and only that one', async load => {
  const { start, Stopped } = await load(`pub table P { n: int }
pub fn add(n: int) -> P = new P(n)
pub fn at(n: int) -> int { print("looking"); let xs = [1, 2, 3]
  return xs[n] }
pub fn deep(n: int) -> int { if n < 0 { return 0 }; return deep(n + 1) + deep(n + 2) + 1 }
pub fn no() { fail("on purpose") }
pub fn full() { fail("the stack is full") }
pub fn draws() -> int { draw_clear(0); return 1 }
pub fn swap(mut a: int, mut b: int) { let t = a; a = b; b = t }
pub fn twice(x) = x + x
fn hidden() { }`); const said = [], w = await start({ print: l => said.push(l) }), p = w.add(1); assert.equal(w.at(2), 3);
  assert.throws(() => w.at(7), e => e instanceof Stopped && e.message === 'index 7 is outside a list of length 3 (line 4 of main.rv)' && e.line === 4); assert.deepEqual(said, ['looking', 'looking']); says(() => w.at(1), 'Stopped', 'takes no more calls: index 7'); says(() => p.n, 'Stopped', 'takes no more calls'); assert.equal(p.gone, false);
  const v = await start({ print() {} }); assert.equal(v.at(0), 1); says(() => v.deep(0), 'Stopped', 'too much recursion'); const u = await start(); says(() => u.no(), 'Stopped', 'on purpose (line 6 of main.rv)');
  const s = await start(); says(() => s.full(), 'Stopped', 'the stack is full (line 7 of main.rv)');
  const t = await start(); says(() => t.draws(), 'TypeError', "JavaScript can't call `draws`: it draws"); says(() => t.swap(1, 2), 'TypeError', "JavaScript can't call `swap`: it changes `a` for its caller"); says(() => t.twice(1), 'TypeError', 'its parameters have no types'); assert.equal(t.hidden, undefined);
});
await test('rows that move while an answer is on its way', async load => {
  const { start } = await load(`pub table P { n: int, pals: [P] }
pub fn add(n: int) -> P { let p = new P(n, [q for q in P]); return p }
pub fn all_rows() -> [P] { print("about to answer"); return [p for p in P] }
pub fn drop_first() { for p in P { delete p; break }; commit }
pub fn take(p: P, s: [P], n: int) -> int = p.n * 100 + sum(q.n for q in s) + n`); let w, nested = 0;
  w = await start({ print() { if (nested++ < 2) w.drop_first(); } }); for (let i = 1; i <= 6; i++) w.add(i); const got = w.all_rows(); assert.deepEqual(got.map(p => p.gone ? 0 : p.n), [0, 2, 3, 4, 5, 6]); assert.deepEqual(got[5].pals.map(p => p.n), [2, 3, 4, 5]); const again = w.all_rows(); assert.deepEqual(again.map(p => p.gone ? 0 : p.n), [0, 3, 4, 5, 6]); assert.equal(got[2], again[1]);
  says(() => w.take(got[3], new Proxy([got[4]], { get(t, k) { if (k === '0') w.drop_first(); return t[k]; } }), 1), 'TypeError', 'a value called the program while it was being handed over'); assert.equal(w.take(got[3], [got[4], got[5]], 1), 412); assert.equal(w.$end(), 0);
});
await test('names that mean something to JavaScript, and texts with odd characters', async load => {
  const names = ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty', 'length', 'name', 'prototype', 'toJSON', 'class', 'function', 'default', 'arguments'];
  const { start, dts } = await load(`struct S { ${names.map(n => `${n}: int`).join(', ')} }
enum E { ${names.map(n => `C_${n}(${n}: text?)`).join(', ')} }
pub table T { ${names.map(n => `${n}: int`).join(', ')} }
${names.map((n, i) => `pub fn ${n}(${n}: int) -> int = ${n} + ${i}`).join('\n')}
pub fn s(v: S) -> S = v
pub fn e(v: E) -> E = v
pub fn t(v: S) -> T = new T(${names.map(n => `v.${n}`).join(', ')})
pub fn echo(t: text) -> text = t
pub fn size(t: text) -> int = t.len`); const w = await start(), S = Object.fromEntries(names.map((n, i) => [n, i * 3])); assert.equal(Object.keys(S).length, names.length);
  names.forEach((n, i) => { assert.equal(w[n](5), 5 + i); for (const v of ['x', null]) { const c = Object.fromEntries([['kind', `C_${n}`], [n, v]]); assert.deepEqual(w.e(c), c); } }); assert.deepEqual(w.s(S), S); const r = w.t(S); names.forEach((n, i) => assert.equal(r[n], i * 3)); for (const n of ['class', 'function', 'default', 'arguments']) assert.match(dts, new RegExp(`  ${n}\\(${n}_: number \\| bigint\\): number;`));
  for (const t of ['\ufeffabc', '\ufeff', '\0', 'a\0b', 'x'.repeat(63), 'x'.repeat(64), 'é'.repeat(40), '\x7f\x80', '🐸', '\r\n']) { assert.equal(w.echo(t), t); assert.equal(w.size(t), Buffer.byteLength(t)); } assert.equal(w.$end(), 0);
});
await test('typed arrays, and rows as JSON', async load => {
  const { start } = await load(`pub table Spot { x: float, y: int, on: [bool] }
pub fn f64(xs: [float]) -> [float] = xs
pub fn f32s(xs: [f32]) -> [f32] = xs
pub fn i64(xs: [int]) -> [int] = xs
pub fn i32s(xs: [i32]) -> [i32] = xs
pub fn u8(xs: [byte]) -> [byte] = xs
pub fn spot(x: float, y: int) -> Spot = new Spot(x, y, [true])
pub fn spots() -> [Spot] = [s for s in Spot]`); const w = await start();
  for (let n = 0; n < 40; n++) { const v = Array.from({ length: n }, (_, i) => i * 7 % 256); assert.deepEqual(w.f64(Float64Array.from(v, x => x / 3)), v.map(x => x / 3)); assert.deepEqual(w.f32s(Float32Array.from(v)), v); assert.deepEqual(w.i64(BigInt64Array.from(v, BigInt)), v); assert.deepEqual(w.i32s(Int32Array.from(v)), v); assert.deepEqual(w.u8(Uint8Array.from(v)), v); assert.deepEqual(w.f64(Uint8Array.from(v)), v); assert.deepEqual(w.i64(Int16Array.from(v)), v); }
  says(() => w.u8(Float32Array.of(1, 300)), 'TypeError', 'u8: `xs`[1] needs a whole number from 0 to 255, but got 300'); says(() => w.f64(new DataView(new ArrayBuffer(8))), 'TypeError', 'needs a list'); w.spot(1.5, 2); w.spot(-1, 3); assert.equal(JSON.stringify(w.spots()), '[{"x":1.5,"y":2,"on":[true]},{"x":-1,"y":3,"on":[true]}]'); assert.equal(w.$end(), 0);
});
await test('the example for web pages', async load => {
  const { start } = await load(read('../examples/drones/drones.rv').toString()), w = await start({ seed: 3 }), a = w.arrive(100, 100), b = w.arrive(300, 200), lost = () => w.drones().filter(d => d.lost).length; assert.equal(lost(), 0); for (let i = 0; i < 20; i++) w.tick(640, 480);
  w.leave(a); assert.deepEqual([a.gone, b.gone, b.x, w.drones().length], [true, false, 300, 4000]); assert.ok(lost() > 1000 && lost() < 3000); assert.ok(w.drones().every(d => d.x >= 2 && d.x <= 638 && d.y >= 2 && d.y <= 478)); for (let i = 0; i < 2500; i++) w.tick(640, 480); assert.equal(lost(), 0); assert.equal(w.$end(), 0);
});
await test('the example with a rota: every offer is what really happens, and asking changes nothing', async load => {
  const source = read('../examples/rota/rota.rv').toString(), page = read('../examples/rota/index.html').toString(), shown = [...page.matchAll(/<pre>([^]*?)<\/pre>/g)].flatMap(m => m[1].replaceAll('&gt;', '>').split('\n\n')); assert.equal(shown.length, 3); for (const part of shown) assert.ok(source.includes(part), 'the page shows other code than the program has: ' + part);
  const { start } = await load(source), w = await start(), people = w.people(), shifts = w.shifts(), name = n => people.find(p => p.name === n), all = () => { const { cost, open, problems } = w.week(); return JSON.stringify([cost, open, problems.map(p => p.who.name + ' ' + p.what), shifts.map(s => s.who?.name)]); };
  const open = shifts.filter(s => !s.who); assert.equal(open.length, 1); assert.deepEqual(w.week().problems, []); const cost = w.week().cost; assert.deepEqual(w.offers(open[0]).filter(o => !o.problems.length).map(o => [o.who.name, o.cost - cost, o.hours]), [['Mina', 128, 24]]);
  w.give(open[0], name('Ruth')); assert.deepEqual(w.offers(shifts.find(s => s.day === 1 && s.oven)).find(o => o.who.name === 'Ruth').problems, ['can’t work the oven on Tuesday']); w.give(open[0], null); // the same rule once more
  let seed = 7, broken = 0; const random = n => (seed = seed * 48271 % 2147483647) % n, texts = p => w.week().problems.filter(x => x.who === p).map(x => x.what);
  for (let round = 0; round < 25; round++) {
    for (const s of shifts) {
      const before = all(), offers = w.offers(s), was = s.who; assert.equal(all(), before); assert.equal(offers.length, people.length);
      for (const o of offers) { const had = texts(o.who); w.give(s, o.who); const has = texts(o.who); assert.deepEqual([o.cost, o.hours, o.problems], [w.week().cost, w.hours(o.who), has.filter(x => !had.includes(x))]); assert.equal(new Set(has).size, has.length); broken += o.problems.length; w.give(s, was); }
      assert.equal(w.week().cost, JSON.parse(before)[0]); // the shifts come back in another order, because each was really given away and back
    }
    if (round % 5 === 4) { const p = people[random(people.length)], day = random(7); w.call_in_ill(p, day); assert.ok(w.is_ill(p, day) && !shifts.some(s => s.who === p && s.day === day)); if (round % 2) { w.well_again(p, day); assert.ok(!w.is_ill(p, day)); } }
    w.give(shifts[random(shifts.length)], random(9) ? people[random(people.length)] : null);
  }
  assert.ok(broken > 1000); assert.ok(people.every(p => !p.gone) && shifts.every(s => !s.gone)); assert.equal(w.$end(), 0);
});
await test('Dress Rehearsal: a plan does exactly what its rehearsal showed, and rehearsing changes nothing', async load => {
  const here = f => new URL(`../examples/rehearsal/${f}`, import.meta.url), page = fs.readFileSync(here('index.html'), 'utf8'), source = fs.readFileSync(here('engine.rv'), 'utf8');
  const shown = page.match(/<pre>([^]*?)<\/pre>/)[1].replace(/<\/?b>/g, '').replaceAll('&gt;', '>').split('\n\n'); assert.equal(shown.length, 2); for (const s of shown) assert.ok(source.includes(s), s);
  let allowed = 0, blocked = 0;
  const { start } = await load(source, { name: 'engine.rv', load: fileLoader(fileURLToPath(here('engine.rv'))) }), { proposals, catalog, business, changes, best, repair } = await import(here('questions.js'));
  for (let seed = 0; seed < 12; seed++) {
    const w = await start(); w.generate(seed === 11 ? 'medium' : 'small', seed); const text = proposals(w.snapshot(), seed) + 'Plan 700 6 2\nStep 700 700 archive 1 1 3\n'; w.propose(text); const plans = catalog(text);
    if (!seed) { // the story that the page tells
      const [first] = plans, r = changes(w, first.ids), archive = plans.at(-1); assert.deepEqual([r.saved, r.rows.length, r.rows.filter(e => e.along).length, r.problems], [37, 17, 16, ['retention Audit 1']]);
      assert.deepEqual(w.probe([...archive.ids, ...first.ids], 2), []); assert.deepEqual(repair(w, first.ids, archive.ids), { add: 700, at: 0 }); assert.deepEqual(best(w, [first, archive]), { ids: [700, 1], value: first.value + 2, tried: 3 });
    }
    for (const p of plans) {
      const before = w.snapshot(), said = w.rehearse(p.ids, 2); assert.equal(w.snapshot(), before); assert.deepEqual(w.probe(p.ids, 2), said.problems); assert.deepEqual(w.probe_all(p.ids, 2), said.problems); // the quick way sees what a look at every row sees
      assert.deepEqual(w.approve(p.id, 2), said.problems); if (said.problems.length) { blocked++; assert.equal(w.snapshot(), before); } else { allowed++; assert.deepEqual(business(w.snapshot()), business(said.state)); assert.equal(w.daily(), said.cost); assert.deepEqual(w.issues(), []); }
    }
    assert.equal(w.$end(), 0);
  }
  assert.ok(allowed > 200 && blocked > 200, `${allowed} allowed, ${blocked} blocked`);
});
await test('the example with a rota: why not, and every way out, against all changes tried by hand', async load => {
  const { start } = await load(read('../examples/rota/rota.rv').toString()), w = await start(), people = w.people(), shifts = w.shifts(), names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  // the rules once more, over plain lists: who has which shift, who bakes, who is ill
  const week = () => ({ who: shifts.map(s => s.who ? people.indexOf(s.who) : -1), bakes: people.map(p => p.bakes), ill: people.map(p => names.map((_, d) => w.is_ill(p, d))) });
  const broken = m => new Set(people.flatMap((p, i) => {
    const mine = shifts.filter((_, k) => m.who[k] === i), on = names.map((_, d) => mine.filter(s => s.day === d)), days = on.filter(x => x.length).length;
    return [...mine.filter(s => s.oven && !m.bakes[i]).map(s => `can’t work the oven on ${names[s.day]}`), ...mine.flatMap(s => (on[s.day + 1] ?? []).filter(t => 24 - s.to + t.from < 11).map(t => `gets only ${24 - s.to + t.from} hours of rest before ${names[t.day]}`)),
      ...on.flatMap((x, d) => [...(x.length && m.ill[i][d] ? [`is ill on ${names[d]}`] : []), ...(x.length > 1 ? [`has ${x.length} shifts on ${names[d]}`] : [])]), ...(days > 5 ? [`works ${days} days`] : [])].map(x => `${p.name} ${x}`);
  }));
  const price = m => people.reduce((sum, p, i) => { const h = shifts.reduce((n, s, k) => n + (m.who[k] === i ? s.to - s.from : 0), 0); return sum + p.rate * h + Math.trunc(p.rate * Math.max(0, h - p.agreed) / 2); }, 0), key = steps => steps.map(x => x.join('>')).sort().join(' ');
  function byHand(shift, to) { // no change, then every single one, then every pair. -1 is the oven that somebody learns
    const m = week(), old = broken(m), out = [], all = [...shifts.keys()].filter(k => k !== shift && m.who[k] >= 0).flatMap(k => people.map((_, i) => [k, i]).filter(([, i]) => m.who[k] !== i)).concat(people.map((_, i) => [-1, i]).filter(([, i]) => !m.bakes[i])); m.who[shift] = to;
    const go = steps => { const x = { ...m, who: [...m.who], bakes: [...m.bakes] }; for (const [k, i] of steps) k < 0 ? x.bakes[i] = true : x.who[k] = i; if ([...broken(x)].every(b => old.has(b))) out.push([key(steps), price(x)]); };
    go([]); if (!out.length) all.forEach(a => go([a])); if (!out.length) all.forEach((a, n) => all.slice(n + 1).forEach(b => { if (a[0] < 0 || a[0] !== b[0]) go([a, b]); })); return out.sort();
  }
  let seed = 11; const random = n => (seed = seed * 48271 % 2147483647) % n, state = () => JSON.stringify([w.week().cost, week()]), needed = [0, 0, 0, 0];
  for (let round = 0; round < 45; round++) {
    for (let k = 0; k < 3; k++) {
      const shift = random(shifts.length), to = random(people.length), s = shifts[shift], p = people[to], before = state(); if (s.who === p) continue;
      const why = w.why_not(s, p), m = week(); m.who[shift] = to; assert.deepEqual(why.map(x => x.what), w.offers(s)[to].problems);
      for (const { what, shifts: behind } of why) { // these shifts alone break the rule, and none of them can be spared
        const has = keep => broken({ ...m, who: m.who.map((x, k) => x === to && !keep.includes(shifts[k]) ? -1 : x) }).has(`${p.name} ${what}`); assert.ok(behind.includes(s) && has(behind)); for (const x of behind) assert.ok(!has(behind.filter(y => y !== x)));
      }
      const ways = w.ways(s, p, 2); assert.ok(ways.every(x => x.who === p)); assert.deepEqual(ways.map(x => [key(x.steps.map(y => [y.shift ? shifts.indexOf(y.shift) : -1, people.indexOf(y.who)])), x.cost]).sort(), byHand(shift, to)); // all of them, and none twice
      assert.equal(state(), before); needed[ways.length ? ways[0].steps.length : 3]++;
      if (ways.length) { const { steps, cost } = ways[random(ways.length)], was = steps.map(x => x.shift?.who), had = s.who; for (const x of steps) x.shift ? w.give(x.shift, x.who) : w.learn(x.who, true); w.give(s, p); assert.equal(w.week().cost, cost); w.give(s, had); steps.forEach((x, i) => x.shift ? w.give(x.shift, was[i]) : w.learn(x.who, false)); }
    }
    if (round % 7 === 3) { const p = people[random(people.length)], d = random(7); w.is_ill(p, d) ? w.well_again(p, d) : w.call_in_ill(p, d); } if (round % 11 === 5) w.learn(people[2 + random(5)], random(4) === 0);
    w.give(shifts[random(shifts.length)], random(12) ? people[random(people.length)] : null);
  }
  assert.ok(needed.every(n => n > 3), `${needed}`); assert.equal(w.$end(), 0);
});
await test('a function that has to stay out is told so in the words of whoever asks', async () => {
  const src = 'pub fn up(mut n: int) { n += 1 }\npub fn dots() { draw_clear(0) }\npub fn twice(x) = x + x\npub fn then() -> int = 3', why = js => new Map(check(src, { js }).ck.leftOut), out = why(true), inC = why('C');
  assert.deepEqual([...out.keys()], ['up', 'dots', 'twice', 'then']); assert.deepEqual([...inC.keys()], ['up', 'dots', 'twice']); // C has no promises, so `then` is a name like any other
  assert.equal(out.get('up'), 'it changes `n` for its caller, and JavaScript has no variable that Relva could change'); assert.equal(inC.get('up'), 'it changes `n` for its caller, and that ends at the border. Let it return the new value'); assert.match(inC.get('dots'), /^it draws, and C has no screen/);
  for (const [js, who] of [[true, 'JavaScript'], ['C', 'C']]) { const { ok, errors: [e] } = check('print(1)', { js }); assert.equal(ok, false); assert.equal(e.message + e.hint, `nothing in this file is marked \`pub\`, so ${who} would have nothing to callwrite \`pub fn\` instead of \`fn\` for every function that ${who} may call`); }
  assert.doesNotMatch([...inC.values()].join(), /JavaScript/);
});
await test('what cannot be done is refused when it is built', async load => {
  await assert.rejects(load('print(1)'), /nothing in this file is marked `pub`/); await assert.rejects(load('enum E { A(kind: int) }\npub fn f(e: E) { }'), /`E.A` has a field called `kind`/); await assert.rejects(load('pub table T { gone: bool }\npub fn f() -> T = new T(true)'), /`T` has a field called `gone`/);
});
await test('memory that grows in the middle of a value', async load => {
  const { start } = await load(`pub table P { n: int }
pub fn make(n: int) { for i in 0..n { new P(i) } }
pub fn all_rows() -> [P] = [p for p in P]
pub fn sizes(xs: [text], ys: [[int]]) -> int = sum(x.len for x in xs) + sum(y.len for y in ys)
pub fn long_text(n: int) -> text = "é".repeat(n)`); const w = await start(), xs = Array.from({ length: 60000 }, (_, i) => 'text number ' + i), ys = xs.map((_, i) => [i]); assert.equal(w.sizes(xs, ys), xs.join('').length + 60000);
  w.make(120000); const rows = w.all_rows(); assert.equal(rows.length, 120000); for (let i = 0; i < 120000; i += 997) assert.equal(rows[i].n, i); assert.equal(w.long_text(3000000).length, 3000000); assert.equal(w.sizes(['x'.repeat(5000000)], []), 5000000); assert.equal(w.$end(), 0);
});
await test('a world that is thrown away doesn’t keep others from hearing of forgotten rows', async load => {
  const { start } = await load('pub table P { n: int }\npub fn add(n: int) -> P = new P(n)\npub fn rows() -> [P] = [p for p in P]'); let w = await start(); await collect();
  for (let i = 0; i < 50; i++) w.add(i); await new Promise(setImmediate); gc(); w = null; gc(); await new Promise(r => setTimeout(r, 10)); // its rows are found gone, and then the world is, before anybody was told. That used to silence Node for good
  const other = await start(); for (let i = 0; i < 50; i++) other.add(i); for (let round = 0; round < 6; round++) { await collect(); assert.equal(other.rows().length, 50); } await collect(); assert.ok(other.$places() <= 100, `${other.$places()} places for 50 rows`); assert.equal(other.$end(), 0);
});
await test('rows that JavaScript forgot give their places back', async load => {
  const { start } = await load(`pub table P { n: int, next: P? }
pub fn add(n: int) -> P = new P(n, none)
pub fn all_rows() -> [P] = [p for p in P]
pub fn drop_odd() { for p in P where p.n % 2 == 1 { delete p }; commit }`); const w = await start(), kept = []; for (let i = 0; i < 400; i++) { const p = w.add(i); if (i % 40 === 0) kept.push(p); }
  await collect(); const before = w.$places(); assert.ok(before <= 401); for (let round = 0; round < 8; round++) { let s = 0; for (const p of w.all_rows()) s += p.n; assert.equal(s, round < 4 ? 79800 : 39800); await collect(); if (round === 3) w.drop_odd(); kept.forEach((p, i) => assert.equal(p.n, i * 40)); } // the same places serve again and again
  assert.ok(w.$places() <= 810, `${w.$places()} places for 400 rows`); assert.equal(w.all_rows()[20], kept[1]); assert.equal(w.$end(), 0);
});
await test('rows against a model, through thousands of deletions', async load => {
  const { start } = await load(`pub table Player { name: text, x: int }
table Pet { of: Player, n: int }
pub fn join(name: text) -> Player { let p = new Player(name, 0); new Pet(p, 1); return p }
pub fn step(p: Player, by: int) { p.x += by }
pub fn leave(ps: [Player]) { for p in ps { delete p }; commit }
pub fn players() -> [Player] = [p for p in Player]
pub fn pets() -> int = len(Pet)`); const { R } = dice(7, 2654435761);
  for (let round = 0; round < 12; round++) {
    const w = await start(), held = [], here = [];
    for (let k = 0; k < 300; k++) {
      const q = R(10); if (q < 5) { const name = `p${round}_${k}`, m = { row: w.join(name), name, x: 0, gone: false }; held.push(m); here.push(m); } else if (q < 7 && here.length) { const out = Array.from({ length: Math.min(1 + R(3), here.length) }, () => here.splice(R(here.length), 1)[0]); w.leave(out.map(m => m.row)); for (const m of out) m.gone = true; } else if (here.length) { const m = here[R(here.length)]; w.step(m.row, 5); m.x += 5; }
      if (k % 15 === 0) { for (const m of held) { assert.equal(m.row.gone, m.gone); if (!m.gone) assert.deepEqual([m.row.name, m.row.x], [m.name, m.x]); } const ps = w.players(); assert.equal(ps.length, here.length); ps.forEach((p, i) => assert.equal(p, here[i].row)); assert.equal(w.pets(), here.length); }
    } assert.equal(w.$end(), 0);
  }
});

const TRIES = `pub table Team { load: int = 0, jobs: back Job.team }
pub table Job { team: Team, hours: int, best: int = 0, note: int = 0 }
pub fn fill(teams: int, jobs: int) { let ts = [new Team() for i in 0..teams]; for i in 0..jobs { new Job(ts[i * 7 % teams], i * 31 % 17 + 1) } }
pub fn ask() -> int {
  var all = 0
  par for j in Job {
    j.best = attempt { var low = 1000000; for t in Team { j.team = t; t.load += j.hours; let s = sum(q.hours for q in t.jobs) + t.load; if s < low { low = s } }; reject low }
    j.note = attempt { delete j.team; reject len("{j.hours} of {[q.hours for q in Job where doomed(q)]}") }
    all += j.best
  }
  return all
}
pub fn sum_up() -> int { var h = 7; for j in Job { h = (h * 31 + j.best + j.hours + j.note) % 1000003 }; return h }
pub fn breaks(at: int, never: int) -> int {
  var all = 0; var n = 0; for j in Job { j.best = n; n += 1 }
  par for j in Job { all += attempt { var s = 0; for t in Team { j.team = t; s += len(t.jobs) }; assert(j.best != at); while j.best == never { s += 1 }; reject s } }
  return all
}`;
await test('a loop that tries things uses workers, and the answers and mistakes stay the same', async load => {
  const { start, Stopped } = await load(TRIES), post = Worker.prototype.postMessage;
  // Asks, and says what became of the work that was sent to workers. Whether the program had to wait for them says nothing: now and then they are through before it looks
  const sent = f => { const jobs = new Set(); Worker.prototype.postMessage = function (m, ...more) { if (m.C) jobs.add(m); return post.call(this, m, ...more); }; try { const all = f(), done = [...jobs].filter(j => !Atomics.load(j.C, 2) && Array.from(j.C.subarray(3)).every(x => x === 1)); return [all, !jobs.size ? 'nothing was sent' : done.length < jobs.size ? 'a worker stopped' : 'workers did it']; } finally { Worker.prototype.postMessage = post; } };
  for (const w of [await start({ workers: 3 }), await start({ workers: 2 })]) { // both worlds use the same threads
    const alone = await start(); w.fill(40, 1500); alone.fill(40, 1500); assert.deepEqual(sent(() => alone.ask()), [alone.ask(), 'nothing was sent']);
    for (let i = 0; i < 3; i++) { assert.deepEqual(sent(() => w.ask()), [alone.ask(), 'workers did it']); assert.equal(w.sum_up(), alone.sum_up()); w.fill(3, 100); alone.fill(3, 100); }
    assert.equal(w.breaks(-1, -1), alone.breaks(-1, -1)); assert.equal(w.$end(), 0); assert.equal(alone.$end(), 0);
  }
  const plain = await start(); plain.fill(40, 3000); let said; try { plain.breaks(2000, -1); } catch (e) { said = e; } assert.ok(said instanceof Stopped && said.line === 16, said);
  for (let i = 0; i < 3; i++) { // a row after the mistake never ends. A plain `for` doesn't get there
    const w = await start({ workers: 3 }); w.fill(40, 3000); const ok = w.ask(); says(() => w.breaks(2000, 2100 + i), 'Stopped', said.message); says(() => w.ask(), 'Stopped', 'this world stopped earlier'); const next = await start({ workers: 3 }); next.fill(40, 3000); assert.equal(next.ask(), ok);
  }
  for (const workers of [-1, 1.5, '3']) await assert.rejects(start({ workers }), { name: 'TypeError', message: 'start: `workers` needs a whole number that is not negative' });
  const shared = globalThis.SharedArrayBuffer, warn = console.warn, warned = []; try { delete globalThis.SharedArrayBuffer; console.warn = s => warned.push(s); const { start } = await load(TRIES + '\n// again'), w = await start({ workers: 3 }); w.fill(40, 1500); assert.equal(w.ask(), await start().then(a => { a.fill(40, 1500); return a.ask(); })); assert.equal(warned.length, 1); assert.match(warned[0], /not cross-origin isolated/); } finally { globalThis.SharedArrayBuffer = shared; console.warn = warn; }
});

// ---- random programs: made-up types, a function that gives a value back unchanged, and a table that stores it
const bad0 = bad, from = +(process.argv[2] || 1), many = +(process.argv[3] || 60); let echoes = 0;
for (let seed = from; seed < from + many; seed++) {
  const { R, pick, chance } = dice(seed, 1540483477), defs = []; let id = 0;
  const type = d => { const k = R(d > 2 ? 8 : 15); if (k < 8) return pick([['int'], ['float'], ['text'], ['bool'], ['byte'], ['i32'], ['f32'], ['text']]); if (k < 11) return ['list', type(d + 1)]; if (k === 11) { let of = type(d + 1); while (of[0] === 'opt') of = of[1]; return ['opt', of]; } if (k === 12) return ['row'];
    const fields = n => Array.from({ length: n }, (_, i) => [pick(['a', 'b', 'c', 'x', 'name', 'constructor', 'length', 'v']) + i, type(d + 1)]); const my = id++; if (k === 13) { const t = ['struct', `S${my}`, fields(1 + R(4))]; defs.push(`struct ${t[1]} { ${t[2].map(([n, u]) => `${n}: ${name(u)}`).join(', ')} }`); return t; }
    const t = ['enum', `E${my}`, Array.from({ length: 1 + R(4) }, (_, i) => [`V${my}_${i}`, chance(60) ? fields(1 + R(3)) : []])]; defs.push(`enum ${t[1]} { ${t[2].map(([v, fs]) => v + (fs.length ? `(${fs.map(([n, u]) => `${n}: ${name(u)}`).join(', ')})` : '')).join(', ')} }`); return t; };
  const name = t => ({ list: () => `[${name(t[1])}]`, opt: () => `${name(t[1])}?`, row: () => 'P', struct: () => t[1], enum: () => t[1] })[t[0]]?.() ?? t[0];
  const value = (t, rows) => { switch (t[0]) { case 'int': return pick([0, -1, R(1000), 2 ** 53 - 1, -(2 ** 53 - 1), 2 ** 32 + R(9), -(2 ** 31)]); case 'i32': return pick([0, 2 ** 31 - 1, -(2 ** 31), R(100)]); case 'byte': return R(256); case 'float': return pick([0.1, -0, 1e300, Infinity, NaN, R(100) / 7]); case 'f32': return pick([0.5, -2, Math.fround(0.1), Infinity]); case 'bool': return chance(50); case 'text': return pick(['', 'a', '\ufeffb', 'héé 🐸', 'x'.repeat(R(200)), '\0\n"', '{b}']); case 'list': return Array.from({ length: pick([0, 1, 2, 5]) }, () => value(t[1], rows)); case 'opt': return chance(30) ? null : value(t[1], rows); case 'row': return pick(rows);
    case 'struct': return Object.fromEntries(t[2].map(([n, u]) => [n, value(u, rows)])); case 'enum': { const [v, fs] = pick(t[2]); return t[2].every(x => !x[1].length) ? v : { kind: v, ...Object.fromEntries(fs.map(([n, u]) => [n, value(u, rows)])) }; } } };
  const ts = Array.from({ length: 4 }, () => type(0)), src = () => `${defs.join('\n')}\npub table P { n: int }\npub fn row(n: int) -> P = new P(n)\n${ts.map((t, i) => `pub table T${i} { v: ${name(t)}, n: int }\npub fn echo${i}(v: ${name(t)}) -> ${name(t)} = v\npub fn keep${i}(v: ${name(t)}) -> T${i} = new T${i}(v, ${i})\npub fn many${i}(v: ${name(t)}, n: int) -> [${name(t)}] = [v for i in 0..n]`).join('\n')}\npub fn settle(p: P) { delete p; commit }\n`;
  try {
    for (const runtime of Object.keys(RUNTIMES)) { const { start } = await load(src(), runtime), w = await start(), rows = [0, 1, 2].map(n => w.row(n)), extra = w.row(9); for (let k = 0; k < 6; k++) for (let i = 0; i < 4; i++) { const v = value(ts[i], rows); assert.deepEqual(w[`echo${i}`](v), v); const kept = w[`keep${i}`](v); assert.deepEqual(kept.v, v); if (k === 3 && i === 0) w.settle(extra); assert.deepEqual(kept.v, v); assert.deepEqual(w[`many${i}`](v, 2), [v, v]); assert.equal(kept.n, i); echoes += 5; } assert.equal(w.$end(), 0); }
  } catch (e) { if (bad++ < 3) { fs.writeFileSync(`/tmp/js-${seed}.rv`, src()); console.log(`seed ${seed} /tmp/js-${seed}.rv\n${String(e.stack).split('\n').slice(0, 12).join('\n').slice(0, 1200)}`); } }
}
console.log(`${n - bad0} of ${n} checks of the border to JavaScript pass, and ${echoes} random values came back unchanged${bad ? `; ${bad} problems` : ''}`); process.exit(bad ? 1 : 0);
