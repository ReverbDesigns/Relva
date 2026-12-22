// Verdigris: typed tree -> LIR, a small structured machine language shared by both back ends.
// Values are tuples of scalars held in locals. Heap blocks (text, lists) have exactly one owner per count,
// tables are plain columns, and links are row numbers that `vg_commit` keeps valid.
import { lineCol, fileAt } from './syntax.js';
import { LINKS } from './check.js';
import { planLayout } from './layout.js';
import { INT, I32, BYTE, FLOAT, F32, BOOL, TEXT, UNIT, NEVER, isInt, isFloat, isNum } from './types.js';

const C = (t, v) => ({ k: 'c', t, v }), I = v => C('i32', v), J = v => C('i64', BigInt(v)), NIL = C('r', -1), NULL = C('p', 0);
const L = (t, id) => ({ k: 'l', t, id });
const B = (op, t, a, b) => ({ k: 'b', op, t, a, b });
const cmp = (op, a, b) => B(op, 'i32', a, b);
const U = (op, t, a) => ({ k: 'u', op, t, a });
const LD = (w, p, off = 0) => ({ k: 'ld', t: w === 'u8' ? 'i32' : w, w, p, off });
const G = (t, id) => ({ k: 'g', t, id });
const LEN = p => ({ k: 'len', t: 'i32', p });
const EA = (p, i, st) => ({ k: 'ea', t: 'p', p, i, st });       // p + 8 + i*st
const CO = (c, i) => ({ k: 'col', t: c.mt, c, i });
const SORTKIND = t => t === INT ? 0 : t === FLOAT ? 1 : t === I32 ? 2 : t === F32 ? 3 : t === BYTE || t === BOOL ? 4 : 5;
const HK = 0xD6E8FEB86659FD93n, HS = 0x9E3779B97F4A7C15n, s64 = v => BigInt.asIntN(64, v);

export class Lower {
  constructor(ck, files, opt) {
    this.ck = ck; this.ty = ck.ty; this.files = files; this.ptr = opt.ptr; this.checked = !!opt.checked; this.leaks = !!opt.leaks;
    this.funcs = new Map(); this.todo = []; this.texts = new Map(); this.globals = new Map(); this.cols = []; this.listIds = new Map(); this.rootKinds = new Map(); this.imports = new Set();
    this.lb = 0; this.vmap = new Map();
  }
  run() {
    const ck = this.ck; this.mortal = ck.mortal;
    this.plan = planLayout(ck, [ck.main, ck.frame].filter(Boolean)); this.stores = []; this.tables = ck.tables.map(t => this.table(t)); this.tmap = new Map(this.tables.map(t => [t.d, t]));
    if (this.mortal.size) this.global('vg_dead', 'i32');
    this.main = this.need(ck.main); this.frame = ck.frame ? this.need(ck.frame) : null;
    while (this.todo.length) this.todo.shift()();
    for (const t of this.tables) if (t.usedNew || t.used) this.tableFns(t);
    while (this.todo.length) this.todo.shift()();
    if (this.usesCommit) { this.genCommit(); while (this.todo.length) this.todo.shift()(); }
    if (this.leaks) { this.genFini(); while (this.todo.length) this.todo.shift()(); }
    return { funcs: [...this.funcs.values()], globals: [...this.globals.values()], cols: this.cols, stores: this.stores, texts: [...this.texts.keys()], main: this.main, frame: this.frame, tables: this.tables };
  }
  line(pos) { if (pos === undefined) return 0; const i = fileAt(this.files, pos), f = this.files[i]; return i << 24 | lineCol(f.text, pos - f.base).line; } // the top byte says which file
  global(id, t, init = 0) { if (!this.globals.has(id)) this.globals.set(id, { id, t, init }); return G(t, id); }

  // ---- table layout: one column per scalar leaf, plus hidden bookkeeping columns
  table(d) {
    const T = { d, name: d.sym, n: this.global('n$' + d.sym, 'i32'), cap: this.global('cap$' + d.sym, 'i32'), cols: [], f: new Map(), lk: new Map(), mortal: this.mortal.has(d) };
    const col = (name, leaf, extra) => { const c = { id: this.cols.length, name: `${d.sym}$${name}`, table: T, mt: leaf.mt, w: leaf.w, kind: leaf.kind, leaf, ...extra }; this.cols.push(c); T.cols.push(c); return c; };
    for (const f of d.fields) if (!f.back) T.f.set(f, this.ty.leaves(f.t).map(l => col(f.name + (l.path ? '$' + l.path : ''), l, { f })));
    const r = { mt: 'r', w: 'r', kind: 'chain' };
    for (const f of d.fields) {
      if (f.back) T.f.set(f, { head: col('$' + f.name + '$head', r, { hid: 1 }), tail: col('$' + f.name + '$tail', r, { hid: 1 }), cnt: col('$' + f.name + '$cnt', { mt: 'i32', w: 'i32', kind: 'chain' }, { hid: 1 }) });
      if (f.chain) T.lk.set(f.chain, { next: col('$' + f.name + '$next', r, { hid: 1 }), prev: col('$' + f.name + '$prev', r, { hid: 1 }) });
    }
    if (T.mortal) { T.dead = col('$dead', { mt: 'i32', w: 'u8', kind: 'num' }, { hid: 1 }); T.nd = this.global('nd$' + d.sym, 'i32'); T.rm = this.global('rm$' + d.sym, 'p'); T.ho = this.global('ho$' + d.sym, 'p'); }
    // decide where the columns live
    const at = new Map(), sz = c => ({ u8: 1, i64: 8, f64: 8, p: this.ptr })[c.w] || 4; for (const f of d.fields) { const e = T.f.get(f); if (f.back) { at.set(f.id + ':head', e.head); at.set(f.id + ':tail', e.tail); at.set(f.id + ':cnt', e.cnt); } else e.forEach((c, i) => at.set(f.id + ':' + i, c)); if (f.chain) at.set(f.chain.id + ':next', T.lk.get(f.chain).next); }
    const store = cs => { const S = { id: this.stores.length, table: T, cols: [...cs].sort((a, b) => sz(b) - sz(a) || a.id - b.id) }; let o = 0; for (const c of S.cols) { c.store = S; c.off = o; o += sz(c); } const al = sz(S.cols[0]); S.size = Math.ceil(o / al) * al; S.name = cs.length === 1 ? cs[0].name : `${T.name}$group${S.id}`; this.stores.push(S); T.stores.push(S); };
    T.stores = []; for (const g of this.plan.get(d) || []) { let cs = g.map(k => at.get(k)).filter(Boolean); while (cs.length) { const part = []; let o = 0; while (cs.length && o + sz(cs[0]) <= 64) { o += sz(cs[0]); part.push(cs.shift()); } store(part); } }
    for (const c of T.cols) if (!c.store) store([c]);
    if (d.keys.length) { T.h = this.global('h$' + d.sym, 'p'); T.hc = this.global('hc$' + d.sym, 'i32'); }
    return T;
  }

  // ---- building blocks
  func(name, params, rets, f, extra) {
    if (this.funcs.has(name)) return name;
    const save = [this.fn, this.out, this.frames, this.loops, this.dead, this.hazard, this.smut, this.inst, this.parDel];
    const fn = { name, locals: [], params: [], rets, body: [], ...extra }; this.funcs.set(name, fn);
    this.fn = fn; this.out = fn.body; this.frames = []; this.loops = []; this.dead = false; this.hazard = null; this.smut = null; this.parDel = null;
    const ps = params.map(t => { const l = this.loc(t); fn.params.push(l.id); return l; });
    f(ps);
    [this.fn, this.out, this.frames, this.loops, this.dead, this.hazard, this.smut, this.inst, this.parDel] = save; return name;
  }
  later(name, params, rets, f) { if (!this.funcs.has(name) && !this[`q_${name}`]) { this[`q_${name}`] = 1; this.todo.push(() => this.func(name, params, rets, f)); } return name; }
  loc(t) { this.fn.locals.push(t); return L(t, this.fn.locals.length - 1); }
  emit(s) { if (!this.dead) this.out.push(s); }
  set(l, e) { this.emit({ s: 'set', id: l.id, e }); }
  tmp(e) { if (e.k === 'c' || e.k === 'sd') return e; const l = this.loc(e.t); this.set(l, e); return l; }
  atom(e) { return e.k === 'l' ? e : this.tmp(e); }
  gset(g, e) { this.emit({ s: 'gset', id: g.id, t: g.t, e }); }
  st(w, p, off, e) { this.emit({ s: 'st', w, p, off, e }); }
  cst(c, i, e) { this.emit({ s: 'cst', c, i, e }); }
  callv(f, args) { this.emit({ s: 'call', f, args, rets: [] }); }
  call(f, t, args) { const l = this.loc(t); this.emit({ s: 'call', f, args, rets: [l.id] }); return l; }
  into(f) { const o = this.out, d = this.dead; this.out = []; this.dead = false; f(); const r = this.out, dd = this.dead; this.out = o; this.dead = d; return { r, dead: dd }; }
  iff(c, a, b) { const x = this.into(a), y = b ? this.into(b) : { r: [], dead: false }; this.emit({ s: 'if', c, a: x.r, b: y.r }); if (x.dead && y.dead) this.dead = true; }
  blk(f) { const lb = ++this.lb, x = this.into(() => f(lb)); this.emit({ s: 'blk', lb, body: x.r }); }
  loop(f) { const lb = ++this.lb, x = this.into(() => f(lb)); this.emit({ s: 'loop', lb, body: x.r }); }
  br(lb) { this.emit({ s: 'br', lb }); this.dead = true; }
  brif(c, lb) { this.emit({ s: 'brif', c, lb }); }
  forN(hi, f, t = 'r', extra = {}) { const v = this.loc(t), x = this.into(() => f(v)); this.emit({ s: 'for', id: v.id, t, lo: C(t, t === 'i64' ? 0n : 0), hi, body: x.r, ...extra }); }
  ret(es = []) { this.emit({ s: 'ret', es }); this.dead = true; }
  not(e) { return U('eqz', 'i32', e); }
  ext(e) { return U('ext', 'i64', e); }       // i32 -> i64
  extu(e) { return U('extu', 'i64', e); }
  text(s) { if (!s) return NULL; if (!this.texts.has(s)) this.texts.set(s, this.texts.size); return { k: 'sd', t: 'p', id: this.texts.get(s) }; }
  zero(l) { return l.kind === 'link' || l.kind === 'chain' ? NIL : l.mt === 'i64' ? J(0) : C(l.mt, 0); }
  zeros(t) { return this.ty.leaves(t).map(l => this.zero(l)); }

  // ---- ownership of heap blocks
  heapIdx(t) { return t.hi ??= this.ty.leaves(t).map((l, i) => l.kind === 'text' || l.kind === 'list' ? i : -1).filter(i => i >= 0); }
  heap(t) { return this.heapIdx(t).length > 0; }
  dropLeaf(l, e) { if (l.kind === 'text') this.callv('rt_text_dec', [e]); else this.callv(this.listFn('drop', l.elem), [e]); }
  copyLeaf(l, e) { if (l.kind === 'text') return this.call('rt_text_keep', 'p', [e]); return this.call(this.listFn('copy', l.elem), 'p', [e]); }
  drop(t, ls) { const lv = this.ty.leaves(t); for (const i of this.heapIdx(t)) this.dropLeaf(lv[i], ls[i]); }
  copy(t, ls) { const lv = this.ty.leaves(t), r = [...ls]; for (const i of this.heapIdx(t)) r[i] = this.copyLeaf(lv[i], ls[i]); return r; }
  // a value to keep: moves owned temporaries, copies everything else
  take(v) {
    if (v.own || !this.heap(v.t)) return v.l;
    if (v.move && !this.smut?.has(v.move)) { const r = v.l.map(e => this.tmp(e)), m = this.vmap.get(v.move); for (const i of this.heapIdx(v.t)) this.set(m.l[i], NULL); return r; }
    return this.copy(v.t, v.l);
  }
  // a value only looked at during this statement: owned temporaries are released when the statement ends
  use(v) { if (v.own && !v.fixed && this.heap(v.t)) this.hold(v.t, v.l); return v.l; }
  hold(t, l, fr = this.frames[this.frames.length - 1]) { const e = { t, l, gone: false }; fr.push(e); return e; }
  push() { this.frames.push([]); }
  release(fr) { for (const e of fr) if (!e.gone) { if (e.fn) this.callv(e.fn, e.l); else this.drop(e.t, e.l); } }
  pop() { const f = this.frames[this.frames.length - 1]; if (!this.dead) this.release(f); this.frames.pop(); }
  exitTo(lb, depth) { for (let i = this.frames.length - 1; i >= depth; i--) this.release(this.frames[i]); this.br(lb); }
  scoped(f) { this.push(); f(); this.pop(); }

  layout(t) {
    if (t.lay && t.lay.ptr === this.ptr) return t.lay;
    const lv = this.ty.leaves(t), sz = l => l.w === 'p' ? this.ptr : l.w === 'u8' ? 1 : l.w === 'i64' || l.w === 'f64' ? 8 : 4;
    const ord = lv.map((_, i) => i).sort((a, b) => sz(lv[b]) - sz(lv[a]) || a - b), off = []; let o = 0; for (const i of ord) { off[i] = o; o += sz(lv[i]); }
    const al = Math.max(1, ...lv.map(sz)); return t.lay = { ptr: this.ptr, off, stride: Math.max(1, Math.ceil(o / al) * al), lv };
  }
  loadAt(t, p) { const y = this.layout(t); return y.lv.map((l, i) => this.tmp(LD(l.w, p, 8 + y.off[i]))); }
  storeAt(t, p, ls) { const y = this.layout(t); y.lv.forEach((l, i) => this.st(l.w, p, 8 + y.off[i], ls[i])); }
  elem(p, i, t) { return { k: 'ea', t: 'p', p, i, st: this.layout(t).stride }; }

