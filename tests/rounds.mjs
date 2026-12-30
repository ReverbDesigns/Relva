// Which rows are there in a loop?   node tests/rounds.mjs [first seed] [how many programs] [every n-th also natively]
// Small random programs, mostly loops in loops, with `break`, `continue`, `return`, commits, new rows, copies, functions that hand a row back, and questions. For each one, `flow` follows every way through it, round by round until nothing changes any more, and says in which lines a row may be gone. The compiler has to refuse just the programs with such a line, and to name only such lines. What it accepts has to give what the model says.
// Some programs have mistakes in other lines as well, and then the messages have to name these too, and no others. `q` is a struct with a row in it. An `attempt` that may succeed can leave new rows behind, or take them back.
// The same few statements stand in different places: at the top, in functions with and without types, which may have to hand the rows back, in a question, and behind a condition that only the second look understands. Rows go for good, only in questions, or never.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate } from '../src/host.js';
const here = path.dirname(fileURLToPath(import.meta.url)), windows = process.platform === 'win32';

// ---- programs
const isS = v => /^[qz]/.test(v), row = v => (isS(v) ? `${v}.a` : v); // `q` and `z1` are structs
export function makeRounds(seed) {
  let x = (seed * 2654435761) >>> 0 || 1, uid = 0; const R = n => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; }, chance = p => R(100) < p, pick = l => l[R(l.length)];
  const goes = pick(['gone', 'gone', 'gone', 'gone', 'asks', 'never']), place = pick(['top', 'top', 'fn', 'fn', 'plain fn', 'plain fn', 'hands back', 'hands back plainly', 'question', 'behind']), first = R(1000), size = pick([2, 3, 3, 4, 5]), quiet = chance(30), struct = chance(35), sloppy = chance(12);
  // `c`: vars, in a loop?, in a question?, may it `return`?, depth
  const some = (c, n) => { const vars = [...c.vars], out = []; for (let i = 0; i < n; i++) { const s = one({ ...c, vars }); out.push(s); if (s.k === 'let') vars.push(s.v); if (['break', 'continue', 'return'].includes(s.k)) break; } return out; }, count = c => 1 + R(c.depth > 1 ? 2 : size);
  const commits = c => goes !== 'asks' || c.ask ? 'clear' : 'plain';
  const one = c => {
    const v = pick(c.vars), k = R(100), d = { ...c, depth: c.depth + 1 }, like = pick(c.vars.filter(w => isS(w) === isS(v))), rows = c.vars.filter(w => !isS(w));
    if (sloppy && chance(8)) return { k: 'oops', v: chance(40) ? v : null }; if (struct && chance(12)) return { k: pick(['wrap', 'unwrap', 'part']), v: pick(rows), q: pick(c.vars.filter(isS)), n: R(9) };
    if (!c.ask && chance(6) && c.depth < 3) { const t = { ...d, loop: false, back: false, still: true }; return { k: 'try', a: some(t, count(d)), b: some(t, R(2)), or: some({ ...d, still: c.still }, R(3)) }; }
    if (c.still && ((k >= 14 && k < 30) || (k >= 54 && k < 60) || (k >= 86 && k < 90))) return { k: 'new', v, n: R(100) }; const on = !c.still && chance(12) ? commits(c) : null;
    if (k < 14) return { k: 'use', v }; if (k < 30) return { k: 'commit', how: commits(c), by: chance(25) }; if (k < 48) return { k: 'new', v, n: R(100) }; if (k < 54) return { k: 'copy', v, w: like }; if (k < 60) return { k: 'hand', v, how: commits(c) }; if (k < 63) return { k: 'look', v }; if (k < 67) return { k: 'let', v: `${isS(v) ? 'z' : 'y'}${uid++}`, w: chance(60) ? v : null, n: R(100), typed: chance(50) };
    if (c.loop && k < 77) return { k: pick(['break', 'continue']) }; if (c.back && k < 79) return { k: 'return' }; if (c.depth > 3) return { k: 'use', v };
    if (k < 84) return { k: 'if', on, a: some(d, count(d)), b: chance(50) ? some(d, count(d)) : null }; if (k < 86) return { k: 'match', on, arms: [0, 1, 2].map(() => some(d, count(d))) }; if (k < 90 && !c.ask) return { k: 'ask', body: some({ ...d, loop: false, back: false, ask: true }, count(d)) };
    return loop(c);
  };
  const loop = c => { const d = { ...c, depth: c.depth + 1, loop: true }; const k = pick(['for', 'for', 'while', 'true']); return { k, on: k === 'while' && !c.still && chance(30) ? commits(c) : null, n: 1 + R(3), body: some(d, 1 + R(size + 1)) }; };
  const c = { vars: struct ? ['d', 'e', 'q'] : ['d', 'e'], depth: 0, loop: false, ask: place === 'question', back: /fn|hands/.test(place) }, body = [...some(c, R(3)).filter(s => s.k !== 'return'), loop(c), ...some(c, R(3))];
  // Nothing may stand behind a line that ends the block, or behind a loop that never ends
  const trim = ss => { for (let i = 0; i < ss.length; i++) if (ends(ss[i])) { ss.length = i + 1; return true; } return false; };
  const leaves = ss => ss.some(s => s.k === 'break' || (s.k === 'if' && (leaves(s.a) || (s.b && leaves(s.b)))) || (s.k === 'try' && leaves(s.or)) || (s.k === 'match' && s.arms.some(leaves)));
  const ends = s => { switch (s.k) { case 'break': case 'continue': case 'return': return true; case 'if': { const a = trim(s.a), b = s.b && trim(s.b); return !!(a && b); } case 'match': return s.arms.map(trim).every(Boolean); case 'ask': if (trim(s.body)) s.body = [{ k: 'use', v: 'd' }]; return false; case 'try': if (trim(s.a)) s.a = []; if (trim(s.b)) s.b = []; trim(s.or); return false; case 'for': case 'while': trim(s.body); return false; case 'true': trim(s.body); return !leaves(s.body); default: return false; } };
  let over = trim(body); if (over && !/fn|hands/.test(place)) { body.pop(); over = false; }
  return { seed, goes, place, first, quiet, struct, body, over };
}

