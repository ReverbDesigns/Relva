// Random programs for `ways.mjs`: functions that ask "what if?", questions inside questions, and values that are handed on with `mut` through several functions, with a `commit` in the last one.
// Each program comes with a model in plain JavaScript that knows what every call has to answer, and what the world looks like afterwards. The model keeps the rows themselves, and its whole numbers are BigInts, which have no edge.
import { dice } from './common.mjs';
export const int = v => BigInt.asIntN(64, v), LEAST = -(2n ** 63n), MOST = 2n ** 63n - 1n;
const mod = (a, b) => { const r = a % b; return r < 0n ? r + b : r; }, bytes = s => BigInt(new TextEncoder().encode(s).length);
// how the program writes a value into a text
export const say = (v, inside = false) => typeof v === 'string' ? inside ? `"${v}"` : v : Array.isArray(v) ? `[${v.map(x => say(x, true)).join(', ')}]` : typeof v === 'object' ? `Spot(n: ${v.n}, s: "${v.s}")` : String(v);
// how a value stands in the source of a program
export const lit = v => typeof v === 'string' ? `"${v.replace(/[\\"{}]/g, '\\$&')}"` : v === LEAST ? '(-9223372036854775807 - 1)' : v < 0n ? `(${v})` : String(v);
export const TEXTS = ['', 'a', 'é', '🐸', 'e\u0301', 'é🐸z', '{b}', '"', '\\', ' ', 'ab cd'], INTS = [0n, 1n, -1n, 2n, 7n, -13n, 2n ** 53n - 1n, 2n ** 53n, -(2n ** 53n) - 1n, 2n ** 31n, MOST, MOST - 1n, LEAST, LEAST + 1n];

export class World {
  constructor(T) { this.T = T; this.rows = T.map(() => []); this.cells = []; this.out = []; }
  add(t, f) { const row = { t, f: { ...f }, gone: false, marked: false, backs: t.backs.map(() => []) }; row.f.no = this.rows[t.i].reduce((m, x) => x.f.no > m ? x.f.no : m, 0n) + 1n; this.rows[t.i].push(row); for (const l of t.links) if (l.back && f[l.name]) f[l.name].backs[l.back.at].push(row); return row; }
  link(row, l, to) { const from = row.f[l.name]; if (from === to) return; row.f[l.name] = to; if (l.back) { if (from) from.backs[l.back.at] = from.backs[l.back.at].filter(x => x !== row); if (to) to.backs[l.back.at] = [...to.backs[l.back.at], row]; } } // the same row again changes nothing, and any other link goes to the end
  commit() {
    const all = this.rows.flat(), dead = new Set(all.filter(r => r.marked)); for (let n = -1; n !== dead.size;) { n = dead.size; for (const r of all) if (r.t.links.some(l => l.kind === 'req' && dead.has(r.f[l.name]))) dead.add(r); }
    for (const r of dead) r.gone = true; this.rows = this.rows.map(rs => rs.filter(r => !r.gone));
    for (const r of this.rows.flat()) { r.backs = r.backs.map(b => b.filter(x => !x.gone)); for (const l of r.t.links) { if (l.kind === 'opt' && r.f[l.name]?.gone) r.f[l.name] = null; if (l.kind === 'list') r.f[l.name] = r.f[l.name].filter(x => !x.gone); } }
  }
  // everything as it is now. The function that comes back puts it there again
  note() { const rows = this.rows.map(rs => [...rs]), was = rows.flat().map(r => [r, { ...r.f }, r.marked, r.backs.map(b => [...b])]), cells = this.cells.map(c => [c, c.v]), out = this.out.length; return () => { for (const r of this.rows.flat()) r.gone = true; this.rows = rows.map(rs => [...rs]); for (const [r, f, marked, backs] of was) Object.assign(r, { f: { ...f }, marked, backs: backs.map(b => [...b]), gone: false }); for (const [c, v] of cells) c.v = v; this.out.length = out; }; }
  cell(v) { const c = { v }; this.cells.push(c); return c; }
}
const alive = r => r && !r.gone ? r : null, there = rs => rs.filter(r => !r.gone); // a list loses the rows that are gone

