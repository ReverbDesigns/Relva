// Relva: typed tree -> LIR, a small structured machine language shared by both back ends.
// Values are tuples of scalars held in locals. Heap blocks (text, lists) have exactly one owner per count,
// tables are plain columns, and links are row numbers that `relva_commit` keeps valid.
import { lineCol, fileAt } from './syntax.js';
import { LINKS } from './check.js';
import { planLayout } from './layout.js';
import { followLinks } from './follow.js';
import { INT, I32, BYTE, FLOAT, F32, BOOL, TEXT, UNIT, NEVER, isInt, isFloat, isNum } from './types.js';

const C = (t, v) => ({ k: 'c', t, v }),
  I = v => C('i32', v),
  J = v => C('i64', BigInt(v)),
  NIL = C('r', -1),
  NULL = C('p', 0);
const L = (t, id) => ({ k: 'l', t, id });
const B = (op, t, a, b) => ({ k: 'b', op, t, a, b });
const cmp = (op, a, b) => B(op, 'i32', a, b);
const U = (op, t, a) => ({ k: 'u', op, t, a });
const LD = (w, p, off = 0) => ({ k: 'ld', t: w === 'u8' ? 'i32' : w, w, p, off });
const G = (t, id) => ({ k: 'g', t, id });
const LEN = p => ({ k: 'len', t: 'i32', p });
const EA = (p, i, st) => ({ k: 'ea', t: 'p', p, i, st }); // p + 8 + i*st
const CO = (c, i) => ({ k: 'col', t: c.mt, c, i });
const SORTKIND = t =>
  t === INT ? 0 : t === FLOAT ? 1 : t === I32 ? 2 : t === F32 ? 3 : t === BYTE || t === BOOL ? 4 : 5;
const HK = 0xd6e8feb86659fd93n,
  HS = 0x9e3779b97f4a7c15n,
  s64 = v => BigInt.asIntN(64, v);

// What becomes of the fixed number v of type a as a b, as `eCast` does it while the program runs. The answer is null if
// that isn't clear from here: a large int is rounded only once on its way to an f32
function cast(v, a, b) {
  if (isFloat(b)) {
    const x = Number(v);
    if (b === FLOAT) return [C('f64', x)];
    return Math.abs(x) <= 2 ** 53 || isFloat(a) ? [C('f32', Math.fround(x))] : null;
  }
  let n = v;
  if (isFloat(a)) {
    const [lo, hi] =
      b === INT ? [-(2n ** 63n), 2n ** 63n - 1n] : b === BYTE ? [0n, 255n] : [-(2n ** 31n), 2n ** 31n - 1n];
    n = v !== v ? 0n : v >= Number(hi) ? hi : v <= Number(lo) ? lo : BigInt(Math.trunc(v));
  } else n = BigInt(v);
  return b === INT ? [C('i64', n)] : [C('i32', Number(b === BYTE ? n & 255n : BigInt.asIntN(32, n)))];
}

export class Lower {
  constructor(ck, files, opt) {
    this.ck = ck;
    this.ty = ck.ty;
    this.files = files;
    this.ptr = opt.ptr;
    this.checked = !!opt.checked;
    this.leaks = !!opt.leaks;
    this.sweeps = opt.sweeps ?? 16;
    this.tidy = opt.tidy ?? 1024;
    this.long = opt.long ?? 64;
    this.links = opt.links ?? true; // may a question over a table use a back list?
    this.few = opt.few ?? 6; // see markedRows
    this.undos = [];
    this.cascades = new Set();
    this.funcs = new Map();
    this.todo = [];
    this.texts = new Map();
    this.stills = new Map(); // the lists that are known when compiling
    this.globals = new Map();
    this.cols = [];
    this.listIds = new Map();
    this.rootKinds = new Map();
    this.lb = 0;
    this.vmap = new Map();
    this.origin = new Map(); // the first step of a statement -> where the statement is. For `relva steps`
  }
  run() {
    const ck = this.ck;
    this.mortal = ck.mortal;
    if (this.links) followLinks(ck, this);
    this.plan = planLayout(ck, [ck.main, ck.frame, ...ck.exports].filter(Boolean));
    this.stores = [];
    this.tables = ck.tables.map(t => this.table(t));
    this.tmap = new Map(this.tables.map(t => [t.d, t]));
    if (this.mortal.size) this.global('relva_dead', 'i32');
    this.main = this.need(ck.main);
    this.frame = ck.frame ? this.need(ck.frame) : null;
    const js = ck.exports.length ? this.border(ck.exports) : null;
    while (this.todo.length) this.todo.shift()();
    for (const t of this.tables) if (t.usedNew || t.used) this.tableFns(t);
    while (this.todo.length) this.todo.shift()();
    if (this.usesCommit) this.genCommit();
    if (this.usesHide) this.genHide();
    for (const u of this.cascades) this.genCascade(u);
    if (this.tally) this.genDoomed(this.tally);
    while (this.todo.length) this.todo.shift()();
    if (this.leaks) {
      this.genFini();
      while (this.todo.length) this.todo.shift()();
    }
    return {
      funcs: [...this.funcs.values()],
      globals: [...this.globals.values()],
      cols: this.cols,
      stores: this.stores,
      splits: !!this.splits,
      texts: [...this.texts.keys()],
      lists: [...this.stills.values()],
      main: this.main,
      frame: this.frame,
      tables: this.tables,
      plan: this.plan,
      origin: this.origin,
      js,
    };
  }
  // the top byte says which file
  line(pos) {
    if (pos === undefined) return 0;
    const i = fileAt(this.files, pos),
      f = this.files[i];
    return (i << 24) | lineCol(f.text, pos - f.base).line;
  }
  global(id, t, init = 0) {
    if (!this.globals.has(id)) this.globals.set(id, { id, t, init });
    return G(t, id);
  }

  // ---- table layout: one column per scalar leaf, plus hidden bookkeeping columns
  table(d) {
    const T = {
      d,
      name: d.sym,
      n: this.global('n$' + d.sym, 'i32'),
      cap: this.global('cap$' + d.sym, 'i32'),
      cols: [],
      f: new Map(),
      pos: new Map(),
      mortal: this.mortal.has(d),
    };
    const col = (name, leaf, extra) => {
      const c = {
        id: this.cols.length,
        name: `${d.sym}$${name}`,
        table: T,
        mt: leaf.mt,
        w: leaf.w,
        kind: leaf.kind,
        leaf,
        ...extra,
      };
      this.cols.push(c);
      T.cols.push(c);
      return c;
    };
    for (const f of d.fields)
      if (!f.back)
        T.f.set(
          f,
          this.ty.leaves(f.t).map(l => col(f.name + (l.path ? '$' + l.path : ''), l, { f })),
        );
    for (const f of d.fields)
      if (f.back)
        T.f.set(f, {
          list: col('$' + f.name, { mt: 'i64', w: 'i64', kind: 'back' }, { hid: 1 }),
          pool: this.pool(`${d.sym}$$${f.name}`),
        });
    for (const f of d.fields)
      if (f.chain) T.pos.set(f, col('$' + f.name + '$pos', { mt: 'i32', w: 'i32', kind: 'back' }, { hid: 1 }));
    if (T.mortal) {
      T.dead = col('$dead', { mt: 'i32', w: 'u8', kind: 'num' }, { hid: 1 });
      T.nd = this.global('nd$' + d.sym, 'i32');
      T.rm = this.global('rm$' + d.sym, 'p');
      T.ho = this.global('ho$' + d.sym, 'p');
      if (this.ck.hides) T.hid = this.global('hid$' + d.sym, 'i32');
    }
    // decide where the columns live
    const at = new Map(),
      sz = c => ({ u8: 1, i64: 8, f64: 8, p: this.ptr })[c.w] || 4;
    for (const f of d.fields) {
      const e = T.f.get(f);
      if (f.back) at.set(f.id + ':list', e.list);
      else e.forEach((c, i) => at.set(f.id + ':' + i, c));
    }
    const store = cs => {
      const S = { id: this.stores.length, table: T, cols: [...cs].sort((a, b) => sz(b) - sz(a) || a.id - b.id) };
      let o = 0;
      for (const c of S.cols) {
        c.store = S;
        c.off = o;
        o += sz(c);
      }
      const al = sz(S.cols[0]);
      S.size = Math.ceil(o / al) * al;
      S.name = cs.length === 1 ? cs[0].name : `${T.name}$group${S.id}`;
      this.stores.push(S);
      T.stores.push(S);
    };
    T.stores = [];
    for (const g of this.plan.get(d).groups) {
      let cs = g.map(k => at.get(k)).filter(Boolean);
      while (cs.length) {
        const part = [];
        let o = 0;
        while (cs.length && o + sz(cs[0]) <= 64) {
          o += sz(cs[0]);
          part.push(cs.shift());
        }
        store(part);
      }
    }
    for (const c of T.cols) if (!c.store) store([c]);
    if (d.keys.length) {
      T.h = this.global('h$' + d.sym, 'p');
      T.hc = this.global('hc$' + d.sym, 'i32');
      const t = this.ty.leaves(d.keys[0].t)[0]?.mt; // a struct without fields has none
      if (d.keys.length === 1 && ['i32', 'i64'].includes(t) && isInt(d.keys[0].t))
        T.guess = this.global('gs$' + d.sym, t);
    } // `guess`: a key minus this is probably its row
    return T;
  }

  // ---- back lists. The rows of each list lie side by side, in the order in which they were linked, as row numbers in a pool that all lists of one field share.
  // A row says where its list begins and how many places of it are used, both in one number: (place << 32) + used. In
  // the pool, the place before the first item says how many the list has room for, as a negative number. Place 0 means:
  // no room yet.
  // A list that needs more room moves to the end of the pool, and leaves a gap behind. `tidy` closes the gaps when they
  // add up.
  // A short list has no holes: when it loses an item, the ones behind it move up. A list with room for `long` items or
  // more is a long one, and bit 31 of its number says so. It keeps a hole (NIL) where an item was, and each of its rows
  // knows its own place in the list, so taking one out costs the same however long the list is. Two more places before
  // its room say where its first item is, and how many holes it has.
  // When half of it is holes, they are closed. (Inside an `attempt`, at three quarters: there, each row that gets
  // another place has to be saved.)
  // An `attempt` saves the number, and the holes made in long lists. The rest of the pool needs no saving, because
  // nothing that was there before is changed: a new item goes behind the last one, where nobody looks after a `reject`,
  // and a short list that loses an item moves first, unless it has moved already.
  // It needn't move to lose its first item: it begins one place later then. The place before it still belongs to the
  // item that left, if the list is older than the attempt. So that place has a row number and not a negative one, and
  // that means: no room.
  pool(name) {
    const P = {
      d: { sym: name, fields: [], keys: [] },
      name,
      pool: true,
      n: this.global('n$' + name, 'i32'),
      cap: this.global('cap$' + name, 'i32'),
      lim: this.global('lim$' + name, 'i64'),
      cols: [],
      f: new Map(),
      stores: [],
    };
    const c = { id: this.cols.length, name: name + '$$row', table: P, mt: 'r', w: 'r', kind: 'back', hid: 1, off: 0 },
      S = { id: this.stores.length, table: P, cols: [c], size: 4, name: c.name };
    c.store = S;
    P.row = c;
    this.cols.push(c);
    P.cols.push(c);
    this.stores.push(S);
    P.stores.push(S);
    return P;
  }
  place(x) {
    return this.tmp(U('wrap', 'i32', B('shru', 'i64', x, J(32))));
  }
  used(x) {
    return this.tmp(B('and', 'i32', U('wrap', 'i32', x), I(0x7fffffff)));
  }
  isLong(x) {
    return cmp('lt', U('wrap', 'i32', x), I(0));
  }
  listAt(at, n, long) {
    return B(
      'or',
      'i64',
      B('shl', 'i64', this.ext(at), J(32)),
      this.extu(long ? B('or', 'i32', n, { k: 'sel', t: 'i32', c: long, a: I(-(2 ** 31)), b: I(0) }) : n),
    );
  }
  // the two numbers before a long list. In the pool they are negative, so that no row number is: see `rt_shift`
  noted(e) {
    return B('xor', 'i32', e, I(-1));
  }
  holesAt(P, at) {
    return this.tmp(this.noted(LD('i32', this.items(P, B('sub', 'i32', at, I(1))), 0)));
  }
  firstAt(P, at) {
    return this.tmp(this.noted(LD('i32', this.items(P, B('sub', 'i32', at, I(2))), 0)));
  }
  // how many rows are in the list
  size(P, x) {
    const n = this.loc('i32');
    this.set(n, this.used(x));
    this.iff(this.isLong(x), () => this.set(n, B('sub', 'i32', n, this.holesAt(P, this.place(x)))));
    return n;
  }
  eachIn(P, x, f, used = this.used(x)) {
    // goes through a list that nothing changes meanwhile
    this.iff(used, () => {
      const at = this.place(x),
        i0 = this.loc('i32');
      this.set(i0, I(0));
      this.iff(this.isLong(x), () => this.set(i0, this.firstAt(P, at)));
      const p = this.items(P, B('add', 'i32', at, i0));
      this.forN(
        this.tmp(B('sub', 'i32', used, i0)),
        i => {
          const r = this.tmp(this.item(p, i));
          this.iff(cmp('ne', r, NIL), () => f(r));
        },
        'i32',
      );
    });
  }
  copied(P, x, f) {
    // goes through a list whose rows may get another place meanwhile, or leave it. So it notes them all first
    const n = this.used(x);
    this.iff(n, () => {
      const size = this.tmp(B('mul', 'i64', this.ext(n), J(4))),
        p = this.call('rt_alloc', 'p', [size]),
        at = i => ({ k: 'ea', t: 'p', p, i, st: 4 }),
        k = this.loc('i32');
      this.set(k, I(0));
      this.eachIn(P, x, r => {
        this.st('r', at(k), 0, r);
        this.set(k, B('add', 'i32', k, I(1)));
      });
      this.push();
      this.frames.at(-1).push({ fn: 'rt_free', l: [p, size] });
      this.forN(this.tmp({ ...k }), i => f(this.tmp({ k: 'ld', t: 'r', w: 'r', p: at(i), off: 0 })), 'i32');
      this.pop();
    });
  }
  pack(p, n, q, moved) {
    // copies the rows from p to q, or to where they are, without the holes. `moved` hears of each row: its old place,
    // and its new one
    const k = this.loc('i32');
    this.set(k, I(0));
    this.forN(
      n,
      i => {
        const r = this.tmp(this.item(p, i));
        this.iff(cmp('ne', r, NIL), () => {
          this.setItem(q, k, r);
          moved(r, i, k);
          this.set(k, B('add', 'i32', k, I(1)));
        });
      },
      'i32',
    );
    return k;
  }
  // where a list begins in memory. Its items follow after 4 bytes
  items(P, at) {
    return this.tmp({ k: 'ea', t: 'p', p: { k: 'cptr', t: 'p', c: P.row }, i: at, st: 4 });
  }
  item(p, i) {
    return LD('r', { k: 'ea', t: 'p', p, i, st: 4 }, 4);
  }
  setItem(p, i, e) {
    this.st('r', { k: 'ea', t: 'p', p, i, st: 4 }, 4, e);
  }
  // the room of a list as the pool has it. If it's a row number, there is just room for the n items that are there
  roomIn(p, n) {
    const m = this.minusRoom(p);
    return this.tmp({ k: 'sel', t: 'i32', c: cmp('lt', m, I(0)), a: B('sub', 'i32', I(0), m), b: n });
  }
  minusRoom(p) {
    return this.tmp(LD('i32', p, 0));
  }
  setRoom(p, room) {
    this.st('i32', p, 0, this.tmp(B('sub', 'i32', I(0), room)));
  }
  roomFor(n) {
    return this.tmp({
      k: 'sel',
      t: 'i32',
      c: cmp('lt', n, I(2)),
      a: I(3),
      b: B('add', 'i32', B('add', 'i32', n, n), I(1)),
    });
  }

  // ---- building blocks
  func(name, params, rets, f, extra) {
    if (this.funcs.has(name)) return name;
    const save = [
      this.fn,
      this.out,
      this.frames,
      this.loops,
      this.dead,
      this.hazard,
      this.smut,
      this.inst,
      this.parDel,
      this.vmap,
      this.trail,
      this.keep,
      this.sifting,
    ];
    const fn = { name, locals: [], params: [], rets, body: [], ...extra };
    this.funcs.set(name, fn);
    this.fn = fn;
    this.out = fn.body;
    this.frames = [];
    this.loops = [];
    this.dead = false;
    this.hazard = null;
    this.smut = null;
    this.parDel = null;
    this.vmap = new Map();
    this.trail = false;
    this.keep = null;
    this.sifting = false;
    const ps = params.map(t => {
      const l = this.loc(t);
      fn.params.push(l.id);
      return l;
    });
    f(ps);
    fn.vars = this.vmap;
    [
      this.fn,
      this.out,
      this.frames,
      this.loops,
      this.dead,
      this.hazard,
      this.smut,
      this.inst,
      this.parDel,
      this.vmap,
      this.trail,
      this.keep,
      this.sifting,
    ] = save;
    return name;
  }
  later(name, params, rets, f) {
    if (!this.funcs.has(name) && !this[`q_${name}`]) {
      this[`q_${name}`] = 1;
      this.todo.push(() => this.func(name, params, rets, f));
    }
    return name;
  }
  loc(t) {
    this.fn.locals.push(t);
    return L(t, this.fn.locals.length - 1);
  }
  emit(s) {
    if (!this.dead) this.out.push(s);
  }
  set(l, e) {
    this.emit({ s: 'set', id: l.id, e });
  }
  tmp(e) {
    if (e.k === 'c' || e.k === 'sd' || e.k === 'sl') return e;
    const l = this.loc(e.t);
    this.set(l, e);
    return l;
  }
  atom(e) {
    return e.k === 'l' ? e : this.tmp(e);
  }
  gset(g, e) {
    this.emit({ s: 'gset', id: g.id, t: g.t, e });
  }
  st(w, p, off, e) {
    this.emit({ s: 'st', w, p, off, e });
  }
  cst(c, i, e) {
    this.emit({ s: 'cst', c, i, e });
  }
  callv(f, args) {
    this.emit({ s: 'call', f, args, rets: [] });
  }
  call(f, t, args) {
    const l = this.loc(t);
    this.emit({ s: 'call', f, args, rets: [l.id] });
    return l;
  }
  into(f) {
    const o = this.out,
      d = this.dead;
    this.out = [];
    this.dead = false;
    f();
    const r = this.out,
      dd = this.dead;
    this.out = o;
    this.dead = d;
    return { r, dead: dd };
  }
  iff(c, a, b) {
    const x = this.into(a),
      y = b ? this.into(b) : { r: [], dead: false };
    this.emit({ s: 'if', c, a: x.r, b: y.r });
    if (x.dead && y.dead) this.dead = true;
  }
  blk(f) {
    const lb = ++this.lb,
      x = this.into(() => f(lb));
    this.emit({ s: 'blk', lb, body: x.r });
  }
  loop(f) {
    const lb = ++this.lb,
      x = this.into(() => f(lb));
    this.emit({ s: 'loop', lb, body: x.r });
  }
  br(lb) {
    this.emit({ s: 'br', lb });
    this.dead = true;
  }
  brif(c, lb) {
    this.emit({ s: 'brif', c, lb });
  }
  forN(hi, f, t = 'r', extra = {}) {
    const v = this.loc(t),
      x = this.into(() => f(v));
    this.emit({ s: 'for', id: v.id, t, lo: C(t, t === 'i64' ? 0n : 0), hi, body: x.r, ...extra });
  }
  ret(es = []) {
    this.emit({ s: 'ret', es });
    this.dead = true;
  }
  not(e) {
    return U('eqz', 'i32', e);
  }
  // i32 -> i64
  ext(e) {
    return U('ext', 'i64', e);
  }
  extu(e) {
    return U('extu', 'i64', e);
  }
  text(s) {
    if (!s) return NULL;
    if (!this.texts.has(s)) this.texts.set(s, this.texts.size);
    return { k: 'sd', t: 'p', id: this.texts.get(s) };
  }
  zero(l) {
    return l.kind === 'link' || l.kind === 'chain' ? NIL : l.mt === 'i64' ? J(0) : C(l.mt, 0);
  }
  zeros(t) {
    return this.ty.leaves(t).map(l => this.zero(l));
  }

  // ---- ownership of heap blocks
  heapIdx(t) {
    return (t.hi ??= this.ty
      .leaves(t)
      .map((l, i) => (l.kind === 'text' || l.kind === 'list' ? i : -1))
      .filter(i => i >= 0));
  }
  heap(t) {
    return this.heapIdx(t).length > 0;
  }
  dropLeaf(l, e) {
    if (l.kind === 'text') this.callv('rt_text_dec', [e]);
    else this.callv(this.listFn('drop', l.elem), [e]);
  }
  copyLeaf(l, e) {
    if (l.kind === 'text') return this.call('rt_text_keep', 'p', [e]);
    return this.call(this.listFn('copy', l.elem), 'p', [e]);
  }
  drop(t, ls) {
    const lv = this.ty.leaves(t);
    for (const i of this.heapIdx(t)) this.dropLeaf(lv[i], ls[i]);
  }
  copy(t, ls) {
    const lv = this.ty.leaves(t),
      r = [...ls];
    for (const i of this.heapIdx(t)) r[i] = this.copyLeaf(lv[i], ls[i]);
    return r;
  }
  // a value to keep: moves owned temporaries, copies everything else
  take(v) {
    if (v.own || !this.heap(v.t)) return v.l;
    if (v.move && !this.smut?.has(v.move)) {
      const r = v.l.map(e => this.tmp(e)),
        m = this.vmap.get(v.move);
      for (const i of this.heapIdx(v.t)) this.set(m.l[i], NULL);
      return r;
    }
    return this.copy(v.t, v.l);
  }
  // a value only looked at during this statement: owned temporaries are released when the statement ends
  use(v) {
    if (v.own && !v.fixed && this.heap(v.t)) this.hold(v.t, v.l);
    return v.l;
  }
  hold(t, l, fr = this.frames[this.frames.length - 1]) {
    const e = { t, l, gone: false };
    fr.push(e);
    return e;
  }
  push() {
    this.frames.push([]);
  }
  release(fr) {
    for (const e of fr)
      if (!e.gone) {
        if (e.fn) this.callv(e.fn, e.l);
        else this.drop(e.t, e.l);
      }
  }
  pop() {
    const f = this.frames[this.frames.length - 1];
    if (!this.dead) this.release(f);
    this.frames.pop();
  }
  exitTo(lb, depth) {
    for (let i = this.frames.length - 1; i >= depth; i--) this.release(this.frames[i]);
    this.br(lb);
  }
  scoped(f) {
    this.push();
    f();
    this.pop();
  }

  layout(t) {
    if (t.lay && t.lay.ptr === this.ptr) return t.lay;
    const lv = this.ty.leaves(t),
      sz = l => (l.w === 'p' ? this.ptr : l.w === 'u8' ? 1 : l.w === 'i64' || l.w === 'f64' ? 8 : 4);
    const ord = lv.map((_, i) => i).sort((a, b) => sz(lv[b]) - sz(lv[a]) || a - b),
      off = [];
    let o = 0;
    for (const i of ord) {
      off[i] = o;
      o += sz(lv[i]);
    }
    const al = Math.max(1, ...lv.map(sz));
    return (t.lay = { ptr: this.ptr, off, stride: Math.max(1, Math.ceil(o / al) * al), lv });
  }
  loadAt(t, p) {
    const y = this.layout(t);
    return y.lv.map((l, i) => this.tmp(LD(l.w, p, 8 + y.off[i])));
  }
  storeAt(t, p, ls) {
    const y = this.layout(t);
    y.lv.forEach((l, i) => this.st(l.w, p, 8 + y.off[i], ls[i]));
  }
  elem(p, i, t) {
    return { k: 'ea', t: 'p', p, i, st: this.layout(t).stride };
  }

  // helper functions generated once per element type
  listFn(kind, el) {
    if (!this.listIds.has(el.key)) this.listIds.set(el.key, this.listIds.size);
    const name = `list_${kind}_${this.listIds.get(el.key)}`,
      y = this.layout(el),
      st = J(y.stride),
      hs = this.heapIdx(el),
      lv = y.lv;
    if (kind === 'copy')
      return this.later(name, ['p'], ['p'], ([p]) => {
        const n = this.tmp(LEN(p));
        this.iff(this.not(n), () => this.ret([NULL]));
        const q = this.call('rt_list_new', 'p', [st, this.ext(n), I(0)]);
        this.emit({ s: 'copy', d: EA(q, I(0), 1), a: EA(p, I(0), 1), n: B('mul', 'i64', this.ext(n), st) });
        if (hs.length)
          this.forN(
            n,
            i => {
              const e = this.tmp(this.elem(q, i, el));
              for (const h of hs) {
                const o = 8 + y.off[h],
                  x = this.tmp(LD('p', e, o)),
                  z = this.copyLeaf(lv[h], x);
                if (z !== x) this.st('p', e, o, z);
              }
            },
            'i32',
          );
        this.ret([q]);
      });
    if (kind === 'drop')
      return this.later(name, ['p'], [], ([p]) => {
        this.iff(cmp('eq', p, NULL), () => this.ret());
        if (hs.length) {
          const n = this.tmp(LEN(p));
          this.forN(
            n,
            i => {
              const e = this.tmp(this.elem(p, i, el));
              for (const h of hs) this.dropLeaf(lv[h], this.tmp(LD('p', e, 8 + y.off[h])));
            },
            'i32',
          );
        }
        this.callv('rt_list_free', [p, st]);
      });
    if (kind === 'eq')
      return this.later(name, ['p', 'p'], ['i32'], ([a, b]) => {
        const n = this.tmp(LEN(a));
        this.iff(cmp('ne', n, LEN(b)), () => this.ret([I(0)]));
        this.forN(
          n,
          i => {
            const x = this.loadAt(el, this.tmp(this.elem(a, i, el))),
              z = this.loadAt(el, this.tmp(this.elem(b, i, el)));
            this.iff(this.not(this.eq(el, x, z)), () => this.ret([I(0)]));
          },
          'i32',
        );
        this.ret([I(1)]);
      });
    if (kind === 'show')
      return this.later(name, ['p'], [], ([p]) => {
        const n = this.tmp(LEN(p));
        this.lit('[');
        this.forN(
          n,
          i => {
            this.iff(cmp('ne', i, I(0)), () => this.lit(', '));
            this.show(el, this.loadAt(el, this.tmp(this.elem(p, i, el))), true);
          },
          'i32',
        );
        this.lit(']');
      });
    if (kind === 'loses')
      return this.later(name, ['p'], ['i32'], ([p]) => {
        // would `patch` drop or change an item?
        this.forN(
          this.tmp(LEN(p)),
          i => {
            const ls = this.loadAt(el, this.tmp(this.elem(p, i, el))).map(x => this.tmp(x));
            for (const bad of [this.doomed(el, ls), this.loses(el, ls)]) if (bad) this.iff(bad, () => this.ret([I(1)]));
          },
          'i32',
        );
        this.ret([I(0)]);
      });
    if (kind === 'patch' || kind === 'sift')
      return this.later(name, ['p'], [], ([p]) => {
        // drop items whose row is gone, renumber the rest. In a trial (`sift`) nothing gets another number
        this.sifting = kind === 'sift';
        this.iff(cmp('eq', p, NULL), () => this.ret());
        const n = this.tmp(LEN(p)),
          j = this.loc('i32');
        this.set(j, I(0));
        this.forN(
          n,
          i => {
            const ls = lv.map(l => this.loc(l.mt)),
              e = this.tmp(this.elem(p, i, el));
            ls.forEach((l, k) => this.set(l, LD(lv[k].w, e, 8 + y.off[k])));
            const bad = this.repair(el, ls),
              keep = () => {
                this.storeAt(el, this.tmp(this.elem(p, j, el)), ls);
                this.set(j, B('add', 'i32', j, I(1)));
              };
            if (bad) this.iff(bad, () => this.drop(el, ls), keep);
            else keep();
          },
          'i32',
        );
        this.st('i32', p, 0, j);
      });
    throw new Error(kind);
  }