// ---- which rows may be gone? A state says it for each variable: 0 is there, 1 may be gone. With `var y = d` and no type, `y` is an `A?` for good if `d` may be gone, and that is 2. If `d` only looks so to somebody who doesn't know what stays, `y` may be either, and then a line that gives it a row which may be gone is in `either`. `null` is a place that nothing reaches
export function flow(p) {
  let wrong = new Set(); const either = new Set(), open = new Set(), wipes = p.goes !== 'never', join = (a, b) => { if (!a) return b; if (!b) return a; const r = new Map(a); for (const [v, g] of b) r.set(v, Math.max(r.get(v), g)); return r; }, same = (a, b) => [...a].every(([v, g]) => g === b.get(v)), held = (s, v) => (s.get(v) === 2 ? 2 : 0), use = (v, s, at) => { if (s.get(v)) wrong.add(at); }, all = (ss, s, c) => { for (const x of ss) { if (!s) return null; s = go(x, s, c); } return s; };
  const taken = (s, c) => (wipes && (p.goes === 'gone' || c.ask) ? new Map([...s].map(([v, g]) => [v, Math.max(g, 1)])) : s), scoped = (ss, s, c) => { const e = all(ss, s, c); return e && new Map([...e].filter(([v]) => s.has(v))); };
  const go = (x, s, c) => {
    const only = m => m && new Map([...m].filter(([v]) => s.has(v)));
    switch (x.k) {
      case 'use': use(x.v, s, x.at); return s;
      case 'commit': return taken(s, c);
      case 'new': return new Map(s).set(x.v, held(s, x.v));
      case 'copy': if (open.has(x.v)) { if (s.get(x.w) && !held(s, x.v)) either.add(x.at); return new Map(s).set(x.v, Math.max(held(s, x.v), Math.min(s.get(x.w), 1))); } use(x.w, s, x.at); return new Map(s).set(x.v, 0);
      case 'let': if (x.w && x.typed) use(x.w, s, x.at); if (x.w && !x.typed) open.add(x.v); return new Map(s).set(x.v, x.w && !x.typed && s.get(x.w) ? 2 : 0);
      case 'hand': use(x.v, s, x.at); return new Map(taken(s, c)).set(x.v, held(s, x.v));
      case 'look': return s;
      case 'oops': wrong.add(x.at); return x.v ? new Map(s).set(x.v, held(s, x.v)) : s;
      case 'wrap': use(x.v, s, x.at); return new Map(s).set(x.q, held(s, x.q));
      case 'unwrap': use(x.q, s, x.at); return new Map(s).set(x.v, held(s, x.v));
      case 'part': use(x.q, s, x.at); use(x.v, s, x.at); return s;
      case 'try': { const e = scoped([...x.a, ...x.b], s, {}); return join(e, scoped(x.or, s, c)); }
      case 'if': { const t = x.on ? taken(s, c) : s; return join(scoped(x.a, t, c), x.b ? scoped(x.b, t, c) : t); }
      case 'match': { const t = x.on ? taken(s, c) : s; return x.arms.map(a => scoped(a, t, c)).reduce(join); }
      case 'ask': all(x.body, s, { ask: true }); return s;
      case 'break': c.breaks.push(s); return null;
      case 'continue': c.nexts.push(s); return null;
      case 'return': c.ends?.(s, x.at); return null;
      // Only the last look at a round counts, because only then it's clear what is in doubt. A `while true` counts as left at its start too, although it is left only by `break`
      default: { for (let head = s; ;) { const was = new Set(wrong), l = { ...c, breaks: [], nexts: [] }, out = x.on && x.k === 'while' ? taken(head, c) : head, end = scoped(x.body, out, l), next = [end, ...l.nexts.map(only)].reduce(join, head); if (same(next, head)) return x.k === 'true' && !l.breaks.length ? null : l.breaks.map(only).reduce(join, out); head = next; wrong = was; } }
    }
  };
  const back = /hands/.test(p.place) ? (s, at) => { for (const v of ['d', 'e']) if (s.get(v)) wrong.add(at); } : null, end = all(p.body, new Map([['d', 0], ['e', 0], ...(p.struct ? [['q', 0]] : [])]), { ask: p.place === 'question', ends: back }); if (end) { back?.(end, p.last); if (p.end) for (const [v, at] of p.end) use(v, end, at); }
  return { wrong, either };
}

