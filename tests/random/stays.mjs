import { dice, TooBig } from './common.mjs';
export class Hole extends Error {} // the program uses a row that is gone, without having asked
class Reject { constructor(v) { this.v = v; } }
const DEAD = Symbol('gone'), AWAY = { dead: false, v: [], e: 0 };
// Random programs about rows that a `commit` can't take away. Some tables lose rows, and with them every table whose rows need one of those. A variable that may hold such a row has to be checked after each `commit`. All others are used directly: rows, and structs and enums that hold rows, in variables, parameters and `mut` parameters.
// `careful`: every row counts as one that may be gone, as in 0.17. `sly`: one more table loses rows, and the program goes on as if it didn't. The compiler has to notice, unless the row really is still there.
// The model keeps the rows themselves. A `commit` in it finds what goes along, and then repairs each value by its type.
export function makeStays(seed, { careful = false, sly = false } = {}) {
  const { R, pick, chance } = dice(seed, 2246822519), some = (n, f) => Array.from({ length: n }, (_, i) => f(i)); let uid = 0, work = 0, uses = 0; const spend = (n = 1) => { if ((work += n) > 60000) throw new TooBig(); };
  const mix = (a, b) => ((a * 31 + b) % 1000003 + 1000003) % 1000003;

  // ---- types. A table: { name, fs: [[field, type]], backs: [[field, from which table, which field]] }
  const INT = { k: 'int', name: 'int' }, link = t => t.link ??= { k: 'link', t, name: t.name }, opt = of => of.opt ??= { k: 'opt', of, name: of.name + '?' }, list = of => of.list ??= { k: 'list', of, name: `[${of.name}]` };
  const T = some(3 + R(4), i => ({ i, name: `T${i}`, fs: [['num', INT], ['m', INT]], backs: [] })), holders = [];
  const struct = (name, fs) => { const s = { k: 'struct', name, fs }; holders.push(s); return s; }, choice = (name, vs) => { const s = { k: 'enum', name, vs }; holders.push(s); return s; };
  for (const t of T) { t.s = struct(`S${t.i}`, [['r', link(t)], ['n', INT]]); t.e = choice(`E${t.i}`, [[`No${t.i}`, []], [`At${t.i}`, [['r', link(t)], ['n', INT]]]]); }
  const both = some(2, i => struct(`B${i}`, [['a', link(pick(T))], ['b', chance(50) ? link(pick(T)) : pick(T).s], ['n', INT], ['l', list(chance(50) ? INT : link(pick(T)))]])), any = some(2, i => choice(`U${i}`, [[`Ua${i}`, [['r', link(pick(T))]]], [`Ub${i}`, [['s', pick(T).s], ['n', INT]]], [`Uc${i}`, []]]));
  for (const t of T) for (let k = 0, n = t.i ? 1 + R(3) : R(2); k < n; k++) {
    const kind = t.i && (chance(k ? 25 : 60)) ? pick(['link', 'link', 's', 'e']) : pick(['opt', 'opt', 'list', 'os', 'ls', 'le']), to = 'link se'.includes(kind) ? T[R(t.i)] : pick(T), name = `f${uid++}`; t.fs.push([name, { link: link(to), s: to.s, e: to.e, opt: opt(link(to)), list: list(link(to)), os: opt(to.s), ls: list(to.s), le: list(to.e) }[kind]]);
    if ((kind === 'link' || kind === 'opt') && chance(50)) to.backs.push([`b${uid++}`, t, name]);
  }
  // which tables lose rows? Those with a `delete`, and those whose rows can't be without a row that may go
  const dies = (t, set) => t.k === 'link' ? set.has(t.t) : t.k === 'struct' ? t.fs.some(f => dies(f[1], set)) : t.k === 'enum' ? t.vs.some(v => v[1].some(f => dies(f[1], set))) : false;
  const along = from => { const set = new Set(from); for (let more = true; more;) { more = false; for (const t of T) if (!set.has(t) && t.fs.some(f => dies(f[1], set))) { set.add(t); more = true; } } return set; };
  const named = T.filter(t => chance(t.i === T.length - 1 ? 70 : 25)); if (!named.length) named.push(T.at(-1)); const mortal = along(careful ? T : named), safe = T.filter(t => !mortal.has(t)), hidden = sly && safe.length ? pick(safe) : null, goes = hidden ? [...named, hidden, hidden] : named, frail = t => dies(t, mortal), fav = link(pick(T.filter(t => mortal.has(t))));

  // ---- the world
  const w = { rows: T.map(() => []), frames: [], out: [] }; let next = 0;
  const lost = (t, v) => { if (v === AWAY) return false; switch (t.k) { case 'link': return v.dead; case 'struct': return t.fs.some(([, u], i) => lost(u, v.v[i])); case 'enum': return t.vs[v.e][1].some(([, u], i) => lost(u, v.v[i])); default: return false; } }; // does it need a row that goes?
  const mend = (t, v) => { if (v === DEAD || v === AWAY) return v; switch (t.k) { case 'link': return v.dead ? DEAD : v; case 'opt': { const x = v && mend(t.of, v); return x === DEAD ? null : x; } case 'list': return v.map(x => mend(t.of, x)).filter(x => x !== DEAD); case 'struct': case 'enum': return lost(t, v) ? DEAD : { ...v, v: v.v.map((x, i) => mend((t.fs ?? t.vs[v.e][1])[i][1], x)) }; default: return v; } };
  const spread = () => { const all = w.rows.flat(); for (const r of all) r.dead = r.marked; for (let more = true; more;) { more = false; for (const r of all) if (!r.dead && r.t.fs.some(([n, t]) => lost(t, r.f[n]))) { r.dead = more = true; } spend(all.length); } return all; };
  const settle = () => { spread(); w.rows = w.rows.map(rs => rs.filter(r => !r.dead)); for (const r of w.rows.flat()) for (const [n, t] of r.t.fs) r.f[n] = mend(t, r.f[n]); for (const e of w.frames) for (const n in e.v) e.v[n] = mend(e.t[n], e.v[n]); };
  const photo = () => { const rows = w.rows.map(rs => [...rs]), cells = rows.flat().map(r => [r, { ...r.f }, r.marked]), said = w.out.length, vars = w.frames.map(e => [e, { ...e.v }]); return () => { w.rows = rows; for (const [r, f, marked] of cells) { r.f = f; r.marked = marked; r.dead = false; } w.out.length = said; for (const [e, v] of vars) e.v = v; }; };
  const trial = (f, otherwise) => { const back = photo(); try { return f(); } catch (x) { if (!(x instanceof Reject)) throw x; back(); return otherwise(x.v); } };

  // ---- expressions: { src, ev }. A variable: { name, t, mut }. `c.V` are the ones that can be used, `c.W` those that have to be checked first
  const E = (src, ev) => ({ src, ev }), get = (e, n) => { const v = e.v[n]; if (v === DEAD) throw new Hole(n); return v; }, use = v => ({ ...E(v.name, e => get(e, v.name)), loose: v.old });
  const set = (e, n, t, v) => { e.v[n] = v; e.t[n] = t; };
  const links = (t, c) => { // every way to a row of table `t`
    const r = []; const go = (u, x, d) => { if (u.k === 'link') { if (u.t === t) r.push(x); if (d < 3) for (const [n, w] of u.t.fs) if (['link', 'struct'].includes(w.k)) go(w, E(`${x.src}.${n}`, e => x.ev(e).f[n]), d + 1); } if (u.k === 'struct') u.fs.forEach(([n, w], i) => go(w, E(`${x.src}.${n}`, e => x.ev(e).v[i]), d + 1)); }; for (const v of c.V) go(v.t, use(v), 0); return r;
  };
  const make = (t, c, d = 0) => { // a value of this type, or null if there is no row for it
    if (chance(45)) { const vs = c.V.filter(v => v.t === t); if (vs.length) return use(pick(vs)); }
    switch (t.k) {
      case 'int': { const n = R(100); return chance(60) || d > 1 ? E(String(n), () => n) : read(c, d + 1); } case 'link': { const xs = links(t.t, c); return xs.length ? pick(xs) : null; } case 'opt': { const x = chance(75) && make(t.of, c, d + 1); if (!x) return E('none', () => null); return c.V.some(v => v.name === x.src) ? E(x.src, e => e.v[x.src] === DEAD ? null : e.v[x.src]) : x; } // here a row may be gone
      case 'list': { const xs = some(R(4), () => make(t.of, c, d + 1)).filter(Boolean); return E(`[${xs.map(x => x.src).join(', ')}]`, e => xs.map(x => x.ev(e))); }
      case 'struct': { const xs = t.fs.map(f => make(f[1], c, d + 1)); return xs.every(Boolean) ? E(`${t.name}(${xs.map(x => x.src).join(', ')})`, e => ({ v: xs.map(x => x.ev(e)) })) : null; }
      case 'enum': { const i = R(t.vs.length), xs = t.vs[i][1].map(f => make(f[1], c, d + 1)); if (!xs.every(Boolean)) return t.vs[0][1].length ? null : E(t.vs[0][0], () => ({ e: 0, v: [] })); return E(t.vs[i][0] + (xs.length ? `(${xs.map(x => x.src).join(', ')})` : ''), e => ({ e: i, v: xs.map(x => x.ev(e)) })); }
    }
  };
  // a number that depends on what `x` holds
  const number = (t, x, d = 0) => {
    switch (t.k) {
      case 'int': return x; case 'opt': { if (t.of.k === 'link') return E(`(${x.src}?.num ?? -1)`, e => x.ev(e)?.f.num ?? -1); return E(`(${x.src}?.n ?? -1)`, e => x.ev(e)?.v[1] ?? -1); }
      case 'list': { const y = `y${uid++}`, u = t.of; if (u.k === 'enum' || chance(20)) return E(`len(${x.src})`, e => x.ev(e).length); const [end, of] = u.k === 'int' ? ['', r => r] : u.k === 'list' ? ['.len', r => r.length] : u.k === 'link' ? ['.num', r => r.f.num] : [`.${u.fs[0][0]}.num`, r => r.v[0].f.num]; return E(`sum(${y}${end} + 1 for ${y} in ${x.src})`, e => x.ev(e).reduce((a, r) => a + of(r) + 1, 0)); }
      case 'struct': { const i = R(t.fs.length); return number(t.fs[i][1], E(`${x.src}.${t.fs[i][0]}`, e => x.ev(e).v[i]), d + 1); }
      case 'enum': { const arms = t.vs.map(([n, fs], i) => { const vs = fs.map(() => `z${uid++}`), k = R(fs.length || 1); return [n, vs, fs.length ? number(fs[k][1], E(vs[k], e => e.at[vs[k]]), 9) : E(String(-2 - i), () => -2 - i)]; }); return E(`(match ${x.src} { ${arms.map(([n, vs, y]) => `${n}${vs.length ? `(${vs.join(', ')})` : ''} => ${y.src}`).join(', ')} })`, e => { const v = x.ev(e), [, vs, y] = arms[v.e]; e.at ??= {}; vs.forEach((n, i) => { e.at[n] = v.v[i]; }); return y.ev(e); }); }
      case 'link': { const t0 = t.t, k = R(10); if (d > 2 || k < 4) return chance(30) && !x.loose ? E(`num(${x.src})`, e => x.ev(e).f.num) : E(`${x.src}.num`, e => x.ev(e).f.num); if (k === 4) return E(`${x.src}.m`, e => x.ev(e).f.m); if (k < 7 && t0.backs.length) { const [b, from, f] = pick(t0.backs), y = `y${uid++}`, all = e => { const r = x.ev(e); return w.rows[from.i].filter(q => q.f[f] === r); }; return chance(50) ? E(`len(${x.src}.${b})`, e => all(e).length) : E(`sum(${y}.num for ${y} in ${x.src}.${b})`, e => all(e).reduce((a, q) => a + q.f.num, 0)); } const [n, u] = pick(t0.fs); return number(u, E(`${x.src}.${n}`, e => x.ev(e).f[n]), d + 1); }
    }
  };
  const read = (c, d = 0) => { if (!c.V.length) return E('7', () => 7); const v = pick(c.V); if (v.old && v.t.k !== 'int') uses++; return number(v.t, use(v), d); };
  const cond = c => { const x = read(c), m = 2 + R(3), q = R(m); return E(`${x.src} % ${m} == ${q}`, e => ((x.ev(e) % m) + m) % m === q); };

  // ---- statements: { src, run, commits, adds }
  const S = (src, run, more) => ({ src, run: e => { spend(); return run(e); }, ...more }), pad = s => s.split('\n').map(l => '  ' + l).join('\n'), note = x => S(`h = mix(h, ${x.src})`, e => { e.v.h = mix(e.v.h, x.ev(e)); });
  // After a `commit`, what may be gone moves from V to W. The rest stays, and is used as if nothing had happened
  const later = c => ({ ...c, V: c.V.filter(v => !frail(v.t)).map(v => ({ ...v, old: true })), W: [...c.W, ...c.V.filter(v => frail(v.t))] }), inner = (c, ...vs) => ({ ...c, depth: c.depth + 1, V: [...c.V.filter(v => !vs.some(x => x.name === v.name)), ...vs] });
  const body = (c, n) => { const xs = []; let commits = false; for (let i = 0; i < n; i++) { const x = stmt(c); if (!x) continue; xs.push(x); if (x.commits) { commits = true; c = later(c); } if (x.adds) c = { ...c, V: [...c.V, x.adds] }; } if (!xs.length) xs.push(note(E('3', () => 3))); return { src: xs.map(x => x.src).join('\n'), run: e => { for (const x of xs) x.run(e); }, commits, c }; };
  const declare = (t, c) => { const x = make(t, c); if (!x) return null; const name = `v${uid++}`, mut = chance(60); return S(`${mut ? 'var' : 'let'} ${name}: ${t.name} = ${x.src}`, e => { set(e, name, t, x.ev(e)); }, { adds: { name, t, mut } }); };
  const row = (t, c) => { const xs = t.fs.map(([, u]) => u === INT ? E(...(n => [String(n), () => n])(R(97))) : make(u, c, 1)); return xs.every(Boolean) ? E(`new ${t.name}(${xs.map(x => x.src).join(', ')})`, e => { const f = {}; t.fs.forEach(([n], i) => { f[n] = xs[i].ev(e); }); if (w.rows[t.i].length > 40) throw new TooBig(); const r = { t, f, id: next++, marked: false, dead: false }; w.rows[t.i].push(r); return r; }) : null; };
  // What can be changed: a variable, a part of a struct, an entry of a list, or a part of that. `put` changes it. `path` is as far as the compiler can tell places apart, `there` says whether the list is long enough, and `stays` whether the entry is still in its place after a `commit`
  const swap = (v, [i, ...more], x) => i === undefined ? x : Array.isArray(v) ? v.map((y, j) => j === i ? swap(y, more, x) : y) : { ...v, v: swap(v.v, [i, ...more], x) };
  const spots = c => c.V.filter(v => v.mut).flatMap(v => { const r = [], go = (t, x, at, path, there, stays) => {
      r.push({ ...x, t, v, path, there, stays, put: (e, y) => { if (!at.length) e.v[v.name] = y; else if (e.v[v.name] !== DEAD) e.v[v.name] = swap(e.v[v.name], at, y); } });
      if (t.k === 'struct') t.fs.forEach(([n, u], i) => go(u, E(`${x.src}.${n}`, e => x.ev(e).v[i]), [...at, i], path.endsWith('[') ? path : `${path}${n}.`, there, stays));
      if (t.k === 'list' && at.length < 3) { const i = R(3); go(t.of, E(`${x.src}[${i}]`, e => x.ev(e)[i]), [...at, i], path.endsWith('[') ? path : path + '[', [...there, E(`len(${x.src}) > ${i}`, e => x.ev(e).length > i)], !frail(v.t) && !frail(t.of) && stays); }
    }; go(v.t, use(v), [], '.', [], true); return r; });
  const every = xs => xs.length ? E(xs.map(x => x.src).join(' and '), e => xs.every(x => x.ev(e))) : null;
  // rows behind an optional, or in a list: [where it stands, whether it is a list, the rows]
  const behind = (t, c) => c.V.flatMap(v => { if (v.t.k === 'opt' && v.t.of === link(t)) return [[v.name, false, e => [get(e, v.name)].filter(Boolean)]]; if (v.t.k === 'list' && v.t.of === link(t)) return [[v.name, true, e => get(e, v.name)]]; if (v.t.k !== 'link') return [];
    return [...v.t.t.fs.filter(([, u]) => (u.k === 'opt' || u.k === 'list') && u.of === link(t)).map(([n, u]) => [`${v.name}.${n}`, u.k === 'list', e => [get(e, v.name).f[n]].flat().filter(Boolean)]), ...v.t.t.backs.filter(b => b[1] === t).map(([b, from, f]) => [`${v.name}.${b}`, true, e => { const r = get(e, v.name); return w.rows[from.i].filter(q => q.f[f] === r); }])]; });
  const remove = c => { // a `delete` in one of its forms, always of a table that may lose rows
    const t = pick(goes), k = R(11), xs = links(t, c), y = `y${uid++}`; if (k > 8) { const zs = behind(t, c); if (zs.length) { const [src, many, rows] = pick(zs); return S(many ? `for ${y} in ${src} { delete ${y} }` : `if let ${y} = ${src} { delete ${y} }`, e => { for (const r of rows(e)) r.marked = true; }); } } if (k < 5 && xs.length) { const x = pick(xs), kill = x.loose ? `delete ${x.src}` : `kill(${x.src})`; return S(k === 0 ? kill : k === 1 ? `if ${x.src}.num % 2 == 0 { delete ${x.src} } else { ${kill} }` : `delete ${x.src}`, e => { x.ev(e).marked = true; }); }
    if (k === 5) return S(`clear ${t.name}`, () => { for (const r of w.rows[t.i]) r.marked = true; }); if (k === 6) return S(`if let ${y} = first(${t.name}) { delete ${y} }`, () => { const r = w.rows[t.i][0]; if (r) r.marked = true; }); const m = 2 + R(4), q = R(m); if (k === 7 && !c.walk) return S(`par for ${y} in ${t.name} where ${y}.num % ${m} == ${q} { delete ${y} }`, () => { for (const r of w.rows[t.i]) if (r.f.num % m === q) r.marked = true; }); return S(`delete ${y} for ${y} in ${t.name} where ${y}.num % ${m} == ${q}`, () => { for (const r of w.rows[t.i]) if (r.f.num % m === q) r.marked = true; });
  };
  const COMMIT = () => S('commit', settle, { commits: true });
  const fits = (f, p, here) => here.filter(x => x.t === p.t && (x.stays || !f.commits));
  // `x`: what one of the parameters gets for sure
  const call = (f, c, here, x) => {
    const taken = [], args = f.ps.map(p => { if (!p.mut) { const own = x && chance(70) ? here.filter(y => y.v === x.v && y.t === p.t && !y.there.length) : []; return own.length ? pick(own) : make(p.t, c, 1); } const vs = (x && x.t === p.t && !taken.length ? [x] : fits(f, p, here)).filter(x => !taken.some(y => x.v === y.v && (x.path.startsWith(y.path) || y.path.startsWith(x.path)))); if (!vs.length) return null; const v = pick(vs); taken.push(v); return { ...v, src: `mut ${v.src}`, to: v }; }); if (!args.every(Boolean)) return null;
    const z = `v${uid++}`, q = every(taken.flatMap(x => x.there)), me = args[0].src.replace(/^mut /, ''), call = chance(25) && /^[vp]\w+(\.\w+)*$/.test(me) ? `${me}.${f.name}(${args.slice(1).map(a => a.src).join(', ')})` : `${f.name}(${args.map(a => a.src).join(', ')})`; return S(`let ${z} = ${q ? `if ${q.src} { ${call} } else { -9 }` : call}\nh = mix(h, ${z})`, e => { spend(5); if (q && !q.ev(e)) { e.v.h = mix(e.v.h, -9); return; } const inside = { v: {}, t: {} }; f.ps.forEach((p, i) => set(inside, p.name, p.t, args[i].ev(e))); args.forEach(a => a.to?.put(e, AWAY)); set(inside, 'h', INT, 5); w.frames.push(inside); const r = f.run(inside); w.frames.pop(); f.ps.forEach((p, i) => args[i].to?.put(e, get(inside, p.name))); e.v.h = mix(e.v.h, r); }, { commits: f.commits });
  };
  // a struct loses a row while a function has a part of it, and then somebody asks whether it is still there
  const aimed = c => {
    if (!c.commit) return null; const here = spots(c), pairs = here.filter(x => x.stays && (x.path !== '.' || x.t.k === 'struct' || frail(x.t))).flatMap(x => fns.filter(f => f.commits && f.ps.every(p => !p.mut || p.t === x.t || fits(f, p, here).length) && f.ps.some(p => p.mut && p.t === x.t)).map(f => [x, f])); if (!pairs.length) return null;
    const deep = pairs.filter(([x]) => x.there.length && x.t.k === 'list' && dies(x.t.of, mortal)), whole = pairs.filter(([x]) => x.path === '.' && x.t.k === 'struct' && frail(x.t)), [x, f] = pick(deep.length && chance(30) ? deep : whole.length && chance(30) ? whole : pairs), go = call(f, c, here, x), v = x.v; if (!go) return null; const its = v.t.k === 'struct' ? here.filter(y => y.v === v && y.t.k === 'link' && !y.there.length && goes.includes(y.t.t)) : [], xs = [], other = chance(60) && remove(c);
    if (its.length && chance(70)) { const y = pick(its); xs.push(S(`delete ${y.src}`, e => { y.ev(e).marked = true; })); } else if (other) xs.push(other); xs.push(go);
    if (frail(v.t)) { const name = `v${uid++}`, z = E(name, e => e.at[name]), y = number(v.t, z); xs.push(S(`h = mix(h, if let ${name} = ${v.name} { ${y.src} } else { 5 })`, e => { const q = e.v[v.name]; (e.at ??= {})[name] = q; e.v.h = mix(e.v.h, q === DEAD ? 5 : y.ev(e)); })); } else xs.push(note(number(v.t, use(v))));
    return S(xs.map(y => y.src).join('\n'), e => { for (const y of xs) y.run(e); }, { commits: true });
  };
  const stmt = c => {
    const k = R(c.depth > 3 ? 56 : 110);
    if (k < 16) return note(read(c)); if (k < 18) return c.quiet ? null : S(`print(${uid}, h)`, (n => e => { w.out.push(`${n} ${e.v.h}`); })(uid++));
    if (k < 25) return declare(chance(50) ? link(pick(T)) : pick([...holders, ...both, ...any, ...both, opt(link(pick(T))), list(link(pick(T))), list(pick(T).s), list(pick(both)), list(INT), list(list(link(pick(T))))]), c);
    if (k < 29) { const t = pick(T), x = row(t, c), name = `v${uid++}`; return x && S(`let ${name} = ${x.src}`, e => { set(e, name, link(t), x.ev(e)); }, { adds: { name, t: link(t), mut: false } }); }
    if (k < 35) { const t = pick(T), xs = links(t, c), [n, u] = pick(t.fs); if (!xs.length || n === 'num') return null; const a = pick(xs), x = make(u, c, 1); if (!x) return null; if (n === 'm') return S(`${a.src}.m += ${x.src}`, e => { const v = x.ev(e), r = a.ev(e); r.f.m = (r.f.m + v); }); if (u.k === 'list' && u.of.k === 'link' && chance(50)) { const y = make(u.of, c, 1); return y && S(`${a.src}.${n}.push(${y.src})`, e => { const v = y.ev(e), r = a.ev(e); r.f[n] = [...r.f[n], v]; if (r.f[n].length > 30) throw new TooBig(); }); } return S(`${a.src}.${n} = ${x.src}`, e => { const v = x.ev(e), r = a.ev(e); r.f[n] = v; }); }
    if (k < 38) { // changes a variable or a part of it
      const xs = spots(c), a = xs.length && pick(xs), push = a && a.t.k === 'list' && chance(60), x = a && make(push ? a.t.of : a.t, c); if (!x) return null; const q = every(a.there), what = push ? `${a.src}.push(${x.src})` : a.t === INT && chance(50) ? `${a.src} += ${x.src}` : `${a.src} = ${x.src}`; return S(q ? `if ${q.src} { ${what} }` : what, e => { if (q && !q.ev(e)) return; const y = x.ev(e), was = a.ev(e); if (push && was.length > 30) throw new TooBig(); a.put(e, push ? [...was, y] : what.includes(' += ') ? was + y : y); }); }
    if (k < 47) return remove(c); if (k < 53) return c.commit ? COMMIT() : null;
    if (k < 56) return S(`h = mix(h, cascade())`, e => { const before = w.rows.flat().filter(r => r.marked).length; for (const r of spread()) { r.marked = r.dead; r.dead = false; } e.v.h = mix(e.v.h, w.rows.flat().filter(r => r.marked).length - before); });
    if (k < 61) { const q = cond(c), a = body(inner(c), 1 + R(3)), b = body(inner(c), 1 + R(2)); return S(`if ${q.src} {\n${pad(a.src)}\n} else {\n${pad(b.src)}\n}`, e => (q.ev(e) ? a : b).run(e), { commits: a.commits || b.commits }); }
    if (k < 70 && c.W.length) { const v = pick(c.W), name = `v${uid++}`, x = { name, t: v.t, mut: false }, a = body(inner(c, x), 1 + R(3)), b = body(inner(c), 1); return S(`if let ${name} = ${v.name} {\n${pad(a.src)}\n} else {\n${pad(b.src)}\n}`, e => { const y = e.v[v.name]; if (y === DEAD) return b.run(e); set(e, name, v.t, y); a.run(e); }, { commits: a.commits || b.commits }); }
    if (k < 73) { const t = pick(T), name = `v${uid++}`, a = body(inner(c, { name, t: link(t), mut: false }), 1 + R(3)); return S(`if let ${name} = first(${t.name}) {\n${pad(a.src)}\n}`, e => { const r = w.rows[t.i][0]; if (r) { set(e, name, link(t), r); a.run(e); } }, { commits: a.commits }); }
    if (k < 80) { // whatever goes in a loop is gone from its second round on, so it counts as gone in the first
      const i = `i${uid++}`, n = 1 + R(3), go = c.commit && chance(65), c2 = inner(go ? later(c) : { ...c, commit: false }, { name: i, t: INT }), a = body(c2, 1 + R(4)), z = go ? COMMIT() : null; return S(`for ${i} in 0..${n} {\n${pad(z ? a.src + '\ncommit' : a.src)}\n}`, e => { for (let j = 0; j < n; j++) { set(e, i, INT, j); a.run(e); z?.run(e); } }, { commits: go }); }
    if (k < 83) { const t = pick(T), y = `y${uid++}`, m = 2 + R(3), a = body(inner({ ...c, commit: false, walk: true }, { name: y, t: link(t), mut: false }), 1 + R(2)); return /\bnew T/.test(a.src) || /\bf\d+\(/.test(a.src) ? null : S(`for ${y} in ${t.name} where ${y}.num % ${m} == 0 {\n${pad(a.src)}\n}`, e => { for (const r of [...w.rows[t.i]]) if (r.f.num % m === 0) { set(e, y, link(t), r); a.run(e); } }); }
    if (k < 90) { const a = body({ ...inner(c), commit: true, quiet: c.quiet }, 2 + R(4)), z = `v${uid++}`, x = read(a.c), full = chance(40); return S(`let ${z} = attempt {\n${pad(a.src)}\n  reject mix(h, ${x.src}${full ? ' + look()' : ''})\n}\nh = mix(h, ${z})`, e => { const v = trial(() => { a.run(e); throw new Reject(mix(e.v.h, x.ev(e) + (full ? look() : 0))); }, v => v); e.v.h = mix(e.v.h, v); }); }
    if (k < 93) { const a = body(inner({ ...c, commit: false }), 1 + R(3)), q = cond({ ...c, V: a.c.V }), b = body(inner({ ...c, commit: false }), 1); return S(`attempt {\n${pad(a.src)}\n  if ${q.src} { reject }\n} else {\n${pad(b.src)}\n}`, e => trial(() => { a.run(e); if (q.ev(e)) throw new Reject(); }, () => b.run(e))); }
    if (k < 95) { const vs = c.V.filter(v => v.t.k === 'enum'), v = vs.length && pick(vs); if (!v) return null; const arms = v.t.vs.map(([n, fs]) => { const xs = fs.map(([, u]) => ({ name: `v${uid++}`, t: u, mut: false })); return [n, xs, body(inner(c, ...xs), 1 + R(2))]; }); return S(`match ${v.name} {\n${arms.map(([n, xs, b]) => `  ${n}${xs.length ? `(${xs.map(x => x.name).join(', ')})` : ''} => {\n${pad(pad(b.src))}\n  }`).join('\n')}\n}`, e => { const y = get(e, v.name), [, xs, b] = arms[y.e]; xs.forEach((x, i) => set(e, x.name, x.t, y.v[i])); b.run(e); }, { commits: arms.some(a => a[2].commits) }); }
    const x = chance(25) && aimed(c); if (x) return x;
    const here = spots(c), near = fns.filter(f => (c.commit || !f.commits) && f.ps.every(p => !p.mut || fits(f, p, here).length)); return near.length ? call(pick(near), c, here) : null;
  };
  const fns = [], text = [];
  for (let i = 0, n = 2 + R(4); i < n; i++) {
    const commit = chance(65), all = [...T.map(link), ...T.map(link), ...both, ...any, ...T.map(t => t.s), ...T.map(t => t.e), opt(link(pick(T))), list(link(pick(T))), list(pick(both)), list(list(link(pick(T))))], ps = some(1 + R(4), j => { const mut = chance(40), t = pick(mut && commit && chance(60) ? [INT, INT, list(INT), list(link(pick(T))), list(fav), list(fav), pick(both), pick(both)] : mut ? [...T.map(link), ...T.map(link), ...both, INT, pick(T).s, pick(T).e, list(link(pick(T))), list(INT)] : all); return { name: `p${i}_${j}`, t, mut }; });
    let b = null, last = []; while (!b) { b = body({ V: ps, W: [], commit, depth: 1, quiet: false }, 2 + R(5)); const lack = ps.filter(p => p.mut && b.c.W.some(v => v.name === p.name)); last = lack.map(p => [p, make(p.t, b.c) ?? (p.t.k === 'link' ? row(p.t.t, b.c) : null)]); if (last.some(l => !l[1])) { for (const p of lack) p.mut = false; b = null; } }
    const x = read(b.c); text.push(`fn f${i}(${ps.map(p => `${p.mut ? 'mut ' : ''}${p.name}: ${p.t.name}`).join(', ')}) -> int {\n  var h = 5\n${pad([b.src, ...last.map(([p, v]) => `${p.name} = ${v.src}`)].join('\n'))}\n  return mix(h, ${x.src})\n}`);
    fns.push({ name: `f${i}`, ps, commits: b.commits, run: e => { b.run(e); for (const [p, v] of last) e.v[p.name] = v.ev(e); return mix(e.v.h, x.ev(e)); } });
  }
  // a fingerprint of all rows and everything they hold
  const sees = T.map(t => t.fs.map(([n, u]) => number(u, E(`x.${n}`, e => e.v.x.f[n]))));
  const look = () => { let h = 1; for (const t of T) { h = mix(h, w.rows[t.i].length); for (const r of w.rows[t.i]) { spend(3); const e = { v: { x: r }, t: {} }; for (const x of sees[t.i]) h = mix(h, x.ev(e)); } } return h; };
  const lookText = `fn look() -> int {\n  var h = 1\n${T.map((t, i) => `  h = mix(h, len(${t.name}))\n  for x in ${t.name} { ${sees[i].map(x => `h = mix(h, ${x.src})`).join('; ')} }`).join('\n')}\n  return h\n}`;

  const e = { v: {}, t: {} }, main = []; let c = { V: [], W: [], commit: true, depth: 0 }; w.frames.push(e); set(e, 'h', INT, 1);
  const add = x => { if (!x) return false; work = 0; const back = photo(), id = next; try { x.run(e); } catch (y) { if (y instanceof Hole) main.push(x.src); if (!(y instanceof TooBig)) throw y; back(); next = id; return false; } main.push(x.src); if (x.commits) c = later(c); if (x.adds) c = { ...c, V: [...c.V, x.adds] }; return true; };
  let hole = null; const all = () => {
    for (const t of T) for (let j = 0; j < 2 + R(3); j++) { const x = row(t, c), name = `v${uid++}`; if (x) add(S(`let ${name} = ${x.src}`, e => { set(e, name, link(t), x.ev(e)); }, { adds: { name, t: link(t), mut: false } })); }
    for (const t of [...both, ...any, pick(T).s, pick(T).e, ...T.map(link), list(list(fav)), list(list(fav)), list(pick(both))]) { const x = make(t, c), name = `v${uid++}`; if (x) add(S(`var ${name}: ${t.name} = ${x.src}`, e => { set(e, name, t, x.ev(e)); }, { adds: { name, t, mut: true } })); }
    for (let i = 0, n = 8 + R(14); i < n; i++) add(stmt(c)); add(remove(c)); add(COMMIT()); for (const v of c.V) { if (v.old) uses++; add(note(number(v.t, use(v)))); } add(S('print(h, look())', e => { w.out.push(`${e.v.h} ${look()}`); }));
  };
  try { all(); } catch (x) { if (!(x instanceof Hole)) throw x; hole = x.message; }
  const world = `${T.map(t => `table ${t.name} { ${[...t.fs.map(([n, u]) => `${n}: ${u.name}`), ...t.backs.map(([b, from, f]) => `${b}: back ${from.name}.${f}`)].join(', ')} }`).join('\n')}\n${holders.map(s => s.k === 'struct' ? `struct ${s.name} { ${s.fs.map(([n, u]) => `${n}: ${u.name}`).join(', ')} }` : `enum ${s.name} { ${s.vs.map(([n, fs]) => n + (fs.length ? `(${fs.map(([m, u]) => `${m}: ${u.name}`).join(', ')})` : '')).join(', ')} }`).join('\n')}\nfn mix(a: int, b: int) -> int = ((a * 31 + b) % 1000003 + 1000003) % 1000003\nfn kill(x) { delete x }\nfn num(x) { return x.num }\n${lookText}\n${text.join('\n')}\n`;
  // now and then everything but the main program lies in another file
  const names = [...T.map(t => t.name), ...holders.map(s => s.name), 'mix', 'kill', 'num', 'look', ...fns.map(f => f.name)], apart = chance(20), file = apart ? world.replace(/^(table|struct|enum|fn)/gm, 'pub $1') : null, src = `${apart ? `use ${names.join(', ')} from "world.rv"\n` : world}var h = 1\n${main.join('\n')}\n`;
  return { src, file, out: w.out.join('\n'), hole, uses, mortal: [...mortal].map(t => t.name), safe: safe.length, hidden: hidden?.name };
}