  // helper functions generated once per element type
  listFn(kind, el) {
    if (!this.listIds.has(el.key)) this.listIds.set(el.key, this.listIds.size);
    const name = `list_${kind}_${this.listIds.get(el.key)}`, y = this.layout(el), st = J(y.stride), hs = this.heapIdx(el), lv = y.lv;
    if (kind === 'copy') return this.later(name, ['p'], ['p'], ([p]) => {
      const n = this.tmp(LEN(p)); this.iff(this.not(n), () => this.ret([NULL]));
      const q = this.call('rt_list_new', 'p', [st, this.ext(n), I(0)]); this.emit({ s: 'copy', d: EA(q, I(0), 1), a: EA(p, I(0), 1), n: B('mul', 'i64', this.ext(n), st) });
      if (hs.length) this.forN(n, i => { const e = this.tmp(this.elem(q, i, el)); for (const h of hs) { const o = 8 + y.off[h], x = this.tmp(LD('p', e, o)), z = this.copyLeaf(lv[h], x); if (z !== x) this.st('p', e, o, z); } }, 'i32');
      this.ret([q]);
    });
    if (kind === 'drop') return this.later(name, ['p'], [], ([p]) => {
      this.iff(cmp('eq', p, NULL), () => this.ret());
      if (hs.length) { const n = this.tmp(LEN(p)); this.forN(n, i => { const e = this.tmp(this.elem(p, i, el)); for (const h of hs) this.dropLeaf(lv[h], this.tmp(LD('p', e, 8 + y.off[h]))); }, 'i32'); }
      this.callv('rt_list_free', [p, st]);
    });
    if (kind === 'eq') return this.later(name, ['p', 'p'], ['i32'], ([a, b]) => {
      const n = this.tmp(LEN(a)); this.iff(cmp('ne', n, LEN(b)), () => this.ret([I(0)]));
      this.forN(n, i => { const x = this.loadAt(el, this.tmp(this.elem(a, i, el))), z = this.loadAt(el, this.tmp(this.elem(b, i, el))); this.iff(this.not(this.eq(el, x, z)), () => this.ret([I(0)])); }, 'i32'); this.ret([I(1)]);
    });
    if (kind === 'show') return this.later(name, ['p'], [], ([p]) => {
      const n = this.tmp(LEN(p)); this.lit('['); this.forN(n, i => { this.iff(cmp('ne', i, I(0)), () => this.lit(', ')); this.show(el, this.loadAt(el, this.tmp(this.elem(p, i, el))), true); }, 'i32'); this.lit(']');
    });
    if (kind === 'patch') return this.later(name, ['p'], [], ([p]) => { // drop items whose row is gone, renumber the rest
      this.iff(cmp('eq', p, NULL), () => this.ret()); const n = this.tmp(LEN(p)), j = this.loc('i32'); this.set(j, I(0));
      this.forN(n, i => {
        const ls = lv.map(l => this.loc(l.mt)), e = this.tmp(this.elem(p, i, el)); ls.forEach((l, k) => this.set(l, LD(lv[k].w, e, 8 + y.off[k])));
        const bad = this.repair(el, ls), keep = () => { this.storeAt(el, this.tmp(this.elem(p, j, el)), ls); this.set(j, B('add', 'i32', j, I(1))); };
        if (bad) this.iff(bad, () => this.drop(el, ls), keep); else keep();
      }, 'i32'); this.st('i32', p, 0, j);
    });
    throw new Error(kind);
  }

  // ---- functions
  need(inst) {
    const name = `f${inst.id}_${inst.name}`; if (this.funcs.has(name) || this[`q_${name}`]) return name; this[`q_${name}`] = 1;
    this.todo.push(() => this.func(name, inst.params.flatMap(v => this.ty.leaves(v.t).map(l => l.mt)), [...this.ty.leaves(inst.ret), ...inst.params.filter(v => v.mutParam).flatMap(v => this.ty.leaves(v.t))].map(l => l.mt), ps => {
      this.inst = inst; this.marks(inst); this.push(); let k = 0;
      for (const v of inst.params) { const n = this.ty.leaves(v.t).length, l = ps.slice(k, k + n); k += n; const own = v.mutParam || this.passOwned(inst, v.t); this.vmap.set(v, { l, own }); this.weakFlag(v); if (own && !v.mutParam) this.hold(v.t, l); }
      const b = inst.body; for (const s of b.ss) this.stmt(s);
      if (b.val && !this.dead) { this.push(); const v = this.ev(b.val); if (inst.ret === UNIT) { this.use(v); this.pop(); } else this.doReturn(v); }
      if (!this.dead) { if (inst.ret === UNIT) this.doReturn(null); else this.emit({ s: 'unreachable' }); }
      this.frames.pop();
    }, { user: inst.name, inst }));
    return name;
  }
  passOwned(inst, t) { return inst.commits && this.heap(t) && this.moves(t); }
  doReturn(v) {
    const r = v ? this.take(v).map(e => this.tmp(e)) : [];
    for (let i = this.frames.length - 1; i >= 0; i--) this.release(this.frames[i]);
    this.ret([...r, ...this.inst.params.filter(p => p.mutParam).flatMap(p => this.vmap.get(p).l)]);
  }
  weakFlag(v) { if (v.everWeak && v.t.k !== 'link') { const f = this.loc('i32'); this.set(f, I(1)); this.vmap.get(v).flag = f; } }
  // mark reads that are the final mention of a variable, so the value can be moved instead of copied
  marks(inst) {
    const seen = new Map(), decl = new Map(); let seq = 0;
    const ex = (h, sq, nest) => {
      if (Array.isArray(h)) return h.forEach(x => ex(x, sq, nest)); if (!h || typeof h !== 'object') return;
      if (h.h === 'Var') { (seen.get(h.v) || seen.set(h.v, []).get(h.v)).push({ h, sq, nest }); return; }
      if (h.cond || h.p === 'bind' || h.gen || h.s === 'Let' || h.s === 'LetElse') { if (h.v) decl.set(h.v, null); if (h.iv) decl.set(h.iv, null); }
      const n2 = h.gs || h.s === 'For' || h.s === 'While' || h.s === 'Attempt' || h.blk ? nest + '/x' + seq++ : nest;
      for (const k in h) if (!LINKS.has(k)) ex(h[k], sq, n2); if (h.p === 'const' || h.h === 'Fill') ex(h.v, sq, n2);
    };
    const block = (b, nest) => { for (const s of b.ss) st(s, nest); if (b.val) ex(b.val, ++seq, nest); };
    const conds = (cs, nest) => cs.forEach(c => { ex(c.e, ++seq, nest); if (c.v) decl.set(c.v, nest); });
    const st = (s, nest) => {
      const e = s.s === 'Expr' ? s.e : null;
      if (s.s === 'Let') { ex(s.e, ++seq, nest); decl.set(s.v, nest); } else if (s.s === 'LetElse') { ex(s.e, ++seq, nest); block(s.els, nest); decl.set(s.v, nest); }
      else if (s.s === 'Block') block(s.b, nest);
      else if (e?.h === 'If') { conds(e.conds, nest); block(e.then, nest); if (e.els) block(e.els, nest); }
      else if (e?.h === 'Match') { ex(e.e, ++seq, nest); for (const a of e.arms) { ex(a.pats, ++seq, nest); if (a.guard) ex(a.guard, ++seq, nest); block(a.b, nest); } }
      else if (s.s === 'While') { const n = nest + '/w' + seq++; conds(s.conds, n); block(s.b, n); } else if (s.s === 'For') { ex(s.g, ++seq, nest); const n = nest + '/f' + seq++; block(s.b, n); }
      else if (s.s === 'Attempt') { const n = nest + '/a' + seq++; block(s.a, n); if (s.b) block(s.b, n); }
      else ex(s, ++seq, nest);
    };
    for (const p of inst.params) decl.set(p, ''); block(inst.body, '');
    for (const [v, us] of seen) { if (v.mutParam) continue; const m = Math.max(...us.map(u => u.sq)), z = us.filter(u => u.sq === m); if (z.length === 1 && z[0].nest === decl.get(v)) z[0].h.last = true; }
  }