// ---- as text. Each statement notes its line in `at`
const uses = (ss, f) => ss?.some(s => f(s) || [s.a, s.b, s.or, s.body, ...(s.arms ?? [])].some(x => uses(x, f)));
export function write(p) {
  const lines = [], put = (d, s) => { lines.push('  '.repeat(d) + s); return lines.length; }, types = !/plain/.test(p.place), A = p.goes === 'gone';
  const sum = v => `s = (s * 31 + ${row(v)}.n) % 9973`, fresh = (v, n) => (isS(v) ? `S(new A(${n}), 1)` : `new A(${n})`), flips = x => (x.on ? (x.on === 'clear' && p.goes !== 'never' ? 'wiped(mut t)' : 'passed(mut t)') : 'flip(mut t)'), wipe = how => (how === 'clear' && p.goes !== 'never' ? 'clear A; commit' : 'commit');
  const st = (x, d) => {
    const block = (ss, d) => ss.forEach(s => st(s, d));
    switch (x.k) {
      case 'use': x.at = put(d, sum(x.v)); break;
      case 'commit': x.at = put(d, x.by && !(p.goes === 'asks' && x.how === 'clear') ? 'wipe()' : wipe(x.how)); break;
      case 'new': x.at = put(d, `${x.v} = ${fresh(x.v, x.n)}`); break;
      case 'oops': x.at = put(d, x.v ? `${x.v} = no${lines.length}()` : `print(no${lines.length})`); break;
      case 'wrap': x.at = put(d, `${x.q} = S(${x.v}, ${x.n})`); break;
      case 'unwrap': x.at = put(d, `${x.v} = ${x.q}.a`); break;
      case 'part': x.at = put(d, `${x.q}.a = ${x.v}`); break;
      case 'try': x.at = put(d, 'attempt {'); block(x.a, d + 1); put(d + 1, 'if flip(mut t) { reject }'); block(x.b, d + 1); put(d, '} else {'); block(x.or, d + 1); put(d, '}'); break;
      case 'copy': x.at = put(d, `${x.v} = ${x.w}`); break;
      case 'let': x.at = put(d, `var ${x.v}${x.typed ? (isS(x.v) ? ': S' : ': A') : ''} = ${x.w ?? fresh(x.v, x.n)}`); break;
      case 'hand': x.at = put(d, `${x.how === 'clear' && p.goes !== 'never' ? 'renew' : 'bump'}${isS(x.v) ? 's' : ''}(mut ${x.v})`); break;
      case 'look': x.at = put(d, `if let x = ${x.v} { ${sum(isS(x.v) ? 'x.a' : 'x')} } else { s += 1 }`); break;
      case 'if': x.at = put(d, `if ${flips(x)} {`); block(x.a, d + 1); if (x.b) { put(d, '} else {'); block(x.b, d + 1); } put(d, '}'); break;
      case 'match': x.at = put(d, x.on ? `match ${flips(x).replace('ed(', 'ed_to(')} {` : 'match t % 3 {'); x.arms.forEach((a, i) => { put(d + 1, `${i < 2 ? i : '_'} => {`); block(a, d + 2); put(d + 1, i < 2 ? '};' : '}'); }); put(d, '}'); break;
      case 'ask': x.at = put(d, 's += attempt {'); block(x.body, d + 1); put(d + 1, 'reject s'); put(d, '}'); put(d, 's = s % 9973'); break;
      case 'for': x.at = put(d, `for i in 0..${x.n} {`); block(x.body, d + 1); put(d, '}'); break;
      case 'while': x.at = put(d, `while ${flips(x)} {`); block(x.body, d + 1); put(d, '}'); break;
      case 'true': x.at = put(d, 'while true {'); block(x.body, d + 1); put(d, '}'); break;
      case 'return': x.at = put(d, 'return s'); break;
      default: x.at = put(d, x.k);
    }
  };
  put(0, 'table A { n: int }'); put(0, 'table B { n: int }'); put(0, 'struct S { a: A, k: int }'); put(0, 'fn flip(mut t: int) -> bool { t = (t * 17 + 5) % 1009; return t % 3 > 0 }'); put(0, 'fn num(x) { return x.n }');
  put(0, `fn wipe() { ${wipe(p.goes === 'gone' ? 'clear' : 'plain')} }`); put(0, `fn bump(mut x: A) { let k = x.n; commit; x = new A(k + 5) }`); if (p.goes === 'gone' || (p.goes === 'asks' && uses(p.body, s => s.k === 'hand' && !isS(s.v) && s.how === 'clear'))) put(0, 'fn renew(mut x: A) { let k = x.n; delete x; commit; x = new A(k + 5) }');
  const has = f => uses(p.body, f), hard = p.goes !== 'never';
  for (const [name, how, kills] of [['wiped', 'clear', true], ['passed', 'plain', false]]) { const on = (s, to) => s.on && (s.on === 'clear' && hard) === kills && (s.k === 'match') === to, does = `${kills ? 'clear A; ' : ''}commit`; if (has(s => on(s, false))) put(0, `fn ${name}(mut t: int) -> bool { ${does}; return flip(mut t) }`); if (has(s => on(s, true))) put(0, `fn ${name}_to(mut t: int) -> int { ${does}; return t % 3 }`); }
  if (has(s => s.k === 'hand' && isS(s.v) && !(s.how === 'clear' && hard))) put(0, 'fn bumps(mut x: S) { let k = x.a.n; commit; x = S(new A(k + 5), 1) }'); if (has(s => s.k === 'hand' && isS(s.v) && s.how === 'clear' && hard)) put(0, 'fn renews(mut x: S) { let k = x.a.n; delete x.a; commit; x = S(new A(k + 5), 1) }');
  const body = d => p.body.forEach(s => st(s, d)); p.end = null; // a function that deletes counts even if nobody calls it
  if (/fn|hands/.test(p.place)) {
    const back = /hands/.test(p.place), T = types ? ': A' : ''; put(0, back ? `fn go(mut d${T}, mut e${T}, mut t: int) -> int {` : `fn go(d0${T}, e0${T}, t0: int) -> int {`); if (!back) put(1, 'var d = d0; var e = e0; var t = t0'); put(1, 'var s = 0'); if (p.struct) put(1, 'var q = S(d, 3)'); body(1); if (!p.over) p.last = put(1, 'return s'); put(0, '}');
    put(0, 'var a = new A(1); var b = new A(2)'); put(0, `var t = ${p.first}`); if (back) { put(0, 'print(go(mut a, mut b, mut t))'.replace('print(', 'let r = ').slice(0, -1)); put(0, 'print(r, a.n, b.n)'); } else { put(0, 'let r = go(a, b, t)'); put(0, 'print(r)'); }
  } else {
    put(0, 'var d = new A(1); var e = new A(2)'); put(0, `var t = ${p.first}`); put(0, 'var s = 0'); if (p.struct) put(0, 'var q = S(d, 3)'); let d = 0;
    if (p.place === 'behind') { put(0, 'let b = new B(3)'); put(0, 'commit'); put(0, `d = new A(1); e = new A(2)${p.struct ? '; q = S(d, 3)' : ''}`); put(0, 'if num(b) == 3 {'); d = 1; } if (p.place === 'question') { put(0, 's = attempt {'); d = 1; }
    body(d); if (d && p.place === 'question') { put(1, 'reject s'); put(0, '}'); } if (!p.quiet && p.place !== 'question') p.end = ['d', 'e', ...(p.struct ? ['q'] : [])].map(v => [v, put(d, sum(v))]); if (p.place === 'behind') put(0, '}'); put(0, 'print(s)');
  }
  if (p.goes !== 'never') { if (p.goes === 'gone') { put(0, 'clear A'); put(0, 'commit'); } else put(0, 'print(attempt { clear A; commit; reject len(A) })'); }
  return lines.join('\n') + '\n';
}