export function makeWays(seed, { plant } = {}) { // `plant`: a mistake in the model, to see whether the test notices it
  const { R, pick, chance } = dice(seed, 2246822519); let uid = 0; const id = p => `${p}${uid++}`, big = n => BigInt(n);
  // ---- tables. `req` takes the row along, `opt` and `list` only lose something
  const T = Array.from({ length: 2 + R(2) }, (_, i) => ({ i, name: `T${i}`, links: [], backs: [] }));
  for (const t of T) {
    if (t.i) t.links.push({ name: id('f'), kind: 'req', to: T[R(t.i)] }); if (chance(75)) t.links.push({ name: id('o'), kind: 'opt', to: pick(T) }); if (chance(35)) t.links.push({ name: id('l'), kind: 'list', to: pick(T) });
    for (const l of t.links) if (l.kind !== 'list' && (l.kind === 'req' || chance(80))) { l.back = { name: id('b'), at: l.to.backs.length, of: t }; l.to.backs.push(l.back); }
  }
  const W = new World(T), funs = [], doors = [];
  let src = `struct Spot { n: int, s: text }\nfn mix(a: int, b: int) -> int = (a * 31 + b) % 1000003\n`;
  for (const t of T) {
    src += `pub table ${t.name} { no: int, num: int, say: text, many: [int], at: Spot${t.links.map(l => `, ${l.name}: ${{ req: l.to.name, opt: `${l.to.name}?`, list: `[${l.to.name}]` }[l.kind]}`).join('')}${t.backs.map(b => `, ${b.name}: back ${b.of.name}.${b.of.links.find(l => l.back === b).name}`).join('')} }\n`;
    src += `fn opt${t.i}(a: ${t.name}?) -> ${t.name}? = a\nfn next${t.i}() -> int = (max(x.no for x in ${t.name}) ?? 0) + 1\nfn at${t.i}(k: int) -> ${t.name}? { let n = len(${t.name}); if n == 0 { return none }; return [x for x in ${t.name}][k % n] }\n`;
  }
  const at = (t, k) => { const rs = W.rows[t.i]; return rs.length ? rs[Number(mod(k, big(rs.length)))] : null; };
  // ---- the whole world as a text, with every order in it
  const nos = rs => rs.map(r => r.f.no), LOOK = t => { const k = big(1 + t.i); return [
    [`${t.name} {[x.no for x in ${t.name}]} {[x.num for x in ${t.name}]} {[x.say for x in ${t.name}]} {[x.many for x in ${t.name}]} {[x.at for x in ${t.name}]}`, () => { const rs = W.rows[t.i]; return `${t.name} ${[r => r.f.no, r => r.f.num, r => r.f.say, r => r.f.many, r => r.f.at].map(f => say(rs.map(f))).join(' ')}`; }],
    ...t.links.map(l => l.kind === 'list' ? [`{[[y.no for y in x.${l.name}] for x in ${t.name}]}`, () => say(W.rows[t.i].map(r => nos(r.f[l.name])))] : [`{[x.${l.name}${l.kind === 'opt' ? '?.no ?? 0' : '.no'} for x in ${t.name}]}`, () => say(W.rows[t.i].map(r => r.f[l.name]?.f.no ?? 0n))]),
    ...t.backs.map((b, j) => [`{[[y.no for y in x.${b.name}] for x in ${t.name}]}`, () => say(W.rows[t.i].map(r => nos(r.backs[j])))]),
    [`{sum(x.num for x in ${t.name})} {[x.no for x in ${t.name} order by x.num desc, x.no]} {count(x for x in ${t.name} where x.num % 3 == ${k})}`, () => { const rs = W.rows[t.i]; return `${int(rs.reduce((s, r) => s + r.f.num, 0n))} ${say(nos([...rs].sort((a, b) => a.f.num === b.f.num ? Number(a.f.no - b.f.no) : a.f.num < b.f.num ? 1 : -1)))} ${rs.filter(r => mod(r.f.num, 3n) === k).length}`; }]]; }, looks = T.flatMap(LOOK);
  const see = () => looks.map(l => l[1]()).join(' '); src += `pub fn see() -> text = "${looks.map(l => l[0]).join(' ')}"\n`; doors.push({ name: 'see', kind: 'see', params: [], ret: 'text', run: see });

  // ---- values handed on. Each chain is two to four functions: the last one commits, and each of the others calls the next one straight, in a branch or in a loop
  const S = (s, run) => ({ src: s, run }), some = n => big(R(n)), K = (c, n = 9) => { const v = pick(c.ints), d = some(n); return { src: `${v} + ${d}`, ev: e => int(e[v].v + d) }; };
  const change = (kind, c, t) => { // changes `v`
    const k = K(c), g = f => e => e.v.set(f(e.v.get(), e)); switch (kind) {
      case 'rows': { const x = row(c, t), r = id('r'), m = some(2); return pick([() => S(`if let ${r} = ${x.src} { v.push(${r}) }`, g((v, e) => { const y = x.ev(e); return y ? [...there(v), y] : v; })), () => S(`v = v + [x for x in ${t.name} where x.no % 2 == ${m}]`, g(v => [...there(v), ...W.rows[t.i].filter(r => mod(r.f.no, 2n) === m)])), () => S('if len(v) > 1 { v.swap(0, 1) }', g(v => (v = there(v)).length > 1 ? [v[1], v[0], ...v.slice(2)] : v)), () => S('if len(v) > 6 { v = [] }', g(v => there(v).length > 6 ? [] : v)), () => S(`if len(v) > 0 { v[0].num += ${k.src} }`, e => { const y = there(e.v.get())[0]; if (y) y.f.num = int(y.f.num + k.ev(e)); })])(); }
      case 'int': return pick([() => S(`v += ${k.src}`, g((v, e) => int(v + k.ev(e)))), () => S('v = v * 3 - 1', g(v => int(v * 3n - 1n))), () => S(`v -= len(${T[0].name})`, g(v => int(v - big(W.rows[0].length))))])();
      case 'text': return pick([() => S(`v = "{v}{${k.src}}"`, g((v, e) => v + k.ev(e))), () => S('v = "é{v}🐸"', g(v => `é${v}🐸`)), () => S('if len(v) > 40 { v = "" }', g(v => bytes(v) > 40n ? '' : v))])();
      default: return pick([() => S(`v.push(${k.src})`, g((v, e) => [...v, k.ev(e)])), () => S(`v = [${k.src}] + v`, g((v, e) => [k.ev(e), ...v])), () => S(`if len(v) > 0 { v[0] += ${k.src} }`, g((v, e) => v.length ? [int(v[0] + k.ev(e)), ...v.slice(1)] : v)), () => S('if len(v) > 1 { v.swap(0, 1) }', g(v => v.length > 1 ? [v[1], v[0], ...v.slice(2)] : v)), () => S('if len(v) > 5 { v = [] }', g(v => v.length > 5 ? [] : v))])();
    }
  };
  const chains = []; for (const t of T) src += `struct Crew${t.i} { of: [${t.name}], n: int }\n`;
  const TY = (kind, t) => ({ int: 'int', text: 'text', list: '[int]', rows: `[${t.name}]` })[kind];
  for (const kind of ['int', 'text', 'list', pick(['int', 'text', 'list']), 'rows']) {
    const t = pick(T), name = id('hand'), depth = 2 + R(3); let next = null;
    for (let d = depth; d > 0; d--) {
      const c = { ints: ['k'], rows: [{ name: 'a', t }], commits: true }, parts = []; for (let j = R(3); j > 0; j--) parts.push(change(kind, c, t));
      if (!next) { if (chance(60)) parts.push(S(`if let r = opt${t.i}(a) { delete r }`, e => { const r = alive(e.a.v); if (r) r.marked = true; })); if (chance(30)) parts.push(small(c)); parts.push(S('commit', () => W.commit())); parts.push(change(kind, c, t)); }
      else {
        const callee = next, go = (k, ev) => S(`${callee.name}(mut v, ${k}, a)`, e => callee.run(e.v, ev(e), alive(e.a.v))), how = R(4), m = big(1 + R(3));
        if (how === 0) { const q = some(2), x = go('k', e => e.k.v), y = change(kind, c, t); parts.push(S(`if k % 2 == ${q} {\n${x.src}\n} else {\n${y.src}\n}`, e => (mod(e.k.v, 2n) === q ? x : y).run(e))); }
        else if (how === 1) { const i = id('i'), x = go(`k + ${i}`, e => int(e.k.v + e[i].v)); parts.push(S(`for ${i} in 0..${m} {\n${x.src}\n}`, e => { for (let j = 0n; j < m; j++) { e[i] = { v: j }; x.run(e); } })); }
        else parts.push(go('k', e => e.k.v)); if (chance(50)) parts.push(change(kind, c, t));
      }
      const f = `${name}_${d}`; src += `fn ${f}(mut v: ${TY(kind, t)}, k: int, a: ${t.name}?) {\n${parts.map(p => p.src).join('\n')}\n}\n`;
      next = { name: f, run: (v, k, a) => { const e = { v, k: W.cell(k), a: W.cell(a) }; for (const p of parts) p.run(e); } };
    }
    chains.push({ kind, t, ...next });
  }

  // ---- what a block is made of
  function row(c, t) { const own = c.rows.filter(r => r.t === t); if (own.length && chance(60)) { const r = pick(own); return { src: `opt${t.i}(${r.name})`, ev: e => alive(e[r.name].v) }; } const k = K(c, 30); return { src: `at${t.i}(${k.src})`, ev: e => at(t, k.ev(e)) }; }
  function small(c) { // one change to one row
    const t = pick(T), x = row(c, t), r = id('r'), k = K(c), on = (s, f) => S(`if let ${r} = ${x.src} {\n${s}\n}`, e => { const m = x.ev(e); if (m) f(m, e); }), s = c.text ? { src: 's', ev: e => e.s.v } : { src: lit('é'), ev: () => 'é' };
    const links = t.links.filter(l => l.kind !== 'list'), lists = t.links.filter(l => l.kind === 'list');
    return pick([
      () => on(`${r}.num = ${r}.num * 3 + ${k.src}`, (m, e) => { m.f.num = int(m.f.num * 3n + k.ev(e)); }), () => on(`${r}.say = "{${r}.say}{${s.src}}"\nif len(${r}.say) > 30 { ${r}.say = "" }`, (m, e) => { m.f.say += s.ev(e); if (bytes(m.f.say) > 30n) m.f.say = ''; }),
      () => on(`${r}.many.push(${k.src})\nif len(${r}.many) > 4 { ${r}.many = [] }`, (m, e) => { m.f.many = [...m.f.many, k.ev(e)]; if (m.f.many.length > 4) m.f.many = []; }), () => on(`${r}.at.n -= ${k.src}\n${r}.at.s = ${s.src}`, (m, e) => { m.f.at = { n: int(m.f.at.n - k.ev(e)), s: s.ev(e) }; }),
      ...Array(links.length * 2).fill(() => { const l = pick(links), y = row(c, l.to), q = id('q'); return l.kind === 'opt' && chance(60) ? on(`${r}.${l.name} = ${y.src}`, (m, e) => W.link(m, l, y.ev(e))) : on(`if let ${q} = ${y.src} { ${r}.${l.name} = ${q} }`, (m, e) => { const to = y.ev(e); if (to) W.link(m, l, to); }); }),
      ...lists.map(l => () => { const y = row(c, l.to), q = id('q'); return on(`if let ${q} = ${y.src} { ${r}.${l.name}.push(${q}) }\nif len(${r}.${l.name}) > 3 { ${r}.${l.name} = [] }`, (m, e) => { const to = y.ev(e); if (to) m.f[l.name] = [...m.f[l.name], to]; if (m.f[l.name].length > 3) m.f[l.name] = []; }); }),
      () => fresh(c, t, k, s), () => fresh(c, t, k, s)])();
  }
  function fresh(c, t, k, s) { // a new row
    const given = t.links.map(l => ({ l, x: l.kind === 'list' ? null : row(c, l.to), q: id('q') })), req = given.filter(g => g.l.kind === 'req'), make = `new ${t.name}(next${t.i}(), ${k.src}, ${s.src}, [${k.src}, 2], Spot(3, ${s.src})${given.map(g => `, ${g.l.kind === 'req' ? g.q : g.x ? g.x.src : '[]'}`).join('')})`;
    return S(req.length ? `if let ${req[0].q} = ${req[0].x.src} { ${make} }` : make, e => { const f = { num: k.ev(e), say: s.ev(e), many: [k.ev(e), 2n], at: { n: 3n, s: s.ev(e) } }; for (const g of req) if (!(f[g.l.name] = g.x.ev(e))) return; for (const g of given) if (g.l.kind !== 'req') f[g.l.name] = g.x ? g.x.ev(e) : []; W.add(t, f); });
  }
  const block = (c, n) => { const ss = Array.from({ length: n }, () => stmt(c)); return S(ss.map(s => s.src).join('\n'), e => { for (const s of ss) s.run(e); }); };
  const note = (s, f) => S(`out = "{out};${s}"\nif len(out) > 2000 { out = "{len(out)}" }`, e => { e.out.v += `;${f(e)}`; const n = bytes(e.out.v); if (n > 2000n) e.out.v = String(n); }); // answers in answers would grow without end
  // a question. It always ends in `reject`, and its answer is a number, a text, a list or a struct
  function ask(c) {
    const body = block({ ...c, commits: true, depth: c.depth + 1 }, 1 + R(3)), late = chance(35) ? several({ commits: true }) : chance(50) ? S('commit', () => { if (plant !== 'commit') W.commit(); }) : S('', () => {}), t = pick(T), k = K(c);
    const [end, val] = pick([['see()', () => see()], ['"{h} {see()} {out}"', e => `${e.h.v} ${see()} ${e.out.v}`], [`mix(h, len(${t.name}))`, e => mod(int(e.h.v * 31n + big(W.rows[t.i].length)), 1000003n)], [`[x.no for x in ${t.name}]`, () => nos(W.rows[t.i])], [`Spot(${k.src}, out)`, e => ({ n: k.ev(e), s: e.out.v })]]);
    return { src: `attempt {\n${[body.src, late.src].filter(Boolean).join('\n')}\nreject ${end}\n}`, ev: e => { const back = W.note(); body.run(e); late.run(e); const v = val(e); if (plant === 'left' && chance(2)) return v; back(); return v; } };
  }
  function several(c) { const t = pick(T), y = id('y'), m = 2 + R(3), n = R(m); return S(`delete ${y} for ${y} in ${t.name} where ${y}.no % ${m} == ${n}${c.commits ? '\ncommit' : ''}`, () => { for (const r of W.rows[t.i]) if (mod(r.f.no, big(m)) === big(n)) r.marked = true; if (c.commits) W.commit(); }); } // often more than one row of a table
  function stmt(c) {
    const q = R(100), deep = c.depth < 3;
    if (q < 30) return small(c);
    if (q < 42) { const t = pick(T), x = row(c, t), r = id('r'), go = c.commits && chance(40); return S(`if let ${r} = ${x.src} {\ndelete ${r}${go ? '\ncommit' : ''}\n}`, e => { const m = x.ev(e); if (m) { m.marked = true; if (go) W.commit(); } }); }
    if (q < 44) { const t = pick(T); return S(`clear ${t.name}`, () => { for (const r of W.rows[t.i]) r.marked = true; }); }
    if (q < 54) return c.commits && chance(20) ? S('commit', () => W.commit()) : several(c);
    if (q < 57) { const k = K(c); return S(`print("said {${k.src}} {s}")`, e => { W.out.push(`said ${k.ev(e)} ${e.s.v}`); }); }
    if (q < 62 && c.level < 3) { const k = pick(c.ints), m = some(3), a = block({ ...c, level: c.level + 1 }, 1 + R(2)), b = block({ ...c, level: c.level + 1 }, 1); return S(`if ${k} % 3 == ${m} {\n${a.src}\n} else {\n${b.src}\n}`, e => (mod(e[k].v, 3n) === m ? a : b).run(e)); }
    if (q < 65 && c.level < 3) { // an `attempt` that may succeed. It can't commit, except in a question inside it
      const k = K(c), m = some(3), a = block({ ...c, commits: false, level: c.level + 1 }, 1 + R(3)), b = block({ ...c, commits: false, level: c.level + 1 }, 1); return S(`attempt {\n${a.src}\nif (${k.src}) % 3 == ${m} { reject }\n} else {\n${b.src}\n}`, e => { const back = W.note(); a.run(e); if (mod(k.ev(e), 3n) === m) { back(); b.run(e); } });
    }
    if (q < 67) { const k = K(c); return S(`h = mix(h, ${k.src})`, e => { e.h.v = mod(int(e.h.v * 31n + k.ev(e)), 1000003n); }); }
    if (q < 78 && c.commits) return handed(c);
    if (q < 92 && deep) { const a = ask(c), z = id('z'), n = note(`{${z}}`, e => say(e[z].v)); return S(`let ${z} = ${a.src}\n${n.src}`, e => { e[z] = W.cell(a.ev(e)); n.run(e); }); }
    if (q < 100 && deep && c.level < 3) { // the same question to several rows. No row moves meanwhile
      const t = pick(T), y = id('y'), z = id('z'), m = some(2), a = ask({ ...c, level: c.level + 1, rows: [...c.rows, { name: y, t }] }), n = note(`{${y}.no} {${z}}`, e => `${e[y].v.f.no} ${say(e[z].v)}`);
      return S(`for ${y} in ${t.name} where ${y}.no % 2 == ${m} {\nlet ${z} = ${a.src}\n${n.src}\n}`, e => { for (const r of W.rows[t.i].filter(r => mod(r.f.no, 2n) === m)) { e[y] = { v: r }; e[z] = W.cell(a.ev(e)); n.run(e); } });
    }
    return small(c);
  }
  // a variable, a field of a struct or an entry of a list goes through a chain, and all of it is looked at afterwards
  function handed(c) {
    const f = pick(chains), v = id('v'), k = K(c), s = pick(TEXTS), own = c.rows.filter(r => r.t === f.t), a = own.length && chance(70) ? pick(own).name : null, go = K(c), spot = e => ({ n: k.ev(e), s: e.s.v });
    const odd = some(2), some2 = `[x for x in ${f.t.name} where x.no % 2 == ${odd}]`, half = () => W.rows[f.t.i].filter(r => mod(r.f.no, 2n) === odd), part = (get, set) => cell => ({ get: () => get(cell.v), set: x => { cell.v = set(cell.v, x); } }), to = (l, i, x) => l.map((y, j) => j === i ? x : y);
    const [init, start, place, ref] = pick({
      int: [[k.src, k.ev, v, part(x => x, (_, x) => x)], [`[1, ${k.src}]`, e => [1n, k.ev(e)], `${v}[1]`, part(l => l[1], (l, x) => to(l, 1, x))], [`Spot(${k.src}, s)`, spot, `${v}.n`, part(p => p.n, (p, x) => ({ ...p, n: x }))], [`[Spot(${k.src}, s), Spot(4, "")]`, e => [spot(e), { n: 4n, s: '' }], `${v}[0].n`, part(l => l[0].n, (l, x) => to(l, 0, { ...l[0], n: x }))]],
      text: [[`"{s}${lit(s).slice(1, -1)}"`, e => e.s.v + s, v, part(x => x, (_, x) => x)], ['[s, "b"]', e => [e.s.v, 'b'], `${v}[0]`, part(l => l[0], (l, x) => to(l, 0, x))], [`Spot(${k.src}, s)`, spot, `${v}.s`, part(p => p.s, (p, x) => ({ ...p, s: x }))], [`[Spot(4, ""), Spot(${k.src}, s)]`, e => [{ n: 4n, s: '' }, spot(e)], `${v}[1].s`, part(l => l[1].s, (l, x) => to(l, 1, { ...l[1], s: x }))]],
      list: [[`[${k.src}]`, e => [k.ev(e)], v, part(x => x, (_, x) => x)], [`[[1], [${k.src}, 2]]`, e => [[1n], [k.ev(e), 2n]], `${v}[1]`, part(l => l[1], (l, x) => to(l, 1, x))], ['[[7, 8]]', () => [[7n, 8n]], `${v}[0]`, part(l => l[0], (l, x) => to(l, 0, x))]],
      rows: [[some2, half, v, part(x => x, (_, x) => x)], [`Crew${f.t.i}(${some2}, 5)`, () => ({ of: half(), n: 5n }), `${v}.of`, part(p => p.of, (p, x) => ({ ...p, of: x }))], [`[${some2}, []]`, () => [half(), []], `${v}[0]`, part(l => l[0], (l, x) => to(l, 0, x))], [`[[], ${some2}]`, () => [[], half()], `${v}[1]`, part(l => l[1], (l, x) => to(l, 1, x))]] }[f.kind]);
    const nosOf = x => nos(there(x)), n = f.kind !== 'rows' ? note(`{${v}}`, e => say(e[v].v)) : place === v ? note(`{[x.no for x in ${v}]}`, e => say(nosOf(e[v].v))) : place.endsWith('.of') ? note(`{[x.no for x in ${v}.of]} {${v}.n}`, e => `${say(nosOf(e[v].v.of))} ${e[v].v.n}`) : note(`{[[x.no for x in l] for l in ${v}]}`, e => say(e[v].v.map(nosOf))); return S(`var ${v}${(init.startsWith('[[]') || init.endsWith(', []]')) ? `: [[${f.t.name}]]` : ''} = ${init}\n${f.name}(mut ${place}, ${go.src}, ${a ?? 'none'})\n${n.src}`, e => { e[v] = W.cell(start(e)); f.run(ref(e[v]), go.ev(e), a ? alive(e[a].v) : null); n.run(e); });
  }

  // ---- what the outside can call
  const door = d => doors.push({ ...d, run: (...args) => { W.cells = []; return d.run(...args); } });
  for (const t of T) {
    const { i, name } = t, req = t.links.filter(l => l.kind === 'req'), opts = t.links.filter(l => l.kind === 'opt');
    src += `pub fn rows${i}() -> [${name}] = [x for x in ${name}]\npub fn add${i}(k: int, s: text${[...req, ...opts].map((l, j) => `, p${j}: ${l.to.name}${l.kind === 'opt' ? '?' : ''}`).join('')}) -> ${name} = new ${name}(next${i}(), k, s, [], Spot(k, s)${t.links.map(l => `, ${l.kind === 'list' ? '[]' : `p${[...req, ...opts].indexOf(l)}`}`).join('')})\n`;
    src += `pub struct Card${i} { no: int, s: text, near: [int], one: int? }\npub fn cards${i}() -> [Card${i}] = [Card${i}(x.no, x.say, ${t.backs.length ? `[y.no for y in x.${t.backs[0].name}]` : '[]'}, ${opts.length ? `x.${opts[0].name}?.no` : 'none'}) for x in ${name}]\n`;
    doors.push({ name: `rows${i}`, kind: 'rows', t, params: [], ret: 'rows', run: () => [...W.rows[i]] }); doors.push({ name: `cards${i}`, kind: 'cards', params: [], ret: 'cards', run: () => W.rows[i].map(r => ({ no: Number(r.f.no), s: r.f.say, near: t.backs.length ? nos(r.backs[0]).map(Number) : [], one: opts.length && r.f[opts[0].name] ? Number(r.f[opts[0].name].f.no) : null })) });
    door({ name: `add${i}`, kind: 'add', t, params: ['int', 'text', ...[...req, ...opts].map(l => ({ t: l.to, sure: l.kind === 'req' }))], ret: 'row', run: (k, s, ...rs) => W.add(t, { num: k, say: s, many: [], at: { n: k, s }, ...Object.fromEntries(t.links.filter(l => l.kind === 'list').map(l => [l.name, []])), ...Object.fromEntries([...req, ...opts].map((l, j) => [l.name, alive(rs[j])])) }) });
  }
  // `ask` tries what `do` does for real, so both have to give the same answer
  for (let i = 0; i < 3; i++) {
    const A = [0, 1].map(j => ({ name: `a${j}`, t: pick(T), sure: chance(50) })), c = { ints: ['k', 'h'], rows: A, commits: true, depth: 1, level: 0, text: true }, body = block(c, 3 + R(4)), ps = [...A.map(a => `${a.name}: ${a.t.name}${a.sure ? '' : '?'}`), 'k: int', 's: text'].join(', '), start = 'var out = ""\nvar h = 1';
    src += `pub fn ask${i}(${ps}) -> text = attempt {\n${start}\n${body.src}\nreject "{h}{out} {see()}"\n}\npub fn do${i}(${ps}) -> text {\n${start}\n${body.src}\nreturn "{h}{out} {see()}"\n}\n`;
    const run = (a0, a1, k, s) => { const e = { a0: W.cell(alive(a0)), a1: W.cell(alive(a1)), k: W.cell(k), s: W.cell(s), out: W.cell(''), h: W.cell(1n) }; body.run(e); return `${e.h.v}${e.out.v} ${see()}`; }, params = [...A.map(a => ({ t: a.t, sure: a.sure })), 'int', 'text'];
    door({ name: `ask${i}`, kind: 'ask', params, ret: 'text', run: (...args) => { const back = W.note(), v = run(...args); back(); return v; } }); door({ name: `do${i}`, kind: 'do', params, ret: 'text', run });
  }
  // a value goes in, through a chain, and out again
  chains.forEach((f, i) => {
    const ret = TY(f.kind, f.t), [first, start] = { int: ['k', k => k], text: ['s', (k, s) => s], list: ['[k]', k => [k]], rows: [`[x for x in ${f.t.name}]`, () => [...W.rows[f.t.i]]] }[f.kind], run = (a, k, s) => { const c = W.cell(start(k, s)); f.run({ get: () => c.v, set: x => { c.v = x; } }, k, alive(a)); return f.kind === 'rows' ? there(c.v) : c.v; }, params = [{ t: f.t, sure: false }, 'int', 'text'], ps = `a: ${f.t.name}?, k: int, s: text`;
    src += `pub fn through${i}(${ps}) -> ${ret} {\nvar v = ${first}\n${f.name}(mut v, k, a)\nreturn v\n}\npub fn try${i}(${ps}) -> ${f.kind === 'rows' ? '[int]' : ret} = attempt {\nvar v = ${first}\n${f.name}(mut v, k, a)\nreject ${f.kind === 'rows' ? '[x.no for x in v]' : 'v'}\n}\n`;
    if (i === 3) { src += `pub fn both3(${ps}) -> [Spot] {\nvar v = ${first}\n${f.name}(mut v, k, a)\nreturn [Spot(k, s), Spot(len("{v}"), "{v}")]\n}\n`; door({ name: 'both3', kind: 'spots', params, ret: 'spots', run: (a, k, s) => { const v = say(run(a, k, s)); return [{ n: k, s }, { n: bytes(v), s: v }]; } }); }
    door({ name: `through${i}`, kind: 'do', params, ret: f.kind, run }); door({ name: `try${i}`, kind: 'ask', params, ret: f.kind === 'rows' ? 'list' : f.kind, run: (...args) => { const back = W.note(), v = run(...args), said = f.kind === 'rows' ? nos(v) : v; back(); return said; } });
  });
  return { src, W, doors, T, dice: { R, pick, chance } };
}