  // ---- statements
  block(b, dest) {
    this.push(); for (const s of b.ss) this.stmt(s);
    if (b.val && !this.dead) { this.push(); const v = this.ev(b.val); if (dest && !this.dead) { const l = this.take(v); dest.forEach((d, i) => this.set(d, l[i])); } else if (!this.dead) this.use(v); this.pop(); }
    this.pop();
  }
  mutsIn(nodes) { // variables changed somewhere inside these expressions
    let s = null; const go = h => {
      if (Array.isArray(h)) return h.forEach(go); if (!h || typeof h !== 'object') return;
      if (h.s === 'Assign') { const r = this.ck.root(h.place); if (r.h === 'Var') (s ??= new Set()).add(r.v); }
      if (h.h === 'Call') for (const a of h.args) if (a.mut) { const r = this.ck.root(a.e); if (r.h === 'Var') (s ??= new Set()).add(r.v); }
      if (h.h === 'B' && h.place) { const r = this.ck.root(h.place); if (r.h === 'Var') (s ??= new Set()).add(r.v); }
      for (const k in h) if (!LINKS.has(k)) go(h[k]);
    }; go(nodes); return s;
  }
  withMuts(nodes, f) { const s = this.smut; this.smut = this.mutsIn(nodes); const r = f(); this.smut = s; return r; }
  stmt(s) { if (!this.dead) this['s' + s.s](s); }
  bindVar(v, l, own, fr) { const m = { l: l.map(e => { const x = this.loc(e.t); this.set(x, e); return x; }), own }; this.vmap.set(v, m); this.weakFlag(v); if (own && this.heap(v.t)) this.hold(v.t, m.l, fr); return m; }
  sLet(s) { this.withMuts(s.e, () => { const fr = this.frames[this.frames.length - 1]; this.push(); const v = this.ev(s.e); if (!this.dead) this.bindVar(s.v, this.take(v), true, fr); this.pop(); }); }
  sLetElse(s) {
    this.withMuts(s.e, () => {
      const fr = this.frames[this.frames.length - 1]; this.push(); const v = this.ev(s.e), has = this.tmp(this.present(v.t, v.l)), l = this.take(v).slice(v.t.of.k === 'link' ? 0 : 1).map(e => this.tmp(e)); this.pop();
      this.iff(this.not(has), () => this.block(s.els)); this.bindVar(s.v, l, true, fr);
    });
  }
  sExpr(s) { if (s.e.h === 'If' || s.e.h === 'Match') { this.ev(s.e); return; } this.withMuts(s.e, () => { this.push(); this.use(this.ev(s.e)); this.pop(); }); }
  sBlock(s) { this.block(s.b); }
  sAssign(s) {
    this.withMuts([s.e, s.place], () => {
      this.push();
      if (s.place.h === 'Var' && !s.op) {
        const v = this.take(this.ev(s.e)), l = v.length > 1 ? v.map(e => this.tmp(e)) : v, m = this.vmap.get(s.place.v); if (!this.dead) {
          const old = this.heapIdx(s.place.t).map(i => [i, this.tmp(m.l[i])]); m.l.forEach((x, i) => this.set(x, l[i])); if (m.flag) this.set(m.flag, I(1)); const lv = this.ty.leaves(s.place.t); for (const [i, o] of old) this.dropLeaf(lv[i], o);
        }
      } else if (!s.op) { const v = this.take(this.ev(s.e)).map(e => this.tmp(e)); if (!this.dead) this.assign(this.path(s.place), v); }
      else {
        const rv = this.ev(s.e), r = this.heap(rv.t) && rv.src ? { t: rv.t, l: this.take(rv), own: true } : rv, p = this.path(s.place), t = s.place.t;
        if (t === TEXT) { const x = this.load(p).l[0], n = this.call('rt_text_append', 'p', [x, this.use(r)[0]]); this.storeRaw(p, [n]); }
        else { const x = this.load(p).l, n = this.arith(s.r, { t, l: x }, r); this.storeRaw(p, n.l.map(e => this.tmp(e))); }
      }
      this.pop();
    });
  }
  sWhile(s) {
    this.withLens([s.conds, s.b], this.ck.effOf([s.conds, s.b], this.inst), () => this.blk(brk => this.loop(top => {
      this.push(); this.loops.push({ brk, cont: top, depth: this.frames.length - 1 });
      this.conds(s.conds, () => this.exitTo(brk, this.frames.length - 1)); this.block(s.b); this.loops.pop(); this.pop(); if (!this.dead) this.br(top);
    }))); if (s.forever) { this.emit({ s: 'unreachable' }); this.dead = true; }
  }
  sBreak() { const l = this.loops[this.loops.length - 1]; this.exitTo(l.brk, l.depth); }
  sContinue() { const l = this.loops[this.loops.length - 1]; this.exitTo(l.cont, l.depth); }
  sReturn(s) { if (!s.e) return this.doReturn(null); this.withMuts(s.e, () => { this.push(); const v = this.ev(s.e); if (!this.dead) this.doReturn(v); this.frames.pop(); }); }
  sDelete(s) { this.withMuts(s.e, () => { this.push(); const T = this.tmap.get(s.e.t.table), r = this.atom(this.ev(s.e).l[0]); this.usesTable(T); this.kill(T, r); this.pop(); }); }
  kill(T, r) {
    this.iff(this.not(this.tmp(CO(T.dead, r))), () => {
      this.cst(T.dead, r, I(1)); const pd = this.parDel?.get(T); if (this.parDel) { this.set(pd, B('add', 'i32', pd, I(1))); return; }
      this.gset(T.nd, B('add', 'i32', T.nd, I(1))); this.gset(G('i32', 'vg_dead'), B('add', 'i32', G('i32', 'vg_dead'), I(1)));
    });
  }
  sClear(s) { const T = this.tmap.get(s.table), d = G('i32', 'vg_dead'); this.usesTable(T); this.gset(d, B('add', 'i32', d, B('sub', 'i32', T.n, T.nd))); this.gset(T.nd, T.n); this.emit({ s: 'cfill', c: T.dead, v: 1, n: T.n }); }
  sCommit(s) { this.usesCommit = true; if (!this.mortal.size) return; const r = this.spill(s.roots); this.callv('vg_commit', []); this.unspill(r); }
  // links held in local variables ride along through a commit and come back renumbered, or gone
  moves(t) { return t.mv ??= this.ty.leaves(t).some(l => (l.kind === 'link' && this.mortal.has(l.table)) || (l.kind === 'list' && l.elem !== t && this.movesList(l.elem))); }
  movesList(t, seen = new Set()) { if (seen.has(t)) return false; seen.add(t); return this.ty.leaves(t).some(l => (l.kind === 'link' && this.mortal.has(l.table)) || (l.kind === 'list' && this.movesList(l.elem, seen))); }
  rootKind(l) { const key = l.kind === 'link' ? 'T' + l.table.sym : 'L' + l.elem.key; if (!this.rootKinds.has(key)) this.rootKinds.set(key, { id: this.rootKinds.size + 1, l }); return this.rootKinds.get(key).id; }
  spill(vars) {
    const done = [];
    for (const v of vars) { const m = this.vmap.get(v); if (!m) continue; this.ty.leaves(v.t).forEach((l, i) => {
      if (l.kind === 'link' ? !this.mortal.has(l.table) : !(l.kind === 'list' && this.movesList(l.elem))) return; if (l.kind === 'list' && !m.own) return;
      this.callv('rt_root_push', [I(this.rootKind(l)), l.kind === 'link' ? this.extu(m.l[i]) : U('p2i', 'i64', m.l[i])]); done.push({ v, m, i, l });
    }); }
    return done;
  }
  unspill(done) {
    const by = new Map();
    for (const d of [...done].reverse()) { const x = this.call('rt_root_pop', 'i64', []); if (d.l.kind !== 'link') continue; const n = this.tmp(U('i2r', 'r', x)); (by.get(d.v) || by.set(d.v, []).get(d.v)).push({ ...d, n }); }
    for (const [v, ds] of by) {
      const m = ds[0].m; if (v.t.k === 'link' || (v.t.k === 'opt' && v.t.of.k === 'link')) { this.set(m.l[0], ds[0].n); continue; }
      // the pieces were already renumbered: find out whether the whole value survived
      const ls = m.l.map(x => this.tmp(x)), nw = new Map(ds.map(d => [d.i, d.n])), out = m.l, bad = this.repair(v.t, out, nw, ls);
      if (bad) this.iff(bad, () => { this.drop(v.t, out); this.zeros(v.t).forEach((z, i) => this.set(out[i], z)); if (m.flag) this.set(m.flag, I(0)); });
    }
  }
  remap(T, x) { const n = this.loc('r'); this.set(n, x); this.iff(cmp('ne', T.rm, NULL), () => this.iff(cmp('ne', n, NIL), () => this.set(n, { k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: T.rm, i: n, st: 4 }, off: 0 }))); return n; }
  // Repair the links inside a value held in locals `ls`. Returns a condition that is true when the value itself is lost.
  repair(t, ls, given, old, base = 0, sub) {
    const at = i => sub ? sub[i] : base + i;
    if (t.k === 'link' || (t.k === 'opt' && t.of.k === 'link')) {
      const tb = t.k === 'link' ? t.table : t.of.table; if (!this.mortal.has(tb)) return null; const x = ls[at(0)], was = this.tmp(old ? old[at(0)] : x), n = given ? given.get(at(0)) : this.remap(this.tmap.get(tb), x); this.set(x, n);
      return t.k === 'link' ? this.tmp(B('and', 'i32', cmp('ne', was, NIL), cmp('eq', n, NIL))) : null;
    }
    if (!this.moves(t) && t.k !== 'list') return null;
    if (t.k === 'list') { if (!given && this.movesList(t.of)) this.callv(this.listFn('patch', t.of), [ls[at(0)]]); return null; }
    const subIdx = (from, n) => Array.from({ length: n }, (_, i) => at(from + i));
    if (t.k === 'opt') { const n = this.ty.leaves(t.of).length, ix = subIdx(1, n), bad = this.repair(t.of, ls, given, old, 0, ix); if (bad) this.iff(bad, () => { const lv = this.ty.leaves(t.of); for (const h of this.heapIdx(t.of)) this.dropLeaf(lv[h], ls[ix[h]]); this.set(ls[at(0)], I(0)); this.zeros(t.of).forEach((z, i) => this.set(ls[ix[i]], z)); }); return null; }
    let bad = null; const or = b => { if (b) { if (!bad) { bad = this.loc('i32'); } } };
    if (t.k === 'struct') { const rs = []; t.d.fields.forEach((f, i) => { const r = this.repair(f.t, ls, given, old, 0, subIdx(t.off[i], this.ty.leaves(f.t).length)); if (r) rs.push(r); }); return rs.length ? rs.reduce((a, b) => this.tmp(B('or', 'i32', a, b))) : null; }
    if (t.k === 'enum') {
      const res = this.loc('i32'); this.set(res, I(0)); let any = false;
      t.d.variants.forEach((v, vi) => { if (!v.fields.some(f => this.moves(f.t) || (f.t.k === 'list' && this.movesList(f.t.of)))) return; this.iff(cmp('eq', ls[at(0)], I(vi)), () => v.fields.forEach((f, fi) => { const r = this.repair(f.t, ls, given, old, 0, t.slots[vi][fi].map(at)); if (r) { any = true; this.set(res, B('or', 'i32', res, r)); } })); });
      return any ? res : null;
    }
    return null;
  }

  // ---- attempt: remember exactly the columns and variables the block can change, and put them back on `reject`
  sAttempt(s) {
    const eff = this.ck.effOf(s.a, this.inst), tabs = new Set(), vars = [...new Set(eff.sets)].filter(v => this.vmap.has(v)), news = [...eff.news].map(t => this.tmap.get(t)), dels = [...eff.dels.keys()].map(t => this.tmap.get(t));
    const cols = [...eff.writes.keys()].flatMap(f => this.tmap.get(f.owner).f.get(f)).concat(dels.map(T => T.dead));
    for (const R of this.tables) for (const f of R.d.fields) if (f.chain && (news.includes(R) || eff.writes.has(f))) { const T = this.tmap.get(f.chain.owner), a = T.f.get(f.chain), b = R.lk.get(f.chain); cols.push(a.head, a.tail, a.cnt, b.next, b.prev); }
    for (const T of news) tabs.add(T); for (const c of cols) tabs.add(c.table); for (const T of tabs) this.usesTable(T); for (const T of tabs) T.used = true;
    this.push(); const n0 = new Map(); for (const T of tabs) { const n = this.loc('i32'); this.set(n, T.n); n0.set(T, n); }
    const size = c => B('mul', 'i64', this.ext(n0.get(c.table)), J({ u8: 1, i64: 8, f64: 8, p: this.ptr }[c.w] || 4)), heapy = c => c.kind === 'text' || c.kind === 'list';
    const cell = (q, i) => ({ k: 'ea', t: 'p', p: q, i, st: this.ptr }), each = (c, q, f) => this.forN(n0.get(c.table), r => { const e = this.tmp(cell(q, r)); f(e, this.tmp(LD('p', e, 0)), r); });
    const saved = cols.map(c => { const q = this.call('rt_alloc', 'p', [size(c)]); if (c.store.cols.length > 1) this.forN(n0.get(c.table), r => this.st(c.w, { k: 'ea', t: 'p', p: q, i: r, st: { u8: 1, i64: 8, f64: 8, p: this.ptr }[c.w] || 4 }, 0, CO(c, r))); else this.emit({ s: 'ccopy', c, p: q, n: n0.get(c.table) }); if (heapy(c)) each(c, q, (e, x) => { const z = this.copyLeaf(c.leaf, x); if (z !== x) this.st('p', e, 0, z); }); return { c, q }; });
    const nd = dels.map(T => [T, this.tmp(T.nd)]), dead = dels.length ? this.tmp(G('i32', 'vg_dead')) : null, vs = vars.map(v => { const m = this.vmap.get(v); return { v, m, fl: m.flag ? this.tmp({ ...m.flag }) : null, l: this.copy(v.t, m.l.map(e => this.tmp({ ...e }))) }; });
    this.blk(done => {
      this.blk(rej => {
        this.rejects = [...(this.rejects || []), { lb: rej, depth: this.frames.length }]; this.block(s.a); this.rejects.pop();
        if (!this.dead) { for (const { c, q } of saved) { if (heapy(c)) each(c, q, (e, x) => this.dropLeaf(c.leaf, x)); this.callv('rt_free', [q, size(c)]); } for (const x of vs) this.drop(x.v.t, x.l); this.br(done); }
      });
      for (const T of news) { for (const c of T.cols) if (heapy(c)) { const r = this.loc('r'), x = this.into(() => this.dropLeaf(c.leaf, this.tmp(CO(c, r)))); this.emit({ s: 'for', id: r.id, t: 'r', lo: n0.get(T), hi: this.tmp(T.n), body: x.r }); } this.gset(T.n, n0.get(T)); }
      for (const { c, q } of saved) { if (heapy(c)) this.forN(n0.get(c.table), r => this.dropLeaf(c.leaf, this.tmp(CO(c, r)))); if (c.store.cols.length > 1) this.forN(n0.get(c.table), r => this.cst(c, r, LD(c.w, { k: 'ea', t: 'p', p: q, i: r, st: { u8: 1, i64: 8, f64: 8, p: this.ptr }[c.w] || 4 }))); else this.emit({ s: 'ccopy', c, p: q, n: n0.get(c.table), back: 1 }); this.callv('rt_free', [q, size(c)]); }
      for (const [T, n] of nd) this.gset(T.nd, n); if (dead) this.gset(G('i32', 'vg_dead'), dead);
      for (const T of news) if (T.d.keys.length) this.iff(T.hc, () => this.callv(`tb$${T.name}$rehash`, [T.n]));
      for (const x of vs) { this.drop(x.v.t, x.m.l); x.m.l.forEach((e, i) => this.set(e, x.l[i])); if (x.m.flag) this.set(x.m.flag, x.fl); }
      if (s.b) this.block(s.b);
    });
    this.dead = false; this.pop();
  }
  sReject() { const r = this.rejects[this.rejects.length - 1]; this.exitTo(r.lb, r.depth); }

  // ---- loops
  sFor(s) {
    const fr = this.frames.length; this.push();
    const eff = this.ck.effOf([s.b, s.g.where], this.inst);
    this.blk(brk => {
      this.withLens([s.b, s.g.where], eff, () => this.gen(s.g, eff, (cont, depth) => { this.loops.push({ brk, cont, depth }); this.block(s.b); this.loops.pop(); }, s));
    });
    this.pop();
  }
  where(g, cont) { if (g.where) this.withMuts(g.where, () => { this.push(); const c = this.tmp(this.ev(g.where).l[0]); this.pop(); this.iff(this.not(c), () => this.br(cont)); }); }
  gen(g, eff, body, s) {
    const run = f => { this.blk(cont => { this.push(); this.where(g, cont); f(cont, this.frames.length - 1); this.pop(); }); };
    if (g.kind === 'range') {
      const [a, b] = this.withMuts([g.lo, g.hi], () => this.evs([g.lo, g.hi]).map(v => this.tmp(v.l[0]))), hi = g.incl ? this.tmp(B('add', 'i64', b, J(1))) : b;
      const lo = a.k === 'l' ? this.tmp({ ...a }) : a, h2 = hi.k === 'l' ? this.tmp({ ...hi }) : hi, pv = this.proven; this.proven = this.provenIn(g, eff);
      const go = () => { const v = this.loc('i64'), x = this.into(() => { this.vmap.set(g.v, { l: [v], own: false }); run(body); }); this.emit({ s: 'for', id: v.id, t: 'i64', lo, hi: h2, body: x.r }); }, hs = s && !this.checked ? this.hoistable(g, [s.b, g.where], eff) : null;
      if (hs) { // check the whole range once, then run a version of the loop without checks
        let ok = null; for (const [xs, [mn, mx]] of hs) { const n = this.lens?.get(xs) || this.tmp(LEN(this.vmap.get(xs).l[0])), c = B('and', 'i32', cmp('ge', lo, J(-mn)), cmp('le', h2, B('sub', 'i64', this.ext(n), J(mx)))); ok = ok ? this.tmp(B('and', 'i32', ok, c)) : this.tmp(c); }
        this.iff(ok, () => { const r = this.ranges; this.ranges = new Map([...(r || []), [g.v, hs]]); go(); this.ranges = r; }, go);
      } else go();
      this.proven = pv; return;
    }
    if (g.kind === 'table') {
      const T = this.tmap.get(g.table); this.usesTable(T); const n = this.loc('i32'); this.set(n, T.n); const par = s?.par, red = [], pd = new Map(), save = this.parDel;
      if (par) { for (const v of s.red) { const m = this.vmap.get(v); red.push({ id: m.l[0].id, op: '+' }); } for (const t of eff.dels.keys()) { const l = this.loc('i32'); this.set(l, I(0)); red.push({ id: l.id, op: '+' }); pd.set(this.tmap.get(t), l); } this.parDel = pd; }
      this.forN(n, r => { this.vmap.set(g.v, { l: [r], own: false }); this.weakFlag(g.v); run(body); }, 'r', { indep: !!s?.indep, par, red }); this.parDel = save;
      for (const [T2, l] of pd) { const d = G('i32', 'vg_dead'); this.gset(T2.nd, B('add', 'i32', T2.nd, l)); this.gset(d, B('add', 'i32', d, l)); }
      return;
    }
    if (g.kind === 'back') {
      const T = this.tmap.get(g.row.t.table), R = this.tmap.get(g.f.link.owner); this.usesTable(T); this.usesTable(R); const r = this.loc('r'), nx = this.loc('r'), ch = T.f.get(g.f), lk = R.lk.get(g.f);
      this.withMuts(g.row, () => { this.set(r, CO(ch.head, this.atom(this.ev(g.row).l[0]))); });
      this.blk(end => this.loop(top => { this.brif(cmp('eq', r, NIL), end); this.set(nx, CO(lk.next, r)); const v = this.loc('r'); this.set(v, r); this.vmap.set(g.v, { l: [v], own: false }); this.weakFlag(g.v); run(body); this.set(r, nx); this.br(top); })); return;
    }
    // the pieces of a text are cut one at a time into scratch space instead of building a list first
    const cut = g.e.h === 'B' && { text_lines: 0, text_words: 1, text_chars: 2, text_split: 3 }[g.e.f];
    if (g.e.h === 'B' && cut !== undefined) {
      const [tx, sp] = this.withMuts(g.e, () => { const v = this.ev(g.e.args[0]), a = this.take(v).map(e => this.atom(e)); if (!v.fixed) this.hold(TEXT, a); const w = g.e.args[1] ? this.ev(g.e.args[1]) : null, b = w ? this.take(w).map(e => this.atom(e)) : [NULL]; if (w && !w.fixed) this.hold(TEXT, b); return [a[0], b[0]]; });
      const sc = this.loc('p'), pos = this.loc('i64'), i = this.loc('i64'); this.set(sc, NULL); this.set(pos, J(0)); this.set(i, J(-1)); this.frames[this.frames.length - 1].push({ fn: 'rt_scratch_free', l: [sc] });
      this.blk(end => this.loop(top => { this.set(sc, this.call('rt_cut', 'p', [tx, pos, I(cut), sp, sc])); this.set(pos, this.call('rt_cut_pos', 'i64', [])); this.brif(cmp('lt', pos, J(0)), end); this.set(i, B('add', 'i64', i, J(1))); this.vmap.set(g.v, { l: [sc], own: false }); if (g.iv) this.vmap.set(g.iv, { l: [this.tmp({ ...i })], own: false }); run(body); this.br(top); })); return;
    }
    // a list: walk the original when nothing in the loop can change it, otherwise walk a copy
    const v = this.withMuts(g.e, () => this.ev(g.e)), rt = this.ck.root(g.e);
    const risky = !v.own && ((v.src === 'var' && rt.h === 'Var' && eff.sets.includes(rt.v)) || (v.src && v.src !== 'var' && (eff.writes.has(v.src) || eff.commits)));
    const p = this.atom((risky ? this.use({ t: v.t, l: this.copy(v.t, v.l), own: true }) : this.use(v))[0]), p2 = this.tmp({ ...p }), n = this.tmp(LEN(p2)), el = v.t.of, pv = this.proven;
    this.forN(n, i => {
      const e = this.tmp(this.elem(p2, i, el)); this.vmap.set(g.v, { l: this.loadAt(el, e), own: false }); this.weakFlag(g.v); if (g.iv) this.vmap.set(g.iv, { l: [this.tmp(this.ext(i))], own: false });
      if (g.iv && rt.h === 'Var' && g.e === rt && !risky && !v.own) this.proven = new Map([...(pv || []), [g.iv, rt.v]]); run(body);
    }, 'i32'); this.proven = pv;
  }
  // index = loop variable plus or minus a constant?
  affine(h) { if (h.h === 'Var') return [h.v, 0n]; if (h.h === 'Arith' && (h.op === '+' || h.op === '-') && h.a.h === 'Var' && h.b.h === 'Const' && h.t === INT) return [h.a.v, h.op === '+' ? BigInt(h.b.v) : -BigInt(h.b.v)]; return null; }
  isProven(h) { const a = this.affine(h.i); if (!a || h.e.h !== 'Var') return false; const p = this.proven?.get(a[0]); if (p === h.e.v && a[1] === 0n) return true; const r = this.ranges?.get(a[0])?.get(h.e.v); return !!r && a[1] >= r[0] && a[1] <= r[1]; }
  // lists indexed directly by loop variable i, whose length the loop cannot change: Map list -> [lowest, highest offset]
  hoistable(g, body, eff) {
    if (eff.commits) return null; const m = new Map(); let simple = true;
    const go = h => { if (!simple || !h || typeof h !== 'object') return; if (Array.isArray(h)) return h.forEach(go); if (h.s === 'For' || h.s === 'While' || h.gs || h.s === 'Attempt') { simple = false; return; } if (h.h === 'Idx' && h.e.h === 'Var' && !h.e.weak) { const a = this.affine(h.i); if (a && a[0] === g.v && !eff.resizes.includes(h.e.v) && this.vmap.has(h.e.v) && !this.isProven(h) && a[1] > -(1n << 40n) && a[1] < 1n << 40n) { const r = m.get(h.e.v); m.set(h.e.v, r ? [r[0] < a[1] ? r[0] : a[1], r[1] > a[1] ? r[1] : a[1]] : [a[1], a[1]]); } } for (const k in h) if (!LINKS.has(k)) go(h[k]); };
    go(body); return simple && m.size && m.size <= 6 ? m : null;
  }
  withLens(nodes, eff, f) { // remember list lengths for the duration of a loop
    const old = this.lens; if (!eff.commits) { const m = new Map(old || []); const go = h => { if (!h || typeof h !== 'object') return; if (Array.isArray(h)) return h.forEach(go); if (h.h === 'Idx' && h.e.h === 'Var' && !h.e.weak && !m.has(h.e.v) && this.vmap.has(h.e.v) && !eff.resizes.includes(h.e.v)) m.set(h.e.v, this.tmp(LEN(this.vmap.get(h.e.v).l[0]))); for (const k in h) if (!LINKS.has(k)) go(h[k]); }; go(nodes); this.lens = m; } else this.lens = null;
    f(); this.lens = old;
  }
  // `for i in 0..len(xs)` with an unchanged xs: xs[i] needs no bounds check
  provenIn(g, eff) {
    const h = g.hi; if (g.incl || h.h !== 'B' || h.f !== 'len' || h.args[0].h !== 'Var' || h.args[0].weak || g.lo.h !== 'Const' || g.lo.v < 0n) return this.proven;
    const xs = h.args[0].v; if (eff.resizes.includes(xs) || eff.commits) return this.proven; return new Map([...(this.proven || []), [g.v, xs]]);
  }

  // ---- conditions, if, match
  present(t, l) { return t.of.k === 'link' ? cmp('ne', l[0], NIL) : l[0]; }
  conds(cs, fail) {
    for (const c of cs) this.withMuts(c.e, () => {
      if (this.dead) return; this.push(); const v = this.ev(c.e);
      if (!c.v) { const b = this.tmp(v.l[0]); this.pop(); this.iff(this.not(b), fail); return; }
      const has = this.tmp(this.present(v.t, v.l)), l = this.take(v).slice(v.t.of.k === 'link' ? 0 : 1).map(e => this.tmp(e)); this.pop(); this.iff(this.not(has), fail); this.bindVar(c.v, l, true);
    });
  }
  dest(t) { return t === UNIT || t === NEVER ? null : this.ty.leaves(t).map(l => this.loc(l.mt)); }
  eIf(h) {
    const d = this.dest(h.t);
    if (h.conds.length === 1 && !h.conds[0].v) { const c = this.withMuts(h.conds[0].e, () => { this.push(); const v = this.tmp(this.ev(h.conds[0].e).l[0]); this.pop(); return v; }); this.iff(c, () => this.block(h.then, d), h.els ? () => this.block(h.els, d) : null); }
    else { let ends = false; this.blk(end => { this.blk(els => { this.push(); this.conds(h.conds, () => this.exitTo(els, this.frames.length - 1)); this.block(h.then, d); this.pop(); if (!this.dead) { ends = true; this.br(end); } }); if (h.els) this.block(h.els, d); if (!this.dead) ends = true; }); if (!ends) this.dead = true; }
    return { t: h.t, l: d || [], own: true };
  }
  eMatch(h) {
    const d = this.dest(h.t), risky = h.arms.some(a => a.guard); this.push();
    let v = this.withMuts(h.e, () => this.ev(h.e)); if (risky && !v.own && this.heap(v.t)) v = { t: v.t, l: this.take(v), own: true }; const l = this.use(v).map(e => risky || e.k !== 'l' ? this.tmp(e) : e); let ends = false;
    this.blk(end => {
      for (const a of h.arms) {
        this.blk(next => {
          this.push();
          if (a.pats.length === 1) this.test(a.pats[0], h.e.t, l, next); else { const ok = this.loc('i32'); this.set(ok, I(0)); for (const p of a.pats) this.blk(no => { this.test(p, h.e.t, l, no); this.set(ok, I(1)); }); this.iff(this.not(ok), () => this.br(next)); }
          this.bind(a.pats[0], h.e.t, l);
          if (a.guard) this.withMuts(a.guard, () => { this.push(); const g = this.tmp(this.ev(a.guard).l[0]); this.pop(); this.iff(this.not(g), () => this.exitTo(next, this.frames.length - 1)); });
          this.block(a.b, d); this.pop(); if (!this.dead) { ends = true; this.br(end); }
        });
      }
      this.emit({ s: 'unreachable' }); this.dead = true;
    });
    this.dead = !ends; this.pop(); return { t: h.t, l: d || [], own: true };
  }
  test(p, t, l, no) {
    if (p.p === 'none') this.iff(this.present(t, l), () => this.br(no));
    else if (p.p === 'some') { this.iff(this.not(this.tmp(this.present(t, l))), () => this.br(no)); this.test(p.sub, t.of, t.of.k === 'link' ? l : l.slice(1), no); }
    else if (p.p === 'const') this.iff(this.not(this.eq(p.t, l, this.ev(p.v).l)), () => this.br(no));
    else if (p.p === 'variant') { this.iff(cmp('ne', l[0], I(p.vr.tag)), () => this.br(no)); p.subs.forEach((s, i) => this.test(s, p.vr.fields[i].t, t.slots[p.vr.tag][i].map(k => l[k]), no)); }
  }
  bind(p, t, l) {
    if (p.p === 'bind') this.bindVar(p.v, this.copy(t, l), true); else if (p.p === 'some') this.bind(p.sub, t.of, t.of.k === 'link' ? l : l.slice(1));
    else if (p.p === 'variant') p.subs.forEach((s, i) => this.bind(s, p.vr.fields[i].t, t.slots[p.vr.tag][i].map(k => l[k])));
  }

  // ---- places
  isPath(h) { return h.h === 'Var' || h.h === 'Col' || ((h.h === 'Fld' || h.h === 'Idx') && this.isPath(h.e)); }
  // first run every index and row expression from left to right, then follow the pointers in one go
  path(h) { const m = new Map(); this.pre(h, m); return this.walk(h, m); }
  pre(h, m) {
    if (h.h === 'Col') m.set(h, this.atom(this.snap(this.ev(h.row)).l[0])); else if (h.h === 'Fld') this.pre(h.e, m);
    else if (h.h === 'Idx') { this.pre(h.e, m); m.set(h, this.tmp(this.ev(h.i).l[0])); } else if (h.h !== 'Var') { const v = this.ev(h); m.set(h, { t: h.t, l: this.use(v) }); }
  }
  snap(v) { return { ...v, l: v.l.map(e => e.k === 'l' ? this.tmp({ ...e }) : e) }; }
  walk(h, m) {
    if (h.h === 'Var') return { pk: 'var', v: h.v, l: this.vmap.get(h.v).l, t: h.t, src: 'var' };
    if (h.h === 'Col') { const T = this.tmap.get(h.f.owner); this.usesTable(T); return { pk: 'col', T, row: m.get(h), cols: T.f.get(h.f), t: h.t, src: h.f }; }
    if (h.h === 'Fld') {
      const b = this.walk(h.e, m), a = h.e.t.off[h.f.i], n = this.ty.leaves(h.t).length, cut = x => x.slice(a, a + n);
      return b.pk === 'col' ? { ...b, cols: cut(b.cols), t: h.t } : b.pk === 'mem' ? { ...b, off: cut(b.off), t: h.t } : { ...b, l: cut(b.l), t: h.t };
    }
    if (h.h === 'Idx') {
      const b = this.walk(h.e, m), i = m.get(h), p = this.atom(this.load(b).l[0]), ok = this.isProven(h);
      if (!ok) this.emit({ s: 'chk', i, n: h.e.h === 'Var' && this.lens?.get(h.e.v) || this.tmp(LEN(p)), line: this.line(h.pos) });
      const y = this.layout(h.t); return { pk: 'mem', p: this.tmp({ k: 'ea', t: 'p', p, i, st: y.stride }), off: y.off, t: h.t, src: b.src, v: b.v };
    }
    return { pk: 'val', ...m.get(h), t: h.t, src: null };
  }
  load(p) {
    const lv = this.ty.leaves(p.t); let l;
    if (p.pk === 'col') l = p.cols.map(c => this.tmp(CO(c, p.row))); else if (p.pk === 'mem') l = lv.map((x, i) => this.tmp(LD(x.w, p.p, 8 + p.off[i]))); else l = p.l;
    return { t: p.t, l, own: false, src: p.src };
  }
  storeRaw(p, ls) {
    if (p.pk === 'var') p.l.forEach((x, i) => this.set(x, ls[i])); else if (p.pk === 'mem') this.ty.leaves(p.t).forEach((x, i) => this.st(x.w, p.p, 8 + p.off[i], ls[i]));
    else if (p.src.chain) this.callv(this.relink(p.src), [p.row, ls[0]]); else p.cols.forEach((c, i) => this.cst(c, p.row, ls[i]));
  }
  assign(p, ls) { const lv = this.ty.leaves(p.t), old = this.heapIdx(p.t).length ? this.load(p).l.map(e => this.tmp(e)) : null; this.storeRaw(p, ls); if (old) for (const i of this.heapIdx(p.t)) this.dropLeaf(lv[i], old[i]); }

  // ---- expressions
  // evaluate siblings left to right; hold on to text and lists that a later sibling could overwrite
  evs(hs) {
    const n = hs.length, hz = []; let acc = null;
    for (let i = n - 1; i >= 0; i--) { hz[i] = acc; const w = this.writesOf(hs[i]); if (w) acc = new Set([...(acc || []), ...w]); }
    return hs.map((h, i) => { const s = this.hazard; if (hz[i]) this.hazard = new Set([...(s || []), ...hz[i]]); const v = this.ev(h); this.hazard = s; return v; });
  }
  writesOf(h) {
    if (h.wr !== undefined) return h.wr; let calls = false; const go = x => { if (calls || !x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(go); if (x.h === 'Call' || x.s === 'Assign' || (x.h === 'B' && x.place)) { calls = true; return; } for (const k in x) if (!LINKS.has(k)) go(x[k]); };
    go(h); if (!calls) return h.wr = null; const e = this.ck.effOf(h, this.inst); return h.wr = e.writes.size ? new Set(e.writes.keys()) : null;
  }
  ev(h) { const v = this['e' + h.h](h); v.t = h.t; if (h.t === NEVER) { v.l = Array(16).fill(I(0)); v.own = v.fixed = true; } return v; } // after `fail` nothing is emitted, so placeholders are fine
  scalar(h) { return this.ev(h).l[0]; }
  eConst(h) { const l = this.ty.leaves(h.t)[0]; return { l: [C(l.mt, l.mt === 'i64' ? BigInt(h.v) : Number(h.v))], own: true, fixed: true }; }
  eText(h) { return { l: [this.text(h.v)], own: true, fixed: true }; }
  eNone(h) { return { l: this.zeros(h.t), own: true, fixed: true }; }
  eWrap(h) { const v = this.ev(h.e); return h.e.t.k === 'link' ? v : { ...v, l: [I(1), ...v.l], move: null, ...(v.move ? { l: [I(1), ...this.take(v)], own: true } : {}) }; }
  eVar(h) {
    const m = this.vmap.get(h.v); let l = m.l; if (h.weak && h.v.t.k !== 'link') l = [m.flag, ...l];
    if (this.smut?.has(h.v)) { l = l.map(e => this.tmp({ ...e })); if (this.heap(h.t)) return { l: this.copy(h.t, l), own: true }; return { l, own: false, src: 'var' }; }
    return { l, own: false, src: 'var', move: h.last && m.own && !h.weak && this.heap(h.t) ? h.v : null };
  }
  rd(h) { const p = this.path(h), v = this.load(p); if (this.heap(v.t) && ((v.src !== 'var' && this.hazard?.has(v.src)) || (v.src === 'var' && this.smut?.has(p.v)))) return { l: this.copy(v.t, v.l), own: true }; return v; }
  eCol(h) { return this.rd(h); }
  eIdx(h) { return this.rd(h); }
  eFld(h) { return this.rd(h); }
  eBack() { throw new Error('back'); }
  eRows(h) { const T = this.tmap.get(h.table); this.usesTable(T); return { l: [this.tmp(this.ext(T.n))] }; }
  eBackLen(h) { const T = this.tmap.get(h.row.t.table); this.usesTable(T); return { l: [this.tmp(this.ext(CO(T.f.get(h.f).cnt, this.atom(this.scalar(h.row)))))] }; }
  eDoomed(h) { const T = this.tmap.get(h.e.t.table); const r = this.atom(this.scalar(h.e)); return { l: [T.mortal ? this.tmp(CO(T.dead, r)) : I(0)] }; }
  eAnd(h) { return this.short(h, 1); }
  eOr(h) { return this.short(h, 0); }
  short(h, on) { const r = this.loc('i32'); this.set(r, this.scalar(h.a)); this.iff(on ? r : this.not(r), () => { this.push(); this.set(r, this.scalar(h.b)); this.pop(); }); return { l: [r] }; }
  eNot(h) { return { l: [this.tmp(this.not(this.scalar(h.e)))] }; }
  eUn(h) {
    const v = this.ev(h.e), lv = this.ty.leaves(h.t), et = this.ty.vecOf(h.t) || h.t;
    return { l: v.l.map((e, i) => this.tmp(h.op === '~' ? this.narrow(h.t, B('xor', lv[i].mt, e, C(lv[i].mt, lv[i].mt === 'i64' ? -1n : -1))) : isFloat(et) ? U('neg', lv[i].mt, e) : this.num('-', et, C(lv[i].mt, lv[i].mt === 'i64' ? 0n : 0), e, h.pos))) };
  }
  narrow(t, e) { return t === BYTE ? B('and', 'i32', e, I(255)) : e; }
  num(op, t, a, b, pos) {
    const mt = t === INT ? 'i64' : t === FLOAT ? 'f64' : t === F32 ? 'f32' : 'i32', N = { '+': 'add', '-': 'sub', '*': 'mul', '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'shr' }[op];
    if (isFloat(t)) { if (op === '/') return B('div', mt, a, b); if (op === '%') { a = this.atom(a); b = this.atom(b); return B('sub', mt, a, B('mul', mt, U('floor', mt, B('div', mt, a, b)), b)); } return B(N, mt, a, b); }
    if (op === '/' || op === '%') {
      const k = b.k === 'c' ? BigInt(b.v) : 0n, w = t === INT;
      if (k > 0n && (k & (k - 1n)) === 0n) { const s = k.toString(2).length - 1; return op === '/' ? B(t === BYTE ? 'shru' : 'shr', mt, a, w ? J(s) : I(s)) : B('and', mt, a, w ? J(k - 1n) : I(Number(k - 1n))); }
      const x = w ? [a, b] : [this.ext(a), this.ext(b)], r = this.call(op === '/' ? 'rt_div' : 'rt_mod', 'i64', [...x, I(this.line(pos))]); return w ? r : this.narrow(t, U('wrap', 'i32', r));
    }
    if (this.checked && ['+', '-', '*'].includes(op)) {
      if (t === INT) return { k: 'chkop', t: mt, op: N, a: this.atom(a), b: this.atom(b), line: this.line(pos) };
      const r = this.tmp(B(N, 'i64', this.ext(a), this.ext(b))), n = this.tmp(this.narrow(t, U('wrap', 'i32', r))); this.iff(cmp('ne', this.ext(n), r), () => this.callv('rt_trap', [I(7), I(this.line(pos)), J(0), J(0)])); return n;
    }
    return this.narrow(t, B(N, mt, a, b));
  }
  arith(h, a, b) {
    if (h.h === 'VArith') { const n = Math.max(a.l.length, b.l.length), sa = a.t !== h.t, sb = b.t !== h.t; return { l: Array.from({ length: n }, (_, i) => this.tmp(this.num(h.op, h.et, a.l[sa ? 0 : i], b.l[sb ? 0 : i], h.pos))) }; }
    return { l: [this.tmp(this.num(h.op, h.t, a.l[0], b.l[0], h.pos))] };
  }
  eArith(h) { const [a, b] = this.evs([h.a, h.b]); a.t = h.a.t; b.t = h.b.t; return this.arith(h, a, b); }
  eVArith(h) { return this.eArith(h); }
  eCat(h) { const [a, b] = this.evs([h.a, h.b]); if (a.own && !a.fixed) return { l: [this.call('rt_text_append', 'p', [a.l[0], this.use(b)[0]])], own: true }; return { l: [this.call('rt_text_cat', 'p', [this.use(a)[0], this.use(b)[0]])], own: true }; }
  eListCat(h) { const [a, b] = this.evs([h.a, h.b]), p = this.loc('p'); this.set(p, this.take(a)[0]); const e = this.hold(h.t, [p]); this.extend(h.t.of, p, this.take(b)[0]); e.gone = true; return { l: [p], own: true }; }
  eq(t, a, b) {
    const lv = this.ty.leaves(t); let r = null;
    lv.forEach((l, i) => { const c = l.kind === 'text' ? this.call('rt_text_eq', 'i32', [a[i], b[i]]) : l.kind === 'list' ? this.call(this.listFn('eq', l.elem), 'i32', [a[i], b[i]]) : cmp('eq', a[i], b[i]); r = r ? this.tmp(B('and', 'i32', r, c)) : c; });
    return r || I(1);
  }
  eCmp(h) {
    const [a, b] = this.evs([h.a, h.b]), x = this.use(a), y = this.use(b), t = h.a.t;
    if (h.op === '==') return { l: [this.tmp(this.eq(t, x, y))] }; if (h.op === '!=') return { l: [this.tmp(this.not(this.eq(t, x, y)))] };
    const op = { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' }[h.op]; return { l: [this.tmp(t === TEXT ? cmp(op, this.call('rt_text_cmp', 'i32', [x[0], y[0]]), I(0)) : cmp(op, x[0], y[0]))] };
  }
  eElse(h) {
    const d = this.dest(h.t), v = this.ev(h.a), has = this.tmp(this.present(h.a.t, v.l)), same = h.t === h.a.t, a = this.take(v).map(e => this.tmp(e));
    this.iff(has, () => (same || h.t.k === 'link' ? a : a.slice(1)).forEach((e, i) => this.set(d[i], e)), () => { this.push(); const w = this.ev(h.b); if (!this.dead) this.take(w).forEach((e, i) => this.set(d[i], e)); this.pop(); }); return { l: d, own: true };
  }
  eUnwrap(h) { const v = this.ev(h.e); this.iff(this.not(this.tmp(this.present(h.e.t, v.l))), () => this.callv('rt_trap', [I(2), I(this.line(h.pos)), J(0), J(0)])); if (h.t.k === 'link') return { ...v, move: null }; if (v.move) return { l: this.take(v).slice(1), own: true }; return { ...v, l: v.l.slice(1) }; }
  eCast(h) {
    const e = this.scalar(h.e), a = h.e.t === BOOL ? I32 : h.e.t, b = h.t; let r;
    if (isFloat(a)) { const d = a === F32 ? U('promote', 'f64', e) : e; r = b === F32 ? U('demote', 'f32', e) : b === FLOAT ? d : b === INT ? U('f2i', 'i64', d) : (() => { const x = this.tmp(U('f2i', 'i64', d)), lo = b === BYTE ? 0n : -2147483648n, hi = b === BYTE ? 255n : 2147483647n, y = this.tmp({ k: 'sel', t: 'i64', c: cmp('lt', x, C('i64', lo)), a: C('i64', lo), b: x }); return U('wrap', 'i32', { k: 'sel', t: 'i64', c: cmp('gt', y, C('i64', hi)), a: C('i64', hi), b: y }); })(); }
    else if (isFloat(b)) r = U(a === INT ? 'i2f' : 'w2f', b === F32 ? 'f32' : 'f64', e);
    else r = a === INT ? (b === INT ? e : this.narrow(b, U('wrap', 'i32', e))) : b === INT ? this.ext(e) : this.narrow(b, e);
    return { l: [this.tmp(r)] };
  }
  takeAll(hs) { const es = [], ls = hs.map(h => { const l = this.take(this.ev(h)).map(e => this.tmp(e)); if (this.heap(h.t)) es.push(this.hold(h.t, l)); return l; }); es.forEach(e => { e.gone = true; }); return ls; }
  inOrder(vals, order) { const ix = [...order, ...vals.map((_, i) => i).filter(i => !order.includes(i))], r = this.takeAll(ix.map(i => vals[i])), out = []; ix.forEach((i, k) => { out[i] = r[k]; }); return out; }
  eStruct(h) { return { l: this.inOrder(h.vals, h.order).flat(), own: true }; }
  eVariant(h) { const a = this.inOrder(h.args, h.order), l = this.zeros(h.t); l[0] = I(h.vr.tag); a.forEach((ls, i) => ls.forEach((e, k) => { l[h.t.slots[h.vr.tag][i][k]] = e; })); return { l, own: true }; }
  eNew(h) { const T = this.tmap.get(h.table); this.usesTable(T); T.usedNew = true; const a = this.inOrder(h.vals, h.order).flat(); return { l: [this.call(`tb$${T.name}$new`, 'r', T.d.keys.length ? [...a, I(this.line(h.pos))] : a)] }; }
  eFind(h) { const T = this.tmap.get(h.table); this.usesTable(T); T.usedFind = true; return { l: [this.call(`tb$${T.name}$find`, 'r', this.evs(h.args).flatMap(v => this.use(v)))] }; }
  eCall(h) {
    const f = h.fn, name = this.need(f), pl = new Map(), vs = [], n = h.args.length, hz = []; let acc = null;
    for (let i = n - 1; i >= 0; i--) { hz[i] = acc; const w = this.writesOf(h.args[i].e); if (w) acc = new Set([...(acc || []), ...w]); }
    h.args.forEach((a, i) => { if (a.mut) { const m = new Map(); this.pre(a.e, m); pl.set(i, m); return; } const s = this.hazard; if (hz[i]) this.hazard = new Set([...(s || []), ...hz[i]]); vs[i] = this.ev(a.e); this.hazard = s; });
    const args = [], back = [];
    h.args.forEach((a, i) => {
      if (a.mut) { const p = this.walk(a.e, pl.get(i)), l = this.load(p).l.map(e => this.tmp({ ...e })); args.push(...l); back.push(p); if (f.commits && p.pk === 'var') { const lv = this.ty.leaves(p.t); p.l.forEach((x, k) => { if (lv[k].kind === 'link' || this.heapIdx(p.t).includes(k)) this.set(x, this.zero(lv[k])); }); } return; }
      const v = vs[i], t = a.e.t === NEVER ? f.params[i].t : a.e.t; v.t = t;
      if (!this.heap(t)) { args.push(...v.l); return; }
      if (this.passOwned(f, t)) { args.push(...this.take(v)); return; }
      if (!v.own && v.src && v.src !== 'var' && (f.commits || f.eff.writes.has(v.src))) { args.push(...this.use({ t, l: this.take(v), own: true })); return; }
      args.push(...this.use(v));
    });
    const r = this.ty.leaves(f.ret).map(l => this.loc(l.mt)), br = back.map(p => this.ty.leaves(p.t).map(l => this.loc(l.mt))), sp = f.commits && this.mortal.size && h.roots ? this.spill(h.roots) : null;
    this.emit({ s: 'call', f: name, args, rets: [...r, ...br.flat()].map(l => l.id) }); if (sp) this.unspill(sp);
    back.forEach((p, i) => { this.storeRaw(p, br[i]); if (p.pk === 'var' && this.vmap.get(p.v)?.flag) this.set(this.vmap.get(p.v).flag, I(1)); }); return { l: r, own: true };
  }

  // ---- lists
  eList(h) { const n = h.items.length; if (!n) return { l: [NULL], own: true, fixed: true }; const el = h.t.of, vs = this.takeAll(h.items), p = this.call('rt_list_new', 'p', [J(this.layout(el).stride), J(n), I(0)]); vs.forEach((l, i) => this.storeAt(el, this.tmp(this.elem(p, I(i), el)), l)); return { l: [p], own: true }; }
  eFill(h) {
    const [v, c] = this.evs([h.v, h.n]), n = this.atom(c.l[0]), el = h.t.of, l = this.use(v).map(e => this.atom(e)), p = this.call('rt_list_new', 'p', [J(this.layout(el).stride), n, I(this.line(h.pos))]);
    this.forN(this.tmp(U('wrap', 'i32', n)), i => this.storeAt(el, this.tmp(this.elem(p, i, el)), this.copy(el, l)), 'i32', { indep: !this.heap(el) }); return { l: [p], own: true };
  }
  pushTo(el, p, ls) { // p: local holding the list pointer
    const n = this.tmp(LEN(p)), st = J(this.layout(el).stride); this.iff({ k: 'full', t: 'i32', p, n }, () => this.set(p, this.call('rt_list_grow', 'p', [p, st, B('add', 'i64', B('mul', 'i64', this.ext(n), J(2)), J(1))])));
    this.storeAt(el, this.tmp(this.elem(p, n, el)), ls); this.st('i32', p, 0, B('add', 'i32', n, I(1)));
  }
  extend(el, p, q) { // move every item of owned list q to the end of p
    const m = this.tmp(LEN(q)), st = J(this.layout(el).stride);
    this.iff(m, () => { const n = this.tmp(LEN(p)), need = this.tmp(B('add', 'i64', this.ext(n), this.ext(m))); this.iff({ k: 'room', t: 'i32', p, need }, () => this.set(p, this.call('rt_list_grow', 'p', [p, st, { k: 'sel', t: 'i64', c: cmp('gt', need, B('mul', 'i64', this.ext(n), J(2))), a: need, b: B('mul', 'i64', this.ext(n), J(2)) }])));
      this.emit({ s: 'copy', d: this.elem(p, n, el), a: EA(q, I(0), 1), n: B('mul', 'i64', this.ext(m), st) }); this.st('i32', p, 0, U('wrap', 'i32', need)); });
    this.callv('rt_list_free', [q, st]);
  }
  loops_(gs, i, body) { if (i === gs.length) return body(); const eff = this.ck.effOf([gs.slice(i + 1).map(g => [g, g.where]), gs[i].where, this.aggBody], this.inst); this.gen(gs[i], eff, () => { this.push(); this.loops_(gs, i + 1, body); this.pop(); }); }
  eComp(h) {
    const el = h.t.of, p = this.loc('p'); this.set(p, NULL); this.push(); const e = this.hold(h.t, [p]), save = this.aggBody; this.aggBody = [h.body, h.order];
    const keys = h.order.map(o => { const k = this.loc('p'); this.set(k, NULL); const kt = this.ty.list(o.e.t); return { p: k, t: o.e.t, e: this.hold(kt, [k]), desc: o.desc }; });
    const g = h.gs[0]; if (h.gs.length === 1 && !g.where && g.kind === 'table' && !h.order.length) { const T = this.tmap.get(g.table); this.iff(T.n, () => this.set(p, this.call('rt_list_grow', 'p', [NULL, J(this.layout(el).stride), this.ext(T.n)]))); }
    this.loops_(h.gs, 0, () => this.withMuts([h.body, h.order], () => { this.push(); const l = this.take(this.ev(h.body)).map(x => this.tmp(x)); keys.forEach((k, i) => { const v = this.take(this.ev(h.order[i].e)).map(x => this.tmp(x)); this.pushTo(k.t, k.p, v); }); this.pushTo(el, p, l); this.pop(); }));
    this.aggBody = save;
    if (keys.length) {
      let pm = NULL; for (const k of [...keys].reverse()) pm = this.call('rt_sort_perm', 'p', [pm, k.p, I(SORTKIND(k.t)), I(k.desc ? 1 : 0)]);
      const n = this.tmp(LEN(p)); this.iff(n, () => { const st = this.layout(el).stride, q = this.call('rt_list_new', 'p', [J(st), this.ext(n), I(0)]); this.forN(n, i => { const j = this.tmp(LD('i32', this.tmp(EA(pm, i, 4)), 8)); this.storeAt(el, this.tmp(this.elem(q, i, el)), this.loadAt(el, this.tmp(this.elem(p, j, el)))); }, 'i32'); this.callv('rt_list_free', [p, J(st)]); this.callv('rt_list_free', [pm, J(4)]); this.set(p, q); });
    }
    e.gone = true; this.pop(); return { l: [p], own: true };
  }
  eAgg(h) {
    const { op, gs, body } = h, save = this.aggBody; this.aggBody = body; let r; this.push();
    const each = f => this.loops_(gs, 0, () => this.withMuts(body, () => { this.push(); f(this.ev(body)); this.pop(); }));
    const early = f => this.blk(out => { const d = this.frames.length; each(v => f(v, () => this.exitTo(out, d))); });
    if (op === 'count') { const g = gs[0]; if (gs.length === 1 && g.kind === 'table' && !g.where) { r = [this.tmp(this.ext(this.tmap.get(g.table).n))]; this.usesTable(this.tmap.get(g.table)); } else { const c = this.loc('i64'); this.set(c, J(0)); this.loops_(gs, 0, () => this.set(c, B('add', 'i64', c, J(1)))); r = [c]; } }
    else if (op === 'sum') { r = this.lanes(h) || (() => { const a = this.dest(h.t), et = this.ty.vecOf(h.t) || h.t; this.zeros(h.t).forEach((z, i) => this.set(a[i], z)); each(v => a.forEach((x, i) => this.set(x, this.num('+', et, x, v.l[i], h.pos)))); return a; })(); }
    else if (op === 'any' || op === 'all') { const a = this.loc('i32'), on = op === 'any'; this.set(a, I(on ? 0 : 1)); early((v, out) => this.iff(on ? v.l[0] : this.not(v.l[0]), () => { this.set(a, I(on ? 1 : 0)); out(); })); r = [a]; }
    else if (op === 'first') { r = this.dest(h.t); this.zeros(h.t).forEach((z, i) => this.set(r[i], z)); const q = h.t.of.k === 'link' ? r : r.slice(1); early((v, out) => { this.take(v).forEach((e, i) => this.set(q[i], e)); if (q !== r) this.set(r[0], I(1)); out(); }); }
    else {
      const arg = op.startsWith('arg'), less = op.endsWith('min'), kt = body.t, has = this.loc('i32'), key = this.loc(this.ty.leaves(kt)[0].mt); this.set(has, I(0)); this.set(key, this.zeros(kt)[0]);
      const it = arg ? gs[0].v : null, best = arg ? this.dest(it.t) : null; if (arg) this.zeros(it.t).forEach((z, i) => this.set(best[i], z));
      each(v => { const x = this.atom(v.l[0]), better = kt === TEXT ? cmp(less ? 'lt' : 'gt', this.call('rt_text_cmp', 'i32', [x, key]), I(0)) : cmp(less ? 'lt' : 'gt', x, key);
        this.iff(B('or', 'i32', this.not(has), better), () => { const nk = kt === TEXT ? this.tmp(this.take(v)[0]) : x; if (kt === TEXT && !arg) this.callv('rt_text_dec', [key]); this.set(key, nk); this.set(has, I(1)); if (arg) { const c = this.copy(it.t, this.vmap.get(it).l).map(e => this.tmp(e)); this.drop(it.t, best); c.forEach((e, i) => this.set(best[i], e)); } }, () => { if (v.own && !v.fixed) this.drop(v.t, v.l); }); });
      r = arg ? (it.t.k === 'link' ? best : [has, ...best]) : [has, key];
    }
    this.aggBody = save; const out = r.map(e => this.tmp(e)); this.pop(); return { l: out, own: true };
  }
  // Sums of floats over a table run in eight fixed lanes: fast, and the same answer on every machine.
  lanes(h) {
    const g = h.gs[0], et = this.ty.vecOf(h.t) || h.t; if (h.gs.length > 1 || g.kind !== 'table' || !isFloat(et) || this.ty.leaves(h.t).length > 4) return null;
    const plain = x => { if (Array.isArray(x)) return x.every(plain); if (!x || typeof x !== 'object') return true; if (x.h && !(['Const', 'Arith', 'VArith', 'Cmp', 'And', 'Or', 'Not', 'Cast', 'Un', 'Fld'].includes(x.h) || (x.h === 'Var' && !this.heap(x.t)) || (x.h === 'Col' && !this.heap(x.t)) || (x.h === 'B' && ['sqrt', 'abs', 'min', 'max', 'dot', 'floor', 'ceil', 'clamp'].includes(x.f)))) return false; if (x.h === 'Arith' && isInt(x.t) && (x.op === '/' || x.op === '%' || this.checked)) return false; if (x.h === 'Cmp' && !isNum(x.a.t) && x.a.t !== BOOL && x.a.t.k !== 'link') return false; for (const k in x) if (!['t', 'v', 'f', 'table', 'et'].includes(k) && !plain(x[k])) return false; return true; };
    if (!plain(h.body) || (g.where && !plain(g.where))) return null;
    const T = this.tmap.get(g.table); this.usesTable(T); const n = this.loc('i32'), m = this.ty.leaves(h.t), W = 8, acc = Array.from({ length: W }, () => m.map(l => { const x = this.loc(l.mt); this.set(x, C(l.mt, 0)); return x; })), mt = m[0].mt; this.set(n, T.n);
    const n8 = this.tmp(B('and', 'i32', n, I(-8))), step = (r, a) => { this.vmap.set(g.v, { l: [r], own: false }); const c = g.where ? this.tmp(this.ev(g.where).l[0]) : null, v = this.ev(h.body).l; a.forEach((x, i) => this.set(x, B('add', mt, x, c ? { k: 'sel', t: mt, c, a: v[i], b: C(mt, 0) } : v[i]))); };
    this.forN(n8, q => { for (let k = 0; k < W; k++) { const r = this.loc('r'); this.emit({ s: 'lane', id: r.id, of: q.id, k }); step(r, acc[k]); } }, 'r', { step: W });
    const rest = this.loc('r'), x = this.into(() => step(rest, acc[0])); this.emit({ s: 'for', id: rest.id, t: 'r', lo: n8, hi: n, body: x.r });
    return m.map((l, i) => { let a = acc.map(z => z[i]); while (a.length > 1) a = a.filter((_, k) => !(k & 1)).map((z, k) => this.tmp(B('add', mt, z, a[2 * k + 1]))); return a[0]; });
  }

  // ---- showing values
  lit(s) { if (s.length === 1 && s.charCodeAt(0) < 128) this.callv('rt_put_char', [I(s.charCodeAt(0))]); else this.callv('rt_put_text', [this.text(s)]); }
  show(t, l, inner) {
    if (t === INT) this.callv('rt_put_int', [l[0]]); else if (t === I32 || t === BYTE) this.callv('rt_put_int', [this.ext(l[0])]); else if (t === FLOAT) this.callv('rt_put_float', [l[0]]); else if (t === F32) this.callv('rt_put_f32', [l[0]]);
    else if (t === BOOL) this.callv('rt_put_bool', [l[0]]); else if (t === TEXT) { if (inner) this.lit('"'); this.callv('rt_put_text', [l[0]]); if (inner) this.lit('"'); }
    else if (t.k === 'link') { this.lit(t.table.name + '#'); this.callv('rt_put_int', [this.extu(l[0])]); }
    else if (t.k === 'opt') this.iff(this.present(t, l), () => this.show(t.of, t.of.k === 'link' ? l : l.slice(1), inner), () => this.lit('none'));
    else if (t.k === 'list') this.callv(this.listFn('show', t.of), [l[0]]);
    else if (t.k === 'struct') { this.lit(t.d.name + '('); t.d.fields.forEach((f, i) => { this.lit((i ? ', ' : '') + f.name + ': '); this.show(f.t, l.slice(t.off[i], t.off[i] + this.ty.leaves(f.t).length), true); }); this.lit(')'); }
    else if (t.k === 'enum') t.d.variants.forEach((v, vi) => this.iff(cmp('eq', l[0], I(vi)), () => { this.lit(v.name); if (!v.fields.length) return; this.lit('('); v.fields.forEach((f, i) => { if (i) this.lit(', '); this.show(f.t, t.slots[vi][i].map(k => l[k]), true); }); this.lit(')'); }));
  }
  put(parts) { // parts: strings or {v, fmt}
    for (const p of parts) {
      if (typeof p === 'string') { if (p) this.lit(p); continue; }
      const f = p.fmt, l = p.v.l; if (f?.width) this.callv('rt_pad_begin', []);
      if (f && f.prec >= 0) this.callv('rt_put_fixed', [p.v.t === FLOAT ? l[0] : p.v.t === F32 ? U('promote', 'f64', l[0]) : U(p.v.t === INT ? 'i2f' : 'w2f', 'f64', l[0]), I(f.prec)]); else this.show(p.v.t, l);
      if (f?.width) this.callv('rt_pad_end', [I(f.width), I(f.left ? 1 : 0)]);
    }
  }
  parts(h) { const ps = h.parts, es = ps.filter(p => typeof p !== 'string'), vs = this.evs(es.map(p => p.e)); let k = 0; return ps.map(p => { if (typeof p === 'string') return p; const v = vs[k++]; return { v: { t: p.e.t, l: this.use(v).map(e => this.atom(e)) }, fmt: p.fmt }; }); }
  eInterp(h) { const ps = this.parts(h); this.callv('rt_sb_begin', []); this.put(ps); return { l: [this.call('rt_sb_end', 'p', [])], own: true }; }
  ePrint(h) {
    const flat = []; h.args.forEach((a, i) => { if (i) flat.push(' '); if (a.h === 'Interp') flat.push(...a.parts); else if (a.h === 'Text') flat.push(a.v); else flat.push({ e: a, fmt: null }); }); flat.push('\n');
    const m = []; for (const p of flat) if (typeof p === 'string' && typeof m[m.length - 1] === 'string') m[m.length - 1] += p; else m.push(p); this.put(this.parts({ parts: m })); return { l: [] };
  }
  eFail(h) { const m = this.use(this.ev(h.e))[0]; this.callv('rt_fail', [m, I(this.line(h.pos))]); this.emit({ s: 'unreachable' }); this.dead = true; return { l: [], own: true }; }
  eAssert(h) { const c = this.tmp(this.scalar(h.c)); this.iff(this.not(c), () => { this.push(); if (h.e) this.callv('rt_fail', [this.use(this.ev(h.e))[0], I(this.line(h.pos))]); else this.callv('rt_trap', [I(5), I(this.line(h.pos)), J(0), J(0)]); this.pop(); }); return { l: [] }; }

  // ---- built-in functions
  eB(h) {
    const f = h.f, ln = I(this.line(h.pos)), A = h.args;
    if (h.place) return this.mutator(h);
    if (f === 'first' || f === 'last') { const v = this.ev(A[0]), p = this.atom(this.use(v)[0]), el = A[0].t.of, d = this.dest(h.t), n = this.tmp(LEN(p)); this.zeros(h.t).forEach((z, i) => this.set(d[i], z)); this.iff(n, () => { const l = this.copy(el, this.loadAt(el, this.tmp(this.elem(p, f === 'first' ? I(0) : B('sub', 'i32', n, I(1)), el)))); if (el.k === 'link') this.set(d[0], l[0]); else { this.set(d[0], I(1)); l.forEach((e, i) => this.set(d[i + 1], e)); } }); return { l: d, own: true }; }
    if (f === 'contains') { const [xs, x] = this.evs(A), p = this.atom(this.use(xs)[0]), y = this.use(x).map(e => this.atom(e)), r = this.loc('i32'), el = A[0].t.of; this.set(r, I(0)); this.blk(out => this.forN(this.tmp(LEN(p)), i => { const l = this.loadAt(el, this.tmp(this.elem(p, i, el))); this.iff(this.eq(el, l, y), () => { this.set(r, I(1)); this.br(out); }); }, 'i32')); return { l: [r] }; }
    const vs = this.evs(A), a = vs.map(v => this.use(v)[0]), t = h.t, mt = t === UNIT || !isNum(t) ? null : this.ty.leaves(t)[0].mt, one = e => ({ l: [this.tmp(e)] }), txt = (fn, ...as) => ({ l: [this.call(fn, 'p', as)], own: true });
    switch (f) {
      case 'len': return one(A[0].t === TEXT ? this.ext({ k: 'tlen', t: 'i32', p: a[0] }) : this.ext(LEN(a[0])));
      case 'byte_at': return { l: [this.call('rt_text_byte', 'i64', [...a, ln])] };
      case 'slice': {
        if (A[0].t === TEXT) return txt('rt_text_slice', a[0], a[1], a[2] || C('i64', -(2n ** 63n)), ln);
        const p = this.atom(a[0]), n = this.tmp(this.ext(LEN(p))), x = this.atom(a[1]), y = a[2] ? this.atom(a[2]) : n, el = t.of, st = J(this.layout(el).stride);
        this.iff(B('or', 'i32', cmp('lt', x, J(0)), cmp('gt', x, n)), () => this.callv('rt_trap', [I(1), ln, x, n])); this.iff(B('or', 'i32', cmp('lt', y, x), cmp('gt', y, n)), () => this.callv('rt_trap', [I(1), ln, y, n]));
        const m = this.tmp(B('sub', 'i64', y, x)), q = this.call('rt_list_new', 'p', [st, m, I(0)]); this.iff(cmp('gt', m, J(0)), () => { this.emit({ s: 'copy', d: EA(q, I(0), 1), a: this.elem(p, x, el), n: B('mul', 'i64', m, st) }); if (this.heap(el)) this.forN(this.tmp(U('wrap', 'i32', m)), i => { const e = this.tmp(this.elem(q, i, el)); this.storeAt(el, e, this.copy(el, this.loadAt(el, e))); }, 'i32'); }); return { l: [q], own: true };
      }
      case 'join': return txt('rt_join', ...a);
      case 'text_lower': return txt('rt_text_case', a[0], I(0)); case 'text_upper': return txt('rt_text_case', a[0], I(1)); case 'text_trim': return txt('rt_text_trim', a[0]);
      case 'text_contains': return one(cmp('ge', this.call('rt_text_find', 'i64', a), J(0))); case 'text_starts_with': return { l: [this.call('rt_text_starts', 'i32', a)] }; case 'text_ends_with': return { l: [this.call('rt_text_ends', 'i32', a)] };
      case 'text_find': { const r = this.call('rt_text_find', 'i64', a), ok = this.tmp(cmp('ge', r, J(0))); return { l: [ok, this.tmp({ k: 'sel', t: 'i64', c: ok, a: r, b: J(0) })] }; }
      case 'text_split': return txt('rt_text_split', ...a); case 'text_lines': return txt('rt_text_cut', a[0], I(0)); case 'text_words': return txt('rt_text_cut', a[0], I(1)); case 'text_chars': return txt('rt_text_cut', a[0], I(2));
      case 'text_replace': return txt('rt_text_replace', ...a); case 'text_repeat': return txt('rt_text_repeat', ...a, ln);
      case 'text_to_int': { const r = this.call('rt_text_to_int', 'i64', a); return { l: [this.call('rt_ok', 'i32', []), r] }; } case 'text_to_float': { const r = this.call('rt_text_to_float', 'f64', a); return { l: [this.call('rt_ok', 'i32', []), r] }; }
      case 'sqrt': case 'floor': case 'ceil': return one(U(f, mt, a[0]));
      case 'round': { const x = this.atom(a[0]), r = this.tmp(U('trunc', mt, x)), d = this.tmp(U('abs', mt, B('sub', mt, x, r))); return one({ k: 'sel', t: mt, c: cmp('ge', d, C(mt, 0.5)), a: B('add', mt, r, { k: 'sel', t: mt, c: cmp('lt', x, C(mt, 0)), a: C(mt, -1), b: C(mt, 1) }), b: r }); }
      case 'abs': { if (isFloat(t)) return one(U('abs', mt, a[0])); const x = this.atom(a[0]); return one({ k: 'sel', t: mt, c: cmp('lt', x, C(mt, mt === 'i64' ? 0n : 0)), a: this.num('-', t, C(mt, mt === 'i64' ? 0n : 0), x, h.pos), b: x }); }
      case 'min': case 'max': { const x = this.atom(a[0]), y = this.atom(a[1]); return one({ k: 'sel', t: mt, c: cmp(f === 'min' ? 'lt' : 'gt', x, y), a: x, b: y }); }
      case 'clamp': { const x = this.atom(a[0]), lo = this.atom(a[1]), hi = this.atom(a[2]), m = this.tmp({ k: 'sel', t: mt, c: cmp('lt', x, lo), a: lo, b: x }); return one({ k: 'sel', t: mt, c: cmp('gt', m, hi), a: hi, b: m }); }
      case 'dot': return one(vs[0].l.map((x, i) => B('mul', mt, x, vs[1].l[i])).reduce((x, y) => B('add', mt, x, y)));
      case 'sin': case 'cos': case 'tan': case 'exp': case 'ln': case 'pow': case 'atan2': { const n = 'm_' + (f === 'ln' ? 'log' : f); this.imports.add(n); return { l: [this.call(n, 'f64', a)] }; }
      case 'rand': return { l: [this.call('rt_rand', 'f64', [])] }; case 'rand_int': return { l: [this.call('rt_rand_int', 'i64', [a[0], ln])] }; case 'seed': this.callv('rt_seed', a); return { l: [] };
      case 'clock': return { l: [this.call('rt_clock', 'f64', [])] }; case 'input': return txt('rt_input'); case 'args': return txt('rt_args');
      case 'read_file': { const r = this.call('rt_file_read', 'p', a); return { l: [this.call('rt_ok', 'i32', []), r], own: true }; }
      case 'write_file': case 'append_file': return { l: [this.call('rt_file_write', 'i32', [...a, I(f === 'append_file' ? 1 : 0)])] };
      case 'touching': return { l: [this.call('rt_touching', 'i32', [])] };
      case 'screen_w': case 'screen_h': case 'touch_x': case 'touch_y': return { l: [this.call('rt_' + f, 'f64', [])] };
    }
    if (f.startsWith('draw_')) { this.callv('rt_' + f, a); return { l: [] }; }
    throw new Error('builtin ' + f);
  }
  mutator(h) {
    const f = h.f, el = h.place.t.of, ln = I(this.line(h.pos)), st = this.layout(el).stride, y = this.layout(el);
    const args = h.args.map(a => { const v = this.ev(a), l = (this.heap(a.t) ? this.take(v) : v.l).map(e => this.tmp(e)); return { t: a.t, l, e: this.heap(a.t) ? this.hold(a.t, l) : null }; }), pl = this.path(h.place), p = this.loc('p'); this.set(p, this.load(pl).l[0]); const save = () => this.storeRaw(pl, [p]);
    args.forEach(a => { if (a.e) a.e.gone = true; });
    if (f === 'push') { this.pushTo(el, p, args[0].l); save(); return { l: [] }; }
    if (f === 'extend') { this.extend(el, p, args[0].l[0]); save(); return { l: [] }; }
    const n = this.tmp(LEN(p));
    if (f === 'pop') { const d = this.dest(h.t); this.zeros(h.t).forEach((z, i) => this.set(d[i], z)); this.iff(n, () => { const m = this.tmp(B('sub', 'i32', n, I(1))), l = this.loadAt(el, this.tmp(this.elem(p, m, el))); this.st('i32', p, 0, m); if (el.k === 'link') this.set(d[0], l[0]); else { this.set(d[0], I(1)); l.forEach((e, i) => this.set(d[i + 1], e)); } }); return { l: d, own: true }; }
    if (f === 'clear') { this.callv(this.listFn('drop', el), [p]); this.storeRaw(pl, [NULL]); return { l: [] }; }
    const chk = (i, lim) => this.emit({ s: 'chk', i, n: lim, line: ln.v });
    if (f === 'insert') { const i = args[0].l[0]; chk(i, this.tmp(B('add', 'i32', n, I(1)))); this.pushTo(el, p, args[1].l); const e = this.tmp(this.elem(p, i, el)); this.emit({ s: 'copy', d: { k: 'ea', t: 'p', p: e, i: I(1), st }, a: { k: 'ea', t: 'p', p: e, i: I(0), st }, n: B('mul', 'i64', B('sub', 'i64', this.ext(n), i), J(st)) }); this.storeAt(el, e, args[1].l); save(); return { l: [] }; }
    if (f === 'remove') { const i = args[0].l[0]; chk(i, n); const e = this.tmp(this.elem(p, i, el)), l = this.loadAt(el, e); this.emit({ s: 'copy', d: { k: 'ea', t: 'p', p: e, i: I(0), st }, a: { k: 'ea', t: 'p', p: e, i: I(1), st }, n: B('mul', 'i64', B('sub', 'i64', B('sub', 'i64', this.ext(n), i), J(1)), J(st)) }); this.st('i32', p, 0, B('sub', 'i32', n, I(1))); return { l, own: true }; }
    if (f === 'swap') { const [i, j] = [args[0].l[0], args[1].l[0]]; chk(i, n); chk(j, n); const a = this.tmp(this.elem(p, i, el)), b = this.tmp(this.elem(p, j, el)), x = this.loadAt(el, a), z = this.loadAt(el, b); this.storeAt(el, a, z); this.storeAt(el, b, x); return { l: [] }; }
    if (f === 'reverse') { const m = this.tmp(B('shr', 'i32', n, I(1))); this.forN(m, i => { const a = this.tmp(this.elem(p, i, el)), b = this.tmp(this.elem(p, this.tmp(B('sub', 'i32', B('sub', 'i32', n, I(1)), i)), el)), x = this.loadAt(el, a), z = this.loadAt(el, b); this.storeAt(el, a, z); this.storeAt(el, b, x); }, 'i32'); return { l: [] }; }
    if (f === 'sort') { this.callv('rt_sort', [p, I(SORTKIND(el))]); return { l: [] }; }
    throw new Error('mutator ' + f);
  }

  // ---- generated table code
  usesTable(T) { T.used = true; }
  hash(T, ls) { let h = J(s64(HS)); const lv = T.d.keys.flatMap(k => this.ty.leaves(k.t)); lv.forEach((l, i) => { const x = l.kind === 'text' ? this.call('rt_text_hash', 'i64', [ls[i]]) : l.mt === 'i64' ? ls[i] : l.mt === 'r' ? this.extu(ls[i]) : this.ext(ls[i]); const m = this.tmp(B('mul', 'i64', B('xor', 'i64', h, x), J(s64(HK)))); h = this.tmp(B('xor', 'i64', m, B('shru', 'i64', m, J(32)))); }); return this.tmp(U('wrap', 'i32', h)); }
  keyCols(T) { return T.d.keys.flatMap(k => T.f.get(k)); }
  keyEq(T, r, ls) { const lv = T.d.keys.flatMap(k => this.ty.leaves(k.t)); let e = null; this.keyCols(T).forEach((c, i) => { const x = this.tmp(CO(c, r)), q = lv[i].kind === 'text' ? this.call('rt_text_eq', 'i32', [x, ls[i]]) : cmp('eq', x, ls[i]); e = e ? this.tmp(B('and', 'i32', e, q)) : q; }); return this.tmp(e); }
  slotAt(T, i) { return { k: 'ea', t: 'p', p: T.h, i, st: 8 }; }    // offset -8 below undoes the list header
  entry(T, i) { return this.tmp(LD('i64', this.slotAt(T, i), 0)); }
  probe(T, h, hit, empty) { // walk the hash chain for h
    const i = this.loc('i32'), mask = this.tmp(B('sub', 'i32', T.hc, I(1))); this.set(i, B('and', 'i32', h, mask));
    this.loop(top => { const e = this.entry(T, i); this.iff(cmp('eq', e, J(-1)), () => empty(i)); if (hit) this.iff(cmp('eq', U('wrap', 'i32', B('shru', 'i64', e, J(32))), h), () => hit(this.tmp(U('i2r', 'r', e)))); this.set(i, B('and', 'i32', B('add', 'i32', i, I(1)), mask)); this.br(top); });
  }
  packed(h, r) { return B('or', 'i64', B('shl', 'i64', this.extu(U('w2r', 'r', h)), J(32)), this.extu(r)); }
  tableFns(T) {
    const d = T.d, N = T.name, lv = d.fields.filter(f => !f.back).flatMap(f => this.ty.leaves(f.t)), keyed = d.keys.length > 0, kl = d.keys.flatMap(k => this.ty.leaves(k.t));
    if (T.usedNew) {
      this.func(`tb$${N}$grow`, [], [], () => { const c = this.call('rt_next_cap', 'i32', [T.cap]); for (const x of T.stores) this.emit({ s: 'cgrow', c: x, cap: T.cap, n: c }); this.gset(T.cap, c); });
      this.func(`tb$${N}$new`, [...lv.map(l => l.mt), ...(keyed ? ['i32'] : [])], ['r'], ps => {
        const n = this.tmp(T.n), r = this.tmp(U('w2r', 'r', n)); this.iff(cmp('eq', n, T.cap), () => this.callv(`tb$${N}$grow`, []));
        let k = 0; for (const f of d.fields) if (!f.back) for (const c of T.f.get(f)) this.cst(c, r, ps[k++]);
        if (T.dead) this.cst(T.dead, r, I(0));
        for (const f of d.fields) if (f.back) { const b = T.f.get(f); this.cst(b.head, r, NIL); this.cst(b.tail, r, NIL); this.cst(b.cnt, r, I(0)); }
        this.gset(T.n, B('add', 'i32', n, I(1)));
        if (keyed) {
          this.iff(cmp('gt', B('mul', 'i64', this.ext(this.tmp(T.n)), J(2)), this.ext(T.hc)), () => this.callv(`tb$${N}$rehash`, [n]));
          const ks = this.keyCols(T).map(c => this.tmp(CO(c, r))), h = this.hash(T, ks); this.blk(ok => this.probe(T, h, q => this.iff(this.keyEq(T, q, ks), () => this.callv('rt_trap', [I(6), ps[ps.length - 1], J(0), J(0)])), i => { this.st('i64', this.slotAt(T, i), 0, this.packed(h, r)); this.br(ok); }));
        }
        for (const f of d.fields) if (f.chain) this.callv(this.chainFn(f), [r, CO(T.f.get(f)[0], r)]);
        this.ret([r]);
      });
    }
    if (keyed && (T.usedNew || this.usesCommit)) this.func(`tb$${N}$rehash`, ['i32'], [], ([n]) => { // rebuild the index over the first n rows
      this.iff(T.hc, () => this.callv('rt_free', [T.h, B('mul', 'i64', this.ext(T.hc), J(8))]));
      const c = this.loc('i32'); this.set(c, I(64)); this.blk(e => this.loop(t => { this.brif(cmp('gt', this.ext(c), B('mul', 'i64', this.ext(n), J(3))), e); this.set(c, B('shl', 'i32', c, I(1))); this.br(t); }));
      const sz = this.tmp(B('mul', 'i64', this.ext(c), J(8))); this.gset(T.h, this.call('rt_alloc', 'p', [sz])); this.gset(T.hc, c); this.emit({ s: 'fill', p: T.h, v: 255, n: sz });
      this.forN(n, r => { const h = this.hash(T, this.keyCols(T).map(x => this.tmp(CO(x, r)))); this.blk(ok => this.probe(T, h, null, i => { this.st('i64', this.slotAt(T, i), 0, this.packed(h, r)); this.br(ok); })); });
    });
    if (T.usedFind) this.func(`tb$${N}$find`, kl.map(l => l.mt), ['r'], ks => { this.iff(this.not(T.hc), () => this.ret([NIL])); const h = this.hash(T, ks); this.probe(T, h, q => this.iff(this.keyEq(T, q, ks), () => this.ret([q])), () => this.ret([NIL])); });
  }
  chainFn(f) { // append row r to the chain of target t
    const R = this.tmap.get(f.owner), T = this.tmap.get(f.chain.owner), a = T.f.get(f.chain), b = R.lk.get(f.chain); this.usesTable(T);
    return this.later(`tb$${R.name}$${f.name}$link`, ['r', 'r'], [], ([r, t]) => { this.cst(b.next, r, NIL); this.iff(cmp('eq', t, NIL), () => { this.cst(b.prev, r, NIL); this.ret(); }); const z = this.tmp(CO(a.tail, t)); this.cst(b.prev, r, z); this.iff(cmp('eq', z, NIL), () => this.cst(a.head, t, r), () => this.cst(b.next, z, r)); this.cst(a.tail, t, r); this.cst(a.cnt, t, B('add', 'i32', CO(a.cnt, t), I(1))); });
  }
  cutFn(f) { // take row r out of the chain of its old target o
    const R = this.tmap.get(f.owner), T = this.tmap.get(f.chain.owner), a = T.f.get(f.chain), b = R.lk.get(f.chain); this.usesTable(T);
    return this.later(`tb$${R.name}$${f.name}$cut`, ['r', 'r'], [], ([r, o]) => { const p = this.tmp(CO(b.prev, r)), n = this.tmp(CO(b.next, r)); this.iff(cmp('eq', p, NIL), () => this.cst(a.head, o, n), () => this.cst(b.next, p, n)); this.iff(cmp('eq', n, NIL), () => this.cst(a.tail, o, p), () => this.cst(b.prev, n, p)); this.cst(a.cnt, o, B('sub', 'i32', CO(a.cnt, o), I(1))); });
  }
  relink(f) { // change a link that has back-links
    const R = this.tmap.get(f.owner), c = R.f.get(f)[0], link = this.chainFn(f), cut = this.cutFn(f);
    return this.later(`tb$${R.name}$${f.name}$set`, ['r', 'r'], [], ([r, t]) => { const o = this.tmp(CO(c, r)); this.iff(cmp('eq', o, t), () => this.ret()); this.iff(cmp('ne', o, NIL), () => this.callv(cut, [r, o])); this.cst(c, r, t); this.callv(link, [r, t]); });
  }

  // ---- commit: everything deleted disappears at once, and every link in the program is repaired
  dies(t) { return this.ck.dies(t); }
  doomed(t, ls) { // does this value name a deleted row (outside any optional or list)?
    if (t.k === 'link') { if (!this.mortal.has(t.table)) return null; const T = this.tmap.get(t.table), r = this.loc('i32'); this.set(r, I(0)); this.iff(cmp('ne', ls[0], NIL), () => this.set(r, CO(T.dead, ls[0]))); return r; }
    if (t.k === 'struct') { let r = null; t.d.fields.forEach((f, i) => { if (!this.dies(f.t)) return; const x = this.doomed(f.t, ls.slice(t.off[i], t.off[i] + this.ty.leaves(f.t).length)); if (x) r = r ? this.tmp(B('or', 'i32', r, x)) : x; }); return r; }
    if (t.k === 'enum') { const r = this.loc('i32'); this.set(r, I(0)); t.d.variants.forEach((v, vi) => { if (!v.fields.some(f => this.dies(f.t))) return; this.iff(cmp('eq', ls[0], I(vi)), () => v.fields.forEach((f, fi) => { if (!this.dies(f.t)) return; const x = this.doomed(f.t, t.slots[vi][fi].map(k => ls[k])); if (x) this.set(r, B('or', 'i32', r, x)); })); }); return r; }
    return null;
  }
  genCommit() {
    if (!this.mortal.size) return;
    const M = this.tables.filter(t => t.mortal && t.used), all = this.tables.filter(t => t.used), dead = G('i32', 'vg_dead'), fields = T => T.d.fields.filter(f => !f.back);
    this.func('vg_commit', [], [], () => {
      this.iff(this.not(dead), () => this.ret());
      // 1. a row that needs a deleted row goes too, until nothing changes
      const casc = M.map(T => [T, fields(T).filter(f => this.dies(f.t))]).filter(x => x[1].length);
      if (casc.length) { const ch = this.loc('i32'); this.loop(top => { this.set(ch, I(0)); for (const [T, fs] of casc) this.forN(this.tmp(T.n), r => { this.iff(this.not(this.tmp(CO(T.dead, r))), () => { let bad = null; for (const f of fs) { const x = this.doomed(f.t, T.f.get(f).map(c => this.tmp(CO(c, r)))); if (x) bad = bad ? this.tmp(B('or', 'i32', bad, x)) : x; } this.iff(bad, () => { this.cst(T.dead, r, I(1)); this.gset(T.nd, B('add', 'i32', T.nd, I(1))); this.set(ch, I(1)); }); }); }); this.brif(ch, top); }); }
      // 2. list the holes and work out the new row numbers
      const holes = (T, f) => this.forN(this.tmp(T.nd), k => f(this.tmp({ k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: T.ho, i: k, st: 4 }, off: 0 })), 'i32');
      for (const T of M) this.iff(T.nd, () => { this.gset(T.ho, this.call('rt_holes', 'p', [{ k: 'cptr', t: 'p', c: T.dead }, T.n, T.nd])); this.gset(T.rm, this.call('rt_renumber', 'p', [T.ho, T.nd, T.n])); });
      // 3. take deleted rows out of back-link chains, leaving the order of the others alone
      for (const T of all) for (const f of T.d.fields) if (f.back) {
        const R = this.tmap.get(f.link.owner), a = T.f.get(f), b = R.lk.get(f), c = R.f.get(f.link)[0]; if (!R.used) continue;
        if (R.mortal) { const cut = this.cutFn(f.link); this.iff(R.nd, () => holes(R, r => { const t = this.tmp(CO(c, r)); this.iff(cmp('ne', t, NIL), () => { if (T.mortal) this.iff(this.not(this.tmp(CO(T.dead, t))), () => this.callv(cut, [r, t])); else this.callv(cut, [r, t]); }); })); }
        if (T.mortal) this.iff(T.nd, () => holes(T, t => { const r = this.loc('r'); this.set(r, CO(a.head, t)); this.blk(e => this.loop(top => { this.brif(cmp('eq', r, NIL), e); const n = this.tmp(CO(b.next, r)); this.cst(b.next, r, NIL); this.cst(b.prev, r, NIL); this.set(r, n); this.br(top); })); }));
      }
      // 4. repair links stored in columns
      for (const T of all) for (const f of T.d.fields) if (f.back) { const R = this.tmap.get(f.link.owner); if (!R.mortal || !R.used) continue; const a = T.f.get(f), b = R.lk.get(f); this.iff(cmp('ne', R.rm, NULL), () => { const m = this.tmp(R.rm); for (const [c, W] of [[a.head, T], [a.tail, T], [b.next, R], [b.prev, R]]) this.forN(this.tmp(W.n), r => { const x = this.tmp(CO(c, r)); this.iff(cmp('ne', x, NIL), () => this.cst(c, r, { k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: m, i: x, st: 4 }, off: 0 })); }, 'r', { indep: true }); }); }
      for (const R of all) for (const f of fields(R)) {
        const cs = R.f.get(f), t = f.t, simple = t.k === 'link' || (t.k === 'opt' && t.of.k === 'link'); if (!(this.moves(t) || (t.k === 'list' && this.movesList(t.of)))) continue;
        if (simple) { const T = this.tmap.get((t.k === 'link' ? t : t.of).table); if (!T.used) continue; this.iff(cmp('ne', T.rm, NULL), () => { const m = this.tmp(T.rm); this.forN(this.tmp(R.n), r => { const x = this.tmp(CO(cs[0], r)), go = () => this.cst(cs[0], r, { k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: m, i: x, st: 4 }, off: 0 }); if (t.k === 'link') go(); else this.iff(cmp('ne', x, NIL), go); }, 'r', { indep: true }); }); }
        else this.forN(this.tmp(R.n), r => { const ls = cs.map(c => { const l = this.loc(c.mt); this.set(l, CO(c, r)); return l; }); this.repair(t, ls); cs.forEach((c, i) => this.cst(c, r, ls[i])); });
      }
      // 5. repair links held in local variables of running functions
      if (this.rootKinds.size) this.forN(this.call('rt_root_count', 'i32', []), i => { const k = this.call('rt_root_kind', 'i32', [i]), v = this.call('rt_root_get', 'i64', [i]); for (const { id, l } of this.rootKinds.values()) this.iff(cmp('eq', k, I(id)), () => { if (l.kind === 'link') this.callv('rt_root_set', [i, this.extu(this.remap(this.tmap.get(l.table), U('i2r', 'r', v)))]); else this.callv(this.listFn('patch', l.elem), [U('i2p', 'p', v)]); }); }, 'i32');
      // 6. close the gaps, keeping the order of the survivors
      for (const T of M) this.iff(T.nd, () => {
        const n = this.tmp(T.n), heapy = T.cols.filter(c => c.kind === 'text' || c.kind === 'list');
        if (heapy.length) holes(T, r => { for (const c of heapy) this.dropLeaf(c.leaf, this.tmp(CO(c, r))); }); holes(T, r => this.cst(T.dead, r, I(0)));
        for (const S of T.stores) if (S.cols[0] !== T.dead) this.callv('rt_compact', [{ k: 'cptr', t: 'p', c: S.cols[0] }, I(S.size), T.ho, T.nd, n]);
        this.gset(T.n, B('sub', 'i32', n, T.nd));
      });
      // 7. rebuild key indexes that involve a table that changed
      for (const T of all) if (T.d.keys.length) { const deps = new Set(T.mortal ? [T] : []); T.d.keys.forEach(k => this.ty.leaves(k.t).forEach(l => { if (l.kind === 'link' && this.mortal.has(l.table)) deps.add(this.tmap.get(l.table)); })); const ds = [...deps].filter(x => x.used); if (ds.length) this.iff(ds.map(x => cmp('ne', x.nd, I(0))).reduce((x, y) => B('or', 'i32', x, y)), () => this.callv(`tb$${T.name}$rehash`, [T.n])); }
      for (const T of M) this.iff(T.nd, () => { this.callv('rt_free', [T.ho, B('mul', 'i64', this.ext(T.nd), J(4))]); this.callv('rt_free', [T.rm, B('mul', 'i64', this.ext(B('add', 'i32', T.n, T.nd)), J(4))]); this.gset(T.rm, NULL); this.gset(T.nd, I(0)); });
      this.gset(dead, I(0));
    });
  }
  genFini() { this.func('vg_fini', [], [], () => { for (const T of this.tables) if (T.used) { for (const c of T.cols) if (!c.hid && (c.kind === 'text' || c.kind === 'list')) this.forN(this.tmp(T.n), r => this.dropLeaf(c.leaf, this.tmp(CO(c, r)))); if (T.h) this.iff(T.hc, () => this.callv('rt_free', [T.h, B('mul', 'i64', this.ext(T.hc), J(8))])); } }); }
}
export function lower(ck, src, opt) { const l = new Lower(ck, src, opt), p = l.run(); p.imports = l.imports; return p; }