  // ---- the border to JavaScript: a door for every function it may call, and one for every field of the rows it can hold.
  // Machine values go through; glue.js turns them into JavaScript values with the help of `types`. A `done` door frees
  // a result after it was copied.
  border(insts) {
    const types = [],
      ids = new Map(),
      rows = [],
      rid = new Map(),
      doors = [],
      raw = l => (l.kind === 'link' ? -1 : l.mt === 'i64' ? 0n : 0),
      mts = t => this.ty.leaves(t).map(l => l.mt);
    const done = (name, t) => (this.heap(t) ? this.func(name + '$done', mts(t), [], ls => this.drop(t, ls)) : null);
    const type = t => {
      if (ids.has(t)) return ids.get(t);
      const i = types.length,
        lv = this.ty.leaves(t);
      ids.set(t, i);
      types.push(null);
      types[i] =
        t.k === 'link'
          ? ['row', table(t)]
          : t.k === 'opt'
            ? ['opt', type(t.of), lv.map(raw)]
            : t.k === 'list'
              ? (y => ['list', type(t.of), y.stride, y.off, y.lv.map(l => l.w)])(this.layout(t.of))
              : t.k === 'struct'
                ? [
                    'struct',
                    t.d.name,
                    t.d.fields.map((f, j) => [f.name, type(f.t), t.off[j], this.ty.leaves(f.t).length]),
                  ]
                : t.k === 'enum'
                  ? [
                      'enum',
                      t.d.name,
                      t.d.variants.map((v, k) => [v.name, v.fields.map((f, j) => [f.name, type(f.t), t.slots[k][j]])]),
                      lv.map(raw),
                    ]
                  : [t.k];
      return i;
    };
    const table = link => {
      const d = link.table;
      if (rid.has(d)) return rid.get(d);
      const T = this.tmap.get(d),
        i = rows.length,
        open = !!d.ast.pub,
        x = {
          name: d.name,
          kind: T.mortal ? this.rootKind(this.ty.leaves(link)[0]) : 0,
          fields: [],
          hidden: open ? [] : d.fields.map(f => f.name),
        };
      this.usesTable(T);
      rid.set(d, i);
      rows.push(x);
      if (open)
        for (const f of d.fields) {
          const name = `js.${d.sym}.${f.name}`;
          if (!f.back) {
            x.fields.push([
              f.name,
              this.func(name, ['r'], mts(f.t), ([r]) => this.ret(T.f.get(f).map(c => this.tmp(CO(c, r))))),
              type(f.t),
              null,
            ]);
            continue;
          }
          const R = this.tmap.get(f.link.owner),
            el = this.ty.link(R.d),
            all = this.ty.list(el),
            b = T.f.get(f);
          this.usesTable(R);
          x.fields.push([
            f.name,
            this.func(name, ['r'], ['p'], ([r]) => {
              const x = this.tmp(CO(b.list, r)),
                n = this.size(b.pool, x);
              this.iff(this.not(n), () => this.ret([NULL]));
              const p = this.call('rt_list_new', 'p', [J(this.layout(el).stride), this.ext(n), I(0)]),
                k = this.loc('i32');
              this.set(k, I(0));
              this.eachIn(b.pool, x, y => {
                this.storeAt(el, this.tmp(this.elem(p, k, el)), [y]);
                this.set(k, B('add', 'i32', k, I(1)));
              });
              this.ret([p]);
            }),
            type(all),
            done(name, all),
          ]);
        }
      return i;
    };
    for (const i of insts) {
      const f = this.need(i),
        name = `js$${i.name}`,
        some = i.ret.k !== 'unit' && i.ret.k !== 'never';
      this.func(
        name,
        i.params.flatMap(p => mts(p.t)),
        some ? mts(i.ret) : [],
        a => {
          const rets = some ? mts(i.ret).map(t => this.loc(t)) : [];
          this.emit({ s: 'call', f, args: a, rets: rets.map(r => r.id) });
          let k = 0;
          for (const p of i.params) {
            const n = mts(p.t).length;
            if (this.heap(p.t) && !this.passOwned(i, p.t)) this.drop(p.t, a.slice(k, k + n));
            k += n;
          }
          if (some) this.ret(rets); // what JavaScript passed belongs to nobody any more
        },
      );
      const simple = p => ['int', 'float', 'bool', 'i32', 'byte', 'f32', 'link'].includes(p.t.k),
        whole = some && i.ret.k === 'int',
        quick = i.params.every(simple) && !(some && this.heap(i.ret)); // values without a list, a text or a choice in them
      if (quick)
        this.func(
          name + '$quick',
          i.params.flatMap(p => (p.t.k === 'int' ? ['f64'] : mts(p.t))),
          some ? (whole ? ['f64'] : mts(i.ret)) : [],
          a => {
            const rets = some ? mts(i.ret).map(t => this.loc(t)) : [],
              given = i.params.map((p, k) => (p.t.k === 'int' ? this.tmp(U('f2i', 'i64', a[k])) : a[k]));
            this.emit({ s: 'call', f, args: given, rets: rets.map(r => r.id) });
            if (whole) {
              this.gset(this.global('js_whole', 'i64'), rets[0]);
              this.ret([this.tmp(U('i2f', 'f64', rets[0]))]);
            } else if (some) this.ret(rets);
          },
        );
      doors.push({
        name: i.name,
        door: name,
        quick: quick ? name + '$quick' : null,
        prints: !!i.eff.prints,
        params: i.params.map(p => [p.name, type(p.t)]),
        ret: some ? type(i.ret) : null,
        done: some ? done(name, i.ret) : null,
        commits: !!i.commits,
      });
    }
    if (doors.some(d => d.quick && d.ret !== null && types[d.ret][0] === 'int'))
      this.func('js$whole', [], ['i64'], () => this.ret([this.tmp(this.global('js_whole', 'i64'))])); // the exact digits, for the message that says a number is too large
    return {
      types,
      rows,
      doors,
      exports: [
        ...(doors.some(d => d.quick && d.ret !== null && types[d.ret][0] === 'int') ? ['js$whole'] : []),
        ...doors.flatMap(d => [d.door, d.quick, d.done]),
        ...rows.flatMap(t => t.fields.flatMap(f => [f[1], f[3]])),
      ].filter(Boolean),
    };
  }

  // ---- functions
  need(inst, trail = false) {
    const name = `f${inst.id}_${inst.name}${trail ? '$u' : ''}`;
    if (this.funcs.has(name) || this[`q_${name}`]) return name;
    this[`q_${name}`] = 1;
    this.todo.push(() =>
      this.func(
        name,
        inst.params.flatMap(v => this.ty.leaves(v.t).map(l => l.mt)),
        [...this.ty.leaves(inst.ret), ...inst.params.filter(v => v.mutParam).flatMap(v => this.ty.leaves(v.t))].map(
          l => l.mt,
        ),
        ps => {
          this.trail = trail;
          this.inst = inst;
          this.marks(inst);
          this.push();
          let k = 0;
          for (const v of inst.params) {
            const n = this.ty.leaves(v.t).length,
              l = ps.slice(k, k + n);
            k += n;
            const own = v.mutParam || this.passOwned(inst, v.t);
            this.vmap.set(v, { l, own });
            this.weakFlag(v);
            if (own && !v.mutParam) this.hold(v.t, l);
          }
          const b = inst.body;
          for (const s of b.ss) this.stmt(s);
          if (b.val && !this.dead)
            this.withMuts(b.val, () => {
              this.push();
              const v = this.ev(b.val);
              if (inst.ret === UNIT) {
                this.use(v);
                this.pop();
              } else this.doReturn(v);
            });
          if (!this.dead) {
            if (inst.ret === UNIT) this.doReturn(null);
            else this.emit({ s: 'unreachable' });
          }
          this.frames.pop();
        },
        { user: inst.name, inst },
      ),
    );
    return name;
  }
  passOwned(inst, t) {
    return inst.commits && this.heap(t) && this.moves(t);
  }
  doReturn(v) {
    const r = v ? this.take(v).map(e => this.tmp(e)) : [];
    for (let i = this.frames.length - 1; i >= 0; i--) this.release(this.frames[i]);
    this.ret([...r, ...this.inst.params.filter(p => p.mutParam).flatMap(p => this.vmap.get(p).l)]);
  }
  weakFlag(v) {
    if (v.everWeak && v.t.k !== 'link') {
      const f = this.loc('i32');
      this.set(f, I(1));
      this.vmap.get(v).flag = f;
    }
  }
  // mark reads that are the final mention of a variable, so the value can be moved instead of copied
  marks(inst) {
    const seen = new Map(),
      decl = new Map();
    let seq = 0;
    const ex = (h, sq, nest) => {
      if (Array.isArray(h)) return h.forEach(x => ex(x, sq, nest));
      if (!h || typeof h !== 'object') return;
      if (h.h === 'Var') {
        (seen.get(h.v) || seen.set(h.v, []).get(h.v)).push({ h, sq, nest });
        return;
      }
      if (h.h === 'Ahead') return block(h.b, nest + '/a' + seq++);
      if (h.cond || h.p === 'bind' || h.gen || h.s === 'Let' || h.s === 'LetElse') {
        if (h.v) decl.set(h.v, null);
        if (h.iv) decl.set(h.iv, null);
      }
      const n2 = h.gs || h.s === 'For' || h.s === 'While' || h.s === 'Attempt' || h.blk ? nest + '/x' + seq++ : nest;
      for (const k in h) if (!LINKS.has(k)) ex(h[k], sq, n2);
      if (h.p === 'const') ex(h.v, sq, n2);
    };
    const block = (b, nest) => {
      for (const s of b.ss) st(s, nest);
      if (b.val) ex(b.val, ++seq, nest);
    };
    const conds = (cs, nest) =>
      cs.forEach(c => {
        ex(c.e, ++seq, nest);
        if (c.v) decl.set(c.v, nest);
      });
    const st = (s, nest) => {
      const e = s.s === 'Expr' ? s.e : null;
      if (s.s === 'Let') {
        ex(s.e, ++seq, nest);
        decl.set(s.v, nest);
      } else if (s.s === 'LetElse') {
        ex(s.e, ++seq, nest);
        block(s.els, nest);
        decl.set(s.v, nest);
      } else if (s.s === 'Block') block(s.b, nest);
      else if (e?.h === 'If') {
        conds(e.conds, nest);
        block(e.then, nest);
        if (e.els) block(e.els, nest);
      } else if (e?.h === 'Match') {
        ex(e.e, ++seq, nest);
        for (const a of e.arms) {
          ex(a.pats, ++seq, nest);
          if (a.guard) ex(a.guard, ++seq, nest);
          block(a.b, nest);
        }
      } else if (s.s === 'While') {
        const n = nest + '/w' + seq++;
        conds(s.conds, n);
        block(s.b, n);
      } else if (s.s === 'For') {
        // the list or the range is worked out once, but `where` is asked again for each item
        const { where, ...once } = s.g;
        ex(once, ++seq, nest);
        const n = nest + '/f' + seq++;
        ex(where, ++seq, n);
        block(s.b, n);
      } else if (s.s === 'Attempt') {
        const n = nest + '/a' + seq++;
        block(s.a, n);
        if (s.b) block(s.b, n);
      } else ex(s, ++seq, nest);
    };
    for (const p of inst.params) decl.set(p, '');
    block(inst.body, '');
    for (const [v, us] of seen) {
      if (v.mutParam) continue;
      const m = Math.max(...us.map(u => u.sq)),
        z = us.filter(u => u.sq === m);
      if (z.length === 1 && z[0].nest === decl.get(v)) z[0].h.last = true;
    }
  }

