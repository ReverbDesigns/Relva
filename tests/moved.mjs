// Loops that emit_wasm.js moves into functions of their own.   node tests/moved.mjs [first seed] [how many]
// Random low-level code, with jumps in every direction and values that survive from one round to the next, has to end in the same state whether its loops moved or not.
import { emitWasm } from '../src/emit_wasm.js'; import { dice } from './random/common.mjs';
const from = +(process.argv[2] || 1), n = +(process.argv[3] || 3000), T = ['i32', 'i64', 'f64']; let moved = 0, bad = 0;
const L = (t, id) => ({ k: 'l', t, id }), C = (t, v) => ({ k: 'c', t, v }), B = (t, op, a, b) => ({ k: 'b', t, op, a, b }), set = (id, e) => ({ s: 'set', id, e });
function make(seed) {
  const { R, pick, chance } = dice(seed, 2246822519), locals = Array.from({ length: 5 + R(6) }, () => pick(T)); let label = 0; const last = locals.length, fuel = locals.push('i32') - 1, busy = new Set(), pool = locals.map((_, i) => i).slice(0, last), shown = pool.filter(() => chance(60)); // `busy`: the variables of the ranged loops around, which nothing changes. `shown`: what the program tells at the end
  const of = t => pool.filter(i => locals[i] === t), con = t => C(t, t === 'i64' ? BigInt(R(9) - 3) : R(9) - 3);
  const ex = (t, d = 0) => { const k = R(d > 2 ? 5 : 9), vs = of(t); return k < 4 && vs.length ? L(t, pick(vs)) : k < 5 ? con(t) : k < 8 ? B(t, pick(['add', 'sub', 'mul']), ex(t, d + 1), ex(t, d + 1)) : { k: 'sel', t, c: cond(d + 1), a: ex(t, d + 1), b: ex(t, d + 1) }; };
  const cond = d => { const t = pick(T); return B('i32', pick(['lt', 'gt', 'eq', 'ne', 'ge']), ex(t, d), ex(t, d)); }, free = t => of(t).filter(i => !busy.has(i)), state = () => ({ s: 'ret', es: [fuel, ...shown].map(i => L(locals[i], i)) });
  const stmt = (d, around) => {
    const k = R(d > 3 ? 12 : 22), t = pick(T), vs = free(t);
    if (k < 8) return vs.length ? [set(pick(vs), ex(t))] : [];
    if (k === 8 && around.length) return [{ s: 'brif', c: cond(0), lb: pick(around) }]; if (k === 9 && around.length && d) return [{ s: 'if', c: cond(0), a: [...body(d + 1, around), { s: 'br', lb: pick(around) }], b: [] }];
    if (k === 10) return chance(12) ? [{ s: 'if', c: cond(0), a: [state()], b: [] }] : []; if (k === 11) { const two = [...free('i64').slice(0, 1), ...free('f64').slice(0, 1)]; return two.length === 2 ? [{ s: 'call', f: 'two', args: [ex('i64'), ex('f64')], rets: two }] : []; }
    if (k < 15) return [{ s: 'if', c: cond(0), a: body(d + 1, around), b: chance(50) ? body(d + 1, around) : [] }]; if (k === 15) { const lb = 'b' + label++; return [{ s: 'blk', lb, body: body(d + 1, [...around, lb]) }]; }
    if (k < 19) { const lb = 'l' + label++, out = 'o' + label++; return [{ s: 'blk', lb: out, body: [{ s: 'loop', lb, body: [{ s: 'brif', c: B('i32', 'lt', L('i32', fuel), C('i32', 1)), lb: out }, set(fuel, B('i32', 'sub', L('i32', fuel), C('i32', 1))), ...inside(() => body(d + 1, [...around, lb, out])), ...(chance(80) ? [{ s: 'br', lb }] : [])] }] }]; }
    const it = pick(['i32', 'i64']), ids = free(it), own = chance(75) || !ids.length, id = own ? locals.push(it) - 1 : pick(ids), num = x => C(it, it === 'i64' ? BigInt(x) : x), lb = 'b' + label++, out = 'o' + label++, at = pick(of(it)) ?? id; busy.add(id); if (own) pool.push(id);
    const hi = chance(20) && at !== id && !busy.has(at) ? L(it, at) : num(R(d ? 5 : 40)); if (hi.k === 'l') busy.add(at); const step = it === 'i32' && hi.k === 'c' && chance(25) ? 2 : undefined; if (step) hi.v &= ~1; // the compiler only counts in steps up to a multiple
    const last = it === 'i64' && chance(40), top = last && hi.k === 'c' && chance(40); // up to and with `hi`, sometimes the largest number there is
    const s = { s: 'blk', lb: out, body: [set(fuel, B('i32', 'sub', L('i32', fuel), C('i32', 1))), { s: 'brif', c: B('i32', 'lt', L('i32', fuel), C('i32', 1)), lb: out }, ...(hi.k === 'l' ? [{ s: 'brif', c: B('i32', 'gt', hi, num(60)), lb: out }] : []), { s: 'for', t: it, id, lo: top ? C(it, 2n ** 63n - 1n - BigInt(R(d ? 5 : 40))) : num(hi.k === 'l' ? 0 : R(3) * 2), hi: top ? C(it, 2n ** 63n - 1n) : hi, step, last, body: [{ s: 'blk', lb, body: inside(() => body(d + 1, [...around, lb, out])) }] }] };
    busy.delete(id); if (own) pool.splice(pool.indexOf(id), 1); if (hi.k === 'l') busy.delete(at); return [s];
  };
  const body = (d, around) => Array.from({ length: 1 + R(d ? 4 : 7) }, () => stmt(d, around)).flat();
  const inside = f => { const was = pool.length; for (let k = R(4); k > 0; k--) pool.push(locals.push(pick(T)) - 1); const r = f(); pool.length = was; return r; }; // a loop often has values of its own, and may read them before it sets them: then they come from the round before
  const main = [...locals.slice(0, last).map((t, i) => chance(60) ? [set(i, con(t))] : []).flat(), set(fuel, C('i32', 3000)), ...body(0, []), state()];
  return user => ({ funcs: [{ name: 'main', user, params: [], rets: [fuel, ...shown].map(i => locals[i]), locals: [...locals], body: structuredClone(main) }, { name: 'two', params: [0, 1], rets: ['i64', 'f64'], locals: ['i64', 'f64'], body: [{ s: 'ret', es: [B('i64', 'add', L('i64', 0), C('i64', 1n)), B('f64', 'mul', L('f64', 1), C('f64', 0.5))] }] }], globals: [], cols: [], stores: [], texts: [], lists: [], tables: [], main: 'main', frame: null });
}
const memory = new WebAssembly.Memory({ initial: 1 }), run = prog => { const { bytes } = emitWasm(prog); return new WebAssembly.Instance(new WebAssembly.Module(bytes), { rt: { memory }, env: { db: 0 } }).exports.main(); };
for (let seed = from; seed < from + n && bad < 5; seed++) {
  const prog = make(seed), a = [run(prog(false))].flat(), p = prog(true), b = [run(p)].flat(); moved += p.funcs.length - 2;
  const i = a.findIndex((x, i) => !Object.is(x, b[i])); if (i >= 0) { bad++; console.log(`seed ${seed}: value ${i} is ${b[i]}, but without moving any loop it is ${a[i]}\n${JSON.stringify(prog(true).funcs[0].body, (k, v) => typeof v === 'bigint' ? `${v}n` : v).slice(0, 1500)}`); }
}
console.log(bad ? `at least ${bad} of ${n} random pieces of code change when their loops move` : `${n} random pieces of code do the same after ${moved} of their loops moved`); process.exit(bad ? 1 : 0);