// ---- what comes out? `null`: it takes too long
export function run(p) {
  let left = 3000, rows = new Set(); const Gone = class {}, Long = class {}, env = { v: {}, s: 0, t: p.first }, make = n => { const r = { n }; rows.add(r); return r; }, of = x => (x?.a ?? x), there = v => rows.has(of(env.v[v])), get = v => { if (!there(v)) throw new Gone(); return env.v[v]; }, fresh = (v, n) => (isS(v) ? { a: make(n) } : make(n)), num = v => of(get(v)).n, copy = v => (env.v[v]?.a ? { ...env.v[v] } : env.v[v]), add = n => { env.s = (env.s * 31 + n) % 9973; }, flip = () => { env.t = (env.t * 17 + 5) % 1009; return env.t % 3 > 0; };
  const wipes = (x, ask) => { if (x.on && clears(x.on, ask)) rows.clear(); };
  const clears = (how, ask) => p.goes === 'gone' || (p.goes === 'asks' && ask && how === 'clear');
  const save = () => ({ v: Object.fromEntries(Object.keys(env.v).map(v => [v, copy(v)])), s: env.s, t: env.t, rows: new Set(rows) }), back = was => { env.v = was.v; env.s = was.s; env.t = was.t; rows = was.rows; };
  const all = (ss, ask) => { for (const x of ss) { const how = go(x, ask); if (how) return how; } };
  const go = (x, ask) => {
    if (left-- < 0) throw new Long();
    switch (x.k) {
      case 'use': add(num(x.v)); break; case 'wrap': env.v[x.q] = { a: get(x.v) }; break; case 'unwrap': env.v[x.v] = get(x.q).a; break; case 'part': get(x.q).a = get(x.v); break; case 'commit': if (clears(x.how, ask)) rows.clear(); break; case 'new': env.v[x.v] = fresh(x.v, x.n); break; case 'copy': env.v[x.v] = copy(x.w); break; case 'let': if (x.typed && x.w) get(x.w); env.v[x.v] = x.w ? copy(x.w) : fresh(x.v, x.n); break;
      case 'hand': { const r = of(get(x.v)); if (clears(x.how, ask)) rows.delete(r); env.v[x.v] = fresh(x.v, r.n + 5); break; }
      case 'try': { const was = save(); all(x.a, ask); if (!flip()) { all(x.b, ask); break; } back(was); return all(x.or, ask); }
      case 'look': if (there(x.v)) add(num(x.v)); else env.s += 1; break; case 'if': wipes(x, ask); return flip() ? all(x.a, ask) : x.b && all(x.b, ask); case 'match': wipes(x, ask); return all(x.arms[Math.min(env.t % 3, 2)], ask);
      case 'ask': { const was = save(); all(x.body, true); const q = env.s; back(was); env.s = (env.s + q) % 9973; break; }
      case 'for': case 'while': case 'true': for (let i = 0; ; i++) { if (left-- < 0) throw new Long(); if (x.k === 'while') wipes(x, ask); if (x.k === 'for' ? i >= x.n : x.k === 'while' && !flip()) return; const how = all(x.body, ask); if (how === 'break') return; if (how === 'return') return how; }
      default: return x.k;
    }
  };
  try {
    env.v.d = make(1); env.v.e = make(2); if (p.struct) env.v.q = { a: env.v.d }; const hands = /hands/.test(p.place), first = [env.s, env.t]; let out;
    if (p.place === 'question') { all(p.body, true); out = env.s; } else { const how = all(p.body, false); if (!how && p.end) for (const [v] of p.end) add(num(v)); out = env.s; }
    const text = [hands ? `${out} ${get('d').n} ${get('e').n}` : `${out}`]; if (p.goes === 'asks') text.push('0'); return text.join('\n') + '\n';
  } catch (e) { if (e instanceof Long) return null; if (e instanceof Gone) return 'gone'; throw e; }
}