  // ---- statements
  block(b, dest) {
    this.push();
    for (const s of b.ss) this.stmt(s);
    if (b.val && !this.dead) {
      this.push();
      const v = this.ev(b.val);
      if (dest && !this.dead) {
        const l = this.take(v);
        dest.forEach((d, i) => this.set(d, l[i]));
      } else if (!this.dead) this.use(v);
      this.pop();
    }
    this.pop();
  }
  mutsIn(nodes) {
    // variables changed somewhere inside these expressions
    let s = null;
    const go = h => {
      if (Array.isArray(h)) return h.forEach(go);
      if (!h || typeof h !== 'object') return;
      if (h.s === 'Assign') {
        const r = this.ck.root(h.place);
        if (r.h === 'Var') (s ??= new Set()).add(r.v);
      }
      if (h.h === 'Call')
        for (const a of h.args)
          if (a.mut) {
            const r = this.ck.root(a.e);
            if (r.h === 'Var') (s ??= new Set()).add(r.v);
          }
      if (h.h === 'B' && h.place) {
        const r = this.ck.root(h.place);
        if (r.h === 'Var') (s ??= new Set()).add(r.v);
      }
      for (const k in h) if (!LINKS.has(k)) go(h[k]);
    };
    go(nodes);
    return s;
  }
  withMuts(nodes, f) {
    const s = this.smut;
    this.smut = this.mutsIn(nodes);
    const r = f();
    this.smut = s;
    return r;
  }
  stmt(s) {
    if (this.dead) return;
    const { out } = this,
      n = out.length;
    this['s' + s.s](s);
    if (out.length > n && !this.origin.has(out[n])) this.origin.set(out[n], s.pos);
  }
  bindVar(v, l, own, fr) {
    const m = {
      l: l.map(e => {
        const x = this.loc(e.t);
        this.set(x, e);
        return x;
      }),
      own,
    };
    this.vmap.set(v, m);
    this.weakFlag(v);
    if (own && this.heap(v.t)) this.hold(v.t, m.l, fr);
    return m;
  }
  sLet(s) {
    if (s.view) {
      this.vmap.set(s.v, { l: this.ev(s.e).l, own: false });
      return this.weakFlag(s.v);
    }
    this.withMuts(s.e, () => {
      const fr = this.frames[this.frames.length - 1];
      this.push();
      const v = this.ev(s.e);
      const look = v.src === 'still' && !s.v.mut; // nobody can change it, so it needs no copy
      if (!this.dead) this.bindVar(s.v, look ? v.l : this.take(v), !look, fr);
      this.pop();
    });
  }
  sLetElse(s) {
    this.withMuts(s.e, () => {
      const fr = this.frames[this.frames.length - 1];
      this.push();
      const v = this.ev(s.e),
        has = this.tmp(this.present(v.t, v.l)),
        l = this.take(v)
          .slice(v.t.of.k === 'link' ? 0 : 1)
          .map(e => this.tmp(e));
      this.pop();
      this.iff(this.not(has), () => this.block(s.els));
      this.bindVar(s.v, l, true, fr);
    });
  }
  sExpr(s) {
    if (s.e.h === 'If' || s.e.h === 'Match') {
      this.ev(s.e);
      return;
    }
    this.withMuts(s.e, () => {
      this.push();
      this.use(this.ev(s.e));
      this.pop();
    });
  }
  sBlock(s) {
    this.block(s.b);
  }
  sAssign(s) {
    this.withMuts([s.e, s.place], () => {
      this.push();
      if (s.place.h === 'Var' && !s.op) {
        const v = this.take(this.ev(s.e)),
          l = v.length > 1 ? v.map(e => this.tmp(e)) : v,
          m = this.vmap.get(s.place.v);
        if (!this.dead) {
          const old = this.heapIdx(s.place.t).map(i => [i, this.tmp(m.l[i])]);
          m.l.forEach((x, i) => this.set(x, l[i]));
          if (m.flag) this.set(m.flag, I(1));
          const lv = this.ty.leaves(s.place.t);
          for (const [i, o] of old) this.dropLeaf(lv[i], o);
        }
      } else if (!s.op) {
        const v = this.take(this.ev(s.e)).map(e => this.tmp(e));
        if (!this.dead) {
          const done = this.leaves(s.place) ? this.park({ t: s.place.t, l: v, own: true }) : null,
            p = this.path(s.place, true);
          done?.();
          this.assign(p, v);
        }
      } else {
        const rv = this.ev(s.e),
          r = this.heap(rv.t) && rv.src ? { t: rv.t, l: this.take(rv), own: true } : rv,
          done = this.leaves(s.place) ? this.park(r) : null,
          p = this.path(s.place, true),
          t = s.place.t;
        done?.();
        if (t === TEXT) {
          const x = this.load(p).l[0],
            n = this.call('rt_text_append', 'p', [x, this.use(r)[0]]);
          this.storeRaw(p, [n]);
        } else {
          const x = this.load(p).l,
            n = this.arith(s.r, { t, l: x }, r);
          this.storeRaw(
            p,
            n.l.map(e => this.tmp(e)),
          );
        }
      }
      this.pop();
    });
  }
  sWhile(s) {
    this.withLens([s.conds, s.b], this.ck.effOf([s.conds, s.b], this.inst), () =>
      this.blk(brk =>
        this.loop(top => {
          this.push();
          this.loops.push({ brk, cont: top, depth: this.frames.length - 1 });
          this.conds(s.conds, () => this.exitTo(brk, this.frames.length - 1));
          this.block(s.b);
          this.loops.pop();
          this.pop();
          if (!this.dead) this.br(top);
        }),
      ),
    );
    if (s.forever) {
      this.emit({ s: 'unreachable' });
      this.dead = true;
    }
  }
  sBreak() {
    const l = this.loops[this.loops.length - 1];
    this.exitTo(l.brk, l.depth);
  }
  sContinue() {
    const l = this.loops[this.loops.length - 1];
    this.exitTo(l.cont, l.depth);
  }
  sReturn(s) {
    if (!s.e) return this.doReturn(null);
    this.withMuts(s.e, () => {
      this.push();
      const v = this.ev(s.e);
      if (!this.dead) this.doReturn(v);
      this.frames.pop();
    });
  }
  sDelete(s) {
    this.withMuts(s.e, () => {
      this.push();
      const T = this.tmap.get(s.e.t.table),
        r = this.atom(this.ev(s.e).l[0]);
      this.usesTable(T);
      this.kill(T, r);
      this.pop();
    });
  }
  kill(T, r) {
    this.iff(this.not(this.tmp(CO(T.dead, r))), () => {
      this.touch(T.dead, r);
      this.cst(T.dead, r, I(1));
      const pd = this.parDel?.get(T);
      if (this.parDel) {
        this.set(pd, B('add', 'i32', pd, I(1)));
        return;
      }
      this.gset(T.nd, B('add', 'i32', T.nd, I(1)));
      this.gset(G('i32', 'relva_dead'), B('add', 'i32', G('i32', 'relva_dead'), I(1)));
    });
  }
  sClear(s) {
    const T = this.tmap.get(s.table),
      d = G('i32', 'relva_dead');
    this.usesTable(T);
    if (this.trail) this.callv(this.saveAll(T.dead), []);
    if (this.trail && T.hid) {
      this.forN(this.tmp(T.n), r =>
        this.iff(this.not(this.tmp(CO(T.dead, r))), () => {
          this.cst(T.dead, r, I(1));
          this.gset(T.nd, B('add', 'i32', T.nd, I(1)));
          this.gset(d, B('add', 'i32', d, I(1)));
        }),
      );
      return;
    }
    this.gset(d, B('add', 'i32', d, B('sub', 'i32', T.n, T.nd)));
    this.gset(T.nd, T.n);
    this.emit({ s: 'cfill', c: T.dead, v: 1, n: T.n });
  }
  sCommit(s) {
    if (this.trail) {
      if (!this.mortal.size) return;
      this.usesHide = true;
      this.callv('relva_hide', []);
      return this.purge(s.roots);
    }
    this.usesCommit = true;
    if (!this.mortal.size) return;
    const r = this.spill(s.roots);
    this.callv('relva_commit', []);
    this.unspill(r);
  }
  // marks what the next commit would take along. Inside an `attempt` every mark goes to the undo log as well
  eCascade() {
    if (!this.ck.cascading.length) return { l: [J(0)] };
    this.cascades.add(this.trail);
    return { l: [this.ext(this.tmp(this.call(this.trail ? 'relva_cascade$u' : 'relva_cascade', 'i32', [])))] };
  }
  // how many rows of each table are marked, and which fields point at them. Which tables there are in the end is only
  // known later
  eDoomeds(h) {
    if (!this.mortal.size) return { l: [NULL], own: true, fixed: true };
    this.tally = h.t.of;
    return { l: [this.tmp(this.call('relva_doomed', 'p', []))], own: true };
  }
  // links held in local variables ride along through a commit and come back renumbered, or gone
  moves(t) {
    return (t.mv ??= this.ty
      .leaves(t)
      .some(
        l =>
          (l.kind === 'link' && this.mortal.has(l.table)) ||
          (l.kind === 'list' && l.elem !== t && this.movesList(l.elem)),
      ));
  }
  movesList(t, seen = new Set()) {
    if (seen.has(t)) return false;
    seen.add(t);
    return this.ty
      .leaves(t)
      .some(
        l => (l.kind === 'link' && this.mortal.has(l.table)) || (l.kind === 'list' && this.movesList(l.elem, seen)),
      );
  }
  rootKind(l) {
    const key = l.kind === 'link' ? 'T' + l.table.sym : 'L' + l.elem.key;
    if (!this.rootKinds.has(key)) this.rootKinds.set(key, { id: this.rootKinds.size + 1, l });
    return this.rootKinds.get(key).id;
  }
  spill(vars) {
    const done = [];
    for (const v of vars) {
      const m = this.vmap.get(v);
      if (!m) continue;
      this.ty.leaves(v.t).forEach((l, i) => {
        if (l.kind === 'link' ? !this.mortal.has(l.table) : !(l.kind === 'list' && this.movesList(l.elem))) return;
        if (l.kind === 'list' && !m.own) return;
        this.callv('rt_root_push', [
          I(this.rootKind(l)),
          l.kind === 'link' ? this.extu(m.l[i]) : U('p2i', 'i64', m.l[i]),
        ]);
        done.push({ v, m, i, l });
      });
    }
    return done;
  }
  unspill(done) {
    const by = new Map();
    for (const d of [...done].reverse()) {
      const x = this.call('rt_root_pop', 'i64', []);
      if (d.l.kind !== 'link') continue;
      const n = this.tmp(U('i2r', 'r', x));
      (by.get(d.v) || by.set(d.v, []).get(d.v)).push({ ...d, n });
    }
    for (const [v, ds] of by) {
      const m = ds[0].m;
      if (v.t.k === 'link' || (v.t.k === 'opt' && v.t.of.k === 'link')) {
        this.set(m.l[0], ds[0].n);
        continue;
      }
      // the pieces were already renumbered: find out whether the whole value survived
      const ls = m.l.map(x => this.tmp(x)),
        nw = new Map(ds.map(d => [d.i, d.n])),
        out = m.l,
        bad = this.repair(v.t, out, nw, ls);
      if (bad)
        this.iff(bad, () => {
          this.drop(v.t, out);
          this.zeros(v.t).forEach((z, i) => this.set(out[i], z));
          if (m.flag) this.set(m.flag, I(0));
        });
    }
  }
  // After a `commit` in a trial. No row has moved, so each function looks after its own variables: whatever names a
  // hidden row is emptied.
  // `keep` are those of the code around the trial. The trial doesn't mention them, so nobody can see that they weren't
  // emptied, and nothing has to be put back
  purge(vars) {
    this.sifting = true;
    for (const v of vars || []) {
      const m = this.vmap.get(v);
      if (!m || this.keep?.has(v) || !this.holds(v.t)) continue;
      if (!m.own && this.heap(v.t)) throw new Error(`a borrowed list in \`${v.name}\``);
      const bad = this.repair(v.t, m.l);
      if (v.t.k !== 'link' && bad)
        this.iff(bad, () => {
          this.drop(v.t, m.l);
          this.zeros(v.t).forEach((z, i) => this.set(m.l[i], z));
          if (m.flag) this.set(m.flag, I(0));
        });
    }
    this.sifting = false;
  }
  // could a value of this type name a row that goes?
  holds(t) {
    return this.moves(t) || this.movesList(t);
  }
  remap(T, x) {
    const n = this.loc('r');
    this.set(n, x);
    if (this.sifting) {
      this.iff(cmp('ne', n, NIL), () => this.iff(this.not(this.shown(T, n)), () => this.set(n, NIL)));
      return n;
    }
    this.iff(cmp('ne', T.rm, NULL), () =>
      this.iff(cmp('ne', n, NIL), () =>
        this.set(n, { k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: T.rm, i: n, st: 4 }, off: 0 }),
      ),
    );
    return n;
  }
  // Repair the links inside a value held in locals `ls`. Returns a condition that is true when the value itself is
  // lost.
  repair(t, ls, given, old, base = 0, sub) {
    const at = i => (sub ? sub[i] : base + i);
    if (t.k === 'link' || (t.k === 'opt' && t.of.k === 'link')) {
      const tb = t.k === 'link' ? t.table : t.of.table;
      if (!this.mortal.has(tb)) return null;
      const x = ls[at(0)],
        was = this.tmp(old ? old[at(0)] : x),
        n = given ? given.get(at(0)) : this.remap(this.tmap.get(tb), x);
      this.set(x, n);
      return t.k === 'link' ? this.tmp(B('and', 'i32', cmp('ne', was, NIL), cmp('eq', n, NIL))) : null;
    }
    if (!this.moves(t) && t.k !== 'list') return null;
    if (t.k === 'list') {
      if (!given && this.movesList(t.of)) this.callv(this.listFn(this.sifting ? 'sift' : 'patch', t.of), [ls[at(0)]]);
      return null;
    }
    const subIdx = (from, n) => Array.from({ length: n }, (_, i) => at(from + i));
    if (t.k === 'opt') {
      const n = this.ty.leaves(t.of).length,
        ix = subIdx(1, n),
        bad = this.repair(t.of, ls, given, old, 0, ix);
      if (bad)
        this.iff(bad, () => {
          const lv = this.ty.leaves(t.of);
          for (const h of this.heapIdx(t.of)) this.dropLeaf(lv[h], ls[ix[h]]);
          this.set(ls[at(0)], I(0));
          this.zeros(t.of).forEach((z, i) => this.set(ls[ix[i]], z));
        });
      return null;
    }
    let bad = null;
    const or = b => {
      if (b) {
        if (!bad) {
          bad = this.loc('i32');
        }
      }
    };
    if (t.k === 'struct') {
      const rs = [];
      t.d.fields.forEach((f, i) => {
        const r = this.repair(f.t, ls, given, old, 0, subIdx(t.off[i], this.ty.leaves(f.t).length));
        if (r) rs.push(r);
      });
      return rs.length ? rs.reduce((a, b) => this.tmp(B('or', 'i32', a, b))) : null;
    }
    if (t.k === 'enum') {
      const res = this.loc('i32');
      this.set(res, I(0));
      let any = false;
      t.d.variants.forEach((v, vi) => {
        if (!v.fields.some(f => this.moves(f.t) || (f.t.k === 'list' && this.movesList(f.t.of)))) return;
        this.iff(cmp('eq', ls[at(0)], I(vi)), () =>
          v.fields.forEach((f, fi) => {
            const r = this.repair(f.t, ls, given, old, 0, t.slots[vi][fi].map(at));
            if (r) {
              any = true;
              this.set(res, B('or', 'i32', res, r));
            }
          }),
        );
      });
      return any ? res : null;
    }
    return null;
  }

  // ---- attempt: a cell is saved just before its first change, and `reject` puts the saved cells back.
  // So an attempt costs what it changes, however large the tables are. A column's cells are saved in small blocks (text
  // and lists one by one).
  // Attempts are numbered, and a block's stamp is the number of the attempt that saved it last: that is how each
  // attempt saves a block only once.
  // The log of a column is a list of [block number, earlier stamp, the cells].
  undoOf(c) {
    if (c.undo) return c.undo;
    const w = { u8: 1, i64: 8, f64: 8, p: this.ptr }[c.w] || 4,
      heap = c.kind === 'text' || c.kind === 'list',
      sh = heap ? 0 : Math.max(0, Math.min(4, Math.floor(Math.log2(64 / c.store.size)))); // one cache line of the table at a time
    this.undos.push(c);
    return (c.undo = {
      w,
      heap,
      sh,
      size: 16 + Math.ceil((w << sh) / 8) * 8,
      stamp: this.global('us$' + c.name, 'p'),
      log: this.global('ul$' + c.name, 'p'),
    });
  }
  // the number of the attempt that is running
  now() {
    return this.global('relva_now', 'i64');
  }
  // rows from here on are newer than the attempt: they just go
  since(T) {
    return this.global('u0$' + T.name, 'i32');
  }
  blockOf(u, r) {
    return u.sh ? B('shr', 'i32', r, I(u.sh)) : r;
  }
  // copies the cells of block b between column c and an entry of the log, a full block in a straight line, which is
  // much faster than a loop. Only the last block can be shorter
  cells(c, u, b, e, back) {
    const lo = this.tmp(u.sh ? B('shl', 'i32', b, I(u.sh)) : b),
      k = this.tmp(B('sub', 'i32', this.since(c.table), lo));
    this.iff(
      cmp('ge', k, I(1 << u.sh)),
      () => this.full(c, u, lo, e, back),
      () =>
        this.forN(
          k,
          j => {
            const r = this.tmp(B('add', 'i32', lo, j)),
              x = EA(e, j, u.w);
            if (back) this.cst(c, r, LD(c.w, x, 24));
            else this.st(c.w, x, 24, CO(c, r));
          },
          'i32',
        ),
    );
  }
  full(c, u, lo, e, back) {
    const n = 1 << u.sh,
      size = c.store.size,
      dense = size === u.w && n * u.w >= 8,
      w = dense ? 'i64' : c.w,
      step = dense ? 8 : size,
      sw = dense ? 8 : u.w,
      q = this.tmp(EA({ k: 'cptr', t: 'p', c }, lo, size)); // small cells side by side go over 8 bytes at a time
    for (let j = 0; j < (n * u.w) / sw; j++) {
      const at = c.off + j * step,
        log = 24 + j * sw;
      if (back) this.st(w, q, at, LD(w, e, log));
      else this.st(w, e, log, LD(w, q, at));
    }
  }
  touch(c, r) {
    // column c is about to change in row r
    if (!this.trail) return;
    const u = this.undoOf(c),
      i = this.tmp(U('r2w', 'i32', r));
    this.iff(cmp('lt', i, this.since(c.table)), () =>
      this.iff(cmp('ne', LD('i64', EA(u.stamp, this.blockOf(u, i), 8), 8), this.now()), () =>
        this.callv(this.saveFn(c), [this.blockOf(u, i)]),
      ),
    );
  }
  saveFn(c) {
    const u = this.undoOf(c);
    return this.later(`undo$${c.name}$save`, ['i32'], [], ([b]) => {
      const p = this.loc('p');
      this.set(p, u.log);
      const n = this.tmp(LEN(p));
      this.iff({ k: 'full', t: 'i32', p, n }, () => {
        this.set(
          p,
          this.call('rt_list_grow', 'p', [p, J(u.size), B('add', 'i64', B('mul', 'i64', this.ext(n), J(2)), J(1))]),
        );
        this.gset(u.log, p);
      });
      const e = this.tmp(EA(p, n, u.size)),
        s = this.tmp(EA(u.stamp, b, 8));
      this.head(e, b, s, this.now());
      this.st('i32', p, 0, B('add', 'i32', n, I(1)));
      if (u.heap) {
        const x = this.tmp(CO(c, b));
        this.st('p', e, 24, x);
        this.cst(c, b, this.copyLeaf(c.leaf, x));
      } // the original waits in the log, and the program goes on with a copy
      else this.cells(c, u, b, e);
    });
  }
  head(e, b, s, now) {
    this.st('i32', e, 8, b);
    this.st('i64', e, 16, LD('i64', s, 8));
    this.st('i64', s, 8, now);
  }
  saveAll(c) {
    // before a loop that changes the whole column: make room for all blocks at once, and save the full ones right here
    const u = this.undoOf(c);
    return this.later(`undo$${c.name}$all`, [], [], () => {
      const n = this.tmp(this.since(c.table)),
        now = this.tmp(this.now()),
        stale = b => cmp('ne', LD('i64', EA(u.stamp, b, 8), 8), now),
        one = b => this.iff(stale(b), () => this.callv(this.saveFn(c), [b]));
      if (u.heap) {
        this.forN(n, one, 'i32');
        return;
      }
      const m = this.tmp(this.blockOf(u, n)),
        p = this.loc('p'),
        i = this.loc('i32');
      this.set(p, u.log);
      this.set(i, LEN(p));
      const need = this.tmp(B('add', 'i64', this.ext(i), J(1))),
        all = this.tmp(B('add', 'i64', need, this.ext(m)));
      this.iff({ k: 'room', t: 'i32', p, need: all }, () => {
        this.set(p, this.call('rt_list_grow', 'p', [p, J(u.size), all]));
        this.gset(u.log, p);
      });
      this.forN(
        m,
        b =>
          this.iff(stale(b), () => {
            const e = this.tmp(EA(p, i, u.size));
            this.head(e, b, this.tmp(EA(u.stamp, b, 8)), now);
            this.full(c, u, this.tmp(u.sh ? B('shl', 'i32', b, I(u.sh)) : b), e);
            this.set(i, B('add', 'i32', i, I(1)));
          }),
        'i32',
      );
      this.iff(cmp('ne', p, NULL), () => this.st('i32', p, 0, i));
      if (u.sh) this.iff(cmp('ne', B('and', 'i32', n, I((1 << u.sh) - 1)), I(0)), () => one(m));
    });
  }
  roomFn(c) {
    // a stamp for every block that is in use, 0 at first
    const u = this.undoOf(c);
    return this.later(`undo$${c.name}$room`, [], [], () => {
      const n = this.tmp(LEN(u.stamp)),
        need = this.tmp(B('add', 'i64', this.ext(this.blockOf(u, c.table.n)), J(1))),
        twice = this.tmp(B('mul', 'i64', this.ext(n), J(2))),
        p = this.call('rt_list_grow', 'p', [
          u.stamp,
          J(8),
          { k: 'sel', t: 'i64', c: cmp('gt', need, twice), a: need, b: twice },
        ]),
        k = this.tmp(LD('i32', p, 4));
      this.emit({
        s: 'fill',
        p: EA(p, this.tmp(B('add', 'i32', n, I(1))), 8),
        v: 0,
        n: B('mul', 'i64', this.ext(B('sub', 'i32', k, n)), J(8)),
      });
      this.st('i32', p, 0, k);
      this.gset(u.stamp, p);
    });
  }
  entries(u, m, f) {
    // go through the log from its end back to entry m
    const p = this.tmp(u.log),
      i = this.loc('i32');
    this.set(i, LEN(p));
    this.blk(end =>
      this.loop(top => {
        this.brif(cmp('le', i, m), end);
        this.set(i, B('sub', 'i32', i, I(1)));
        const e = this.tmp(EA(p, i, u.size));
        f(e, this.tmp(LD('i32', e, 8)));
        this.br(top);
      }),
    );
    this.iff(cmp('ne', p, NULL), () => this.st('i32', p, 0, m));
  }
  backFn(c) {
    // reject: put back what was saved since the log had m entries
    const u = this.undoOf(c);
    return this.later(`undo$${c.name}$back`, ['i32'], [], ([m]) =>
      this.entries(u, m, (e, b) => {
        this.st('i64', EA(u.stamp, b, 8), 8, LD('i64', e, 16));
        if (u.heap) {
          this.dropLeaf(c.leaf, this.tmp(CO(c, b)));
          this.cst(c, b, LD('p', e, 24));
        } else this.cells(c, u, b, e, true);
      }),
    );
  }
  doneFn(c) {
    const u = this.undoOf(c);
    return this.later(`undo$${c.name}$done`, [], [], () =>
      this.entries(u, I(0), e => {
        if (u.heap) this.dropLeaf(c.leaf, this.tmp(LD('p', e, 24)));
      }),
    );
  }
  mergeFn(c) {
    // an attempt inside another one went well: the outer one takes over what was saved, except what it has already and
    // rows it made itself
    const u = this.undoOf(c);
    return this.later(`undo$${c.name}$merge`, ['i32', 'i64'], [], ([m, outer]) => {
      const p = this.tmp(u.log),
        n = this.tmp(LEN(p)),
        i = this.loc('i32'),
        j = this.loc('i32');
      this.set(i, m);
      this.set(j, m);
      this.blk(end =>
        this.loop(top => {
          this.brif(cmp('ge', i, n), end);
          const e = this.tmp(EA(p, i, u.size)),
            b = this.tmp(LD('i32', e, 8));
          this.st('i64', EA(u.stamp, b, 8), 8, outer);
          this.iff(
            B(
              'and',
              'i32',
              cmp('ne', LD('i64', e, 16), outer),
              cmp('lt', u.sh ? B('shl', 'i32', b, I(u.sh)) : b, this.since(c.table)),
            ),
            () => {
              this.iff(cmp('ne', i, j), () => this.emit({ s: 'copy', d: EA(p, j, u.size), a: e, n: J(u.size) }));
              this.set(j, B('add', 'i32', j, I(1)));
            },
            () => {
              if (u.heap) this.dropLeaf(c.leaf, this.tmp(LD('p', e, 24)));
            },
          );
          this.set(i, B('add', 'i32', i, I(1)));
          this.br(top);
        }),
      );
      this.st('i32', p, 0, j);
    });
  }
  declaredIn(x, r = new Set()) {
    if (Array.isArray(x)) x.forEach(y => this.declaredIn(y, r));
    else if (x && typeof x === 'object') {
      if (x.s === 'Let' || x.s === 'LetElse' || x.cond || x.gen || x.p === 'bind') {
        if (x.v) r.add(x.v);
        if (x.iv) r.add(x.iv);
      }
      for (const k in x) if (!LINKS.has(k)) this.declaredIn(x[k], r);
    }
    return r;
  }
  onlyGrows(v, x) {
    // is every change to this list in here a `push` or an `extend`? Then its old length is enough to undo them
    if (v.t.k !== 'list') return false;
    let ok = true;
    const go = h => {
      if (!ok || !h || typeof h !== 'object') return;
      if (Array.isArray(h)) return h.forEach(go);
      const p = h.s === 'Assign' || h.h === 'B' ? h.place : h.arg && h.mut ? h.e : null;
      if (p && this.ck.root(p).v === v && !(h.h === 'B' && (h.f === 'push' || h.f === 'extend') && p.h === 'Var'))
        ok = false;
      for (const k in h) if (!LINKS.has(k)) go(h[k]);
    };
    go(x);
    return ok;
  }
  sAttempt(s) {
    this.tryOut(s.a, s.b);
  }
  eAhead(h) {
    const l = this.dest(h.t);
    this.tryOut(h.b, null, l);
    return { l, own: true };
  }
  // Runs the block `what`. If it is rejected, all it changed is put back, and then `els` runs. A `reject` with a value
  // leaves it in the locals `answer`.
  tryOut(what, els, answer) {
    const eff = this.ck.effOf(what, this.inst),
      nested = this.trail,
      inner = this.declaredIn(what),
      vars = [...new Set(eff.sets)].filter(v => !inner.has(v)),
      news = [...eff.news].map(t => this.tmap.get(t)),
      dels = [...eff.dels.keys()].map(t => this.tmap.get(t)),
      hide = this.ck.hides && eff.commits,
      near = hide || !!eff.hides; // `hide`: there is a `commit` in this trial. `near`: there, or in a trial inside it
    if (near) for (const T of this.tables) if (T.mortal && !dels.includes(T)) dels.push(T);
    const pools = new Map(),
      cols = new Set([
        ...[...eff.writes.keys()].flatMap(f => this.tmap.get(f.owner).f.get(f)),
        ...dels.map(T => T.dead),
      ]);
    for (const R of this.tables)
      for (const f of R.d.fields)
        if (f.chain && (news.includes(R) || eff.writes.has(f))) {
          const b = this.tmap.get(f.chain.owner).f.get(f.chain);
          cols.add(b.list);
          cols.add(R.pos.get(f));
          if (eff.writes.has(f)) cols.add(b.pool.row);
          pools.set(b.pool, f.chain);
        }
    if (near)
      for (const R of this.tables)
        for (const f of R.d.fields)
          if (!f.back) {
            // it empties links, and takes rows out of `back` lists
            if (this.ck.loosens(f.t, this.mortal)) R.f.get(f).forEach(c => cols.add(c));
            if (f.chain && R.mortal) {
              const b = this.tmap.get(f.chain.owner).f.get(f.chain);
              cols.add(b.list);
              cols.add(R.pos.get(f));
              cols.add(b.pool.row);
              pools.set(b.pool, f.chain);
            }
          }
    // Such a trial works on copies of the variables that it mentions and that can name a row. So all that is outside
    // stays as it is, also what somebody remembers the address of
    const own = hide ? [...this.namedIn(what)].filter(v => !inner.has(v) && this.vmap.has(v) && this.holds(v.t)) : [];
    for (const v of own) if (vars.includes(v)) vars.splice(vars.indexOf(v), 1);
    for (const [P, f] of pools)
      this.iff(cmp('gt', this.ext(P.n), B('add', 'i64', P.lim, J(this.tidy))), () => this.callv(this.tidyFn(f), []));
    const tabs = new Set([...news, ...[...cols].map(c => c.table), ...pools.keys()]);
    for (const T of tabs) this.usesTable(T);
    this.push();
    const printed = eff.prints ? this.tmp(this.call('rt_hold', 'i64', [])) : null,
      outer = nested && tabs.size ? this.tmp(this.now()) : null,
      last = tabs.size ? this.global('relva_attempts', 'i64') : null;
    if (last) {
      this.gset(last, B('add', 'i64', last, J(1)));
      this.gset(this.now(), last);
    }
    const at = [...tabs].map(T => {
        const was = nested ? this.tmp(this.since(T)) : null,
          n = this.tmp(T.n);
        this.gset(this.since(T), n);
        return { T, was, n };
      }),
      n0 = new Map(at.map(x => [x.T, x.n]));
    const logs = [...cols].map(c => {
      const u = this.undoOf(c);
      this.iff(cmp('ge', this.blockOf(u, c.table.n), LEN(u.stamp)), () => this.callv(this.roomFn(c), []));
      return { c, u, m: nested ? this.tmp(LEN(u.log)) : I(0) };
    });
    const nd = dels.map(T => [T, this.tmp(T.nd)]),
      dead = dels.length ? this.tmp(G('i32', 'relva_dead')) : null,
      hid = near ? dels.map(T => [T, this.tmp(T.hid)]) : [];
    const vs = vars.map(v => {
      const m = this.vmap.get(v),
        fl = m.flag ? this.tmp({ ...m.flag }) : null;
      return this.onlyGrows(v, what)
        ? { v, m, fl, len: this.tmp(LEN(m.l[0])) }
        : {
            v,
            m,
            fl,
            l: this.copy(
              v.t,
              m.l.map(e => this.tmp({ ...e })),
            ),
          };
    });
    const leave = () => {
      if (outer) {
        for (const { T, was } of at) this.gset(this.since(T), was);
        this.gset(this.now(), outer);
      }
    };
    this.blk(done => {
      this.blk(rej => {
        this.rejects = [...(this.rejects || []), { lb: rej, depth: this.frames.length, answer }];
        this.trail = true;
        if (hide) this.onCopies(own, () => this.block(what));
        else this.block(what);
        this.trail = nested;
        this.rejects.pop();
        if (!this.dead) {
          leave();
          for (const { c, u, m } of logs)
            this.iff(cmp('gt', LEN(u.log), m), () => {
              if (nested) this.callv(this.mergeFn(c), [m, outer]);
              else if (u.heap) this.callv(this.doneFn(c), []);
              else this.st('i32', u.log, 0, I(0));
            });
          for (const x of vs) if (x.l) this.drop(x.v.t, x.l);
          if (printed) this.callv('rt_unhold', [J(-1)]);
          this.traceStep?.('Keep');
          this.br(done);
        }
      });
      for (const T of news) {
        const n = this.tmp(T.n),
          lo = n0.get(T);
        if (T.d.keys.length) {
          const r = this.loc('i32');
          this.set(r, n);
          this.blk(end =>
            this.loop(top => {
              this.brif(cmp('le', r, lo), end);
              this.set(r, B('sub', 'i32', r, I(1)));
              this.callv(this.unhashFn(T), [U('w2r', 'r', r)]);
              this.br(top);
            }),
          );
        }
        for (const c of T.cols)
          if (c.kind === 'text' || c.kind === 'list') {
            const r = this.loc('r'),
              x = this.into(() => this.dropLeaf(c.leaf, this.tmp(CO(c, r))));
            this.emit({ s: 'for', id: r.id, t: 'r', lo, hi: n, body: x.r });
          }
        this.gset(T.n, lo);
      }
      for (const P of pools.keys()) this.gset(P.n, n0.get(P));
      for (const { c, u, m } of logs) this.iff(cmp('gt', LEN(u.log), m), () => this.callv(this.backFn(c), [m]));
      if (printed) this.callv('rt_unhold', [printed]);
      leave();
      for (const [T, n] of nd) this.gset(T.nd, n);
      for (const [T, n] of hid) this.gset(T.hid, n);
      if (dead) this.gset(G('i32', 'relva_dead'), dead);
      for (const x of vs) {
        if (x.l) {
          this.drop(x.v.t, x.m.l);
          x.m.l.forEach((e, i) => this.set(e, x.l[i]));
        } else {
          const p = x.m.l[0],
            el = x.v.t.of;
          this.iff(cmp('gt', LEN(p), x.len), () => {
            if (this.heap(el)) {
              const i = this.loc('i32'),
                y = this.into(() => this.drop(el, this.loadAt(el, this.tmp(this.elem(p, i, el)))));
              this.emit({ s: 'for', id: i.id, t: 'i32', lo: x.len, hi: this.tmp(LEN(p)), body: y.r });
            }
            this.st('i32', p, 0, x.len);
          });
        }
        if (x.m.flag) this.set(x.m.flag, x.fl);
      }
      this.traceStep?.('Restore');
      if (els) this.block(els);
    });
    this.dead = false;
    this.pop();
  }
  namedIn(x, r = new Set()) {
    if (Array.isArray(x)) x.forEach(y => this.namedIn(y, r));
    else if (x && typeof x === 'object') {
      if (x.h === 'Var') r.add(x.v);
      for (const k in x) if (!LINKS.has(k)) this.namedIn(x[k], r);
      if (x.p === 'const') this.namedIn(x.v, r);
    }
    return r;
  }
  onCopies(vars, f) {
    const { vmap, keep, lens, proven, ranges } = this;
    this.keep = new Set([...vmap.keys()].filter(v => !vars.includes(v)));
    this.vmap = new Map(vmap);
    this.lens = this.proven = this.ranges = null;
    this.push();
    for (const v of vars) {
      const m = vmap.get(v),
        c = {
          l: this.copy(
            v.t,
            m.l.map(e => this.tmp({ ...e })),
          ).map(e => {
            const x = this.loc(e.t);
            this.set(x, e);
            return x;
          }),
          own: true,
        };
      this.vmap.set(v, c);
      this.weakFlag(v);
      if (c.flag && m.flag) this.set(c.flag, m.flag);
      if (this.heap(v.t)) this.hold(v.t, c.l);
    }
    f();
    this.pop();
    Object.assign(this, { vmap, keep, lens, proven, ranges });
  }
  sReject(s) {
    const r = this.rejects[this.rejects.length - 1];
    if (s.val) {
      this.withMuts(s.val, () => {
        this.push();
        const v = this.ev(s.val);
        if (!this.dead) this.take(v).forEach((e, i) => this.set(r.answer[i], e));
        this.pop();
      });
      if (this.dead) return;
    } // while everything is still as the block made it
    this.traceStep?.('Reject', s, r.answer);
    this.exitTo(r.lb, r.depth);
  }

  // ---- loops
  // A `par for` that tries things, or builds text and lists. Each worker gets a world of its own: see split.js. Two
  // things come back out of it, and
  // `split` names them: some cells of each worker's own rows, and what each row adds to a sum. The sums are added up
  // row by row, so the answer is the same everywhere.
  // With `--checked`, whole numbers are added to the sum itself, one after the other as in a plain `for`. A row that
  // adds two of them could otherwise get too large on its own when the sum doesn't, or the other way round. So there
  // are no workers then
  apart(s, g, n, eff, run, body, T) {
    // `T`: some of its rows may be hidden
    const each = f => (T ? this.iff(this.shown(T, r), f) : f());
    const own = [...eff.last.writes.keys()].flatMap(f => this.tmap.get(f.owner).f.get(f)),
      exact = v => this.checked && isInt(v.t),
      alone = s.red.some(exact),
      sums = s.red.filter(v => !exact(v)).map(v => [v, this.vmap.get(v), this.loc(this.vmap.get(v).l[0].t)]),
      r = this.loc('r');
    if (this.trail) for (const c of own) this.callv(this.saveAll(c), []); // these cells may come back from a worker without a word to the undo log
    const x = this.into(() => {
      for (const [v, m, part] of sums) {
        this.set(part, C(part.t, isFloat(v.t) ? 0 : part.t === 'i64' ? 0n : 0));
        this.vmap.set(v, { ...m, l: [part] });
      }
      this.vmap.set(g.v, { l: [r], own: false });
      this.weakFlag(g.v);
      each(() => run(body));
    });
    const y = this.into(() =>
      each(() => {
        for (const [v, m, part] of sums) {
          this.set(m.l[0], this.num('+', v.t, m.l[0], part, s.pos));
          this.vmap.set(v, m);
        }
      }),
    );
    if (!alone) this.splits = true;
    this.emit({
      s: 'for',
      id: r.id,
      t: 'r',
      lo: C('r', 0),
      hi: n,
      body: [...x.r, { s: 'blk', lb: ++this.lb, body: y.r }],
      split: alone ? null : { own, sums: sums.map(q => q[2]) },
    });
  }
  sFor(s) {
    const fr = this.frames.length;
    this.push();
    const eff = this.ck.effOf([s.b, s.g.where], this.inst);
    this.blk(brk => {
      this.withLens([s.b, s.g.where], this.ck.effOf([s.b, s.g], this.inst), () =>
        this.gen(
          s.g,
          eff,
          (cont, depth) => {
            this.loops.push({ brk, cont, depth });
            this.block(s.b);
            this.loops.pop();
          },
          s,
        ),
      );
    });
    this.pop();
  }
  // does every turn change something?
  busy(b) {
    return b.ss.some(
      x =>
        (x.s === 'Assign' && this.ck.root(x.place).h === 'Col') ||
        (x.s === 'Expr' && x.e.h === 'Call' && x.e.fn.eff.writes.size > 0),
    );
  }
  where(g, cont) {
    if (Array.isArray(g.where)) this.conds(g.where, () => this.exitTo(cont, this.frames.length - 1));
    else if (g.where)
      this.withMuts(g.where, () => {
        this.push();
        const c = this.tmp(this.ev(g.where).l[0]);
        this.pop();
        this.iff(this.not(c), () => this.br(cont));
      });
  }
  // ---- rows that a `commit` in a trial has hidden. They are still in the table, and marked with a 2. Only code that runs in a trial can meet them, and only in programs that have such trials
  hidden(T) {
    return this.trail && T.hid ? T.hid : null;
  }
  shown(T, r) {
    return cmp('ne', this.tmp(CO(T.dead, r)), I(2));
  }
  rowsOf(T) {
    return this.hidden(T) ? B('sub', 'i32', T.n, T.hid) : T.n;
  }
  listed(T, f) {
    // hands the numbers of the rows that show to f, side by side, where the place of a row among them matters
    const p = this.call('rt_alloc', 'p', [B('mul', 'i64', this.ext(this.tmp(T.n)), J(4))]),
      n = this.loc('i32'),
      size = this.tmp(B('mul', 'i64', this.ext(this.tmp(T.n)), J(4)));
    this.set(n, I(0));
    this.forN(this.tmp(T.n), r =>
      this.iff(this.shown(T, r), () => {
        this.st('r', { k: 'ea', t: 'p', p, i: n, st: 4 }, 0, r);
        this.set(n, B('add', 'i32', n, I(1)));
      }),
    );
    f(n, i => this.tmp({ k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p, i, st: 4 }, off: 0 }));
    this.callv('rt_free', [p, size]);
  }
  sees(x) {
    // does this code, or a function that it calls, look at a table as a whole?
    if (Array.isArray(x)) return x.some(y => this.sees(y));
    if (!x || typeof x !== 'object') return false;
    if (
      (x.gen && x.kind === 'table') ||
      ['Rows', 'Find', 'New', 'Cascade', 'Doomeds'].includes(x.h) ||
      x.s === 'Commit' ||
      x.s === 'Clear' ||
      (x.h === 'Call' && this.looks(x.fn))
    )
      return true;
    for (const k in x) if (!LINKS.has(k) && this.sees(x[k])) return true;
    return false;
  }
  looks(inst) {
    if (inst.looks === undefined) {
      inst.looks = false;
      const all = new Set([inst]);
      for (const i of all) for (const c of i.own.calls) all.add(c.fn);
      inst.looks = [...all].some(i => (i.looks = i.looks ?? false) || this.sees(i.body));
    }
    return inst.looks;
  }
  gen(g, eff, body, s) {
    const run = f => {
      this.blk(cont => {
        this.push();
        this.where(g, cont);
        f(cont, this.frames.length - 1);
        this.pop();
      });
    };
    if (g.kind === 'range') {
      const [a, b] = this.withMuts([g.lo, g.hi], () => this.evs([g.lo, g.hi]).map(v => this.tmp(v.l[0]))),
        last = g.incl && !(b.k === 'c' && b.v < 2n ** 63n - 1n),
        hi = g.incl && !last ? J(b.v + 1n) : b; // `last`: the loop runs up to and with `hi`, because the largest number has no number after it
      const lo = a.k === 'l' ? this.tmp({ ...a }) : a,
        h2 = hi.k === 'l' ? this.tmp({ ...hi }) : hi,
        pv = this.proven;
      this.proven = this.provenIn(g, eff);
      const both = g.down && this.tmp(B('add', 'i64', lo, last ? h2 : B('sub', 'i64', h2, J(1)))); // the first number and the last one. Counting down, what the loop counts and what the program sees always add up to this
      const go = () => {
          const v = this.loc('i64'),
            x = this.into(() => {
              this.vmap.set(g.v, { l: [both ? this.tmp(B('sub', 'i64', both, v)) : v], own: false });
              run(body);
            });
          this.emit({ s: 'for', id: v.id, t: 'i64', lo, hi: h2, last, body: x.r });
        },
        hs = s && !this.checked ? this.hoistable(g, [s.b, g.where], eff) : null;
      if (hs) {
        // check the whole range once, then run a version of the loop without checks
        let ok = null;
        for (const [xs, [mn, mx]] of hs) {
          const n = this.lens?.get(xs) || this.tmp(LEN(this.vmap.get(xs).l[0])),
            c = B(
              'and',
              'i32',
              cmp('ge', lo, J(-mn)),
              cmp(last ? 'lt' : 'le', h2, B('sub', 'i64', this.ext(n), J(mx))),
            );
          ok = ok ? this.tmp(B('and', 'i32', ok, c)) : this.tmp(c);
        }
        this.iff(
          ok,
          () => {
            const r = this.ranges;
            this.ranges = new Map([...(r || []), [g.v, hs]]);
            go();
            this.ranges = r;
          },
          go,
        );
      } else go();
      this.proven = pv;
      return;
    }
    if (g.kind === 'table') {
      const T = this.tmap.get(g.table);
      this.usesTable(T);
      const n = this.loc('i32');
      this.set(n, T.n);
      // with `--checked`, the first whole number that gets too large has to be the same one on any number of
      // processors, and the one that a plain `for` finds. So one processor adds them up, from the first row to the last
      const par = s?.par,
        many = par && !(this.checked && s.red.some(v => isInt(v.t))),
        red = [],
        pd = new Map(),
        save = this.parDel;
      const hid = this.hidden(T),
        quick = hid && (s ? s.indep : this.lastGen) && !this.sees([g.where, s ? s.b : this.aggBody]); // `quick`: worth a version of its own for when no row is hidden
      if (s?.apart) return this.apart(s, g, n, eff, run, body, hid && T);
      if (par) {
        for (const v of s.red) {
          const m = this.vmap.get(v);
          red.push({ id: m.l[0].id, op: '+' });
        }
        for (const t of eff.dels.keys()) {
          const l = this.loc('i32');
          this.set(l, I(0));
          red.push({ id: l.id, op: '+' });
          pd.set(this.tmap.get(t), l);
        }
        this.parDel = pd;
      }
      const trail = this.trail;
      if (trail && s && (par || (s.indep && !g.where && this.busy(s.b)))) {
        for (const f of eff.writes.keys())
          for (const c of this.tmap.get(f.owner).f.get(f)) this.callv(this.saveAll(c), []);
        for (const t of eff.dels.keys()) this.callv(this.saveAll(this.tmap.get(t).dead), []);
        this.trail = !!this.ck.hides && this.sees([g.where, s.b]);
      } // with everything saved, what is called in there finds nothing more to write down
      const each = r => {
          this.vmap.set(g.v, { l: [r], own: false });
          this.weakFlag(g.v);
          run(body);
        },
        sums = par ? s.red.filter(v => isFloat(v.t)).map(v => [v, this.vmap.get(v)]) : [];
      if (sums.length) {
        // a sum of floats depends on the order: add up blocks of 4096 rows, and then the blocks from first to last,
        // whoever computed them
        const ids = new Set(sums.map(([, m]) => m.l[0].id)),
          blocks = (n, at) => {
            const last = B('ne', 'i32', B('and', 'i32', n, I(4095)), I(0));
            this.forN(
              this.tmp(B('add', 'i32', B('shr', 'i32', n, I(12)), last)),
              b => {
                const lo = this.tmp(B('shl', 'i32', b, I(12))),
                  k = this.tmp(B('sub', 'i32', n, lo)),
                  hi = this.tmp(
                    B('add', 'i32', lo, { k: 'sel', t: 'i32', c: cmp('lt', k, I(4096)), a: k, b: I(4096) }),
                  );
                const parts = sums.map(([v, m]) => {
                  const t = m.l[0].t,
                    l = this.loc(t);
                  this.set(l, C(t, 0));
                  this.vmap.set(v, { ...m, l: [l] });
                  return l;
                });
                const r = this.loc('r'),
                  x = this.into(() => each(at(r)));
                this.emit({ s: 'for', id: r.id, t: 'r', lo, hi, body: x.r });
                const y = this.into(() =>
                  sums.forEach(([v, m], i) => {
                    this.set(m.l[0], B('add', m.l[0].t, m.l[0], parts[i]));
                    this.vmap.set(v, m);
                  }),
                );
                this.emit({ s: 'blk', lb: ++this.lb, body: y.r, turn: many });
              },
              'i32',
              { par: many, red: red.filter(r => !ids.has(r.id)), turns: [...ids] },
            );
          };
        if (hid)
          this.iff(
            hid,
            () => this.listed(T, blocks),
            () => blocks(n, r => r),
          );
        else blocks(n, r => r);
      } else {
        const go = f => this.forN(n, f, 'r', { indep: !!s?.indep && !this.trail, par: many, red }),
          some = () => go(r => this.iff(this.shown(T, r), () => each(r)));
        if (!hid) go(each);
        else if (quick) this.iff(hid, some, () => go(each));
        else some();
      }
      this.parDel = save;
      this.trail = trail;
      // each processor's part of the sum fits into a `byte`, but all of them together may not
      if (many)
        for (const v of s.red)
          if (v.t === BYTE) this.set(this.vmap.get(v).l[0], this.narrow(BYTE, this.vmap.get(v).l[0]));
      for (const [T2, l] of pd) {
        const d = G('i32', 'relva_dead');
        this.gset(T2.nd, B('add', 'i32', T2.nd, l));
        this.gset(d, B('add', 'i32', d, l));
      }
      return;
    }
    if (g.kind === 'back') {
      const T = this.tmap.get(g.row.t.table),
        R = this.tmap.get(g.f.link.owner);
      this.usesTable(T);
      this.usesTable(R);
      const { list, pool } = T.f.get(g.f),
        row = this.loc('r'),
        each = v => {
          this.vmap.set(g.v, { l: [v], own: false });
          this.weakFlag(g.v);
          run(body);
        };
      this.withMuts(g.row, () => {
        this.set(row, this.atom(this.ev(g.row).l[0]));
      });
      if (g.whole) {
        // the program asked every row of the table, and still does if the list holds many of them
        const n = this.used(this.tmp(CO(list, row)));
        this.iff(
          cmp('gt', n, B('shr', 'i32', R.n, I(g.most))),
          () => this.gen(g.whole, eff, body, s),
          () => this.gen({ ...g, whole: null }, eff, body, s),
        );
        return;
      }
      if (!eff.news.has(R.d) && !eff.writes.has(g.f.link) && !eff.hides) {
        this.eachIn(pool, this.tmp(CO(list, row)), each);
        return;
      }
      const x = this.tmp(CO(list, row));
      if (eff.writes.has(g.f.link)) return this.copied(pool, x, each);
      // Something in the loop may add to the list, or move it to another place. So the row that comes next is picked
      // before each round, and the one after it is looked up from there, wherever that row is by then. New rows are at
      // the end, both of the list and of their table. So the first one that wasn't there at the start ends the loop
      const r = this.loc('r'),
        nx = this.loc('r'),
        i = this.loc('i32'),
        most = eff.news.has(R.d) ? this.tmp({ ...R.n }) : null;
      this.set(i, I(0));
      this.set(r, NIL);
      this.iff(this.used(x), () => {
        const at = this.place(x);
        this.iff(this.isLong(x), () => this.set(i, this.firstAt(pool, at)));
        this.set(r, this.item(this.items(pool, at), i));
      });
      this.blk(end =>
        this.loop(top => {
          this.brif(cmp('eq', r, NIL), end);
          if (most) this.brif(cmp('ge', r, most), end);
          this.emit({ s: 'call', f: this.afterFn(g.f.link), args: [r, i], rets: [nx.id, i.id] });
          each(this.tmp({ ...r }));
          this.set(r, nx);
          this.br(top);
        }),
      );
      return;
    }
    // the pieces of a text are cut one at a time into scratch space instead of building a list first
    const cut = g.e.h === 'B' && { text_lines: 0, text_words: 1, text_chars: 2, text_split: 3 }[g.e.f];
    if (g.e.h === 'B' && cut !== undefined) {
      const [tx, sp] = this.withMuts(g.e, () => {
        const v = this.ev(g.e.args[0]),
          a = this.take(v).map(e => this.atom(e));
        if (!v.fixed) this.hold(TEXT, a);
        const w = g.e.args[1] ? this.ev(g.e.args[1]) : null,
          b = w ? this.take(w).map(e => this.atom(e)) : [NULL];
        if (w && !w.fixed) this.hold(TEXT, b);
        return [a[0], b[0]];
      });
      const sc = this.loc('p'),
        pos = this.loc('i64'),
        i = this.loc('i64');
      this.set(sc, NULL);
      this.set(pos, J(0));
      this.set(i, J(-1));
      this.frames[this.frames.length - 1].push({ fn: 'rt_scratch_free', l: [sc] });
      this.blk(end =>
        this.loop(top => {
          this.set(sc, this.call('rt_cut', 'p', [tx, pos, I(cut), sp, sc]));
          this.set(pos, this.call('rt_cut_pos', 'i64', []));
          this.brif(cmp('lt', pos, J(0)), end);
          this.set(i, B('add', 'i64', i, J(1)));
          this.vmap.set(g.v, { l: [sc], own: false });
          if (g.iv) this.vmap.set(g.iv, { l: [this.tmp({ ...i })], own: false });
          run(body);
          this.br(top);
        }),
      );
      return;
    }
    // a list: walk the original when nothing in the loop can change it, otherwise walk a copy
    const v = this.withMuts(g.e, () => this.ev(g.e)),
      rt = this.ck.root(g.e);
    const risky =
      !v.own &&
      v.src !== 'still' &&
      (v.src === 'var' ? eff.sets.includes(v.of) : !!v.src && (eff.writes.has(v.src) || eff.commits));
    const p = this.atom((risky ? this.use({ t: v.t, l: this.copy(v.t, v.l), own: true }) : this.use(v))[0]),
      p2 = this.tmp({ ...p }),
      n = this.tmp(LEN(p2)),
      el = v.t.of,
      pv = this.proven;
    this.forN(
      n,
      i => {
        const e = this.tmp(this.elem(p2, i, el));
        this.vmap.set(g.v, { l: this.loadAt(el, e), own: false });
        this.weakFlag(g.v);
        if (g.iv) this.vmap.set(g.iv, { l: [this.tmp(this.ext(i))], own: false });
        if (g.iv && rt.h === 'Var' && g.e === rt && !risky && !v.own)
          this.proven = new Map([...(pv || []), [g.iv, rt.v]]);
        run(body);
      },
      'i32',
    );
    this.proven = pv;
  }
  // index = loop variable plus or minus a constant?
  affine(h) {
    if (h.h === 'Var') return [h.v, 0n];
    if (h.h === 'Arith' && (h.op === '+' || h.op === '-') && h.a.h === 'Var' && h.b.h === 'Const' && h.t === INT)
      return [h.a.v, h.op === '+' ? BigInt(h.b.v) : -BigInt(h.b.v)];
    return null;
  }
  isProven(h) {
    const a = this.affine(h.i);
    if (!a || h.e.h !== 'Var') return false;
    const p = this.proven?.get(a[0]);
    if (p === h.e.v && a[1] === 0n) return true;
    const r = this.ranges?.get(a[0])?.get(h.e.v);
    return !!r && a[1] >= r[0] && a[1] <= r[1];
  }
  // lists indexed directly by loop variable i, whose length the loop cannot change: Map list -> [lowest, highest
  // offset]
  hoistable(g, body, eff) {
    if (eff.commits) return null;
    const m = new Map();
    let simple = true;
    const go = h => {
      if (!simple || !h || typeof h !== 'object') return;
      if (Array.isArray(h)) return h.forEach(go);
      if (h.s === 'For' || h.s === 'While' || h.gs || h.s === 'Attempt' || h.h === 'Ahead') {
        simple = false;
        return;
      }
      if (h.h === 'Idx' && h.e.h === 'Var' && !h.e.weak) {
        const a = this.affine(h.i);
        if (
          a &&
          a[0] === g.v &&
          !eff.resizes.includes(h.e.v) &&
          this.vmap.has(h.e.v) &&
          !this.isProven(h) &&
          a[1] > -(1n << 40n) &&
          a[1] < 1n << 40n
        ) {
          const r = m.get(h.e.v);
          m.set(h.e.v, r ? [r[0] < a[1] ? r[0] : a[1], r[1] > a[1] ? r[1] : a[1]] : [a[1], a[1]]);
        }
      }
      for (const k in h) if (!LINKS.has(k)) go(h[k]);
    };
    go(body);
    return simple && m.size && m.size <= 6 ? m : null;
  }
  withLens(nodes, eff, f) {
    // remember list lengths for the duration of a loop
    const old = this.lens;
    if (!eff.commits) {
      const m = new Map(old || []);
      const go = h => {
        if (!h || typeof h !== 'object') return;
        if (Array.isArray(h)) return h.forEach(go);
        if (
          h.h === 'Idx' &&
          h.e.h === 'Var' &&
          !h.e.weak &&
          !m.has(h.e.v) &&
          this.vmap.has(h.e.v) &&
          !eff.resizes.includes(h.e.v)
        )
          m.set(h.e.v, this.tmp(LEN(this.vmap.get(h.e.v).l[0])));
        for (const k in h) if (!LINKS.has(k)) go(h[k]);
      };
      go(nodes);
      this.lens = m;
    } else this.lens = null;
    f();
    this.lens = old;
  }
  // `for i in 0..len(xs)` with an unchanged xs: xs[i] needs no bounds check
  provenIn(g, eff) {
    const h = g.hi;
    if (
      g.incl ||
      h.h !== 'B' ||
      h.f !== 'len' ||
      h.args[0].h !== 'Var' ||
      h.args[0].weak ||
      g.lo.h !== 'Const' ||
      g.lo.v < 0n
    )
      return this.proven;
    const xs = h.args[0].v;
    if (eff.resizes.includes(xs) || eff.commits) return this.proven;
    return new Map([...(this.proven || []), [g.v, xs]]);
  }

  // ---- conditions, if, match
  present(t, l) {
    return t.of.k === 'link' ? cmp('ne', l[0], NIL) : l[0];
  }
  conds(cs, fail) {
    for (const c of cs)
      this.withMuts(c.e, () => {
        if (this.dead) return;
        this.push();
        const v = this.ev(c.e);
        if (!c.v) {
          const b = this.tmp(v.l[0]);
          this.pop();
          this.iff(this.not(b), fail);
          return;
        }
        const has = this.tmp(this.present(v.t, v.l)),
          l = this.take(v)
            .slice(v.t.of.k === 'link' ? 0 : 1)
            .map(e => this.tmp(e));
        this.pop();
        this.iff(this.not(has), fail);
        this.bindVar(c.v, l, true);
      });
  }
  dest(t) {
    return t === UNIT || t === NEVER ? null : this.ty.leaves(t).map(l => this.loc(l.mt));
  }
  eIf(h) {
    const d = this.dest(h.t);
    if (h.conds.length === 1 && !h.conds[0].v) {
      const c = this.withMuts(h.conds[0].e, () => {
        this.push();
        const v = this.tmp(this.ev(h.conds[0].e).l[0]);
        this.pop();
        return v;
      });
      this.iff(c, () => this.block(h.then, d), h.els ? () => this.block(h.els, d) : null);
    } else {
      let ends = false;
      this.blk(end => {
        this.blk(els => {
          this.push();
          this.conds(h.conds, () => this.exitTo(els, this.frames.length - 1));
          this.block(h.then, d);
          this.pop();
          if (!this.dead) {
            ends = true;
            this.br(end);
          }
        });
        if (h.els) this.block(h.els, d);
        if (!this.dead) ends = true;
      });
      if (!ends) this.dead = true;
    }
    return { t: h.t, l: d || [], own: true };
  }
  eMatch(h) {
    const d = this.dest(h.t),
      risky = h.arms.some(a => a.guard);
    this.push();
    let v = this.withMuts(h.e, () => this.ev(h.e));
    if (risky && !v.own && this.heap(v.t)) v = { t: v.t, l: this.take(v), own: true };
    const l = this.use(v).map(e => (risky || e.k !== 'l' ? this.tmp(e) : e));
    let ends = false;
    this.blk(end => {
      for (const a of h.arms) {
        this.blk(next => {
          this.push();
          if (a.pats.length === 1) this.test(a.pats[0], h.e.t, l, next);
          else {
            const ok = this.loc('i32');
            this.set(ok, I(0));
            for (const p of a.pats)
              this.blk(no => {
                this.test(p, h.e.t, l, no);
                this.set(ok, I(1));
              });
            this.iff(this.not(ok), () => this.br(next));
          }
          this.bind(a.pats[0], h.e.t, l);
          if (a.guard)
            this.withMuts(a.guard, () => {
              this.push();
              const g = this.tmp(this.ev(a.guard).l[0]);
              this.pop();
              this.iff(this.not(g), () => this.exitTo(next, this.frames.length - 1));
            });
          this.block(a.b, d);
          this.pop();
          if (!this.dead) {
            ends = true;
            this.br(end);
          }
        });
      }
      this.emit({ s: 'unreachable' });
      this.dead = true;
    });
    this.dead = !ends;
    this.pop();
    return { t: h.t, l: d || [], own: true };
  }
  test(p, t, l, no) {
    if (p.p === 'none') this.iff(this.present(t, l), () => this.br(no));
    else if (p.p === 'some') {
      this.iff(this.not(this.tmp(this.present(t, l))), () => this.br(no));
      this.test(p.sub, t.of, t.of.k === 'link' ? l : l.slice(1), no);
    } else if (p.p === 'const') this.iff(this.not(this.eq(p.t, l, this.ev(p.v).l)), () => this.br(no));
    else if (p.p === 'variant') {
      this.iff(cmp('ne', l[0], I(p.vr.tag)), () => this.br(no));
      p.subs.forEach((s, i) =>
        this.test(
          s,
          p.vr.fields[i].t,
          t.slots[p.vr.tag][i].map(k => l[k]),
          no,
        ),
      );
    }
  }
  bind(p, t, l) {
    if (p.p === 'bind') this.bindVar(p.v, this.copy(t, l), true);
    else if (p.p === 'some') this.bind(p.sub, t.of, t.of.k === 'link' ? l : l.slice(1));
    else if (p.p === 'variant')
      p.subs.forEach((s, i) =>
        this.bind(
          s,
          p.vr.fields[i].t,
          t.slots[p.vr.tag][i].map(k => l[k]),
        ),
      );
  }

  // ---- places
  isPath(h) {
    return h.h === 'Var' || h.h === 'Col' || ((h.h === 'Fld' || h.h === 'Idx') && this.isPath(h.e));
  }
  // first run every index and row expression from left to right, then follow the pointers in one go
  path(h, mut) {
    const m = new Map();
    this.pre(h, m);
    return this.open(h, m, mut);
  }
  open(h, m, mut) {
    const p = this.walk(h, m, mut);
    if (mut) this.touchAll(p);
    return p;
  }
  touchAll(p) {
    if (p.pk === 'col' && !p.src.chain) for (const c of p.cols) this.touch(c, p.row);
  }
  pre(h, m) {
    if (h.h === 'Col') m.set(h, this.atom(this.snap(this.ev(h.row)).l[0]));
    else if (h.h === 'Fld') this.pre(h.e, m);
    else if (h.h === 'Idx') {
      const s = this.hazard,
        w = this.writesOf(h.i);
      if (w) this.hazard = new Set([...(s || []), ...w]);
      this.pre(h.e, m);
      this.hazard = s;
      m.set(h, this.tmp(this.ev(h.i).l[0]));
    } else if (h.h !== 'Var') {
      const v = this.ev(h);
      m.set(h, { t: h.t, l: this.use(v) });
    }
  }
  snap(v) {
    return { ...v, l: v.l.map(e => (e.k === 'l' ? this.tmp({ ...e }) : e)) };
  }
  walk(h, m, mut) {
    if (h.h === 'Var') return { pk: 'var', v: h.v, l: this.vmap.get(h.v).l, t: h.t, src: 'var' };
    if (h.h === 'Col') {
      const T = this.tmap.get(h.f.owner);
      this.usesTable(T);
      return { pk: 'col', T, row: m.get(h), cols: T.f.get(h.f), t: h.t, src: h.f };
    }
    if (h.h === 'Fld') {
      const b = this.walk(h.e, m, mut),
        a = h.e.t.off[h.f.i],
        n = this.ty.leaves(h.t).length,
        cut = x => x.slice(a, a + n);
      return b.pk === 'col'
        ? { ...b, cols: cut(b.cols), t: h.t }
        : b.pk === 'mem'
          ? { ...b, off: cut(b.off), t: h.t }
          : { ...b, l: cut(b.l), t: h.t };
    }
    if (h.h === 'Idx') {
      const b = this.walk(h.e, m, mut);
      if (mut) this.touchAll(b);
      const i = m.get(h),
        p = this.atom(this.load(b).l[0]),
        ok = this.isProven(h);
      if (!ok)
        this.emit({
          s: 'chk',
          i,
          n: (h.e.h === 'Var' && this.lens?.get(h.e.v)) || this.tmp(LEN(p)),
          line: this.line(h.pos),
        });
      const y = this.layout(h.t);
      return {
        pk: 'mem',
        p: this.tmp({ k: 'ea', t: 'p', p, i, st: y.stride }),
        off: y.off,
        t: h.t,
        src: b.src,
        v: b.v,
      };
    }
    return { pk: 'val', ...m.get(h), t: h.t, src: null };
  }
  load(p) {
    const lv = this.ty.leaves(p.t);
    let l;
    if (p.pk === 'col') l = p.cols.map(c => this.tmp(CO(c, p.row)));
    else if (p.pk === 'mem') l = lv.map((x, i) => this.tmp(LD(x.w, p.p, 8 + p.off[i])));
    else l = p.l;
    return { t: p.t, l, own: false, src: p.src, of: p.v };
  }
  storeRaw(p, ls) {
    if (p.pk === 'var') p.l.forEach((x, i) => this.set(x, ls[i]));
    else if (p.pk === 'mem') this.ty.leaves(p.t).forEach((x, i) => this.st(x.w, p.p, 8 + p.off[i], ls[i]));
    else if (p.src.chain) this.callv(this.relink(p.src), [p.row, ls[0]]);
    else p.cols.forEach((c, i) => this.cst(c, p.row, ls[i]));
  }
  // The function that gets this place as `mut` has its links, texts and lists now. A `commit` in there must not find
  // them here a second time
  empty(p) {
    const heap = this.heapIdx(p.t);
    this.ty.leaves(p.t).forEach((x, i) => {
      if (x.kind !== 'link' && !heap.includes(i)) return;
      if (p.pk === 'var') this.set(p.l[i], this.zero(x));
      else if (p.pk === 'mem') this.st(x.w, p.p, 8 + p.off[i], this.zero(x));
    });
  }
  assign(p, ls) {
    const lv = this.ty.leaves(p.t),
      old = this.heapIdx(p.t).length ? this.load(p).l.map(e => this.tmp(e)) : null;
    this.storeRaw(p, ls);
    if (old) for (const i of this.heapIdx(p.t)) this.dropLeaf(lv[i], old[i]);
  }

  // ---- expressions
  // evaluate siblings left to right; hold on to text and lists that a later sibling could overwrite
  evs(hs) {
    const n = hs.length,
      hz = [];
    let acc = null;
    for (let i = n - 1; i >= 0; i--) {
      hz[i] = acc;
      if (!i) break; // nothing stands in front of the first one
      const w = this.writesOf(hs[i]);
      if (w) acc = new Set([...(acc || []), ...w]);
    }
    // a later sibling can leave the line, for example with `break`. Then what the earlier ones made has to be released.
    // So it is held until all of them are there
    const last = hs.findLastIndex(h => this.leaves(h)),
      held = [];
    const vs = hs.map((h, i) => {
      const s = this.hazard;
      if (hz[i]) this.hazard = new Set([...(s || []), ...hz[i]]);
      const v = this.ev(h);
      this.hazard = s;
      if (i < last) held.push(this.park(v));
      return v;
    });
    held.forEach(done => done());
    return vs;
  }
  // `v` waits for something that can leave the line, and then it has to be released. Gives what ends that
  park(v) {
    if (!v.own || v.fixed || !this.heap(v.t)) return () => {};
    v.l = v.l.map(e => this.tmp(e));
    const e = this.hold(v.t, v.l);
    return () => (e.gone = true);
  }
  // Can it leave the line that it stands in? 1: with `return`, 2: with `break` or `continue`, 4: with `reject`. What is
  // in the body of a loop only leaves that loop, and a `reject` only the `attempt` around it
  leaves(h) {
    if (!h || typeof h !== 'object') return 0;
    if (Array.isArray(h)) return h.reduce((n, x) => n | this.leaves(x), 0);
    if (h.jumps !== undefined) return h.jumps;
    let n = { Return: 1, Break: 2, Continue: 2, Reject: 4 }[h.s] ?? 0;
    const own = { For: ['b', 2], While: ['b', 2], Attempt: ['a', 4], Ahead: ['b', 4] }[h.s ?? h.h] ?? [];
    for (const k in h) if (!LINKS.has(k)) n |= this.leaves(h[k]) & ~(k === own[0] ? own[1] : 0);
    return (h.jumps = n);
  }
  writesOf(h) {
    if (h.wr !== undefined) return h.wr;
    let calls = false;
    const go = x => {
      if (calls || !x || typeof x !== 'object') return;
      if (Array.isArray(x)) return x.forEach(go);
      if (x.h === 'Call' || x.s === 'Assign' || (x.h === 'B' && x.place)) {
        calls = true;
        return;
      }
      for (const k in x) if (!LINKS.has(k)) go(x[k]);
    };
    go(h);
    if (!calls) return (h.wr = null);
    const e = this.ck.effOf(h, this.inst);
    return (h.wr = e.writes.size ? new Set(e.writes.keys()) : null);
  }
  // after `fail` nothing is emitted, so placeholders are fine
  ev(h) {
    const v = this['e' + h.h](h);
    v.t = h.t;
    if (h.t === NEVER) {
      v.l = Array(16).fill(I(0));
      v.own = v.fixed = true;
    }
    return v;
  }
  scalar(h) {
    return this.ev(h).l[0];
  }
  eConst(h) {
    const l = this.ty.leaves(h.t)[0];
    return { l: [C(l.mt, l.mt === 'i64' ? BigInt(h.v) : Number(h.v))], own: true, fixed: true };
  }
  eText(h) {
    return { l: [this.text(h.v)], own: true, fixed: true };
  }
  eNone(h) {
    return { l: this.zeros(h.t), own: true, fixed: true };
  }
  // A value that holds a list, and nothing that has to be worked out first, such as `["Mo", "Tu"]`. It lies in the program
  // the way a text does, and belongs to nobody. So whoever wants to change it gets a copy, and all the others only look
  still(h) {
    if (!this.ty.leaves(h.t).some(l => l.kind === 'list') || this.ty.hasLink(h.t)) return null;
    const l = this.known(h);
    return l && { l, own: false, src: 'still' };
  }
  known(h) {
    const all = hs => {
      const r = [];
      for (const x of hs) {
        const l = this.known(x);
        if (!l) return null;
        r.push(l);
      }
      return r;
    };
    switch (h.h) {
      case 'Const':
        return this.eConst(h).l;
      case 'Text':
        return this.eText(h).l;
      case 'None':
        return this.eNone(h).l;
      case 'Wrap': {
        const l = h.e.t.k === 'link' ? null : this.known(h.e);
        return l && [I(1), ...l];
      }
      case 'Un': {
        const l = h.op === '-' && isNum(h.t) ? this.known(h.e) : null;
        if (!l) return null;
        const v = l[0].v;
        if (typeof v === 'bigint') return v > -(2n ** 63n) ? [C('i64', -v)] : null;
        return isFloat(h.t) ? [C(l[0].t, -v)] : null;
      }
      case 'Cast': {
        const l = isNum(h.e.t) || h.e.t === BOOL ? this.known(h.e) : null;
        return l && cast(l[0].v, h.e.t, h.t);
      }
      case 'Struct':
        return all(h.vals)?.flat() ?? null;
      case 'Variant': {
        const a = all(h.args),
          l = this.zeros(h.t);
        if (!a) return null;
        l[0] = I(h.vr.tag);
        a.forEach((ls, i) => ls.forEach((e, k) => (l[h.t.slots[h.vr.tag][i][k]] = e)));
        return l;
      }
      case 'List': {
        if (!h.items.length) return [NULL];
        const items = all(h.items);
        if (!items) return null;
        const lay = this.layout(h.t.of),
          key =
            lay.lv.map(l => l.w).join() +
            items
              .map(l => ';' + l.map(e => (e.k === 'c' ? (Object.is(e.v, -0) ? '-0' : e.v) : e.k + e.id)).join())
              .join('');
        if (!this.stills.has(key)) this.stills.set(key, { id: this.stills.size, lay, items });
        return [{ k: 'sl', t: 'p', id: this.stills.get(key).id }];
      }
    }
    return null;
  }
  eWrap(h) {
    const v = this.ev(h.e);
    return h.e.t.k === 'link'
      ? v
      : { ...v, l: [I(1), ...v.l], move: null, ...(v.move ? { l: [I(1), ...this.take(v)], own: true } : {}) };
  }
  eVar(h) {
    const m = this.vmap.get(h.v);
    let l = m.l;
    if (h.weak && h.v.t.k !== 'link') l = [m.flag, ...l];
    if (this.smut?.has(h.v)) {
      l = l.map(e => this.tmp({ ...e }));
      if (this.heap(h.t)) return { l: this.copy(h.t, l), own: true };
      return { l, own: false, src: 'var', of: h.v };
    }
    return { l, own: false, src: 'var', of: h.v, move: h.last && m.own && !h.weak && this.heap(h.t) ? h.v : null };
  }
  rd(h) {
    const p = this.path(h),
      v = this.load(p);
    if (this.heap(v.t) && ((v.src !== 'var' && this.hazard?.has(v.src)) || (v.src === 'var' && this.smut?.has(p.v))))
      return { l: this.copy(v.t, v.l), own: true };
    return v;
  }
  eCol(h) {
    return this.rd(h);
  }
  eIdx(h) {
    return this.rd(h);
  }
  eFld(h) {
    return this.rd(h);
  }
  eBack() {
    throw new Error('back');
  }
  eRows(h) {
    const T = this.tmap.get(h.table);
    this.usesTable(T);
    return { l: [this.tmp(this.ext(this.rowsOf(T)))] };
  }
  eBackLen(h) {
    const T = this.tmap.get(h.row.t.table);
    this.usesTable(T);
    const b = T.f.get(h.f);
    return { l: [this.tmp(this.ext(this.size(b.pool, this.tmp(CO(b.list, this.atom(this.scalar(h.row)))))))] };
  }
  eDoomed(h) {
    const T = this.tmap.get(h.e.t.table);
    const r = this.atom(this.scalar(h.e));
    return { l: [T.mortal ? this.tmp(CO(T.dead, r)) : I(0)] };
  }
  eAnd(h) {
    return this.short(h, 1);
  }
  eOr(h) {
    return this.short(h, 0);
  }
  short(h, on) {
    const r = this.loc('i32');
    this.set(r, this.scalar(h.a));
    this.iff(on ? r : this.not(r), () => {
      this.push();
      this.set(r, this.scalar(h.b));
      this.pop();
    });
    return { l: [r] };
  }
  eNot(h) {
    return { l: [this.tmp(this.not(this.scalar(h.e)))] };
  }
  eUn(h) {
    const v = this.ev(h.e),
      lv = this.ty.leaves(h.t),
      et = this.ty.vecOf(h.t) || h.t;
    return {
      l: v.l.map((e, i) =>
        this.tmp(
          h.op === '~'
            ? this.narrow(h.t, B('xor', lv[i].mt, e, C(lv[i].mt, lv[i].mt === 'i64' ? -1n : -1)))
            : isFloat(et)
              ? U('neg', lv[i].mt, e)
              : this.num('-', et, C(lv[i].mt, lv[i].mt === 'i64' ? 0n : 0), e, h.pos),
        ),
      ),
    };
  }
  narrow(t, e) {
    return t === BYTE ? B('and', 'i32', e, I(255)) : e;
  }
  num(op, t, a, b, pos) {
    const mt = t === INT ? 'i64' : t === FLOAT ? 'f64' : t === F32 ? 'f32' : 'i32',
      N = { '+': 'add', '-': 'sub', '*': 'mul', '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'shr' }[op];
    if (isFloat(t)) {
      if (op === '/') return B('div', mt, a, b);
      if (op === '%') {
        a = this.atom(a);
        b = this.atom(b);
        return B('sub', mt, a, B('mul', mt, U('floor', mt, B('div', mt, a, b)), b));
      }
      return B(N, mt, a, b);
    }
    if (op === '/' || op === '%') {
      const k = b.k === 'c' ? BigInt(b.v) : 0n,
        w = t === INT;
      if (k > 0n && (k & (k - 1n)) === 0n) {
        const s = k.toString(2).length - 1;
        return op === '/'
          ? B(t === BYTE ? 'shru' : 'shr', mt, a, w ? J(s) : I(s))
          : B('and', mt, a, w ? J(k - 1n) : I(Number(k - 1n)));
      }
      const x = w ? [a, b] : [this.ext(a), this.ext(b)],
        line = I(this.line(pos));
      // the smallest number has no opposite, so dividing it by -1 is the one division that gets too large
      if (this.checked && op === '/' && t !== BYTE && (b.k !== 'c' || k === -1n)) {
        for (const i of [0, 1]) x[i] = this.atom(x[i]);
        const least = w ? -(1n << 63n) : -(1n << 31n);
        this.iff(B('and', 'i32', cmp('eq', x[0], J(least)), cmp('eq', x[1], J(-1n))), () =>
          this.callv('rt_trap', [I(7), line, J(0), J(0)]),
        );
      }
      const r = this.call(op === '/' ? 'rt_div' : 'rt_mod', 'i64', [...x, line]);
      return w ? r : this.narrow(t, U('wrap', 'i32', r));
    }
    if (this.checked && ['+', '-', '*'].includes(op)) {
      if (t === INT) return { k: 'chkop', t: mt, op: N, a: this.atom(a), b: this.atom(b), line: this.line(pos) };
      const r = this.tmp(B(N, 'i64', this.ext(a), this.ext(b))),
        n = this.tmp(this.narrow(t, U('wrap', 'i32', r)));
      this.iff(cmp('ne', this.ext(n), r), () => this.callv('rt_trap', [I(7), I(this.line(pos)), J(0), J(0)]));
      return n;
    }
    return this.narrow(t, B(N, mt, a, b));
  }
  arith(h, a, b) {
    if (h.h === 'VArith') {
      const n = Math.max(a.l.length, b.l.length),
        sa = a.t !== h.t,
        sb = b.t !== h.t;
      return {
        l: Array.from({ length: n }, (_, i) => this.tmp(this.num(h.op, h.et, a.l[sa ? 0 : i], b.l[sb ? 0 : i], h.pos))),
      };
    }
    return { l: [this.tmp(this.num(h.op, h.t, a.l[0], b.l[0], h.pos))] };
  }
  eArith(h) {
    const [a, b] = this.evs([h.a, h.b]);
    a.t = h.a.t;
    b.t = h.b.t;
    return this.arith(h, a, b);
  }
  eVArith(h) {
    return this.eArith(h);
  }
  eCat(h) {
    const [a, b] = this.evs([h.a, h.b]);
    if (a.own && !a.fixed) return { l: [this.call('rt_text_append', 'p', [a.l[0], this.use(b)[0]])], own: true };
    return { l: [this.call('rt_text_cat', 'p', [this.use(a)[0], this.use(b)[0]])], own: true };
  }
  eListCat(h) {
    const [a, b] = this.evs([h.a, h.b]),
      p = this.loc('p');
    this.set(p, this.take(a)[0]);
    const e = this.hold(h.t, [p]);
    this.extend(h.t.of, p, this.take(b)[0]);
    e.gone = true;
    return { l: [p], own: true };
  }
  eq(t, a, b) {
    const lv = this.ty.leaves(t);
    let r = null;
    lv.forEach((l, i) => {
      const c =
        l.kind === 'text'
          ? this.call('rt_text_eq', 'i32', [a[i], b[i]])
          : l.kind === 'list'
            ? this.call(this.listFn('eq', l.elem), 'i32', [a[i], b[i]])
            : cmp('eq', a[i], b[i]);
      r = r ? this.tmp(B('and', 'i32', r, c)) : c;
    });
    return r || I(1);
  }
  eCmp(h) {
    const [a, b] = this.evs([h.a, h.b]),
      x = this.use(a),
      y = this.use(b),
      t = h.a.t;
    if (h.op === '==') return { l: [this.tmp(this.eq(t, x, y))] };
    if (h.op === '!=') return { l: [this.tmp(this.not(this.eq(t, x, y)))] };
    const op = { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' }[h.op];
    return {
      l: [this.tmp(t === TEXT ? cmp(op, this.call('rt_text_cmp', 'i32', [x[0], y[0]]), I(0)) : cmp(op, x[0], y[0]))],
    };
  }
  eElse(h) {
    const d = this.dest(h.t),
      v = this.ev(h.a),
      has = this.tmp(this.present(h.a.t, v.l)),
      same = h.t === h.a.t,
      a = this.take(v).map(e => this.tmp(e));
    this.iff(
      has,
      () => (same || h.t.k === 'link' ? a : a.slice(1)).forEach((e, i) => this.set(d[i], e)),
      () => {
        this.push();
        const w = this.ev(h.b);
        if (!this.dead) this.take(w).forEach((e, i) => this.set(d[i], e));
        this.pop();
      },
    );
    return { l: d, own: true };
  }
  eUnwrap(h) {
    const v = this.ev(h.e);
    this.iff(this.not(this.tmp(this.present(h.e.t, v.l))), () =>
      this.callv('rt_trap', [I(2), I(this.line(h.pos)), J(0), J(0)]),
    );
    if (h.t.k === 'link') return { ...v, move: null };
    if (v.move) return { l: this.take(v).slice(1), own: true };
    return { ...v, l: v.l.slice(1) };
  }
  eCast(h) {
    const e = this.scalar(h.e),
      a = h.e.t === BOOL ? I32 : h.e.t,
      b = h.t;
    let r;
    if (isFloat(a)) {
      const d = a === F32 ? U('promote', 'f64', e) : e;
      r =
        b === F32
          ? U('demote', 'f32', e)
          : b === FLOAT
            ? d
            : b === INT
              ? U('f2i', 'i64', d)
              : (() => {
                  const x = this.tmp(U('f2i', 'i64', d)),
                    lo = b === BYTE ? 0n : -2147483648n,
                    hi = b === BYTE ? 255n : 2147483647n,
                    y = this.tmp({ k: 'sel', t: 'i64', c: cmp('lt', x, C('i64', lo)), a: C('i64', lo), b: x });
                  return U('wrap', 'i32', { k: 'sel', t: 'i64', c: cmp('gt', y, C('i64', hi)), a: C('i64', hi), b: y });
                })();
    } else if (isFloat(b)) r = U(a === INT ? 'i2f' : 'w2f', b === F32 ? 'f32' : 'f64', e);
    else
      r =
        a === INT ? (b === INT ? e : this.narrow(b, U('wrap', 'i32', e))) : b === INT ? this.ext(e) : this.narrow(b, e);
    return { l: [this.tmp(r)] };
  }
  takeAll(hs) {
    const es = [],
      ls = hs.map(h => {
        const l = this.take(this.ev(h)).map(e => this.tmp(e));
        if (this.heap(h.t)) es.push(this.hold(h.t, l));
        return l;
      });
    es.forEach(e => {
      e.gone = true;
    });
    return ls;
  }
  inOrder(vals, order) {
    const ix = [...order, ...vals.map((_, i) => i).filter(i => !order.includes(i))],
      r = this.takeAll(ix.map(i => vals[i])),
      out = [];
    ix.forEach((i, k) => {
      out[i] = r[k];
    });
    return out;
  }
  eStruct(h) {
    const still = this.still(h);
    if (still) return still;
    return { l: this.inOrder(h.vals, h.order).flat(), own: true };
  }
  eVariant(h) {
    const still = this.still(h);
    if (still) return still;
    const a = this.inOrder(h.args, h.order),
      l = this.zeros(h.t);
    l[0] = I(h.vr.tag);
    a.forEach((ls, i) =>
      ls.forEach((e, k) => {
        l[h.t.slots[h.vr.tag][i][k]] = e;
      }),
    );
    return { l, own: true };
  }
  eNew(h) {
    const T = this.tmap.get(h.table);
    this.usesTable(T);
    T.usedNew = true;
    const a = this.inOrder(h.vals, h.order).flat(),
      u = this.trail && (T.d.fields.some(f => f.chain) || !!T.guess || (!!T.hid && T.d.keys.length > 0));
    if (u) T.usedNewU = true;
    return {
      l: [this.call(`tb$${T.name}$new${u ? '$u' : ''}`, 'r', T.d.keys.length ? [...a, I(this.line(h.pos))] : a)],
    };
  }
  eFind(h) {
    const T = this.tmap.get(h.table);
    this.usesTable(T);
    T.usedFind = true;
    const u = this.hidden(T) ? '$u' : '';
    if (u) T.usedFindU = true;
    return {
      l: [
        this.call(
          `tb$${T.name}$find${u}`,
          'r',
          this.evs(h.args).flatMap(v => this.use(v)),
        ),
      ],
    };
  }
  eCall(h) {
    const f = h.fn,
      name = this.need(
        f,
        this.trail && (f.eff.writes.size + f.eff.news.size + f.eff.dels.size > 0 || (!!this.ck.hides && this.looks(f))),
      ),
      pl = new Map(),
      vs = [],
      n = h.args.length,
      hz = [];
    let acc = null;
    for (let i = n - 1; i >= 0; i--) {
      hz[i] = acc;
      const w = this.writesOf(h.args[i].e);
      if (w) acc = new Set([...(acc || []), ...w]);
    }
    const last = h.args.findLastIndex(a => this.leaves(a.e)), // as in `evs`
      held = [];
    h.args.forEach((a, i) => {
      if (a.mut) {
        const m = new Map();
        this.pre(a.e, m);
        pl.set(i, m);
        return;
      }
      const s = this.hazard;
      if (hz[i]) this.hazard = new Set([...(s || []), ...hz[i]]);
      vs[i] = this.ev(a.e);
      this.hazard = s;
      if (i < last) held.push(this.park(vs[i]));
    });
    held.forEach(done => done());
    // `mut q` empties q before the call if the function commits, so what the other arguments take from q is read first
    if (f.commits && h.args.some(a => a.mut)) vs.forEach(v => (v.l = v.l.map(e => this.tmp(e))));
    const args = [],
      back = [],
      changed = new Set(
        h.args
          .filter(a => a.mut)
          .map(a => this.ck.root(a.e))
          .filter(r => r.h === 'Col')
          .map(r => r.f),
      );
    h.args.forEach((a, i) => {
      if (a.mut) {
        const p = this.open(a.e, pl.get(i), true),
          l = this.load(p).l.map(e => this.tmp({ ...e }));
        args.push(...l);
        back.push(p);
        if (f.commits) this.empty(p);
        return;
      }
      const v = vs[i],
        t = a.e.t === NEVER ? f.params[i].t : a.e.t;
      v.t = t;
      if (!this.heap(t)) {
        args.push(...v.l);
        return;
      }
      if (this.passOwned(f, t)) {
        args.push(...this.take(v));
        return;
      }
      if (
        !v.own &&
        v.src &&
        v.src !== 'var' &&
        v.src !== 'still' &&
        (f.commits || f.eff.writes.has(v.src) || changed.has(v.src))
      ) {
        args.push(...this.use({ t, l: this.take(v), own: true }));
        return;
      }
      args.push(...this.use(v));
    });
    const r = this.ty.leaves(f.ret).map(l => this.loc(l.mt)),
      br = back.map(p => this.ty.leaves(p.t).map(l => this.loc(l.mt))),
      sp = f.commits && this.mortal.size && h.roots && !this.trail ? this.spill(h.roots) : null;
    this.traceLend?.(h, true);
    this.emit({ s: 'call', f: name, args, rets: [...r, ...br.flat()].map(l => l.id) });
    if (sp) this.unspill(sp);
    if (f.commits && this.trail) this.purge(h.roots);
    back.forEach((p, i) => {
      const m = p.pk === 'var' ? this.vmap.get(p.v) : null;
      if (f.commits && m?.flag && p.l.length < m.l.length) {
        // only a part of it was handed over, and the rest may be gone
        this.iff(
          m.flag,
          () => this.storeRaw(p, br[i]),
          () => this.drop(p.t, br[i]),
        );
        return;
      }
      this.storeRaw(p, br[i]);
      if (m?.flag) this.set(m.flag, I(1));
    });
    this.traceLend?.(h, false);
    return { l: r, own: true };
  }

  // ---- lists
  eList(h) {
    const n = h.items.length;
    if (!n) return { l: [NULL], own: true, fixed: true };
    const still = this.still(h);
    if (still) return still;
    const el = h.t.of,
      vs = this.takeAll(h.items),
      p = this.call('rt_list_new', 'p', [J(this.layout(el).stride), J(n), I(0)]);
    vs.forEach((l, i) => this.storeAt(el, this.tmp(this.elem(p, I(i), el)), l));
    return { l: [p], own: true };
  }
  eFill(h) {
    const [v, c] = this.evs([h.e, h.n]),
      n = this.atom(c.l[0]),
      el = h.t.of,
      l = this.use(v).map(e => this.atom(e)),
      p = this.call('rt_list_new', 'p', [J(this.layout(el).stride), n, I(this.line(h.pos))]);
    this.forN(
      this.tmp(U('wrap', 'i32', n)),
      i => this.storeAt(el, this.tmp(this.elem(p, i, el)), this.copy(el, l)),
      'i32',
      { indep: !this.heap(el) },
    );
    return { l: [p], own: true };
  }
  pushTo(el, p, ls) {
    // p: local holding the list pointer
    const n = this.tmp(LEN(p)),
      st = J(this.layout(el).stride);
    this.iff({ k: 'full', t: 'i32', p, n }, () =>
      this.set(p, this.call('rt_list_grow', 'p', [p, st, B('add', 'i64', B('mul', 'i64', this.ext(n), J(2)), J(1))])),
    );
    this.storeAt(el, this.tmp(this.elem(p, n, el)), ls);
    this.st('i32', p, 0, B('add', 'i32', n, I(1)));
  }
  extend(el, p, q) {
    // move every item of owned list q to the end of p
    const m = this.tmp(LEN(q)),
      st = J(this.layout(el).stride);
    this.iff(m, () => {
      const n = this.tmp(LEN(p)),
        need = this.tmp(B('add', 'i64', this.ext(n), this.ext(m)));
      this.iff({ k: 'room', t: 'i32', p, need }, () =>
        this.set(
          p,
          this.call('rt_list_grow', 'p', [
            p,
            st,
            {
              k: 'sel',
              t: 'i64',
              c: cmp('gt', need, B('mul', 'i64', this.ext(n), J(2))),
              a: need,
              b: B('mul', 'i64', this.ext(n), J(2)),
            },
          ]),
        ),
      );
      this.emit({ s: 'copy', d: this.elem(p, n, el), a: EA(q, I(0), 1), n: B('mul', 'i64', this.ext(m), st) });
      this.st('i32', p, 0, U('wrap', 'i32', need));
    });
    this.callv('rt_list_free', [q, st]);
  }
  loops_(gs, i, body) {
    if (i === gs.length) return body();
    this.lastGen = i === gs.length - 1;
    const eff = this.ck.effOf([gs.slice(i + 1).map(g => [g, g.where]), gs[i].where, this.aggBody], this.inst);
    this.gen(gs[i], eff, () => {
      this.push();
      this.loops_(gs, i + 1, body);
      this.pop();
    });
  }
  // The places of a list in the order of its keys. Each key after the first one only sorts what is equal so far
  sortKeys(keys) {
    const by = k => [k.p, I(SORTKIND(k.t)), I(k.desc ? 1 : 0)],
      pm = this.loc('p'),
      one = (p, k) => this.set(pm, this.call('rt_sort_perm', 'p', [p, ...by(k)]));
    if (keys.length === 1) {
      one(NULL, keys[0]);
      return pm;
    }
    const ties = () => {
        const t = this.loc('p');
        this.set(t, NULL);
        one(NULL, keys[0]);
        for (let i = 1; i < keys.length; i++) {
          this.set(t, this.call('rt_sort_ties', 'p', [t, pm, ...by(keys[i - 1])]));
          this.callv('rt_sort_tied', [t, pm, ...by(keys[i])]);
        }
        this.callv('rt_list_free', [t, J(1)]);
      },
      nan = keys
        .filter(k => isFloat(k.t))
        .map(k => this.call('rt_sort_nan', 'i32', [k.p, I(SORTKIND(k.t))]))
        .reduce((a, b) => (a ? B('or', 'i32', a, b) : b), null);
    if (!nan) ties();
    else
      this.iff(
        nan,
        () => {
          this.set(pm, NULL);
          for (const k of [...keys].reverse()) one(pm, k);
        },
        ties,
      );
    return pm;
  }
  eComp(h) {
    const el = h.t.of,
      p = this.loc('p');
    this.set(p, NULL);
    this.push();
    const e = this.hold(h.t, [p]),
      save = this.aggBody;
    this.aggBody = [h.body, h.order];
    const keys = h.order.map(o => {
      const k = this.loc('p');
      this.set(k, NULL);
      const kt = this.ty.list(o.e.t);
      return { p: k, t: o.e.t, e: this.hold(kt, [k]), desc: o.desc };
    });
    const g = h.gs[0];
    if (h.gs.length === 1 && !g.where && g.kind === 'table' && !h.order.length) {
      const T = this.tmap.get(g.table);
      this.iff(T.n, () =>
        this.set(p, this.call('rt_list_grow', 'p', [NULL, J(this.layout(el).stride), this.ext(T.n)])),
      );
    }
    this.loops_(h.gs, 0, () =>
      this.withMuts([h.body, h.order], () => {
        this.push();
        const l = this.take(this.ev(h.body)).map(x => this.tmp(x));
        keys.forEach((k, i) => {
          const v = this.take(this.ev(h.order[i].e)).map(x => this.tmp(x));
          this.pushTo(k.t, k.p, v);
        });
        this.pushTo(el, p, l);
        this.pop();
      }),
    );
    this.aggBody = save;
    if (keys.length) {
      const pm = this.sortKeys(keys);
      const n = this.tmp(LEN(p));
      this.iff(n, () => {
        const st = this.layout(el).stride,
          q = this.call('rt_list_new', 'p', [J(st), this.ext(n), I(0)]);
        this.forN(
          n,
          i => {
            const j = this.tmp(LD('i32', this.tmp(EA(pm, i, 4)), 8));
            this.storeAt(el, this.tmp(this.elem(q, i, el)), this.loadAt(el, this.tmp(this.elem(p, j, el))));
          },
          'i32',
        );
        this.callv('rt_list_free', [p, J(st)]);
        this.callv('rt_list_free', [pm, J(4)]);
        this.set(p, q);
      });
    }
    e.gone = true;
    this.pop();
    return { l: [p], own: true };
  }
  eAgg(h) {
    const { op, gs, body } = h,
      save = this.aggBody;
    this.aggBody = body;
    let r;
    this.push();
    const each = f =>
      this.loops_(gs, 0, () =>
        this.withMuts(body, () => {
          this.push();
          f(this.ev(body));
          this.pop();
        }),
      );
    const early = f =>
      this.blk(out => {
        const d = this.frames.length;
        each(v => f(v, () => this.exitTo(out, d)));
      });
    if (op === 'count') {
      const g = gs[0];
      if (gs.length === 1 && g.kind === 'table' && !g.where) {
        r = [this.tmp(this.ext(this.rowsOf(this.tmap.get(g.table))))];
        this.usesTable(this.tmap.get(g.table));
      } else {
        const c = this.loc('i64');
        this.set(c, J(0));
        this.loops_(gs, 0, () => this.set(c, B('add', 'i64', c, J(1))));
        r = [c];
      }
    } else if (op === 'sum') {
      r =
        this.lanes(h) ||
        (() => {
          const a = this.dest(h.t),
            et = this.ty.vecOf(h.t) || h.t;
          this.zeros(h.t).forEach((z, i) => this.set(a[i], z));
          each(v => a.forEach((x, i) => this.set(x, this.num('+', et, x, v.l[i], h.pos))));
          return a;
        })();
    } else if (op === 'any' || op === 'all') {
      const a = this.loc('i32'),
        on = op === 'any';
      this.set(a, I(on ? 0 : 1));
      early((v, out) =>
        this.iff(on ? v.l[0] : this.not(v.l[0]), () => {
          this.set(a, I(on ? 1 : 0));
          out();
        }),
      );
      r = [a];
    } else if (op === 'first') {
      r = this.dest(h.t);
      this.zeros(h.t).forEach((z, i) => this.set(r[i], z));
      const q = h.t.of.k === 'link' ? r : r.slice(1);
      early((v, out) => {
        this.take(v).forEach((e, i) => this.set(q[i], e));
        if (q !== r) this.set(r[0], I(1));
        out();
      });
    } else {
      const arg = op.startsWith('arg'),
        less = op.endsWith('min'),
        kt = body.t,
        has = this.loc('i32'),
        key = this.loc(this.ty.leaves(kt)[0].mt);
      this.set(has, I(0));
      this.set(key, this.zeros(kt)[0]);
      const it = arg ? gs[0].v : null,
        best = arg ? this.dest(it.t) : null;
      if (arg) this.zeros(it.t).forEach((z, i) => this.set(best[i], z));
      each(v => {
        const x = this.atom(v.l[0]),
          better =
            kt === TEXT
              ? cmp(less ? 'lt' : 'gt', this.call('rt_text_cmp', 'i32', [x, key]), I(0))
              : cmp(less ? 'lt' : 'gt', x, key);
        this.iff(
          B('or', 'i32', this.not(has), better),
          () => {
            const nk = kt === TEXT ? this.tmp(this.take(v)[0]) : x;
            if (kt === TEXT && !arg) this.callv('rt_text_dec', [key]);
            this.set(key, nk);
            this.set(has, I(1));
            if (arg) {
              const c = this.copy(it.t, this.vmap.get(it).l).map(e => this.tmp(e));
              this.drop(it.t, best);
              c.forEach((e, i) => this.set(best[i], e));
            }
          },
          () => {
            if (v.own && !v.fixed) this.drop(v.t, v.l);
          },
        );
      });
      r = arg ? (it.t.k === 'link' ? best : [has, ...best]) : [has, key];
    }
    this.aggBody = save;
    const out = r.map(e => this.tmp(e));
    this.pop();
    return { l: out, own: true };
  }
  // Sums of floats over a table run in eight fixed lanes: fast, and the same answer on every machine.
  lanes(h) {
    const g = h.gs[0],
      et = this.ty.vecOf(h.t) || h.t;
    if (
      h.gs.length > 1 ||
      g.kind !== 'table' ||
      Array.isArray(g.where) ||
      !isFloat(et) ||
      this.ty.leaves(h.t).length > 4
    )
      return null;
    const plain = x => {
      if (Array.isArray(x)) return x.every(plain);
      if (!x || typeof x !== 'object') return true;
      if (
        x.h &&
        !(
          ['Const', 'Arith', 'VArith', 'Cmp', 'And', 'Or', 'Not', 'Cast', 'Un', 'Fld'].includes(x.h) ||
          (x.h === 'Var' && !this.heap(x.t)) ||
          (x.h === 'Col' && !this.heap(x.t)) ||
          (x.h === 'B' && ['sqrt', 'abs', 'min', 'max', 'dot', 'floor', 'ceil', 'clamp'].includes(x.f))
        )
      )
        return false;
      if (x.h === 'Arith' && isInt(x.t) && (x.op === '/' || x.op === '%' || this.checked)) return false;
      if (x.h === 'Cmp' && !isNum(x.a.t) && x.a.t !== BOOL && x.a.t.k !== 'link') return false;
      for (const k in x) if (!['t', 'v', 'f', 'table', 'et', 'soft'].includes(k) && !plain(x[k])) return false;
      return true;
    };
    if (!plain(h.body) || (g.where && !plain(g.where))) return null;
    const T = this.tmap.get(g.table);
    this.usesTable(T);
    const n = this.loc('i32'),
      m = this.ty.leaves(h.t),
      W = 8,
      acc = Array.from({ length: W }, () =>
        m.map(l => {
          const x = this.loc(l.mt);
          this.set(x, C(l.mt, 0));
          return x;
        }),
      ),
      mt = m[0].mt;
    this.set(n, T.n);
    const step = (r, a) => {
      this.vmap.set(g.v, { l: [r], own: false });
      const c = g.where ? this.tmp(this.ev(g.where).l[0]) : null,
        v = this.ev(h.body).l;
      a.forEach((x, i) => this.set(x, B('add', mt, x, c ? { k: 'sel', t: mt, c, a: v[i], b: C(mt, 0) } : v[i])));
    };
    const go = (n, at) => {
      const n8 = this.tmp(B('and', 'i32', n, I(-8)));
      this.forN(
        n8,
        q => {
          for (let k = 0; k < W; k++) {
            const r = this.loc('r');
            this.emit({ s: 'lane', id: r.id, of: q.id, k });
            step(at(r), acc[k]);
          }
        },
        'r',
        { step: W },
      );
      const rest = this.loc('r'),
        x = this.into(() => step(at(rest), acc[0]));
      this.emit({ s: 'for', id: rest.id, t: 'r', lo: n8, hi: n, body: x.r });
    };
    if (this.hidden(T))
      this.iff(
        T.hid,
        () => this.listed(T, go),
        () => go(n, r => r),
      );
    else go(n, r => r);
    return m.map((l, i) => {
      let a = acc.map(z => z[i]);
      while (a.length > 1) a = a.filter((_, k) => !(k & 1)).map((z, k) => this.tmp(B('add', mt, z, a[2 * k + 1])));
      return a[0];
    });
  }

  // ---- showing values
  lit(s) {
    if (s.length === 1 && s.charCodeAt(0) < 128) this.callv('rt_put_char', [I(s.charCodeAt(0))]);
    else this.callv('rt_put_text', [this.text(s)]);
  }
  show(t, l, inner) {
    if (t === INT) this.callv('rt_put_int', [l[0]]);
    else if (t === I32 || t === BYTE) this.callv('rt_put_int', [this.ext(l[0])]);
    else if (t === FLOAT) this.callv('rt_put_float', [l[0]]);
    else if (t === F32) this.callv('rt_put_f32', [l[0]]);
    else if (t === BOOL) this.callv('rt_put_bool', [l[0]]);
    else if (t === TEXT) {
      if (inner) this.lit('"');
      this.callv('rt_put_text', [l[0]]);
      if (inner) this.lit('"');
    } else if (t.k === 'link') {
      this.lit(t.table.name + '#');
      const T = this.tmap.get(t.table),
        n = this.loc('i64');
      this.set(n, this.extu(l[0]));
      // after a `commit` that is only tried, the gaps are still there. The row shows the number that it would have
      // without them
      if (T.hid)
        this.iff(T.hid, () =>
          this.set(
            n,
            B(
              'sub',
              'i64',
              n,
              this.ext(this.call('rt_hidden', 'i32', [{ k: 'cptr', t: 'p', c: T.dead }, l[0], T.hid])),
            ),
          ),
        );
      this.callv('rt_put_int', [n]);
    } else if (t.k === 'opt')
      this.iff(
        this.present(t, l),
        () => this.show(t.of, t.of.k === 'link' ? l : l.slice(1), inner),
        () => this.lit('none'),
      );
    else if (t.k === 'list') this.callv(this.listFn('show', t.of), [l[0]]);
    else if (t.k === 'struct') {
      this.lit(t.d.name + '(');
      t.d.fields.forEach((f, i) => {
        this.lit((i ? ', ' : '') + f.name + ': ');
        this.show(f.t, l.slice(t.off[i], t.off[i] + this.ty.leaves(f.t).length), true);
      });
      this.lit(')');
    } else if (t.k === 'enum')
      t.d.variants.forEach((v, vi) =>
        this.iff(cmp('eq', l[0], I(vi)), () => {
          this.lit(v.name);
          if (!v.fields.length) return;
          this.lit('(');
          v.fields.forEach((f, i) => {
            if (i) this.lit(', ');
            this.show(
              f.t,
              t.slots[vi][i].map(k => l[k]),
              true,
            );
          });
          this.lit(')');
        }),
      );
  }
  put(parts) {
    // parts: strings or {v, fmt}
    for (const p of parts) {
      if (typeof p === 'string') {
        if (p) this.lit(p);
        continue;
      }
      const f = p.fmt,
        l = p.v.l;
      if (f?.width) this.callv('rt_pad_begin', []);
      if (f && f.prec >= 0)
        this.callv('rt_put_fixed', [
          p.v.t === FLOAT
            ? l[0]
            : p.v.t === F32
              ? U('promote', 'f64', l[0])
              : U(p.v.t === INT ? 'i2f' : 'w2f', 'f64', l[0]),
          I(f.prec),
        ]);
      else this.show(p.v.t, l);
      if (f?.width) this.callv('rt_pad_end', [I(f.width), I(f.left ? 1 : f.zeros ? 2 : 0)]);
    }
  }
  parts(h) {
    const ps = h.parts,
      es = ps.filter(p => typeof p !== 'string'),
      vs = this.evs(es.map(p => p.e));
    let k = 0;
    return ps.map(p => {
      if (typeof p === 'string') return p;
      const v = vs[k++];
      return { v: { t: p.e.t, l: this.use(v).map(e => this.atom(e)) }, fmt: p.fmt };
    });
  }
  eInterp(h) {
    const ps = this.parts(h);
    this.callv('rt_sb_begin', []);
    this.put(ps);
    return { l: [this.call('rt_sb_end', 'p', [])], own: true };
  }
  ePrint(h) {
    const flat = [];
    h.args.forEach((a, i) => {
      if (i) flat.push(' ');
      if (a.h === 'Interp') flat.push(...a.parts);
      else if (a.h === 'Text') flat.push(a.v);
      else flat.push({ e: a, fmt: null });
    });
    flat.push('\n');
    const m = [];
    for (const p of flat)
      if (typeof p === 'string' && typeof m[m.length - 1] === 'string') m[m.length - 1] += p;
      else m.push(p);
    this.put(this.parts({ parts: m }));
    return { l: [] };
  }
  eFail(h) {
    const m = this.use(this.ev(h.e))[0];
    this.callv('rt_fail', [m, I(this.line(h.pos))]);
    this.emit({ s: 'unreachable' });
    this.dead = true;
    return { l: [], own: true };
  }
  eAssert(h) {
    const c = this.tmp(this.scalar(h.c));
    this.iff(this.not(c), () => {
      this.push();
      if (h.e) this.callv('rt_fail', [this.use(this.ev(h.e))[0], I(this.line(h.pos))]);
      else this.callv('rt_trap', [I(5), I(this.line(h.pos)), J(0), J(0)]);
      this.pop();
    });
    return { l: [] };
  }

  // ---- built-in functions
  eB(h) {
    const f = h.f,
      ln = I(this.line(h.pos)),
      A = h.args;
    if (h.place) return this.mutator(h);
    if (f === 'first' || f === 'last') {
      const v = this.ev(A[0]),
        p = this.atom(this.use(v)[0]),
        el = A[0].t.of,
        d = this.dest(h.t),
        n = this.tmp(LEN(p));
      this.zeros(h.t).forEach((z, i) => this.set(d[i], z));
      this.iff(n, () => {
        const l = this.copy(
          el,
          this.loadAt(el, this.tmp(this.elem(p, f === 'first' ? I(0) : B('sub', 'i32', n, I(1)), el))),
        );
        if (el.k === 'link') this.set(d[0], l[0]);
        else {
          this.set(d[0], I(1));
          l.forEach((e, i) => this.set(d[i + 1], e));
        }
      });
      return { l: d, own: true };
    }
    if (f === 'contains') {
      const [xs, x] = this.evs(A),
        p = this.atom(this.use(xs)[0]),
        y = this.use(x).map(e => this.atom(e)),
        r = this.loc('i32'),
        el = A[0].t.of;
      this.set(r, I(0));
      this.blk(out =>
        this.forN(
          this.tmp(LEN(p)),
          i => {
            const l = this.loadAt(el, this.tmp(this.elem(p, i, el)));
            this.iff(this.eq(el, l, y), () => {
              this.set(r, I(1));
              this.br(out);
            });
          },
          'i32',
        ),
      );
      return { l: [r] };
    }
    const vs = this.evs(A),
      a = vs.map(v => this.use(v)[0]),
      t = h.t,
      mt = t === UNIT || !isNum(t) ? null : this.ty.leaves(t)[0].mt,
      one = e => ({ l: [this.tmp(e)] }),
      txt = (fn, ...as) => ({ l: [this.call(fn, 'p', as)], own: true });
    switch (f) {
      case 'len':
        return one(A[0].t === TEXT ? this.ext({ k: 'tlen', t: 'i32', p: a[0] }) : this.ext(LEN(a[0])));
      case 'byte_at':
        return { l: [this.call('rt_text_byte', 'i64', [...a, ln])] };
      case 'slice': {
        if (A[0].t === TEXT) return txt('rt_text_slice', a[0], a[1], a[2] || C('i64', -(2n ** 63n)), ln);
        const p = this.atom(a[0]),
          n = this.tmp(this.ext(LEN(p))),
          x = this.atom(a[1]),
          y = a[2] ? this.atom(a[2]) : n,
          el = t.of,
          st = J(this.layout(el).stride);
        this.iff(B('or', 'i32', cmp('lt', x, J(0)), cmp('gt', x, n)), () => this.callv('rt_trap', [I(1), ln, x, n]));
        this.iff(B('or', 'i32', cmp('lt', y, x), cmp('gt', y, n)), () => this.callv('rt_trap', [I(1), ln, y, n]));
        const m = this.tmp(B('sub', 'i64', y, x)),
          q = this.call('rt_list_new', 'p', [st, m, I(0)]);
        this.iff(cmp('gt', m, J(0)), () => {
          this.emit({ s: 'copy', d: EA(q, I(0), 1), a: this.elem(p, x, el), n: B('mul', 'i64', m, st) });
          if (this.heap(el))
            this.forN(
              this.tmp(U('wrap', 'i32', m)),
              i => {
                const e = this.tmp(this.elem(q, i, el));
                this.storeAt(el, e, this.copy(el, this.loadAt(el, e)));
              },
              'i32',
            );
        });
        return { l: [q], own: true };
      }
      case 'join':
        return txt('rt_join', ...a);
      case 'text_lower':
        return txt('rt_text_case', a[0], I(0));
      case 'text_upper':
        return txt('rt_text_case', a[0], I(1));
      case 'text_trim':
        return txt('rt_text_trim', a[0]);
      case 'text_contains':
        return one(cmp('ge', this.call('rt_text_find', 'i64', a), J(0)));
      case 'text_starts_with':
        return { l: [this.call('rt_text_starts', 'i32', a)] };
      case 'text_ends_with':
        return { l: [this.call('rt_text_ends', 'i32', a)] };
      case 'text_find': {
        const r = this.call('rt_text_find', 'i64', a),
          ok = this.tmp(cmp('ge', r, J(0)));
        return { l: [ok, this.tmp({ k: 'sel', t: 'i64', c: ok, a: r, b: J(0) })] };
      }
      case 'text_split':
        return txt('rt_text_split', ...a);
      case 'text_lines':
        return txt('rt_text_cut', a[0], I(0));
      case 'text_words':
        return txt('rt_text_cut', a[0], I(1));
      case 'text_chars':
        return txt('rt_text_cut', a[0], I(2));
      case 'text_replace':
        return txt('rt_text_replace', ...a);
      case 'text_repeat':
        return txt('rt_text_repeat', ...a, ln);
      case 'text_to_int': {
        const r = this.call('rt_text_to_int', 'i64', a);
        return { l: [this.call('rt_ok', 'i32', []), r] };
      }
      case 'text_to_float': {
        const r = this.call('rt_text_to_float', 'f64', a);
        return { l: [this.call('rt_ok', 'i32', []), r] };
      }
      case 'sqrt':
      case 'floor':
      case 'ceil':
        return one(U(f, mt, a[0]));
      case 'round': {
        const x = this.atom(a[0]),
          r = this.tmp(U('trunc', mt, x)),
          d = this.tmp(U('abs', mt, B('sub', mt, x, r)));
        return one({
          k: 'sel',
          t: mt,
          c: cmp('ge', d, C(mt, 0.5)),
          a: B('add', mt, r, { k: 'sel', t: mt, c: cmp('lt', x, C(mt, 0)), a: C(mt, -1), b: C(mt, 1) }),
          b: r,
        });
      }
      case 'abs': {
        if (isFloat(t)) return one(U('abs', mt, a[0]));
        const x = this.atom(a[0]);
        return one({
          k: 'sel',
          t: mt,
          c: cmp('lt', x, C(mt, mt === 'i64' ? 0n : 0)),
          a: this.num('-', t, C(mt, mt === 'i64' ? 0n : 0), x, h.pos),
          b: x,
        });
      }
      case 'min':
      case 'max': {
        const x = this.atom(a[0]),
          y = this.atom(a[1]);
        return one({ k: 'sel', t: mt, c: cmp(f === 'min' ? 'lt' : 'gt', x, y), a: x, b: y });
      }
      case 'clamp': {
        const x = this.atom(a[0]),
          lo = this.atom(a[1]),
          hi = this.atom(a[2]),
          m = this.tmp({ k: 'sel', t: mt, c: cmp('lt', x, lo), a: lo, b: x });
        return one({ k: 'sel', t: mt, c: cmp('gt', m, hi), a: hi, b: m });
      }
      case 'dot':
        return one(vs[0].l.map((x, i) => B('mul', mt, x, vs[1].l[i])).reduce((x, y) => B('add', mt, x, y)));
      case 'sin':
      case 'cos':
      case 'tan':
      case 'exp':
      case 'ln':
      case 'pow':
      case 'atan2':
        return { l: [this.call('rt_' + f, 'f64', a)] };
      case 'rand':
        return { l: [this.call('rt_rand', 'f64', [])] };
      case 'rand_int':
        return { l: [this.call('rt_rand_int', 'i64', [a[0], ln])] };
      case 'seed':
        this.callv('rt_seed', a);
        return { l: [] };
      case 'seed_now':
        return { l: [this.call('rt_seed_now', 'i64', [])] };
      case 'clock':
        return { l: [this.call('rt_clock', 'f64', [])] };
      case 'input':
        return txt('rt_input');
      case 'args':
        return txt('rt_args');
      case 'read_file': {
        const r = this.call('rt_file_read', 'p', a);
        return { l: [this.call('rt_ok', 'i32', []), r], own: true };
      }
      case 'write_file':
      case 'append_file':
        return { l: [this.call('rt_file_write', 'i32', [...a, I(f === 'append_file' ? 1 : 0)])] };
      case 'touching':
        return { l: [this.call('rt_touching', 'i32', [])] };
      case 'screen_w':
      case 'screen_h':
      case 'touch_x':
      case 'touch_y':
        return { l: [this.call('rt_' + f, 'f64', [])] };
    }
    if (f.startsWith('draw_')) {
      this.callv('rt_' + f, a);
      return { l: [] };
    }
    throw new Error('builtin ' + f);
  }
  mutator(h) {
    const f = h.f,
      el = h.place.t.of,
      ln = I(this.line(h.pos)),
      st = this.layout(el).stride,
      y = this.layout(el);
    const args = h.args.map(a => {
        const v = this.ev(a),
          l = (this.heap(a.t) ? this.take(v) : v.l).map(e => this.tmp(e));
        return { t: a.t, l, e: this.heap(a.t) ? this.hold(a.t, l) : null };
      }),
      pl = this.path(h.place, true),
      p = this.loc('p');
    this.set(p, this.load(pl).l[0]);
    const save = () => this.storeRaw(pl, [p]);
    args.forEach(a => {
      if (a.e) a.e.gone = true;
    });
    if (f === 'push') {
      this.pushTo(el, p, args[0].l);
      save();
      return { l: [] };
    }
    if (f === 'extend') {
      this.extend(el, p, args[0].l[0]);
      save();
      return { l: [] };
    }
    const n = this.tmp(LEN(p));
    if (f === 'pop') {
      const d = this.dest(h.t);
      this.zeros(h.t).forEach((z, i) => this.set(d[i], z));
      this.iff(n, () => {
        const m = this.tmp(B('sub', 'i32', n, I(1))),
          l = this.loadAt(el, this.tmp(this.elem(p, m, el)));
        this.st('i32', p, 0, m);
        if (el.k === 'link') this.set(d[0], l[0]);
        else {
          this.set(d[0], I(1));
          l.forEach((e, i) => this.set(d[i + 1], e));
        }
      });
      return { l: d, own: true };
    }
    if (f === 'clear') {
      this.callv(this.listFn('drop', el), [p]);
      this.storeRaw(pl, [NULL]);
      return { l: [] };
    }
    const chk = (i, lim) => this.emit({ s: 'chk', i, n: lim, line: ln.v });
    if (f === 'insert') {
      const i = args[0].l[0];
      chk(i, this.tmp(B('add', 'i32', n, I(1))));
      this.pushTo(el, p, args[1].l);
      const e = this.tmp(this.elem(p, i, el));
      this.emit({
        s: 'copy',
        d: { k: 'ea', t: 'p', p: e, i: I(1), st },
        a: { k: 'ea', t: 'p', p: e, i: I(0), st },
        n: B('mul', 'i64', B('sub', 'i64', this.ext(n), i), J(st)),
      });
      this.storeAt(el, e, args[1].l);
      save();
      return { l: [] };
    }
    if (f === 'remove') {
      const i = args[0].l[0];
      chk(i, n);
      const e = this.tmp(this.elem(p, i, el)),
        l = this.loadAt(el, e);
      this.emit({
        s: 'copy',
        d: { k: 'ea', t: 'p', p: e, i: I(0), st },
        a: { k: 'ea', t: 'p', p: e, i: I(1), st },
        n: B('mul', 'i64', B('sub', 'i64', B('sub', 'i64', this.ext(n), i), J(1)), J(st)),
      });
      this.st('i32', p, 0, B('sub', 'i32', n, I(1)));
      return { l, own: true };
    }
    if (f === 'swap') {
      const [i, j] = [args[0].l[0], args[1].l[0]];
      chk(i, n);
      chk(j, n);
      const a = this.tmp(this.elem(p, i, el)),
        b = this.tmp(this.elem(p, j, el)),
        x = this.loadAt(el, a),
        z = this.loadAt(el, b);
      this.storeAt(el, a, z);
      this.storeAt(el, b, x);
      return { l: [] };
    }
    if (f === 'reverse') {
      const m = this.tmp(B('shr', 'i32', n, I(1)));
      this.forN(
        m,
        i => {
          const a = this.tmp(this.elem(p, i, el)),
            b = this.tmp(this.elem(p, this.tmp(B('sub', 'i32', B('sub', 'i32', n, I(1)), i)), el)),
            x = this.loadAt(el, a),
            z = this.loadAt(el, b);
          this.storeAt(el, a, z);
          this.storeAt(el, b, x);
        },
        'i32',
      );
      return { l: [] };
    }
    if (f === 'sort') {
      this.callv('rt_sort', [p, I(SORTKIND(el))]);
      return { l: [] };
    }
    throw new Error('mutator ' + f);
  }

  // ---- generated table code
  usesTable(T) {
    T.used = true;
  }
  hash(T, ls) {
    let h = J(s64(HS));
    const lv = T.d.keys.flatMap(k => this.ty.leaves(k.t));
    lv.forEach((l, i) => {
      const x =
        l.kind === 'text'
          ? this.call('rt_text_hash', 'i64', [ls[i]])
          : l.mt === 'i64'
            ? ls[i]
            : l.mt === 'r'
              ? this.extu(ls[i])
              : this.ext(ls[i]);
      const m = this.tmp(B('mul', 'i64', B('xor', 'i64', h, x), J(s64(HK))));
      h = this.tmp(B('xor', 'i64', m, B('shru', 'i64', m, J(32))));
    });
    return this.tmp(U('wrap', 'i32', h));
  }
  keyCols(T) {
    return T.d.keys.flatMap(k => T.f.get(k));
  }
  keyEq(T, r, ls) {
    const lv = T.d.keys.flatMap(k => this.ty.leaves(k.t));
    let e = null;
    this.keyCols(T).forEach((c, i) => {
      const x = this.tmp(CO(c, r)),
        q = lv[i].kind === 'text' ? this.call('rt_text_eq', 'i32', [x, ls[i]]) : cmp('eq', x, ls[i]);
      e = e ? this.tmp(B('and', 'i32', e, q)) : q;
    });
    return this.tmp(e);
  }
  // offset -8 below undoes the list header
  slotAt(T, i) {
    return { k: 'ea', t: 'p', p: T.h, i, st: 8 };
  }
  entry(T, i) {
    return this.tmp(LD('i64', this.slotAt(T, i), 0));
  }
  probe(T, h, hit, empty) {
    // walk the hash chain for h
    const i = this.loc('i32'),
      mask = this.tmp(B('sub', 'i32', T.hc, I(1)));
    this.set(i, B('and', 'i32', h, mask));
    this.loop(top => {
      const e = this.entry(T, i);
      this.iff(cmp('eq', e, J(-1)), () => empty(i));
      if (hit)
        this.iff(cmp('eq', U('wrap', 'i32', B('shru', 'i64', e, J(32))), h), () => hit(this.tmp(U('i2r', 'r', e))));
      this.set(i, B('and', 'i32', B('add', 'i32', i, I(1)), mask));
      this.br(top);
    });
  }
  packed(h, r) {
    return B('or', 'i64', B('shl', 'i64', this.extu(U('w2r', 'r', h)), J(32)), this.extu(r));
  }
  tableFns(T) {
    const d = T.d,
      N = T.name,
      lv = d.fields.filter(f => !f.back).flatMap(f => this.ty.leaves(f.t)),
      keyed = d.keys.length > 0,
      kl = d.keys.flatMap(k => this.ty.leaves(k.t));
    const here = (r, same) => (this.hidden(T) ? B('and', 'i32', same, this.shown(T, r)) : same); // a hidden row stays in the index, so that `reject` has nothing to put back there. It doesn't count
    if (T.usedNew) {
      this.func(`tb$${N}$grow`, [], [], () => {
        const c = this.call('rt_next_cap', 'i32', [T.cap]);
        for (const x of T.stores) this.emit({ s: 'cgrow', c: x, cap: T.cap, n: c });
        this.gset(T.cap, c);
      });
      for (const u of T.usedNewU ? ['', '$u'] : [''])
        this.func(`tb$${N}$new${u}`, [...lv.map(l => l.mt), ...(keyed ? ['i32'] : [])], ['r'], ps => {
          this.trail = !!u;
          const n = this.tmp(T.n),
            r = this.tmp(U('w2r', 'r', n));
          this.iff(cmp('eq', n, T.cap), () => this.callv(`tb$${N}$grow`, []));
          let k = 0;
          for (const f of d.fields) if (!f.back) for (const c of T.f.get(f)) this.cst(c, r, ps[k++]);
          if (T.dead) this.cst(T.dead, r, I(0));
          for (const f of d.fields) if (f.back) this.cst(T.f.get(f).list, r, J(0));
          this.gset(T.n, B('add', 'i32', n, I(1)));
          if (keyed) {
            if (T.guess && T.usedFind)
              this.iff(this.not(n), () => this.gset(T.guess, this.keyCols(T).map(c => CO(c, r))[0]));
            this.iff(cmp('gt', B('mul', 'i64', this.ext(this.tmp(T.n)), J(2)), this.ext(T.hc)), () => {
              this.callv(`tb$${N}$rehash`, [n]);
              if (T.guess && T.usedFind && !u) this.callv(`tb$${N}$guess`, [T.n]);
            }); // not inside an `attempt`: its rows may go again
            const ks = this.keyCols(T).map(c => this.tmp(CO(c, r))),
              h = this.hash(T, ks);
            this.blk(ok =>
              this.probe(
                T,
                h,
                q =>
                  this.iff(here(q, this.keyEq(T, q, ks)), () =>
                    this.callv('rt_trap', [I(6), ps[ps.length - 1], J(0), J(0)]),
                  ),
                i => {
                  this.st('i64', this.slotAt(T, i), 0, this.packed(h, r));
                  this.br(ok);
                },
              ),
            );
          }
          for (const f of d.fields) if (f.chain) this.callv(this.chainFn(f), [r, CO(T.f.get(f)[0], r)]);
          this.ret([r]);
        });
    }
    if (keyed && (T.usedNew || this.usesCommit))
      this.func(`tb$${N}$rehash`, ['i32'], [], ([n]) => {
        // rebuild the index over the first n rows
        this.iff(T.hc, () => this.callv('rt_free', [T.h, B('mul', 'i64', this.ext(T.hc), J(8))]));
        const c = this.loc('i32');
        this.set(c, I(64));
        this.blk(e =>
          this.loop(t => {
            this.brif(cmp('gt', this.ext(c), B('mul', 'i64', this.ext(n), J(3))), e);
            this.set(c, B('shl', 'i32', c, I(1)));
            this.br(t);
          }),
        );
        const sz = this.tmp(B('mul', 'i64', this.ext(c), J(8)));
        this.gset(T.h, this.call('rt_alloc', 'p', [sz]));
        this.gset(T.hc, c);
        this.emit({ s: 'fill', p: T.h, v: 255, n: sz });
        this.forN(n, r => {
          const h = this.hash(
            T,
            this.keyCols(T).map(x => this.tmp(CO(x, r))),
          );
          this.blk(ok =>
            this.probe(T, h, null, i => {
              this.st('i64', this.slotAt(T, i), 0, this.packed(h, r));
              this.br(ok);
            }),
          );
        });
      });
    if (T.guess && T.usedFind)
      this.func(`tb$${N}$guess`, ['i32'], [], ([n]) => {
        // look at up to 64 rows and take the difference between key and row that comes up most often in a row. A
        // deletion near the start moves all rows behind it, but by the same number
        const wide = kl[0].mt === 'i64',
          t = kl[0].mt,
          num = v => (wide ? J(v) : I(v)),
          none = wide ? J(-(2n ** 63n)) : I(-(2 ** 31)),
          few = this.tmp(cmp('lt', n, I(64))),
          m = this.tmp({ k: 'sel', t: 'i32', c: few, a: n, b: I(64) }),
          best = this.loc('i32'),
          run = this.loc('i32'),
          last = this.loc(t),
          to = this.loc(t);
        this.set(best, I(0));
        this.set(run, I(0));
        this.set(last, num(0));
        this.set(to, none);
        this.forN(
          m,
          j => {
            const at = this.tmp({
                k: 'sel',
                t: 'i32',
                c: few,
                a: j,
                b: U('wrap', 'i32', B('shru', 'i64', B('mul', 'i64', this.ext(j), this.ext(n)), J(6))),
              }),
              by = this.tmp(B('sub', t, CO(this.keyCols(T)[0], U('w2r', 'r', at)), wide ? this.ext(at) : at));
            this.iff(
              cmp('eq', by, last),
              () => this.set(run, B('add', 'i32', run, I(1))),
              () => {
                this.set(run, I(1));
                this.set(last, by);
              },
            );
            this.iff(cmp('gt', run, best), () => {
              this.set(best, run);
              this.set(to, by);
            });
          },
          'i32',
        );
        this.iff(cmp('lt', B('mul', 'i32', best, I(8)), m), () => this.set(to, none));
        this.gset(T.guess, to); // a wrong guess costs a look for nothing. When fewer than one in eight would be right, no key gets past the first comparison
      });
    if (T.usedFind)
      for (const u of T.usedFindU ? ['', '$u'] : [''])
        this.func(
          `tb$${N}$find${u}`,
          kl.map(l => l.mt),
          ['r'],
          ks => {
            this.trail = !!u;
            if (T.guess) {
              // whole numbers often go up by one from row to row. Then the row is known, and one look shows whether it
              // is the right one
              const wide = kl[0].mt === 'i64',
                key = this.keyCols(T)[0],
                i = this.tmp(B('sub', kl[0].mt, ks[0], T.guess)); // it may wrap around: the look comes after it
              this.iff(cmp('ge', i, wide ? J(0) : I(0)), () =>
                this.iff(cmp('lt', i, wide ? this.ext(T.n) : T.n), () => {
                  const r = this.tmp(U(wide ? 'i2r' : 'w2r', 'r', i));
                  this.iff(here(r, cmp('eq', CO(key, r), ks[0])), () => this.ret([r]));
                }),
              );
            }
            this.iff(this.not(T.hc), () => this.ret([NIL]));
            const h = this.hash(T, ks);
            this.probe(
              T,
              h,
              q => this.iff(here(q, this.keyEq(T, q, ks)), () => this.ret([q])),
              () => this.ret([NIL]),
            );
          },
        );
  }
  // the functions that keep back-links up to date, each with a version for use inside `attempt`
  linkFn(f, kind, body) {
    const u = this.trail;
    return this.later(`tb$${this.tmap.get(f.owner).name}$${f.name}$${kind}${u ? '$u' : ''}`, ['r', 'r'], [], ps => {
      this.trail = u;
      body(ps, (c, i, e) => {
        this.touch(c, i);
        this.cst(c, i, e);
      });
    });
  }
  chainFn(f) {
    // append row r to the list of target t
    const T = this.tmap.get(f.chain.owner),
      pos = this.tmap.get(f.owner).pos.get(f),
      { list, pool: P } = T.f.get(f.chain);
    this.usesTable(T);
    return this.linkFn(f, 'link', ([r, t], put) => {
      this.iff(cmp('eq', t, NIL), () => this.ret());
      const x = this.loc('i64'),
        n = this.loc('i32'),
        at = this.loc('i32'),
        m = this.loc('i32'),
        see = e => {
          this.set(x, e);
          this.set(n, this.used(x));
          this.set(at, this.place(x));
        };
      see(CO(list, t));
      this.set(m, I(0));
      this.iff(at, () => this.set(m, this.minusRoom(this.items(P, at))));
      const full = this.trail ? n : B('add', 'i32', n, B('shr', 'i32', n, I(4)));
      this.iff(cmp('ge', m, B('sub', 'i32', I(0), full)), () => {
        const room = this.loc('i32'),
          most = this.long - 1;
        this.set(room, this.roomFor(this.size(P, x)));
        // in an `attempt`, a short list stays short for as long as it would outside: the place of each row in a long one
        // would have to be saved
        if (this.trail)
          this.iff(this.not(this.isLong(x)), () =>
            this.iff(B('and', 'i32', cmp('gt', room, I(most)), cmp('lt', n, I(most - (most >> 4)))), () =>
              this.set(room, I(most)),
            ),
          );
        see(this.call(this.moveFn(f), 'i64', [t, room]));
      }); // a list keeps some room to spare, so that an `attempt` that adds to it doesn't have to copy it each time
      this.setItem(this.items(P, at), n, r);
      this.iff(this.isLong(x), () => put(pos, r, n));
      put(list, t, B('add', 'i64', x, J(1)));
    });
  }
  cutFn(f) {
    // take row r out of the list of its old target o
    const T = this.tmap.get(f.chain.owner),
      pos = this.tmap.get(f.owner).pos.get(f),
      { list, pool: P } = T.f.get(f.chain);
    this.usesTable(T);
    return this.linkFn(f, 'cut', ([r, o], put) => {
      const x = this.loc('i64'),
        n = this.used(CO(list, o));
      this.set(x, CO(list, o));
      this.iff(this.isLong(x), () => {
        const at = this.place(x),
          p = this.items(P, at),
          k = this.tmp(CO(pos, r)),
          h = this.tmp(B('add', 'i32', this.holesAt(P, at), I(1))),
          note = (i, e) => put(P.row, this.tmp(U('w2r', 'r', i)), e);
        note(B('add', 'i32', at, B('add', 'i32', k, I(1))), NIL);
        note(B('sub', 'i32', at, I(1)), U('w2r', 'r', this.tmp(this.noted(h))));
        this.iff(cmp('eq', k, this.firstAt(P, at)), () => {
          const i = this.loc('i32');
          this.set(i, k);
          this.blk(end =>
            this.loop(top => {
              this.set(i, B('add', 'i32', i, I(1)));
              this.brif(cmp('ge', i, n), end);
              this.brif(cmp('ne', this.tmp(this.item(p, i)), NIL), end);
              this.br(top);
            }),
          );
          note(B('sub', 'i32', at, I(2)), U('w2r', 'r', this.tmp(this.noted(i))));
        });
        if (this.trail)
          this.iff(cmp('ge', h, B('sub', 'i32', n, B('shr', 'i32', n, I(2)))), () =>
            put(list, o, this.call(this.moveFn(f), 'i64', [o, this.roomFor(this.tmp(B('sub', 'i32', n, h)))])),
          );
        else this.iff(cmp('gt', h, B('shr', 'i32', n, I(1))), () => this.callv(this.closeFn(f), [o]));
        this.ret();
      });
      if (this.trail) {
        const at = this.place(x),
          p = this.items(P, at);
        this.iff(cmp('eq', this.tmp(this.item(p, I(0))), r), () => {
          // the first item: the list begins one place later, with room for one less
          this.iff(cmp('ge', at, this.since(P)), () => {
            const m = this.minusRoom(p);
            this.setItem(p, I(0), {
              k: 'sel',
              t: 'i32',
              c: cmp('lt', m, I(0)),
              a: B('add', 'i32', m, I(1)),
              b: I(0),
            });
          });
          put(list, o, B('add', 'i64', x, J(2 ** 32 - 1)));
          this.ret();
        });
        this.iff(cmp('lt', at, this.since(P)), () => {
          const a = this.roomFor(n),
            most = I(this.long - 1);
          this.set(
            x,
            this.call(this.moveFn(f), 'i64', [o, this.tmp({ k: 'sel', t: 'i32', c: cmp('lt', a, most), a, b: most })]),
          );
        });
      }
      this.callv('rt_unlist', [this.items(P, this.place(x)), n, r]);
      put(list, o, B('sub', 'i64', x, J(1)));
    });
  }
  closeFn(f) {
    // close the holes in the long list of target t. Not for use inside an `attempt`
    const pos = this.tmap.get(f.owner).pos.get(f),
      { list, pool: P } = this.tmap.get(f.chain.owner).f.get(f.chain);
    return this.later(`tb$${P.name}$close`, ['r'], [], ([t]) => {
      const x = this.tmp(CO(list, t)),
        at = this.place(x),
        p = this.items(P, at),
        n = this.pack(p, this.used(x), p, (r, i, k) => this.cst(pos, r, k));
      for (const i of [1, 2]) this.st('i32', this.items(P, B('sub', 'i32', at, I(i))), 0, I(-1));
      this.cst(list, t, this.listAt(at, n, I(1)));
    });
  }
  moveFn(f) {
    // copy the list of target t to the end of the pool, without its holes. There it has room for `room` items. The
    // caller notes the new number
    const T = this.tmap.get(f.chain.owner),
      pos = this.tmap.get(f.owner).pos.get(f),
      { list, pool: P } = T.f.get(f.chain),
      u = this.trail;
    return this.later(`tb$${P.name}$move${u ? '$u' : ''}`, ['r', 'i32'], ['i64'], ([t, room]) => {
      this.trail = u;
      const long = this.tmp(cmp('ge', room, I(this.long))),
        head = this.tmp({ k: 'sel', t: 'i32', c: long, a: I(3), b: I(1) });
      this.iff(this.not(P.n), () => this.gset(P.n, I(1)));
      const end = () => this.tmp(B('add', 'i64', this.ext(P.n), B('add', 'i64', this.ext(room), this.ext(head)))),
        short = () => cmp('gt', end(), this.ext(P.cap));
      // before the pool grows, `tidy` looks for gaps. It goes through all rows of the table, so that pays only if more
      // places than that may be gaps. Inside an `attempt` only those count that are newer than the attempt, and they
      // have to be most of the pool
      const newer = this.tmp(B('sub', 'i32', P.n, u ? this.since(P) : I(0))),
        many = cmp('gt', newer, T.n),
        tidy = () =>
          this.iff(
            !this.tidy ? I(1) : u ? B('and', 'i32', many, cmp('gt', newer, B('shr', 'i32', P.cap, I(1)))) : many,
            () => this.callv(this.tidyFn(f.chain), []),
          );
      if (!this.tidy) tidy();
      this.iff(short(), () => {
        if (this.tidy) tidy();
        this.iff(short(), () => this.callv(this.poolGrow(P), [end()]));
      });
      const at = this.tmp(B('sub', 'i32', B('add', 'i32', P.n, head), I(1))),
        x = this.tmp(CO(list, t)),
        n = this.loc('i32'),
        q = this.items(P, at);
      this.set(n, this.used(x));
      this.setRoom(q, room);
      this.gset(P.n, B('add', 'i32', B('add', 'i32', at, room), I(1)));
      this.iff(long, () => {
        for (const i of [1, 2]) this.st('i32', this.items(P, B('sub', 'i32', at, I(i))), 0, I(-1));
      });
      this.iff(n, () => {
        const p = this.items(P, this.place(x)),
          was = this.tmp(this.isLong(x));
        this.iff(
          B('or', 'i32', was, long),
          () =>
            this.set(
              n,
              this.pack(p, n, q, (r, i, k) =>
                this.iff(B('or', 'i32', this.not(was), cmp('ne', i, k)), () => {
                  this.touch(pos, r);
                  this.cst(pos, r, k);
                }),
              ),
            ),
          () => this.forN(n, i => this.setItem(q, i, this.tmp(this.item(p, i))), 'i32', { indep: true }),
        );
      });
      this.ret([this.tmp(this.listAt(at, n, long))]);
    });
  }
  afterFn(f) {
    // which row comes after row r in the list that r is in now, and at which place? `i`: r is probably there
    const R = this.tmap.get(f.owner),
      c = R.f.get(f)[0],
      { list, pool: P } = this.tmap.get(f.chain.owner).f.get(f.chain);
    return this.later(`tb$${P.name}$after`, ['r', 'i32'], ['r', 'i32'], ([r, i]) => {
      const t = this.tmp(CO(c, r));
      this.iff(cmp('eq', t, NIL), () => this.ret([NIL, I(0)]));
      const x = this.tmp(CO(list, t)),
        n = this.used(x),
        p = this.items(P, this.place(x)),
        k = this.loc('i32');
      this.iff(
        this.isLong(x),
        () => this.set(k, CO(R.pos.get(f), r)),
        () => {
          this.set(k, I(0));
          this.iff(cmp('lt', i, n), () => this.iff(cmp('eq', this.tmp(this.item(p, i)), r), () => this.set(k, i)));
          this.blk(found =>
            this.loop(top => {
              this.brif(cmp('eq', this.tmp(this.item(p, k)), r), found);
              this.set(k, B('add', 'i32', k, I(1)));
              this.br(top);
            }),
          );
        },
      );
      this.loop(top => {
        this.set(k, B('add', 'i32', k, I(1)));
        this.iff(cmp('ge', k, n), () => this.ret([NIL, I(0)]));
        const y = this.tmp(this.item(p, k));
        this.iff(cmp('ne', y, NIL), () => this.ret([y, k]));
        this.br(top);
      });
    });
  }
  poolGrow(P) {
    return this.later(`tb$${P.name}$grow`, ['i64'], [], ([need]) => {
      const c = this.loc('i32');
      this.set(c, P.cap);
      this.loop(top => {
        this.set(c, this.call('rt_next_cap', 'i32', [c]));
        this.brif(cmp('lt', this.ext(c), need), top);
      });
      this.emit({ s: 'cgrow', c: P.row.store, cap: P.cap, n: c });
      this.gset(P.cap, c);
    });
  }
  tidyFn(b) {
    // if more than a third of the pool of back field b is gaps, put its lists next to each other again, in the order of
    // their rows Inside an `attempt`, or when one begins inside another, only what was placed since the running one
    // began can move. No undo note speaks of those places: each holds a list as it was before some attempt, and that is
    // further down
    const T = this.tmap.get(b.owner),
      pos = this.tmap.get(b.link.owner).pos.get(b.link),
      { list, pool: P } = T.f.get(b),
      u = this.trail;
    return this.later(`tb$${P.name}$tidy${u ? '$u' : ''}`, [], [], () => {
      const from = this.loc('i32');
      this.set(from, I(1));
      if (u) this.iff(cmp('gt', this.since(P), I(1)), () => this.set(from, this.since(P)));
      // each list, with the room that it keeps. A list that moves inside an `attempt` keeps its holes too, so that no
      // row gets another place
      const lists = f =>
        this.forN(this.tmp(T.n), t => {
          const x = this.tmp(CO(list, t)),
            n = this.used(x),
            at = this.place(x);
          this.iff(cmp('ge', at, from), () =>
            this.iff(
              n,
              () => {
                const a = this.roomIn(this.items(P, at), n),
                  b = this.roomFor(u ? n : this.size(P, x)),
                  room = this.tmp({ k: 'sel', t: 'i32', c: cmp('lt', a, b), a, b }),
                  was = this.tmp(this.isLong(x)),
                  long = u ? was : this.tmp(cmp('ge', room, I(this.long)));
                f({ t, n, at, room, was, long, head: this.tmp({ k: 'sel', t: 'i32', c: long, a: I(3), b: I(1) }) });
              },
              () => this.cst(list, t, J(0)),
            ),
          );
        });
      const all = this.loc('i64'),
        next = this.loc('i32'),
        q = this.loc('p');
      this.set(all, J(0));
      lists(({ room, head }) => this.set(all, B('add', 'i64', all, B('add', 'i64', this.ext(room), this.ext(head)))));
      this.iff(
        this.tidy
          ? cmp('lt', B('mul', 'i64', all, J(3)), B('mul', 'i64', this.ext(B('sub', 'i32', P.n, from)), J(2)))
          : I(1),
        () => {
          const bytes = this.tmp(B('mul', 'i64', all, J(4))),
            cell = (p, i) => ({ k: 'ea', t: 'p', p, i, st: 4 });
          this.set(q, NULL);
          this.set(next, I(0));
          this.iff(cmp('ne', all, J(0)), () => this.set(q, this.call('rt_alloc', 'p', [bytes])));
          lists(({ t, n, at, room, was, long, head }) => {
            const i0 = this.tmp(B('sub', 'i32', B('add', 'i32', next, head), I(1))),
              to = this.tmp(cell(q, i0)),
              p = this.items(P, at),
              m = this.loc('i32');
            this.set(m, n);
            this.setRoom(to, room);
            this.iff(long, () => {
              this.st(
                'i32',
                cell(q, this.tmp(B('sub', 'i32', i0, I(1)))),
                0,
                u ? this.noted(this.holesAt(P, at)) : I(-1),
              );
              this.st(
                'i32',
                cell(q, this.tmp(B('sub', 'i32', i0, I(2)))),
                0,
                u ? this.noted(this.firstAt(P, at)) : I(-1),
              );
            });
            const copy = () =>
              this.forN(n, i => this.setItem(to, i, this.tmp(this.item(p, i))), 'i32', { indep: true });
            if (u) copy();
            else
              this.iff(
                was,
                () =>
                  this.set(
                    m,
                    this.pack(p, n, to, (r, i, k) => this.iff(cmp('ne', i, k), () => this.cst(pos, r, k))),
                  ),
                copy,
              );
            this.cst(list, t, this.listAt(this.tmp(B('add', 'i32', from, i0)), m, long));
            this.set(next, B('add', 'i32', B('add', 'i32', i0, room), I(1)));
          });
          this.iff(cmp('ne', all, J(0)), () => {
            this.forN(next, i => this.cst(P.row, this.tmp(B('add', 'i32', from, i)), LD('r', cell(q, i))), 'i32', {
              indep: true,
            });
            this.callv('rt_free', [q, bytes]);
          });
          this.gset(P.n, B('add', 'i32', from, next));
        },
      );
      this.gset(
        P.lim,
        B(
          'add',
          'i64',
          this.ext(P.n),
          this.tidy ? B('add', 'i64', this.ext(B('shr', 'i32', P.n, I(1))), this.ext(T.n)) : J(0),
        ),
      ); // the next look comes when there may be gaps enough to be worth going through all rows
    });
  }
  relink(f) {
    // change a link that has back-links
    const c = this.tmap.get(f.owner).f.get(f)[0],
      link = this.chainFn(f),
      cut = this.cutFn(f);
    return this.linkFn(f, 'set', ([r, t], put) => {
      const o = this.tmp(CO(c, r));
      this.iff(cmp('eq', o, t), () => this.ret());
      this.iff(cmp('ne', o, NIL), () => this.callv(cut, [r, o]));
      put(c, r, t);
      this.callv(link, [r, t]);
    });
  }
  unhashFn(T) {
    // take the newest row out of the index. It went into the first empty slot on its way, so emptying that slot leaves
    // the index as it was before
    return this.later(`tb$${T.name}$unhash`, ['r'], [], ([r]) => {
      const h = this.hash(
          T,
          this.keyCols(T).map(c => this.tmp(CO(c, r))),
        ),
        want = this.tmp(this.packed(h, r)),
        i = this.loc('i32'),
        mask = this.tmp(B('sub', 'i32', T.hc, I(1)));
      this.set(i, B('and', 'i32', h, mask));
      this.loop(top => {
        this.iff(cmp('eq', this.entry(T, i), want), () => {
          this.st('i64', this.slotAt(T, i), 0, J(-1));
          this.ret();
        });
        this.set(i, B('and', 'i32', B('add', 'i32', i, I(1)), mask));
        this.br(top);
      });
    });
  }

  unindex(T, holes) {
    // take the deleted rows out of the index, and give the others the numbers they are about to get
    const mask = this.tmp(B('sub', 'i32', T.hc, I(1))),
      next = i => B('and', 'i32', B('add', 'i32', i, I(1)), mask),
      far = (a, b) => B('and', 'i32', B('sub', 'i32', a, b), mask);
    holes(r => {
      const h = this.hash(
          T,
          this.keyCols(T).map(c => this.tmp(CO(c, r))),
        ),
        want = this.tmp(this.packed(h, r)),
        i = this.loc('i32'),
        j = this.loc('i32');
      this.set(i, B('and', 'i32', h, mask));
      this.blk(found =>
        this.loop(top => {
          this.brif(cmp('eq', this.entry(T, i), want), found);
          this.set(i, next(i));
          this.br(top);
        }),
      );
      this.set(j, i);
      // whoever comes behind it and may stand here moves up, so that no search ends too early
      this.blk(end =>
        this.loop(top => {
          this.set(j, next(j));
          const e = this.entry(T, j);
          this.brif(cmp('eq', e, J(-1)), end);
          this.iff(
            cmp(
              'ge',
              this.tmp(B('and', 'i32', far(j, U('wrap', 'i32', B('shru', 'i64', e, J(32)))), mask)),
              this.tmp(far(j, i)),
            ),
            () => {
              this.st('i64', this.slotAt(T, i), 0, e);
              this.set(i, j);
            },
          );
          this.br(top);
        }),
      );
      this.st('i64', this.slotAt(T, i), 0, J(-1));
    });
    const row = e => B('and', 'i64', e, J(0xffffffff)),
      put = (k, e) => this.st('i64', this.slotAt(T, k), 0, e),
      all = f => this.forN(this.tmp(T.hc), k => f(k, this.entry(T, k)), 'i32', { indep: true });
    this.iff(
      cmp('eq', T.nd, I(1)),
      () => {
        const gone = this.tmp(this.extu({ k: 'ld', t: 'r', w: 'r', p: T.ho, off: 0 }));
        all((k, e) =>
          put(k, B('sub', 'i64', e, this.extu(B('and', 'i32', cmp('ne', e, J(-1)), cmp('gt', row(e), gone))))),
        );
      },
      () => {
        const m = this.tmp(T.rm);
        all((k, e) => {
          // no question here: which slots are empty is nothing a processor could guess
          const none = this.tmp(cmp('eq', e, J(-1))),
            i = this.tmp({ k: 'sel', t: 'i64', c: none, a: J(0), b: row(e) }),
            to = this.extu({
              k: 'ld',
              t: 'r',
              w: 'r',
              p: { k: 'ea', t: 'p', p: m, i: U('i2r', 'r', i), st: 4 },
              off: 0,
            });
          put(k, { k: 'sel', t: 'i64', c: none, a: J(-1), b: B('or', 'i64', B('and', 'i64', e, J(-(2n ** 32n))), to) });
        });
      },
    );
  }

  // ---- commit: everything deleted disappears at once, and every link in the program is repaired
  dies(t) {
    return this.ck.dies(t);
  }
  doomed(t, ls) {
    // does this value name a deleted row (outside any optional or list)?
    if (t.k === 'link') {
      if (!this.mortal.has(t.table)) return null;
      const T = this.tmap.get(t.table),
        r = this.loc('i32');
      this.set(r, I(0));
      this.iff(cmp('ne', ls[0], NIL), () => this.set(r, CO(T.dead, ls[0])));
      return r;
    }
    if (t.k === 'struct') {
      let r = null;
      t.d.fields.forEach((f, i) => {
        if (!this.dies(f.t)) return;
        const x = this.doomed(f.t, ls.slice(t.off[i], t.off[i] + this.ty.leaves(f.t).length));
        if (x) r = r ? this.tmp(B('or', 'i32', r, x)) : x;
      });
      return r;
    }
    if (t.k === 'enum') {
      const r = this.loc('i32');
      this.set(r, I(0));
      t.d.variants.forEach((v, vi) => {
        if (!v.fields.some(f => this.dies(f.t))) return;
        this.iff(cmp('eq', ls[0], I(vi)), () =>
          v.fields.forEach((f, fi) => {
            if (!this.dies(f.t)) return;
            const x = this.doomed(
              f.t,
              t.slots[vi][fi].map(k => ls[k]),
            );
            if (x) this.set(r, B('or', 'i32', r, x));
          }),
        );
      });
      return r;
    }
    return null;
  }
  // Would a commit empty something inside this value: an optional, or an entry of a list? Whether the value itself is
  // lost is what `doomed` says
  loses(t, ls) {
    if (t.k === 'list')
      return this.movesList(t.of) ? this.tmp(this.call(this.listFn('loses', t.of), 'i32', [ls[0]])) : null;
    if (t.k === 'link' || !this.moves(t)) return null;
    if (t.k === 'opt' && t.of.k === 'link') return this.doomed(t.of, ls);
    const r = this.loc('i32'),
      or = xs => {
        for (const x of xs) if (x) this.set(r, B('or', 'i32', r, x));
      };
    this.set(r, I(0));
    if (t.k === 'opt')
      this.iff(ls[0], () => {
        const y = ls.slice(1);
        or([this.doomed(t.of, y), this.loses(t.of, y)]);
      });
    if (t.k === 'struct')
      t.d.fields.forEach((f, i) => or([this.loses(f.t, ls.slice(t.off[i], t.off[i] + this.ty.leaves(f.t).length))]));
    if (t.k === 'enum')
      t.d.variants.forEach((v, vi) =>
        this.iff(cmp('eq', ls[0], I(vi)), () =>
          v.fields.forEach((f, fi) =>
            or([
              this.loses(
                f.t,
                t.slots[vi][fi].map(k => ls[k]),
              ),
            ]),
          ),
        ),
      );
    return r;
  }
  // the links a value can't do without: where each sits, what it points at, and the enum cases it belongs to
  needs(t, at = k => k, when = []) {
    if (!this.dies(t)) return [];
    if (t.k === 'link') {
      const T = this.tmap.get(t.table);
      return T.used ? [{ i: at(0), T, when }] : [];
    }
    if (t.k === 'struct') return t.d.fields.flatMap((f, j) => this.needs(f.t, k => at(t.off[j] + k), when));
    if (t.k === 'enum')
      return t.d.variants.flatMap((v, vi) =>
        v.fields.flatMap((f, j) => this.needs(f.t, k => at(t.slots[vi][j][k]), [...when, [at(0), vi]])),
      );
    return [];
  }
  // Sweeping settles shallow cascades fast, but a deep one could need a sweep per level. So the rest is followed link
  // by link:
  // list who needs whom, once, and then visit every row that goes exactly once.
  follow(casc, mark) {
    const E = [];
    for (const [S, fs] of casc)
      for (const f of fs)
        for (const n of this.needs(f.t)) {
          let e = E.find(x => x.S === S && x.f === f && x.i === n.i && x.T === n.T);
          if (!e) E.push((e = { S, f, i: n.i, T: n.T, whens: [] }));
          e.whens.push(n.when);
        }
    if (!E.length) return; // all they need are rows of tables that never get any
    const X = [...new Set(E.map(e => e.T))],
      bytes = T => B('mul', 'i64', this.ext(T.n), J(4)),
      arr = T => this.call('rt_alloc', 'p', [bytes(T)]),
      cell = (p, i) => ({ k: 'ea', t: 'p', p, i, st: 4 }),
      at = (p, i) => ({ k: 'ld', t: 'r', w: 'r', p: cell(p, i), off: 0 });
    for (const e of E) {
      e.head = arr(e.T);
      this.emit({ s: 'fill', p: e.head, v: 255, n: bytes(e.T) });
      e.next = arr(e.S);
    }
    const Q = new Map(
        X.map(T => {
          const n = this.loc('i32');
          this.set(n, I(0));
          return [T, { p: arr(T), n }];
        }),
      ),
      push = (T, r) => {
        const q = Q.get(T);
        if (!q) return;
        this.st('r', cell(q.p, q.n), 0, r);
        this.set(q.n, B('add', 'i32', q.n, I(1)));
      };
    for (const [S] of casc)
      this.forN(this.tmp(S.n), r =>
        this.iff(this.not(this.tmp(CO(S.dead, r))), () => {
          for (const e of E)
            if (e.S === S)
              for (const when of e.whens) {
                const add = () => {
                  const l = this.tmp(CO(S.f.get(e.f)[e.i], r));
                  this.iff(cmp('ne', l, NIL), () => {
                    this.st('r', cell(e.next, r), 0, at(e.head, l));
                    this.st('r', cell(e.head, l), 0, r);
                  });
                };
                const go = k =>
                  k === when.length
                    ? add()
                    : this.iff(cmp('eq', this.tmp(CO(S.f.get(e.f)[when[k][0]], r)), I(when[k][1])), () => go(k + 1));
                go(0);
              }
        }),
      );
    for (const T of X) this.forN(this.tmp(T.n), r => this.iff(this.tmp(CO(T.dead, r)), () => push(T, r)));
    this.loop(top => {
      for (const T of X) {
        const q = Q.get(T);
        this.blk(empty =>
          this.loop(again => {
            this.brif(this.not(q.n), empty);
            this.set(q.n, B('sub', 'i32', q.n, I(1)));
            const t = this.tmp(at(q.p, q.n));
            for (const e of E)
              if (e.T === T) {
                const r = this.loc('r'),
                  S = e.S;
                this.set(r, at(e.head, t));
                this.blk(end =>
                  this.loop(next => {
                    this.brif(cmp('eq', r, NIL), end);
                    this.iff(this.not(this.tmp(CO(S.dead, r))), () => {
                      mark(S, r);
                      push(S, r);
                    });
                    this.set(r, at(e.next, r));
                    this.br(next);
                  }),
                );
              }
            this.br(again);
          }),
        );
      }
      let any = null;
      for (const T of X) {
        const n = Q.get(T).n;
        any = any ? this.tmp(B('or', 'i32', any, n)) : n;
      }
      this.brif(any, top);
    });
    for (const e of E) {
      this.callv('rt_free', [e.head, bytes(e.T)]);
      this.callv('rt_free', [e.next, bytes(e.S)]);
    }
    for (const T of X) this.callv('rt_free', [Q.get(T).p, bytes(T)]);
  }
  // the tables whose rows can go because of others, with the fields that decide it
  cascading() {
    return this.tables
      .filter(t => t.mortal && t.used)
      .map(T => [T, T.d.fields.filter(f => !f.back && this.dies(f.t))])
      .filter(x => x[1].length);
  }
  // Tables that take rows of each other along, in groups that have nothing to do with one another. In a `listed` group
  // each link that does it is a plain one with a back list
  groups(casc) {
    const G = [];
    for (const [T, fs] of casc) {
      const near = new Set([T, ...fs.flatMap(f => this.needs(f.t).map(n => n.T))]),
        old = G.filter(g => [...g.near].some(x => near.has(x))),
        g = { near, casc: [[T, fs]] };
      for (const o of old) {
        o.near.forEach(x => near.add(x));
        g.casc.unshift(...o.casc);
        G.splice(G.indexOf(o), 1);
      }
      G.push(g);
    }
    for (const g of G) g.listed = g.casc.every(([, fs]) => fs.every(f => f.chain && f.t.k === 'link'));
    return G;
  }
  // Goes through the back lists of the rows that go, and of those that go with them. So it looks at nothing else,
  // however large the tables are.
  // It pays only while few rows go: `seen` counts, and after one in eight the sweeps take over. They can start from any
  // state
  along(g, mark) {
    const D = [...g.near],
      all = this.tmp(
        D.map(T => T.n).reduce((a, b) => B('add', 'i64', a.t === 'i64' ? a : this.ext(a), this.ext(b)), J(0)),
      ),
      most = this.tidy ? this.tmp(B('shru', 'i64', all, J(3))) : J(2n ** 62n),
      seen = this.loc('i64'),
      p = this.loc('p'),
      done = this.loc('i32');
    this.set(done, I(0));
    this.set(p, NULL);
    this.set(
      seen,
      D.map(T => T.nd).reduce((a, b) => B('add', 'i64', a, this.ext(b)), J(0)),
    );
    const into = T => g.casc.flatMap(([S, fs]) => fs.filter(f => f.t.table === T.d).map(f => [S, f])),
      open = D.filter(T => into(T).length),
      no = new Map(open.map((T, i) => [T, i]));
    const push = (T, r) => {
      if (!no.has(T)) return;
      const n = this.tmp(LEN(p));
      this.iff({ k: 'full', t: 'i32', p, n }, () =>
        this.set(
          p,
          this.call('rt_list_grow', 'p', [p, J(8), B('add', 'i64', B('mul', 'i64', this.ext(n), J(2)), J(15))]),
        ),
      );
      this.st('i64', EA(p, n, 8), 8, B('or', 'i64', B('shl', 'i64', this.ext(I(no.get(T))), J(32)), this.extu(r)));
      this.st('i32', p, 0, B('add', 'i32', n, I(1)));
    };
    const visit = (T, t) => {
      for (const [S, f] of into(T)) {
        const { list, pool } = T.f.get(f.chain),
          x = this.tmp(CO(list, t));
        this.set(seen, B('add', 'i64', seen, this.extu(this.used(x))));
        this.eachIn(pool, x, r =>
          this.iff(this.not(this.tmp(CO(S.dead, r))), () => {
            mark(S, r);
            push(S, r);
          }),
        );
      }
    };
    this.blk(stop => {
      this.brif(cmp('gt', seen, most), stop);
      for (const T of open) this.iff(T.nd, () => this.marked(T, t => push(T, t), this.trail));
      this.blk(empty =>
        this.loop(top => {
          const n = this.tmp(LEN(p));
          this.brif(this.not(n), empty);
          this.brif(cmp('gt', seen, most), stop);
          const k = this.tmp(B('sub', 'i32', n, I(1))),
            e = this.tmp(LD('i64', EA(p, k, 8), 8)),
            t = this.tmp(U('i2r', 'r', e));
          this.st('i32', p, 0, k);
          if (open.length === 1) visit(open[0], t);
          else {
            const w = this.tmp(U('wrap', 'i32', B('shru', 'i64', e, J(32))));
            for (const T of open) this.iff(cmp('eq', w, I(no.get(T))), () => visit(T, t));
          }
          this.br(top);
        }),
      );
      this.set(done, I(1));
    });
    this.callv('rt_list_free', [p, J(8)]);
    return done;
  }
  // A row that needs a deleted row is marked too, until nothing changes. The answer is how many rows that were. `u`:
  // write the marks down, so that an `attempt` can take them back
  genCascade(u) {
    const casc = this.cascading(),
      dead = G('i32', 'relva_dead');
    this.func(u ? 'relva_cascade$u' : 'relva_cascade', [], ['i32'], () => {
      this.trail = u;
      const sum = this.loc('i32'),
        ch = this.loc('i32'),
        left = this.loc('i32'),
        mark = (T, r) => {
          this.touch(T.dead, r);
          this.cst(T.dead, r, I(1));
          this.gset(T.nd, B('add', 'i32', T.nd, I(1)));
          this.set(sum, B('add', 'i32', sum, I(1)));
        };
      this.set(sum, I(0));
      const sweep = casc => {
        this.set(left, I(this.sweeps));
        this.blk(settled => {
          this.loop(top => {
            this.set(ch, I(0));
            for (const [T, fs] of casc)
              this.forN(this.tmp(T.n), r => {
                this.iff(this.not(this.tmp(CO(T.dead, r))), () => {
                  let bad = null;
                  for (const f of fs) {
                    const x = this.doomed(
                      f.t,
                      T.f.get(f).map(c => this.tmp(CO(c, r))),
                    );
                    if (x) bad = bad ? this.tmp(B('or', 'i32', bad, x)) : x;
                  }
                  this.iff(bad, () => {
                    mark(T, r);
                    this.set(ch, I(1));
                  });
                });
              });
            this.brif(this.not(ch), settled);
            this.set(left, B('sub', 'i32', left, I(1)));
            this.brif(left, top);
          });
          this.follow(casc, mark);
        });
      };
      if (casc.length)
        this.iff(dead, () => {
          // none, if no row is ever made in the tables that could go along
          for (const g of this.groups(casc))
            if (g.listed)
              this.iff(g.near.size && [...g.near].map(T => T.nd).reduce((a, b) => B('or', 'i32', a, b)), () =>
                this.iff(this.not(this.along(g, mark)), () => sweep(g.casc)),
              );
            else sweep(g.casc);
        });
      this.ret([sum]);
    });
  }
  // The numbers of the marked rows of T. At least one is marked, and none that was hidden before is among them. In a
  // trial, the undo log says where they are. If it has more entries than a 64th of the rows, going through the table is
  // as fast, and in small tables always
  markedRows(T, trial) {
    const h = this.loc('p'),
      dead = { k: 'cptr', t: 'p', c: T.dead };
    this.set(h, NULL);
    if (trial) {
      const u = this.undoOf(T.dead);
      this.iff(cmp('le', LEN(this.tmp(u.log)), B('shr', 'i32', T.n, I(this.few))), () =>
        this.set(h, this.call('rt_marked', 'p', [dead, T.n, T.nd, u.log, I(u.size)])),
      );
    }
    this.iff(this.not(h), () => this.set(h, this.call('rt_holes', 'p', [dead, T.n, T.nd])));
    return h;
  }
  eachRow(h, n, f) {
    this.forN(
      n,
      k => f(this.tmp({ k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: h, i: k, st: 4 }, off: 0 })),
      'i32',
    );
  }
  // Do the `back` lists of the n marked rows in h hold less than an eighth of the rows of S, where the links are? Then
  // following them is quicker than going through S. How many rows are marked doesn't say it: one of two teams can have
  // a single member, or nearly all of them
  fewIn(list, h, n, S) {
    if (!this.tidy) return n;
    const most = this.tmp(B('shr', 'i32', S.n, I(3))),
      few = this.loc('i32');
    this.set(few, cmp('lt', n, most));
    this.iff(few, () => {
      const seen = this.loc('i64');
      this.set(seen, this.ext(n));
      this.eachRow(h, n, t => this.set(seen, B('add', 'i64', seen, this.extu(this.used(this.tmp(CO(list, t)))))));
      this.set(few, cmp('lt', seen, this.ext(most)));
    });
    return few;
  }
  marked(T, f, trial) {
    // goes through the rows of T that are marked. At least one is
    const n = this.tmp(T.nd),
      h = this.markedRows(T, trial);
    this.eachRow(h, n, f);
    this.callv('rt_free', [h, B('mul', 'i64', this.ext(n), J(4))]);
  }
  genDoomed(el) {
    this.func('relva_doomed', [], ['p'], () => {
      const p = this.loc('p'),
        of = d => d.label.slice(d.name.length);
      this.set(p, NULL);
      for (const T of this.tables)
        if (T.used) {
          if (T.mortal)
            this.iff(T.nd, () => this.pushTo(el, p, [this.text(T.d.label), this.ext(this.tmp(T.nd)), J(0)]));
          for (const f of T.d.fields)
            if (!f.back && this.ck.loosens(f.t, this.mortal)) {
              // in how many of the rows that stay would this field lose a link?
              const to = [...this.ty.rowsIn(f.t)].map(d => this.tmap.get(d)).filter(R => R.mortal && R.used);
              if (!to.length) continue;
              this.iff(
                to.map(R => R.nd).reduce((a, b) => this.tmp(B('or', 'i32', a, b))),
                () => {
                  const n = this.loc('i32'),
                    look = r => {
                      const x = this.loses(
                        f.t,
                        T.f.get(f).map(c => this.tmp(CO(c, r))),
                      );
                      if (x) this.iff(x, () => this.set(n, B('add', 'i32', n, I(1))));
                    };
                  this.set(n, I(0));
                  const all = () =>
                    this.forN(this.tmp(T.n), r =>
                      T.mortal ? this.iff(this.not(this.tmp(CO(T.dead, r))), () => look(r)) : look(r),
                    );
                  if (f.chain) {
                    // the back lists of the rows that go hold just the rows that lose this link
                    const R = to[0],
                      { list, pool } = R.f.get(f.chain),
                      one = () => this.set(n, B('add', 'i32', n, I(1)));
                    this.iff(R.nd, () => {
                      const nd = this.tmp(R.nd),
                        h = this.markedRows(R, !!R.dead.undo); // in an `attempt`, the undo log finds them quicker
                      this.iff(
                        this.fewIn(list, h, nd, T),
                        () =>
                          this.eachRow(h, nd, t =>
                            this.eachIn(pool, this.tmp(CO(list, t)), r =>
                              T.mortal ? this.iff(this.not(this.tmp(CO(T.dead, r))), one) : one(),
                            ),
                          ),
                        all,
                      );
                      this.callv('rt_free', [h, B('mul', 'i64', this.ext(nd), J(4))]);
                    });
                  } else all();
                  this.iff(n, () =>
                    this.pushTo(el, p, [this.text(`${T.d.name}.${f.name}${of(T.d)}`), J(0), this.ext(n)]),
                  );
                },
              );
            }
        }
      this.ret([p]);
    });
  }
  genCommit() {
    if (!this.mortal.size) return;
    const M = this.tables.filter(t => t.mortal && t.used),
      all = this.tables.filter(t => t.used),
      dead = G('i32', 'relva_dead'),
      fields = T => T.d.fields.filter(f => !f.back);
    this.func('relva_commit', [], [], () => {
      this.iff(this.not(dead), () => this.ret());
      // 1. a row that needs a deleted row goes too
      if (this.cascading().length) {
        this.cascades.add(false);
        this.tmp(this.call('relva_cascade', 'i32', []));
      }
      this.traceStep?.('Marked');
      // 2. list the holes and work out the new row numbers
      const holes = (T, f) =>
        this.forN(
          this.tmp(T.nd),
          k => f(this.tmp({ k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: T.ho, i: k, st: 4 }, off: 0 })),
          'i32',
        );
      for (const T of M)
        this.iff(T.nd, () => {
          this.gset(T.ho, this.call('rt_holes', 'p', [{ k: 'cptr', t: 'p', c: T.dead }, T.n, T.nd]));
          this.gset(T.rm, this.call('rt_renumber', 'p', [T.ho, T.nd, T.n]));
        });
      // every number of a row of T among the n in this column gets its new value. `links`: a link to a row that goes
      // becomes `none`
      const shift = (c, n, T, rows, links) =>
        this.callv('rt_shift', [{ k: 'cptr', t: 'p', c }, n, T.ho, T.nd, T.rm, rows, I(links ? 1 : 0)]);
      // Few rows go? Then each leaves the `back` lists that it is in, and one pass over all lists corrects the numbers.
      // That takes a third of the time that it takes to go from list to list. With more rows it wouldn't: see
      // `rt_shift`. And long lists are quick to go through as they are
      const cut = new Map();
      for (const T of all)
        for (const f of T.d.fields)
          if (f.back) {
            const R = this.tmap.get(f.link.owner),
              k = this.loc('i32');
            if (!R.mortal || !R.used) continue;
            cut.set(f, k);
            this.set(
              k,
              this.tidy
                ? B(
                    'and',
                    'i32',
                    cmp('le', R.nd, I(12)),
                    cmp('lt', this.ext(R.n), B('mul', 'i64', this.ext(T.n), J(this.long))),
                  )
                : I(1),
            );
            this.iff(R.nd, () =>
              this.iff(k, () =>
                holes(R, r => {
                  const t = this.tmp(CO(R.f.get(f.link)[0], r)),
                    go = () => this.callv(this.cutFn(f.link), [r, t]);
                  this.iff(cmp('ne', t, NIL), () =>
                    T.mortal ? this.iff(this.not(this.tmp(CO(T.dead, t))), go) : go(),
                  );
                }),
              ),
            );
          }
      // 3. repair links stored in columns
      for (const R of all)
        for (const f of fields(R)) {
          const cs = R.f.get(f),
            t = f.t,
            simple = t.k === 'link' || (t.k === 'opt' && t.of.k === 'link');
          if (!(this.moves(t) || (t.k === 'list' && this.movesList(t.of)))) continue;
          if (simple) {
            const T = this.tmap.get((t.k === 'link' ? t : t.of).table);
            if (!T.used) continue;
            this.iff(cmp('ne', T.rm, NULL), () => {
              if (cs[0].store.size === 4) return shift(cs[0], R.n, T, T.n, true);
              const m = this.tmp(T.rm);
              this.forN(
                this.tmp(R.n),
                r => {
                  const x = this.tmp(CO(cs[0], r)),
                    go = () =>
                      this.cst(cs[0], r, {
                        k: 'ld',
                        t: 'r',
                        w: 'r',
                        p: { k: 'ea', t: 'p', p: m, i: x, st: 4 },
                        off: 0,
                      });
                  if (t.k === 'link') go();
                  else this.iff(cmp('ne', x, NIL), go);
                },
                'r',
                { indep: true },
              );
            });
          } else
            this.forN(this.tmp(R.n), r => {
              const ls = cs.map(c => {
                const l = this.loc(c.mt);
                this.set(l, CO(c, r));
                return l;
              });
              this.repair(t, ls);
              cs.forEach((c, i) => this.cst(c, r, ls[i]));
            });
        }
      // 4. repair links held in local variables of running functions
      if (this.rootKinds.size)
        this.forN(
          this.call('rt_root_count', 'i32', []),
          i => {
            const k = this.call('rt_root_kind', 'i32', [i]),
              v = this.call('rt_root_get', 'i64', [i]);
            for (const { id, l } of this.rootKinds.values())
              this.iff(cmp('eq', k, I(id)), () => {
                if (l.kind === 'link')
                  this.callv('rt_root_set', [i, this.extu(this.remap(this.tmap.get(l.table), U('i2r', 'r', v)))]);
                else this.callv(this.listFn('patch', l.elem), [U('i2p', 'p', v)]);
              });
          },
          'i32',
        );
      // Few rows go? Then take them out of the key index while their keys are still there, and correct the row numbers
      // in it. That is much less work than building it anew
      const kept = new Map(),
        deps = T =>
          new Set(
            T.d.keys
              .flatMap(k => this.ty.leaves(k.t))
              .filter(l => l.kind === 'link' && this.mortal.has(l.table))
              .map(l => this.tmap.get(l.table))
              .filter(x => x.used),
          );
      for (const T of M)
        if (T.d.keys.length && !deps(T).has(T)) {
          const k = this.loc('i32');
          kept.set(T, k);
          this.set(
            k,
            [...deps(T)].reduce(
              (a, x) => B('and', 'i32', a, this.not(x.nd)),
              this.tidy
                ? B(
                    'and',
                    'i32',
                    cmp('lt', B('mul', 'i64', this.ext(T.nd), J(16)), this.ext(T.n)),
                    cmp('lt', this.ext(T.hc), B('mul', 'i64', this.ext(T.n), J(16))),
                  )
                : I(1),
            ),
          );
          this.iff(T.nd, () => this.iff(k, () => this.unindex(T, f => holes(T, f))));
        }
      // 5. close the gaps, keeping the order of the survivors
      for (const T of M)
        this.iff(T.nd, () => {
          const n = this.tmp(T.n),
            heapy = T.cols.filter(c => c.kind === 'text' || c.kind === 'list');
          if (heapy.length)
            holes(T, r => {
              for (const c of heapy) this.dropLeaf(c.leaf, this.tmp(CO(c, r)));
            });
          holes(T, r => this.cst(T.dead, r, I(0)));
          for (const S of T.stores)
            if (S.cols[0] !== T.dead)
              this.callv('rt_compact', [{ k: 'cptr', t: 'p', c: S.cols[0] }, I(S.size), T.ho, T.nd, n]);
          this.gset(T.n, B('sub', 'i32', n, T.nd));
        });
      // 6. take deleted rows out of back lists, and renumber the others. The list of a deleted row stays behind as a
      // gap, and a long list gets holes
      for (const T of all)
        for (const f of T.d.fields)
          if (f.back) {
            const R = this.tmap.get(f.link.owner),
              { list, pool } = T.f.get(f);
            if (!R.mortal || !R.used) continue;
            const each = () => {
              const m = this.tmp(R.rm),
                now = r => this.tmp({ k: 'ld', t: 'r', w: 'r', p: { k: 'ea', t: 'p', p: m, i: r, st: 4 }, off: 0 });
              this.forN(this.tmp(T.n), t => {
                const x = this.tmp(CO(list, t)),
                  n = this.used(x);
                this.iff(n, () => {
                  const at = this.place(x),
                    p = this.items(pool, at),
                    k = this.loc('i32');
                  this.set(k, I(0));
                  this.iff(
                    this.isLong(x),
                    () => {
                      const first = this.loc('i32');
                      this.set(first, n);
                      this.forN(
                        n,
                        i => {
                          const r = this.tmp(this.item(p, i));
                          this.iff(cmp('ne', r, NIL), () => {
                            const y = now(r);
                            this.setItem(p, i, y);
                            this.iff(cmp('ne', y, NIL), () => {
                              this.set(k, B('add', 'i32', k, I(1)));
                              this.iff(cmp('eq', first, n), () => this.set(first, i));
                            });
                          });
                        },
                        'i32',
                      );
                      this.st(
                        'i32',
                        this.items(pool, B('sub', 'i32', at, I(1))),
                        0,
                        this.noted(this.tmp(B('sub', 'i32', n, k))),
                      );
                      this.st('i32', this.items(pool, B('sub', 'i32', at, I(2))), 0, this.noted(first));
                      this.iff(cmp('lt', k, B('sub', 'i32', n, k)), () => this.callv(this.closeFn(f.link), [t]));
                    },
                    () => {
                      this.forN(
                        n,
                        i => {
                          const y = now(this.tmp(this.item(p, i)));
                          this.setItem(p, k, y);
                          this.set(k, B('add', 'i32', k, cmp('ne', y, NIL)));
                        },
                        'i32',
                      );
                      this.iff(cmp('ne', k, n), () => this.cst(list, t, this.listAt(at, k)));
                    },
                  );
                });
              });
            };
            this.iff(R.nd, () =>
              this.iff(cut.get(f), () => shift(pool.row, pool.n, R, this.tmp(B('add', 'i32', R.n, R.nd))), each),
            );
          }
      // 7. rebuild key indexes that involve a table that changed
      for (const T of all)
        if (T.d.keys.length) {
          const ds = [...new Set([...(T.mortal ? [T] : []), ...deps(T)])],
            anew = () => this.callv(`tb$${T.name}$rehash`, [T.n]);
          if (!ds.length) continue;
          this.iff(
            ds.map(x => cmp('ne', x.nd, I(0))).reduce((x, y) => B('or', 'i32', x, y)),
            () => {
              if (kept.has(T)) this.iff(this.not(kept.get(T)), anew);
              else anew();
              if (T.guess && T.usedFind) this.callv(`tb$${T.name}$guess`, [T.n]);
            },
          );
        }
      for (const T of M)
        this.iff(T.nd, () => {
          this.callv('rt_free', [T.ho, B('mul', 'i64', this.ext(T.nd), J(4))]);
          this.callv('rt_free', [T.rm, B('mul', 'i64', this.ext(B('add', 'i32', T.n, T.nd)), J(4))]);
          this.gset(T.rm, NULL);
          this.gset(T.nd, I(0));
        });
      this.gset(dead, I(0));
    });
  }
  // A `commit` in a trial. For the program everything is as after a real one: the rows are gone, and so is every link
  // to them. But no row moves. The rows that go are only hidden, with all that is in them, and each change is written
  // down. So it can run while others hold rows, or go through them, and `reject` takes it back like any other change
  genHide() {
    const M = this.tables.filter(t => t.mortal && t.used),
      all = this.tables.filter(t => t.used),
      dead = G('i32', 'relva_dead');
    this.func('relva_hide', [], [], () => {
      this.trail = true;
      this.iff(this.not(dead), () => this.ret());
      const gone = (T, r) => this.tmp(CO(T.dead, r));
      if (this.cascading().length) {
        this.cascades.add(true);
        this.tmp(this.call('relva_cascade$u', 'i32', []));
      }
      this.traceStep?.('Marked');
      const was = new Map(M.map(T => [T, this.tmp(T.nd)])),
        any = Ts => Ts.map(T => was.get(T)).reduce((a, b) => this.tmp(B('or', 'i32', a, b)));
      // the marked rows of each table are looked up once
      const found = new Map(
        M.map(T => {
          const h = this.loc('p');
          this.set(h, NULL);
          this.iff(was.get(T), () => this.set(h, this.markedRows(T, true)));
          return [T, h];
        }),
      );
      const marked = (T, f) => this.eachRow(found.get(T), was.get(T), f);
      // links from rows that stay. Those to rows that were hidden before are gone already, so any mark that a link
      // leads to is a new one. First the links whose rows a `back` list knows
      const loose = listed => {
        for (const R of all)
          for (const f of R.d.fields)
            if (!f.back && this.ck.loosens(f.t, this.mortal) && listed === !!f.chain) {
              const to = [...this.ty.rowsIn(f.t)].map(d => this.tmap.get(d)).filter(T => T.mortal && T.used),
                cs = R.f.get(f),
                stays = (r, f) => (R.mortal ? this.iff(this.not(gone(R, r)), f) : f());
              if (!to.length) continue;
              this.iff(any(to), () => {
                if (f.t.k === 'opt' && f.t.of.k === 'link') {
                  const T = to[0],
                    c = cs[0],
                    empty = r =>
                      stays(r, () => {
                        this.touch(c, r);
                        this.cst(c, r, NIL);
                      }),
                    look = () =>
                      this.forN(this.tmp(R.n), r => {
                        const x = this.tmp(CO(c, r));
                        this.iff(cmp('ne', x, NIL), () => this.iff(gone(T, x), () => empty(r)));
                      });
                  if (!f.chain) return look();
                  const { list, pool } = T.f.get(f.chain);
                  this.iff(
                    this.fewIn(list, found.get(T), was.get(T), R),
                    () => marked(T, t => this.eachIn(pool, this.tmp(CO(list, t)), empty)),
                    look,
                  );
                } else
                  this.forN(this.tmp(R.n), r =>
                    stays(r, () => {
                      const bad = this.loses(
                        f.t,
                        cs.map(c => this.tmp(CO(c, r))),
                      );
                      if (bad)
                        this.iff(bad, () => {
                          for (const c of cs) this.touch(c, r);
                          const ls = cs.map(c => {
                            const l = this.loc(c.mt);
                            this.set(l, CO(c, r));
                            return l;
                          });
                          this.sifting = true;
                          this.repair(f.t, ls);
                          this.sifting = false;
                          cs.forEach((c, i) => this.cst(c, r, ls[i]));
                        });
                    }),
                  );
              });
            }
      };
      loose(true);
      // rows that go leave the `back` lists of those that stay, and keep their own links: nobody reads them, and
      // `reject` needs them
      for (const R of M) {
        const fs = R.d.fields.filter(f => f.chain);
        if (fs.length)
          this.iff(R.nd, () =>
            marked(R, r => {
              for (const f of fs) {
                const T = this.tmap.get(f.chain.owner),
                  t = this.tmp(CO(R.f.get(f)[0], r)),
                  cut = () => this.callv(this.cutFn(f), [r, t]);
                this.iff(cmp('ne', t, NIL), () => (T.mortal ? this.iff(this.not(gone(T, t)), cut) : cut()));
              }
            }),
          );
      }
      for (const T of M)
        this.iff(T.nd, () => {
          marked(T, r => {
            this.touch(T.dead, r);
            this.cst(T.dead, r, I(2));
          });
          this.gset(T.hid, B('add', 'i32', T.hid, T.nd));
          this.gset(T.nd, I(0));
        });
      loose(false); // these look through whole columns. By now the rows are hidden, and that is what `repair` asks about
      for (const T of M)
        this.iff(was.get(T), () => this.callv('rt_free', [found.get(T), B('mul', 'i64', this.ext(was.get(T)), J(4))]));
      this.gset(dead, I(0));
    });
  }
  genFini() {
    this.func('relva_fini', [], [], () => {
      for (const T of this.tables)
        if (T.used) {
          for (const c of T.cols)
            if (!c.hid && (c.kind === 'text' || c.kind === 'list'))
              this.forN(this.tmp(T.n), r => this.dropLeaf(c.leaf, this.tmp(CO(c, r))));
          if (T.h) this.iff(T.hc, () => this.callv('rt_free', [T.h, B('mul', 'i64', this.ext(T.hc), J(8))]));
        }
      for (const { undo: u } of this.undos) {
        this.iff(LEN(u.log), () => this.emit({ s: 'unreachable' }));
        this.callv('rt_list_free', [u.log, J(u.size)]);
        this.callv('rt_list_free', [u.stamp, J(8)]);
      }
    });
  }
}
export function lower(ck, src, opt) {
  return new Lower(ck, src, opt).run();
}
