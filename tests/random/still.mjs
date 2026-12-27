import { dice, TooBig } from './common.mjs';
class Reject { constructor(v) { this.v = v; } }
// Random programs about constants: lists, structs, enums and texts that are fixed, and everything that can happen to a copy of one. In the model every value is immutable, so nobody can change what others see.
// A constant is worked out where its name stands, so `const a = [1, 2]` can be an `[int]` in one place and a `[float]` in another. `bare`: its type is clear without that. `loose`: it is made of small whole numbers, so it fits as several types.
// Values in the model: `int` is a BigInt, other numbers are numbers, a struct is { s, v: [its fields] }, an enum { e: which case, v: [...] }, a row { row, f: { its fields }, gone }.
// `wraps`: a sum got larger than an `int`. With `doors`, the program has functions for JavaScript and C, and comes with calls that jump between three worlds.
export function makeStill(seed, doors = false) {
  const { R, pick, chance } = dice(seed, 1597334677), some = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  let uid = 0, work = 0, most = 30000, wraps = false; const spend = (n = 1) => { if ((work += n) > most) throw new TooBig(); }, weigh = (v, left) => { if (typeof v === 'string') left -= v.length / 10; else for (const x of Array.isArray(v) ? v : v?.v ?? []) if ((left = weigh(x, left - 1)) < 0) break; return left; }, size = v => { if (weigh(v, 250) < 0) throw new TooBig(); return v; };

  // ---- types
  const made = new Map(), type = (name, more) => { if (!made.has(name)) made.set(name, { name, ...more }); return made.get(name); };
  const [INT, FLOAT, BOOL, BYTE, TEXT, I32, F32] = ['int', 'float', 'bool', 'byte', 'text', 'i32', 'f32'].map(k => type(k, { k }));
  const list = of => type(`[${of.name}]`, { k: 'list', of, links: of.links }), opt = of => type(`${of.name}?`, { k: 'opt', of, links: of.links }), LINK = opt(type('Tmp', { k: 'row', links: true }));
  const struct = (name, fs) => type(name, { k: 'struct', fs, links: fs.some(f => f[1].links) }), choice = (name, vs) => type(name, { k: 'enum', vs });
  const HUE = choice('Hue', [['Red', []], ['Green', []], ['Blue', []]]), TREE = choice('Tree', [['Leaf', [['n', INT]]], ['Word', [['s', TEXT], ['w', list(TEXT)]]], ['Fork', []]]); TREE.vs[2][1].push(['kids', list(TREE)]);
  const plain = () => pick([INT, FLOAT, BOOL, BYTE, TEXT, TEXT, I32, F32, HUE]), part = () => { const k = R(12); return k < 4 ? plain() : k < 8 ? list(plain()) : k === 8 ? list(list(pick([INT, TEXT]))) : k === 9 ? opt(plain()) : k === 10 ? opt(list(pick([INT, TEXT]))) : list(opt(plain())); };
  const fields = (n, more) => some(n, i => [`${'abcd'[i]}`, i === 0 && more ? more : part()]);
  const S0 = struct('S0', fields(1 + R(3), list(plain()))), S1 = struct('S1', fields(1 + R(3), pick([S0, list(S0), opt(S0), TEXT]))), E0 = choice('E0', [['Non', []], ['One', fields(1)], ['Two', fields(2, pick([list(INT), S0, list(TEXT)]))]]);
  const L = struct('L', [['l', list(pick([INT, TEXT]))], ['up', LINK], ['s', TEXT]]);
  const KINDS = [list(INT), list(TEXT)]; for (const t of some(9, () => pick([list(FLOAT), list(BOOL), list(BYTE), list(I32), list(F32), list(HUE), list(opt(INT)), list(opt(TEXT)), list(opt(FLOAT)), list(S0), list(S1), list(E0), list(TREE), TREE, S0, S1, E0, L, list(L), list(LINK), list(list(INT)), list(list(TEXT)), list(list(list(INT))), list(list(S0)), opt(list(INT)), opt(S1), opt(list(TEXT)), list(opt(list(INT)))]))) if (!KINDS.includes(t)) KINDS.push(t);
  const MORE = [...KINDS, ...KINDS, INT, TEXT, FLOAT, BOOL];

  // ---- how a value looks
  const number = v => { const s = Object.is(v, -0) ? '-0' : String(v); return /[.ein]/.test(s) ? s.replace('Infinity', 'inf') : s + '.0'; };
  const show = (t, v, q) => { switch (t.k) {
    case 'int': case 'byte': case 'i32': case 'bool': return String(v); case 'float': case 'f32': return number(v); case 'text': return q ? `"${v}"` : v; case 'opt': return v === null ? 'none' : show(t.of, v, q); case 'list': return `[${v.map(x => show(t.of, x, true)).join(', ')}]`;
    case 'struct': return `${t.name}(${t.fs.map(([n, u], i) => `${n}: ${show(u, v.v[i], true)}`).join(', ')})`; case 'enum': { const [n, fs] = t.vs[v.e]; return fs.length ? `${n}(${fs.map(([, u], i) => show(u, v.v[i], true)).join(', ')})` : n; } } };
  // A link would show the place of its row, so what holds links is turned into something without them first
  const flatten = t => {
    if (!t.links) return { t, src: s => s, v: v => v }; if (t === LINK) return { t: INT, src: s => `(${s}?.n ?? -1)`, v: r => r ? r.f.n : -1n };
    if (t.k === 'list') { const f = flatten(t.of), y = `z${uid++}`; return { t: list(f.t), src: s => `[${f.src(y)} for ${y} in ${s}]`, v: v => v.map(f.v) }; }
    const fs = t.fs.map(([, u]) => flatten(u)); return { t: TEXT, src: s => `show_${t.name}(${s})`, v: v => fs.map((f, i) => show(f.t, f.v(v.v[i]))).join('/') };
  };
  const equal = (t, a, b) => { switch (t.k) { case 'opt': return a === null || b === null ? a === b : equal(t.of, a, b); case 'list': return a.length === b.length && a.every((x, i) => equal(t.of, x, b[i])); case 'struct': return t.fs.every(([, u], i) => equal(u, a.v[i], b.v[i])); case 'enum': return a.e === b.e && t.vs[a.e][1].every(([, u], i) => equal(u, a.v[i], b.v[i])); default: return a === b; } };
  const bytes = s => BigInt(Buffer.byteLength(s)), len = v => typeof v === 'string' ? bytes(v) : BigInt(v.length), mod = (a, m) => Number(((a % BigInt(m)) + BigInt(m)) % BigInt(m)), wrap = n => BigInt.asIntN(64, n);

  // ---- fixed values, with the text that makes them
  const consts = [], views = new Set(), quote = s => `"${s.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
  const lit = (t, d = 0) => {
    const old = d && chance(d === 1 ? 25 : 12) && consts.filter(k => k.t === t); if (old?.length) { const k = pick(old); return { src: k.name, v: k.v, bare: k.bare, loose: k.loose }; }
    if (d && (t === INT || t === FLOAT) && chance(12)) { const ks = consts.filter(k => k.t === t && k.bare); if (ks.length) { const k = pick(ks); return { v: -k.v, src: `-${k.name}`, bare: true }; } }
    const both = (v, src) => chance(40) ? { v, src: `${t.k}(${src})`, bare: true } : { v, src, bare: false };
    switch (t.k) {
      case 'int': { const k = R(12), n = R(100); return k < 6 ? { v: BigInt(n), src: String(n), bare: true, loose: true } : k < 8 ? { v: -BigInt(n), src: pick([`-${n}`, `-${n}`, `-(${n})`]), bare: true } : k === 8 ? { v: BigInt(n), src: `0x${n.toString(16)}`, bare: true } : k === 9 ? { v: BigInt(n + 7), src: `(${n} + 7)`, bare: true } : doors ? { v: 1234567n, src: '1_234_567', bare: true } : (v => ({ v, src: String(v), bare: true }))(pick([2n ** 63n - 1n, 1n - 2n ** 63n, 2n ** 53n + 1n, -(2n ** 31n)])); }
      case 'float': { const v = pick([-0, 0, 0.1, 1.5, -2.25, 1e300, 5e-324, 1e21, 1e-7, 3, 40, -7]), low = v < 0 || Object.is(v, -0); if (chance(20) && (low || Number.isInteger(v) && v < 100)) return { v, src: !low ? `float(${v})` : Number.isInteger(v) && chance(50) ? `-float(${-v})` : `-(${number(-v)})`, bare: true }; const whole = Number.isInteger(v) && Math.abs(v) < 100 && !Object.is(v, -0) && chance(50); return { v, src: whole ? String(v) : number(v), bare: !whole }; }
      case 'f32': return chance(20) ? { v: 1024, src: 'f32(1024)', bare: true } : both(...(v => [v, number(v)])(pick([0.5, -0, -1.25, 1024, 0]))); case 'byte': return both(...(v => [v, String(v)])(R(256))); case 'i32': return both(...(v => [v, String(v)])(pick([0, -1, 2147483647, -2147483647, R(100)])));
      case 'bool': { const v = chance(50); return { v, src: String(v), bare: true }; } case 'text': { const v = pick(['', '', 'a', 'b c', 'é🐸', 'a text that is long enough', 'x'.repeat(40), 'say "a"\n', '\t', 'a']); return { v, src: quote(v), bare: true }; }
      case 'opt': { if (t === LINK || chance(35)) return { v: null, src: 'none', bare: false }; const x = lit(t.of, d + 1); return { v: x.v, src: x.src, bare: false, loose: x.loose, inner: x.bare }; }
      case 'list': { const xs = some(d > 2 ? R(2) : pick([0, 1, 1, 2, 2, 3, 3, 4, 6]), () => lit(t.of, d + 1)); return { v: xs.map(x => x.v), src: `[${xs.map(x => x.src).join(', ')}]`, bare: xs.length > 0 && (t.of.k === 'opt' ? !!xs[0].inner && xs.some(x => x.v === null) && xs.every(x => x.v === null || x.inner) : xs.every(x => x.bare)), loose: xs.length > 0 && xs.every(x => x.loose) }; }
      case 'struct': { const xs = t.fs.map(([, u]) => lit(u, d + 1)), at = t.fs.map((_, i) => i), named = chance(25); if (named) at.reverse(); return { v: { s: t.name, v: xs.map(x => x.v) }, src: `${t.name}(${at.map(i => (named ? `${t.fs[i][0]}: ` : '') + xs[i].src).join(', ')})`, bare: true }; }
      case 'enum': { const e = t === TREE && d > 1 ? 0 : R(t.vs.length), [n, fs] = t.vs[e], xs = fs.map(([, u]) => lit(u, d + 1)); return { v: { e, v: xs.map(x => x.v) }, src: xs.length ? `${n}(${xs.map(x => x.src).join(', ')})` : n, bare: true }; }
    }
  };
  // may the whole numbers of a loose constant of type `a` stand where a `b` is wanted?
  const fits = (a, b) => a !== b && a.k === 'list' && b.k === 'list' && !b.links && (fits(a.of, b.of) || a.of === INT && ([FLOAT, BYTE, I32, F32].includes(b.of) || b.of.k === 'opt' && [INT, FLOAT].includes(b.of.of)));
  const turn = (a, b, v) => a === b ? v : a.k === 'list' ? v.map(x => turn(a.of, b.of, x)) : (b.k === 'opt' ? b.of : b) === INT ? v : Number(v);
  // These are worked out at each use, and the others lie in the program
  const worked = t => {
    const n = R(6), few = consts.filter(k => k.t === list(INT) && k.bare && !/\d{9}/.test(k.src)); if (t === list(INT)) return pick([{ src: `[i * i for i in 0..${n}]`, v: some(n, i => BigInt(i * i)) }, { src: `[i for i in 0..${n + 2} where i % 2 == 0]`, v: some(n + 2, BigInt).filter(i => i % 2n === 0n) }, { src: `squares(${n})`, v: some(n, i => BigInt(i * i + 1)) }, ...few.slice(0, 1).map(k => ({ src: `[x % 7 for x in ${k.name}]`, v: k.v.map(x => BigInt(mod(x, 7))) }))]);
    return pick([{ src: '"a b  c".split(" ")', v: ['a', 'b', '', 'c'] }, { src: '"Mo Tu We".words()', v: ['Mo', 'Tu', 'We'] }, { src: '"é🐸x".chars()', v: ['é', '🐸', 'x'] }, { src: 'args()', v: [] }, { src: `["n{i}" for i in 0..${n}]`, v: some(n, i => 'n' + i) }, { src: `["Mo", "Tu".upper(), "x".repeat(${n})]`, v: ['Mo', 'TU', 'x'.repeat(n)] }, { src: '["", "Tu"] + "u v".split(" ")', v: ['', 'Tu', 'u', 'v'] }]);
  };
  for (let i = 0, n = 6 + R(7); i < n; i++) {
    const t = i && chance(85) ? pick(KINDS) : pick([INT, TEXT, FLOAT]), name = `c${i}`; let x = lit(t); const mates = consts.filter(k => k.t === t && k.bare);
    if (t.k === 'list' && !t.links && mates.length && chance(35)) { const a = pick(mates), b = pick(mates), k = R(a.v.length + 1), j = R(k + 1); x = { bare: true, ...pick([{ src: `${a.name} + ${b.name}`, v: [...a.v, ...b.v] }, { src: `${a.name}[${j}..${k}]`, v: a.v.slice(j, k) }, { src: `[x for x in ${a.name}]`, v: a.v }, { src: `if true { ${a.name} } else { ${b.name} }`, v: a.v }, { src: `same(${a.name})`, v: a.v }, { src: a.name, v: a.v, loose: a.loose }]) }; }
    else if ((t === list(TEXT) || t === list(INT)) && chance(35)) x = { bare: true, ...worked(t) };
    if (weigh(x.v, 80) < 0) { i--; continue; } // a tree of trees of trees would never end
    consts.push({ name, t, ...x, text: x.src });
  }

  // ---- expressions: [text, what it is in the environment `e`]. They change nothing
  const E = (src, ev) => ({ src, ev: e => { spend(); return size(ev(e)); } }), fns = [], bind = (c, ...vs) => ({ ...c, vars: [...c.vars, ...vs.map(([name, t]) => ({ name, t }))] });
  // Everything inside a variable, a field of a row or a constant that has the type `t`. A place in a list of unknown length comes with a question in front of it
  const places = (t, c, mut) => {
    const r = [], go = (u, src, get, set, asks, d) => {
      if (u === t) r.push({ src, get, set, asks }); if (d > 3 || r.length > 60) return;
      if (u.k === 'struct') u.fs.forEach(([n, w], i) => go(w, `${src}.${n}`, e => get(e).v[i], (e, x) => { const s = get(e); set(e, { ...s, v: s.v.map((y, j) => j === i ? x : y) }); }, asks, d + 1));
      if (u.k === 'list') { const j = pick([0, 0, 1, 2]); go(u.of, `${src}[${j}]`, e => get(e)[j], (e, x) => set(e, get(e).map((y, k) => k === j ? x : y)), [...asks, [`${src}.len > ${j}`, e => get(e).length > j]], d + 1); }
    };
    for (const v of c.vars) if (!mut || v.mut) go(v.t, v.name, e => e[v.name], (e, x) => { e[v.name] = x; }, [], 0);
    for (const x of c.rows) for (const [n, u] of x.fs) if (!mut || !c.par || c.trial) go(u, `${x.name}.${n}`, e => x.at(e).f[n], (e, v) => { x.at(e).f[n] = v; }, [], 0);
    return r;
  };
  const inside = (t, c) => { const r = [], go = (u, src, v, d) => { if (u === t && d) r.push([src, v]); if (d > 3 || r.length > 40) return; if (u.k === 'struct') u.fs.forEach(([n, w], i) => go(w, `${src}.${n}`, v.v[i], d + 1)); if (u.k === 'list' && v.length) { const j = R(v.length); go(u.of, `${src}[${j}]`, v[j], d + 1); } }; for (const k of consts) if (k.bare) go(k.t, k.name, k.v, 0); return r; };
  const ask = p => [p.asks.map(a => a[0]).join(' and '), e => p.asks.every(a => a[1](e))];
  const known = (t, typed) => { // a constant or a value written down, whatever else goes wrong
    const ks = consts.filter(k => k.t === t && (typed || k.bare)), ls = typed ? consts.filter(k => k.loose && fits(k.t, t)) : [];
    if (ls.length && chance(ks.length ? 20 : 60)) { const k = pick(ls), v = turn(k.t, t, k.v); views.add(k.name + ' ' + t.name); return E(k.name, () => v); }
    if (ks.length && chance(75)) { const k = pick(ks); return E(k.name, () => k.v); }
    for (let i = 0; i < 20; i++) { const x = lit(t, 1); if (typed || x.bare) return E(x.src, () => x.v); } if (t.k === 'opt') return t.of.k === 'row' ? E('first(Tmp)', e => e.w.tmp[0] ?? null) : (x => E(`first(x for x in [${x.src}])`, x.ev))(known(t.of, false)); if (t.k === 'list') { const x = known(t.of, false); return E(`[${x.src}]`, e => [x.ev(e)]); } return known(t, typed);
  };
  const gen = (t, c, d = 0, typed = false) => {
    const sub = (u, w = false, x = c) => gen(u, x, d + 1, w), from = c.flat ? null : list(t);
    for (let tries = 0; tries < 6; tries++) {
      const k = R(d > 3 ? 60 : 125);
      if (k < 32) return known(t, typed);
      if (k < 42) { const r = inside(t, c); if (r.length) { const [src, v] = pick(r); return E(src, () => v); } continue; }
      if (k < 60) { const r = places(t, c).filter(p => !c.flat || !p.asks.length); if (!r.length) continue; const p = pick(r); if (!p.asks.length) return E(p.src, p.get); const [q, ok] = ask(p), b = known(t, typed); return E(`(if ${q} { ${p.src} } else { ${b.src} })`, e => ok(e) ? p.get(e) : b.ev(e)); }
      if (c.flat) return known(t, typed);
      if (k < 66) { const q = cond(c, d + 1), a = sub(t, typed), b = sub(t, typed); return E(`(if ${q.src} { ${a.src} } else { ${b.src} })`, e => (q.ev(e) ? a : b).ev(e)); }
      if (k < 70) { const n = sub(INT), xs = some(3, () => sub(t, typed)); return E(`(match ${n.src} % 3 { 0 => ${xs[0].src}, 1 => ${xs[1].src}, _ => ${xs[2].src} })`, e => xs[mod(n.ev(e), 3)].ev(e)); }
      if (k < 75) { const u = pick([E0, E0, TREE]), x = sub(u), arms = u.vs.map(([n, fs]) => { const vs = fs.map(([, w]) => [`m${uid++}`, w]); return [n, vs, sub(t, typed, bind(c, ...vs))]; }); return E(`(match ${x.src} {\n${arms.map(([n, vs, y]) => `  ${n}${vs.length ? `(${vs.map(v => v[0]).join(', ')})` : ''} => ${y.src}`).join('\n')}\n})`, e => { const v = x.ev(e), [, vs, y] = arms[v.e]; vs.forEach(([n], i) => { e[n] = v.v[i]; }); return y.ev(e); }); }
      if (k < 79) { const u = pick([...KINDS.filter(u => u.k === 'opt'), opt(INT), opt(TEXT)]), n = `o${uid++}`, x = sub(u), a = sub(t, typed, bind(c, [n, u.of])), b = sub(t, typed); return E(`(if let ${n} = ${x.src} { ${a.src} } else { ${b.src} })`, e => { const v = x.ev(e); if (v === null) return b.ev(e); e[n] = v; return a.ev(e); }); }
      if (k < 90) { const fs = fns.filter(f => f.t === t && !f.ps.some(p => p.mut || p.row)); if (!fs.length) continue; return call(pick(fs), c, d); }
      if (k < 93) { const x = sub(t); return E(`same(${x.src})`, x.ev); }
      if (k < 97 && t.k !== 'opt') { const a = sub(opt(t)), b = sub(t, true); return E(`(${a.src} ?? ${b.src})`, e => a.ev(e) ?? b.ev(e)); }
      if (k < 101) { const x = pick(consts.filter(y => y.t === from && y.bare && y.v.length).concat([null])); if (!x) continue; const i = sub(INT); return E(`${x.name}[${i.src} % ${x.v.length}]`, e => x.v[mod(i.ev(e), x.v.length)]); }
      const w = own(t, c, d, sub); if (w) return w;
    }
    return known(t, typed);
  };
  const looped = (u, c, d) => { const n = `y${uid++}`, x = gen(list(u), c, d + 1), c2 = bind(c, [n, u]), q = chance(40) ? cond(c2, d + 2) : null; return { n, c2, src: `for ${n} in ${x.src}${q ? ` where ${q.src}` : ''}`, each: (e, f) => { for (const v of x.ev(e)) { spend(); e[n] = v; if ((!q || q.ev(e)) && f(v) === false) break; } } }; };
  const own = (t, c, d, sub) => { // what only makes this type
    const k = R(5);
    switch (t.k) {
      case 'int': { if (k === 0) { const u = pick([...KINDS.filter(u => u.k === 'list'), TEXT]), x = sub(u); return E(chance(50) ? `len(${x.src})` : `${x.src}.len`, e => len(x.ev(e))); } if (k === 1) { const x = sub(list(INT)); return E(`(sum(${x.src}) % 89)`, e => BigInt(mod(x.ev(e).reduce((a, b) => { const n = wrap(a + b); if (n !== a + b) wraps = true; return n; }, 0n), 89))); } if (k === 2) { const a = sub(INT), b = sub(INT); return E(`((${a.src} % 97) * 3 + ${b.src} % 31)`, e => BigInt(mod(a.ev(e), 97) * 3 + mod(b.ev(e), 31))); } if (k === 3) { const q = cond(c, d + 1); return E(`int(${q.src})`, e => q.ev(e) ? 1n : 0n); } const l = looped(pick(KINDS.filter(u => u.k === 'list')).of, c, d); return E(`count(${l.n} ${l.src})`, e => { let n = 0n; l.each(e, () => { n++; }); return n; }); }
      case 'text': { if (k < 2) { const xs = some(1 + R(3), () => { const u = pick(MORE.filter(u => !u.links)); return [u, gen(u, { ...c, flat: true }, d + 1)]; }).filter(x => !/["{]/.test(x[1].src)); return xs.length ? E(`"${xs.map(x => `{${x[1].src}}`).join('-')}"`, e => xs.map(([u, x]) => show(u, x.ev(e))).join('-')) : null; } if (k === 2) { const x = sub(list(TEXT)), y = sub(TEXT); return E(`${x.src}.join(${y.src})`, e => x.ev(e).join(y.ev(e))); } const a = sub(TEXT), b = sub(TEXT); return E(`(${a.src} + ${b.src})`, e => a.ev(e) + b.ev(e)); }
      case 'float': { const x = sub(list(FLOAT)); return k < 3 ? E(`sum(${x.src})`, e => x.ev(e).reduce((a, b) => a + b, 0)) : null; }
      case 'bool': return cond(c, d + 1);
      case 'opt': { if (t.of.k === 'row') return E('first(Tmp)', e => e.w.tmp[0] ?? null); if (k < 2) { const x = sub(list(t.of)), end = pick(['first', 'last']); return E(`${x.src}.${end}()`, e => x.ev(e).at(end === 'first' ? 0 : -1) ?? null); } const l = looped(t.of, c, d); return E(`first(${l.n} ${l.src})`, e => { let r = null; l.each(e, v => { r = v; return false; }); return r; }); }
      case 'list': { if (k === 0) { const a = sub(t), b = sub(t); return E(`(${a.src} + ${b.src})`, e => [...a.ev(e), ...b.ev(e)]); } if (k === 1) { const u = pick(KINDS.filter(u => u.k === 'list')).of, l = looped(u, c, d), x = gen(t.of, l.c2, d + 2); return E(`[${x.src} ${l.src}]`, e => { const r = []; l.each(e, () => { r.push(x.ev(e)); size(r); }); return r; }); } if (k === 2) { const n = 1 + R(2), x = known(t.of, false); return E(`[${x.src} for i in 0..${n}]`, e => some(n, () => x.ev(e))); } if (k === 3) { const ks = consts.filter(k => k.t === t && k.bare); if (!ks.length) return null; const x = pick(ks), j = R(x.v.length + 1), i = R(j + 1); return E(`${x.name}[${i}..${j}]`, () => x.v.slice(i, j)); } const xs = some(1 + R(3), () => sub(t.of)); if (t.of.k === 'opt') return null; return E(`[${xs.map(x => x.src).join(', ')}]`, e => xs.map(x => x.ev(e))); }
      case 'struct': { const xs = t.fs.map(([, u]) => sub(u, true)); return E(`${t.name}(${xs.map(x => x.src).join(', ')})`, e => ({ s: t.name, v: xs.map(x => x.ev(e)) })); }
      case 'enum': { const i = R(t.vs.length), [n, fs] = t.vs[i], xs = fs.map(([, u]) => sub(u, true)); return E(xs.length ? `${n}(${xs.map(x => x.src).join(', ')})` : n, e => ({ e: i, v: xs.map(x => x.ev(e)) })); }
    }
    return null;
  };
  const cond = (c, d = 1) => {
    const k = R(c.flat || d > 3 ? 4 : 10), m = 2 + R(3), q = R(m); if (k < 5) { const n = d > 3 || k < 2 ? known(INT, false) : gen(INT, c, d + 1); return E(`(${n.src} % ${m} == ${q})`, e => mod(n.ev(e), m) === q); }
    if (k < 8) { const t = pick(MORE.filter(t => !t.links)), a = gen(t, c, d + 1), b = gen(t, c, d + 1); return E(`(${a.src} ${k === 5 ? '!=' : '=='} ${b.src})`, e => equal(t, a.ev(e), b.ev(e)) === (k !== 5)); }
    const t = pick(KINDS.filter(t => t.k === 'list' && !t.links)), a = gen(t, c, d + 1), b = gen(t.of, c, d + 1, true); return E(`${a.src}.contains(${b.src})`, e => { const y = b.ev(e); return a.ev(e).some(x => equal(t.of, x, y)); });
  };
  const call = (f, c, d) => { // a `mut` parameter gets a place, and no two of them the same variable or row
    const taken = new Set(), root = p => p.src.startsWith('A[') ? p.src.slice(0, 5) : p.src.split(/[.[]/)[0], asks = [], args = [];
    for (const p of f.ps) { if (p.row) { const x = pick(c.rows.filter(x => x.table === 'A' && !taken.has(x.name)).concat([null])); if (!x) return null; taken.add(x.name); args.push({ src: x.name, ev: x.at }); continue; } if (p.mut) { const ps = places(p.t, c, true).filter(q => !taken.has(root(q))); if (!ps.length) return null; const q = pick(ps); taken.add(root(q)); asks.push(...q.asks); args.push({ src: `mut ${q.src}`, ev: q.get, set: q.set }); } }
    let k = 0; const all = f.ps.map(p => p.mut || p.row ? args[k++] : gen(p.t, c, d + 1, true));
    const x = E(`${f.name}(${all.map(a => a.src).join(', ')})`, e => { const vs = all.map(a => a.ev(e)); spend(3); const [r, back] = f.run(vs, e.w); all.forEach((a, i) => a.set?.(e, back[i])); return r; }); x.asks = asks; return x;
  };

  // ---- worlds: rows that are there, and what was printed
  const world = () => ({ a: [], tmp: [], q: [], out: [] }), mend = v => Array.isArray(v) ? v.map(mend) : v?.row ? v.gone ? null : v : v?.v ? { ...v, v: v.v.map(mend) } : v;
  const settle = e => { const w = e.w; w.tmp = w.tmp.filter(r => !r.gone); for (const n in e) if (n !== 'w') e[n] = mend(e[n]); for (const r of [...w.a, ...w.tmp, ...w.q]) for (const n in r.f) r.f[n] = mend(r.f[n]); };
  const photo = e => { const w = e.w, was = { ...e }, rows = [w.a, w.tmp, w.q].map(rs => [...rs]), cells = rows.flat().map(r => [r, { ...r.f }, r.gone]), said = w.out.length; return () => { for (const n in e) delete e[n]; Object.assign(e, was); [w.a, w.tmp, w.q] = rows; for (const [r, f, gone] of cells) { r.f = f; r.gone = gone; } w.out.length = said; }; };
  const trial = (e, f, otherwise) => { const back = photo(e); try { return f(); } catch (x) { if (!(x instanceof Reject)) throw x; back(); return otherwise(x.v); } };

  // ---- statements: { src, run, adds }. `c.top`: a `commit` may stand here. `c.quiet`: nothing is printed here
  const S = (src, run, adds) => ({ src, run: e => { spend(); run(e); }, adds }), pad = s => s.split('\n').map(l => '  ' + l).join('\n'), guard = (asks, s) => { if (!asks.length) return s; const [q, ok] = ask({ asks }); return S(`if ${q} {\n${pad(s.src)}\n}`, e => { if (ok(e)) s.run(e); }); };
  const say = (t, x, label) => { const f = flatten(t); return S(`print(${label ? `"${label}", ` : ''}${f.src(x.src)})`, e => { e.w.out.push((label ? label + ' ' : '') + show(f.t, f.v(x.ev(e)))); }); };
  const spot = (t, c) => { const ps = places(t, c, true), near = ps.filter(p => !p.asks.length); return ps.length ? near.length && chance(50) ? pick(near) : pick(ps) : null; };
  const change = c => { // to something that can be changed: mostly to a list
    const t = pick(chance(80) ? KINDS.filter(t => t.k === 'list') : MORE), p = spot(t, c); if (!p) return null; const k = t.k === 'list' ? R(15) : R(3), edit = (src, f, more = []) => guard([...p.asks, ...more], S(src, e => { p.set(e, size(f([...p.get(e)], e))); })), least = n => [[`${p.src}.len > ${n}`, e => p.get(e).length > n]];
    if (k < 2) { const x = gen(t, c, 1, true); return guard(p.asks, S(`${p.src} = ${x.src}`, e => { p.set(e, x.ev(e)); })); } if (k === 2) { if (chance(50)) return guard(p.asks, S(`${p.src} = ${p.src}`, () => {})); if (t.k !== 'list' && t !== TEXT) return null; const x = gen(t, c, 1, t.k === 'list'); return guard(p.asks, S(`${p.src} += ${x.src}`, e => { const v = x.ev(e), old = p.get(e); p.set(e, size(t === TEXT ? old + v : [...old, ...v])); })); }
    const x = k < 9 ? gen(t.of, c, 1, true) : null, j = R(3); if (k < 6) return edit(`${p.src}.push(${x.src})`, (l, e) => [...l, x.ev(e)]); if (k === 6) return edit(`${p.src}.insert(0, ${x.src})`, (l, e) => [x.ev(e), ...l]); if (k < 9) return edit(`${p.src}[${j}] = ${x.src}`, (l, e) => { l[j] = x.ev(e); return l; }, least(j));
    if (k === 9) return edit(`${p.src}.swap(0, ${j})`, l => { [l[0], l[j]] = [l[j], l[0]]; return l; }, least(j)); if (k === 10) return edit(`${p.src}.reverse()`, l => l.reverse()); if (k === 11) return edit(`${p.src}.remove(${j})`, l => l.toSpliced(j, 1), least(j)); if (k === 12) return chance(30) ? edit(`${p.src}.clear()`, () => []) : t.of.k === 'opt' ? null : edit(`${p.src}.pop()`, l => l.slice(0, -1));
    if (k === 13) return [INT, BYTE, I32, TEXT].includes(t.of) ? edit(`${p.src}.sort()`, l => l.sort((a, b) => t.of === TEXT ? Buffer.compare(Buffer.from(a), Buffer.from(b)) : a < b ? -1 : a > b ? 1 : 0)) : null;
    const y = gen(t, c, 1, true); return edit(`${p.src}.extend(${y.src})`, (l, e) => [...l, ...y.ev(e)]);
  };
  const newRow = c => { const xs = TMP.map(([, t]) => gen(t, c, 1, true)); return S(`new Tmp(${xs.map(x => x.src).join(', ')})`, e => { const f = {}; TMP.forEach(([n], i) => { f[n] = xs[i].ev(e); }); if (e.w.tmp.length > 25) throw new TooBig(); e.w.tmp.push({ row: true, f, gone: false }); }); };
  const stmt = c => {
    const k = R(c.depth > 2 ? 62 : 100), deeper = { ...c, depth: c.depth + 1 };
    if (k < 14) { const t = pick(MORE), name = `v${uid++}`, mut = chance(80), typed = chance(70), x = gen(t, c, 1, typed); return S(`${mut ? 'var' : 'let'} ${name}${typed ? `: ${t.name}` : ''} = ${x.src}`, e => { e[name] = x.ev(e); }, { name, t, mut }); }
    if (k < 44) return change(c);
    if (k < 52) { const fs = fns.filter(f => f.ps.some(p => p.mut || p.row && !(c.par && !c.trial))), f = fs.length && pick(fs), x = f && call(f, c, 1); return x && guard(x.asks, f.t ? S(`let r${uid} = ${x.src}`, (n => e => { e[n] = x.ev(e); })(`r${uid++}`)) : S(x.src, e => { x.ev(e); })); }
    if (k < 57) { if (c.quiet) return null; const t = pick(MORE); return say(t, gen(t, c, 1)); }
    if (k < 62) return c.par && !c.trial ? null : newRow(c);
    if (k < 67) { const q = cond(c), a = body(deeper, 1 + R(3)), b = body(deeper, 1 + R(2)); return S(`if ${q.src} {\n${pad(a.src)}\n} else {\n${pad(b.src)}\n}`, e => (q.ev(e) ? a : b).run(e)); }
    if (k < 71) { const x = gen(E0, c, 1), arms = E0.vs.map(([n, fs]) => { const vs = fs.map(([, w]) => [`m${uid++}`, w]); return [n, vs, body(bind(deeper, ...vs), 1 + R(2))]; }); return S(`match ${x.src} {\n${arms.map(([n, vs, b]) => `  ${n}${vs.length ? `(${vs.map(v => v[0]).join(', ')})` : ''} => {\n${pad(pad(b.src))}\n  }`).join('\n')}\n}`, e => { const v = x.ev(e), [, vs, b] = arms[v.e]; vs.forEach(([n], i) => { e[n] = v.v[i]; }); b.run(e); }); }
    if (k < 78) { const t = pick(KINDS.filter(t => t.k === 'list')), n = `y${uid++}`, i = chance(30) ? `i${uid++}` : null, x = gen(t, c, 1), b = body(bind({ ...deeper, top: c.top && !t.links }, [n, t.of], ...(i ? [[i, INT]] : [])), 1 + R(3)); return S(`for ${i ? i + ', ' : ''}${n} in ${x.src} {\n${pad(b.src)}\n}`, e => { x.ev(e).forEach((v, j) => { spend(); e[n] = v; if (i) e[i] = BigInt(j); b.run(e); }); }); }
    if (k < 85) { const n = `i${uid++}`, m = 2 + R(2), b = body(bind(deeper, [n, INT]), 2 + R(3)), z = c.top && chance(75) ? sweep(c) : null; return S(`for ${n} in 0..${m} {\n${pad(z ? b.src + '\n' + z.src : b.src)}\n}`, e => { for (let j = 0; j < m; j++) { e[n] = BigInt(j); b.run(e); z?.run(e); } }); }
    if (k < 90) { const a = body({ ...deeper, trial: true, top: false }, 1 + R(3)), q = cond(c), z = body(deeper, 1); return S(`attempt {\n${pad(a.src)}\n  if ${q.src} { reject }\n} else {\n${pad(z.src)}\n}`, e => trial(e, () => { a.run(e); if (q.ev(e)) throw new Reject(); }, () => z.run(e))); }
    if (k < 97) { const t = pick(MORE.filter(t => !t.links)), name = `v${uid++}`, x = tried(t, deeper); return S(`var ${name}: ${t.name} = ${x.src}`, e => { e[name] = x.ev(e); }, { name, t, mut: true }); }
    return c.top ? sweep(c) : null;
  };
  // a question: everything in it is taken back, also a `commit`
  const tried = (t, c) => { const a = body({ ...c, trial: true, top: c.top && chance(50) }, 1 + R(3)), z = c.top && chance(40) ? sweep(c) : null, c2 = a.vars, x = gen(t, { ...c, vars: c2 }, 1, true); return E(`attempt {\n${pad(z ? a.src + '\n' + z.src : a.src)}\n  reject ${x.src}\n}`, e => trial(e, () => { a.run(e); z?.run(e); throw new Reject(x.ev(e)); }, v => v)); };
  const sweep = () => { const m = 2 + R(3), q = R(m), n = `t${uid++}`; return S(`delete ${n} for ${n} in Tmp where ${n}.n % ${m} == ${q}\ncommit`, e => { for (const r of e.w.tmp) if (mod(r.f.n, m) === q) r.gone = true; settle(e); }); };
  const body = (c, n) => { const xs = []; let vars = c.vars; for (let i = 0; i < n; i++) { const x = stmt({ ...c, vars }); if (x) { xs.push(x); if (x.adds) vars = [...vars, x.adds]; } } return { src: xs.length ? xs.map(x => x.src).join('\n') : 'let nothing = 0', run: e => { for (const x of xs) x.run(e); }, vars }; };

  // ---- the program
  const cols = (n, m) => some(n, i => [`f${i}`, pick(m)]), ROW = cols(5, KINDS), TMP = [['n', INT], ...cols(2, KINDS).map(([n, t]) => ['v' + n[1], t]), ['up', LINK]], ASK = [['l0', list(INT)], ['l1', pick(KINDS)]], Q = [['no', INT], ['i', INT], ['x', FLOAT], ['b', BOOL], ...ASK];
  const table = (name, fs, key) => `table ${name} { ${key ? 'id: int key, ' : ''}${fs.map(([n, t]) => `${n}: ${t.name}`).join(', ')} }\n`, row = f => ({ row: true, f, gone: false }), blank = { vars: [], rows: [], depth: 0, quiet: true };
  const code = [], used = f => { code.push(f); };
  for (let i = 0, n = 4 + R(5); i < n; i++) {
    const kind = R(5), t = kind === 3 ? null : pick(MORE), ps = [], add = (t, mut) => { ps.push({ name: `p${i}_${ps.length}`, t, mut }); return ps.at(-1); }, about = pick(KINDS); if (kind === 0) add(INT); if (kind === 1 || kind === 3) add(about, true); if (kind === 2 || chance(50)) add(pick([about, ...MORE])); if (kind === 3) add(about); if (kind === 4) ps.push({ name: `a${i}`, row: true });
    const c = { ...blank, vars: ps.filter(p => !p.row), rows: ps.filter(p => p.row).map(p => ({ name: p.name, at: e => e[p.name], table: 'A', fs: ROW })), depth: 1 }, b = kind === 0 && chance(60) ? null : body(c, 1 + R(4)), x = t && gen(t, { ...c, vars: b?.vars ?? c.vars }, 1, true);
    const text = `fn f${i}(${ps.map(p => p.row ? `${p.name}: A` : `${p.mut ? 'mut ' : ''}${p.name}: ${p.t.name}`).join(', ')})${t ? ` -> ${t.name}` : ''} ${b ? `{\n${pad(b.src)}${x ? `\n  return ${x.src}` : ''}\n}` : `= ${x.src}`}`;
    fns.push({ name: `f${i}`, ps, t, run: (vs, w) => { const e = { w }; ps.forEach((p, j) => { e[p.name] = vs[j]; }); b?.run(e); const r = x?.ev(e); return [r, ps.map(p => e[p.name])]; } }); used(text);
  }
  const types = [S0, S1, L].map(t => `struct ${t.name} { ${t.fs.map(([n, u]) => `${n}: ${u.name}`).join(', ')} }`).concat([HUE, TREE, E0].map(t => `enum ${t.name} { ${t.vs.map(([n, fs]) => n + (fs.length ? `(${fs.map(([m, u]) => `${m}: ${u.name}`).join(', ')})` : '')).join(', ')} }`)).join('\n') + '\n';
  const tables = table('A', ROW, true) + table('Tmp', TMP) + table('Q', Q), mix = xs => { for (let i = xs.length - 1; i > 0; i--) { const j = R(i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; } return xs; };
  const stay = some(3, i => ({ name: `A[${i}]!`, at: e => e.w.a[i], table: 'A', fs: ROW })); // these rows are never deleted
  const helpers = `fn same(x) { return x }\nfn squares(n: int) -> [int] = [i * i + 1 for i in 0..n]\nfn show_L(x: L) -> text = "{x.l}/{x.up?.n ?? -1}/{x.s}"\n`, fixed = () => mix(consts.map(k => `const ${k.name} = ${k.text}`)).join('\n') + '\n';
  const rows = count => { const all = [], add = (name, fs, id) => { const xs = fs.map(([, t]) => gen(t, blank, 2, true)); return [`new ${name}(${[...(id === undefined ? [] : [id]), ...xs.map(x => x.src)].join(', ')})`, e => { const f = {}; fs.forEach(([n], i) => { f[n] = xs[i].ev(e); }); return row(f); }]; };
    for (let i = 0; i < 3; i++) { const [src, ev] = add('A', ROW, i); all.push(S(src, e => { const r = ev(e); e.w.a.push(r); })); } for (let i = 0; i < 2; i++) { const [src, ev] = add('Tmp', TMP); all.push(S(src, e => { const r = ev(e); e.w.tmp.push(r); })); }
    const xs = ASK.map(([, t]) => gen(t, blank, 2, true)); all.push(S(`for i in 0..${count} { new Q(i, 0, 0.0, false, ${xs.map(x => x.src).join(', ')}) }`, e => { for (let i = 0; i < count; i++) { const r = row({ no: BigInt(i), i: 0n, x: 0, b: false, l0: xs[0].ev(e), l1: xs[1].ev(e) }); e.w.q.push(r); } })); return all; };
  // does this code, or a function or a constant that it uses, do what `re` looks for?
  const leads = (src, re, seen = new Set()) => re.test(src) || [...src.matchAll(/\b[cf]\d+\b/g)].some(([n]) => { if (seen.has(n)) return false; seen.add(n); const x = n[0] === 'c' ? consts.find(k => k.name === n)?.text : code.find(f => f.startsWith(`fn ${n}(`)); return !!x && leads(x, re, seen); });
  // Every row tries things of its own, on a thread of its own if there are any. What it hands back are numbers. A loop like this can't use `args()`, and adds rows only in an `attempt`
  const parallel = c => {
    const q = { name: 'q', at: e => e.q, table: 'Q', fs: Q }, c2 = { ...c, vars: c.vars.map(v => ({ ...v, mut: false })), rows: [...c.rows, q], par: true, quiet: true, top: false, depth: 2 }, total = `s${uid++}`, xs = [S('q.i = q.no', e => { e.q.f.i = e.q.f.no; })]; let vars = c2.vars;
    for (let i = 0, n = 2 + R(4); i < n; i++) { const c3 = { ...c2, vars }, k = R(8); let x;
      if (k < 2) { const t = pick(KINDS), name = `v${uid++}`, y = gen(t, c3, 1, true); x = S(`var ${name}: ${t.name} = ${y.src}`, e => { e[name] = y.ev(e); }, { name, t, mut: true }); } else if (k < 4) x = change({ ...c3, rows: [] }); else if (k === 4) { const y = gen(INT, c3, 1); x = S(`${total} += ${y.src} % 1000`, e => { const v = BigInt(mod(y.ev(e), 1000)); e[total] += v; }); } else if (k === 5) { const y = gen(FLOAT, c3, 1); x = S(`q.x = ${y.src}`, e => { const v = y.ev(e); e.q.f.x = v; }); }
      else { const y = tried(INT, { ...c3, quiet: true }); x = S(`q.i += (${y.src}) % 1000`, e => { const v = BigInt(mod(y.ev(e), 1000)); e.q.f.i += v; }); } if (x && !leads(x.src, /\bargs\(/) && (k > 5 || !leads(x.src, /new Tmp\(/))) { xs.push(x); if (x.adds) vars = [...vars, x.adds]; } }
    return S(`var ${total} = 0\npar for q in Q {\n${pad(xs.map(x => x.src).join('\n'))}\n}`, e => { e[total] = 0n; for (const r of e.w.q) { e.q = r; for (const x of xs) x.run(e); } delete e.q; }, { name: total, t: INT, mut: true });
  };
  // the last word: all constants, also as the other types they were used as, and all functions once more
  const ends = c => {
    const xs = []; for (const k of consts) { xs.push(k.bare && chance(60) ? say(k.t, E(k.name, () => k.v), k.name) : view(k, k.t)); }
    for (const v of views) { const [n, ...t] = v.split(' '), k = consts.find(k => k.name === n); xs.push(view(k, made.get(t.join(' ')))); }
    for (const f of fns) if (f.t && !f.ps.some(p => p.mut || p.row)) xs.push(say(f.t, call(f, { ...blank, flat: true }, 3), f.name)); return xs;
  };
  const views2 = new Map(), view = (k, t) => { if (!views2.has(t)) { const f = flatten(t); views2.set(t, `see${views2.size}`); used(`fn ${views2.get(t)}(x: ${t.name}) -> text = "{${/["{]/.test(f.src('x')) ? 'x' : f.src('x')}}"`); } const v = turn(k.t, t, k.v), f = flatten(t); return S(`print("${k.name}", ${views2.get(t)}(${k.name}))`, e => { e.w.out.push(`${k.name} ${show(f.t, f.v(v))}`); }); };

  if (!doors) { // the main program is made and tried line by line. A line that takes too long is left out
    const e = { w: world() }, c = { vars: [], rows: [], depth: 0, top: true }, main = ['let begin = clock()'], count = pick([3, 20, 60]);
    const add = x => { if (!x) return; work = 0; const back = photo(e); try { x.run(e); } catch (y) { if (!(y instanceof TooBig)) throw y; back(); return; } main.push(x.src); if (x.adds) c.vars.push(x.adds); };
    for (const x of rows(count)) x.run(e), main.push(x.src); c.rows = stay;
    for (const t of KINDS) { const name = `g${uid++}`, x = gen(t, c, 1, true); add(S(`var ${name}: ${t.name} = ${x.src}`, e => { e[name] = x.ev(e); }, { name, t, mut: true })); }
    const n = 10 + R(14), at = seed % 3 ? -1 : R(n); for (let i = 0; i < n; i++) { if (i === at) { most = 400000; add(parallel(c)); most = 30000; } add(stmt(c)); if (chance(12)) { const k = pick(consts); add(view(k, k.t)); } }
    for (const v of c.vars) add(say(v.t, E(v.name, e => e[v.name]), v.name)); for (const [n, t] of ROW) for (let i = 0; i < 3; i++) add(say(t, E(`A[${i}]!.${n}`, e => e.w.a[i].f[n])));
    for (const [n, t] of TMP) { const f = flatten(t); add(S(`for t in Tmp { print(${f.src(`t.${n}`)}) }`, e => { for (const r of e.w.tmp) e.w.out.push(show(f.t, f.v(r.f[n]))); })); } add(S('for q in Q { print(q.i, q.x, q.b, len(q.l0)) }', e => { for (const { f } of e.w.q) e.w.out.push(`${f.i} ${number(f.x)} ${f.b} ${f.l0.length}`); }));
    most = 1e6; for (const x of ends()) add(x); const src = types + tables + fixed() + helpers + mix(code).join('\n') + '\n' + main.join('\n') + '\n'; return { src, out: e.w.out.join('\n'), wraps, par: at >= 0 };
  }

  // ---- doors: `begin` makes the rows, `step` changes them and tells something, `give` hands a constant out, `kept` a field that may hold one, `ask` lets all rows try something
  const N = { name: 'n', t: INT }, c = { vars: [N], rows: stay, depth: 0, top: true }, gates = [], count = pick([3, 40]), open = (name, ps, t, src, run) => { used(`pub fn ${name}(${ps}) ${t ? `-> ${t.name} ` : ''}{\n${src}\n}`); gates.push({ name, t, run }); }, env = (w, n) => ({ w, n });
  const setup = rows(count); open('begin', '', null, pad(setup.map(x => x.src).join('\n')), w => { const e = { w }; for (const x of setup) x.run(e); });
  for (let i = 0; i < 3; i++) { const b = body(c, 3 + R(5)), x = gen(TEXT, { ...c, vars: b.vars }, 1, true); open(`step${i}`, 'n: int', TEXT, `${pad(b.src)}\n  return ${x.src}`, (w, n) => { const e = env(w, n); b.run(e); return x.ev(e); }); }
  const out = KINDS.filter(t => !t.links); for (let i = 0; i < 4; i++) { const t = pick(out), xs = some(3, () => gen(t, { ...blank, vars: [N] }, 2, true)); open(`give${i}`, 'n: int', t, `  if n % 3 == 0 { return ${xs[0].src} }\n  if n % 3 == 1 { return ${xs[1].src} }\n  return ${xs[2].src}`, (w, n) => xs[mod(n, 3)].ev({ w, n })); }
  for (const [f, t] of ROW) if (!t.links) open(`kept_${f}`, 'n: int', t, `  return A[n % 3]!.${f}`, (w, n) => w.a[mod(n, 3)].f[f]);
  const p = parallel({ ...c, top: false }); open('ask', 'n: int', INT, `${pad(p.src)}\n  return ${p.adds.name} + sum(q.i for q in Q)`, (w, n) => { const e = env(w, n); p.run(e); return e[p.adds.name] + w.q.reduce((a, q) => a + q.f.i, 0n); });
  const last = ends(), calls = [], ws = some(3, world), go = (k, name, n = 0n) => { const g = gates.find(g => g.name === name), w = ws[k]; work = 0; most = name === 'ask' || name === 'every' ? 1e6 : 30000; w.out.length = 0; const v = g.run(w, n); calls.push({ world: k, name, n: name === 'begin' || name === 'every' ? null : n, t: g.t, v, out: [...w.out] }); };
  open('every', '', INT, pad(last.map(x => x.src).join('\n')) + '\n  return 1', w => { const e = { w }; for (const x of last) x.run(e); return 1n; });
  for (let k = 0; k < 3; k++) go(k, 'begin'); for (let i = 0; i < 40; i++) go(R(3), pick(gates.slice(1)).name, BigInt(R(9))); for (let k = 0; k < 3; k++) go(k, 'every');
  return { src: types + tables + fixed() + helpers + mix(code).join('\n') + '\n', calls };
}