// ---- compare
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const from = +(process.argv[2] || 1), many = +(process.argv[3] || 3000), every = +(process.argv[4] ?? 100), RUNTIMES = ['../runtime/rt.wasm', 'rt-check.wasm'].map(f => new WebAssembly.Module(fs.readFileSync(path.join(here, f)))), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-rounds-')), n = { fine: 0, refused: 0, ran: 0, native: 0, long: 0, lines: 0 }; let bad = 0;
  const fail = (p, src, msg) => { if (bad++ < 8) { const f = path.join(os.tmpdir(), `rounds-${p.seed}.rv`); fs.writeFileSync(f, src); console.log(`FAIL ${p.seed} [${p.goes}, ${p.place}] ${f}\n  ${msg}`); } };
  // `if let` is only right where the row may be gone, or could have been up to 0.19. If the compiler says it is always there, the row is just used
  const plain = (p, src, es) => { const at = new Set(es.filter(e => /^`if let` needs something/.test(e.message)).map(e => src.slice(0, e.pos).split('\n').length)); let n = 0; const look = s => { if (s.k === 'look' && at.has(s.at)) { s.k = 'use'; n++; } for (const ss of [s.a, s.b, s.or, s.body, ...(s.arms ?? [])]) ss?.forEach(look); }; p.body.forEach(look); return n; };
  const oops = ss => (ss ?? []).flatMap(s => (s.k === 'oops' ? [s.at] : [s.a, s.b, s.or, s.body, ...(s.arms ?? [])].flatMap(oops)));
  for (let seed = from; seed < from + many; seed++) {
    const p = makeRounds(seed); let src, r; try { do { src = write(p); r = compile(src, { leaks: true, sweeps: seed & 8 ? 1 : undefined, tidy: seed & 16 ? 0 : undefined, long: seed & 32 ? 4 : undefined }); } while (!r.ok && plain(p, src, r.errors)); } catch (e) { fail(p, src, `the compiler broke: ${e.message}`); continue; }
    const { wrong, either } = flow(p), lines = [...wrong].sort((a, b) => a - b);
    if (!r.ok) { const at = r.errors.map(e => src.slice(0, e.pos).split('\n').length); if (!wrong.size && !either.size && !oops(p.body).length) fail(p, src, `refused, but no row can be gone\n${formatError(src, r.errors[0])}`); else if (oops(p.body).some(l => !at.includes(l))) fail(p, src, `nothing about the mistake in line ${oops(p.body).find(l => !at.includes(l))}`); else if (!at.every(l => wrong.has(l) || either.has(l))) fail(p, src, `a row may be gone in lines ${lines}, but the message is about line ${at.find(l => !wrong.has(l) && !either.has(l))}\n${formatError(src, r.errors[at.findIndex(l => !wrong.has(l) && !either.has(l))])}`); else { n.refused++; n.lines += at.length; } continue; }
    const want = run(p); if (wrong.size) { fail(p, src, `accepted, but a row may be gone in line ${lines.join(', ')}${want === 'gone' ? ', and here it is' : ''}`); continue; } n.fine++; if (want === null) { n.long++; continue; } if (want === 'gone') { fail(p, src, 'the model finds a row gone where `flow` does not'); continue; }
    const wrongly = RUNTIMES.map(m => { let out = '', why = ''; const w = instantiate(m, r.bytes, r.data, { write: s => { out += s; } }); try { w.main(); const left = w.fini(); if (left) why = `, and leaks ${left} blocks`; } catch (e) { why = `, and stops: ${e.message}`; } return out === want && !why ? '' : `wanted ${JSON.stringify(want)}, got ${JSON.stringify(out)}${why}`; }).find(Boolean); if (wrongly) { fail(p, src, wrongly); continue; } n.ran++;
    if (every && !(n.ran % every)) { const f = path.join(tmp, `p${seed}`); fs.writeFileSync(f + '.c', compile(src, { leaks: true, target: 'c', runtime: path.join(here, '../runtime/rt.c') }).c); for (const checked of [true, false]) { const g = spawnSync('gcc', [...gccOptions(checked), '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }), x = g.status ? null : spawnSync(f, [], { encoding: 'utf8' }); if (!x || x.status || x.stderr || (windows ? x.stdout.replaceAll('\r\n', '\n') : x.stdout) !== want) { fail(p, src, `natively: ${(x ? x.stderr || JSON.stringify(x.stdout) : g.stderr).slice(0, 900)}`); break; } } n.native++; for (const e of ['', '.c', '.exe']) fs.rmSync(f + e, { force: true, maxRetries: 9 }); }
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
  console.log(`${many} programs with loops: ${n.fine} accepted, because no row can be gone where it is used, and ${n.refused} refused, with ${n.lines} messages about lines where one can. ${n.ran} gave the right answer on both runtimes, ${n.native} of them also natively under memory detectors, ${n.long} would run too long; ${bad} problems`); process.exitCode = bad ? 1 : 0;
}
