// Relva: LIR -> WebAssembly bytes.  Memory and runtime functions come from the shared runtime module.
import { askTheHost } from './split.js';
const VT = { i32: 0x7f, r: 0x7f, p: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c },
  SZ = { u8: 1, i32: 4, f32: 4, r: 4, p: 4, i64: 8, f64: 8 };
// signatures of runtime functions: parameters..., result
const S = (s, r) => [s ? s.split(' ') : [], r];
export const RTSIG = {
  rt_trap: S('i32 i32 i64 i64'),
  rt_alloc: S('i64', 'p'),
  rt_free: S('p i64'),
  rt_next_cap: S('i32', 'i32'),
  rt_col_grow: S('p i32 i32 i32', 'p'),
  rt_hold: S('', 'i64'),
  rt_unhold: S('i64'),
  rt_put_char: S('i32'),
  rt_put_text: S('p'),
  rt_put_bool: S('i32'),
  rt_put_int: S('i64'),
  rt_put_float: S('f64'),
  rt_put_f32: S('f32'),
  rt_put_fixed: S('f64 i32'),
  rt_pad_begin: S(''),
  rt_pad_end: S('i32 i32'),
  rt_text_keep: S('p', 'p'),
  rt_text_dec: S('p'),
  rt_sb_begin: S(''),
  rt_sb_end: S('', 'p'),
  rt_text_eq: S('p p', 'i32'),
  rt_text_cmp: S('p p', 'i32'),
  rt_text_hash: S('p', 'i64'),
  rt_text_cat: S('p p', 'p'),
  rt_text_append: S('p p', 'p'),
  rt_text_byte: S('p i64 i32', 'i64'),
  rt_text_slice: S('p i64 i64 i32', 'p'),
  rt_text_case: S('p i32', 'p'),
  rt_text_trim: S('p', 'p'),
  rt_text_find: S('p p', 'i64'),
  rt_text_starts: S('p p', 'i32'),
  rt_text_ends: S('p p', 'i32'),
  rt_text_replace: S('p p p', 'p'),
  rt_text_repeat: S('p i64 i32', 'p'),
  rt_ok: S('', 'i32'),
  rt_text_to_int: S('p', 'i64'),
  rt_text_to_float: S('p', 'f64'),
  rt_list_grow: S('p i64 i64', 'p'),
  rt_list_new: S('i64 i64 i32', 'p'),
  rt_list_free: S('p i64'),
  rt_text_split: S('p p', 'p'),
  rt_text_cut: S('p i32', 'p'),
  rt_join: S('p p', 'p'),
  rt_sort_perm: S('p p i32 i32', 'p'),
  rt_sort_ties: S('p p p i32 i32', 'p'),
  rt_sort_tied: S('p p p i32 i32'),
  rt_sort_nan: S('p i32', 'i32'),
  rt_sort: S('p i32'),
  rt_seed: S('i64'),
  rt_seed_now: S('', 'i64'),
  rt_rand: S('', 'f64'),
  rt_rand_int: S('i64 i32', 'i64'),
  rt_cut: S('p i64 i32 p p', 'p'),
  rt_cut_pos: S('', 'i64'),
  rt_scratch_free: S('p'),
  rt_holes: S('p i32 i32', 'p'),
  rt_hidden: S('p r i32', 'i32'),
  rt_marked: S('p i32 i32 p i32', 'p'),
  rt_renumber: S('p i32 i32', 'p'),
  rt_shift: S('p i32 p i32 p i32 i32'),
  rt_compact: S('p i32 p i32 i32'),
  rt_unlist: S('p i32 r'),
  rt_div: S('i64 i64 i32', 'i64'),
  rt_mod: S('i64 i64 i32', 'i64'),
  rt_mul_ov: S('i64 i64 i32', 'i64'),
  rt_clock: S('', 'f64'),
  rt_input: S('', 'p'),
  rt_args: S('', 'p'),
  rt_file_read: S('p', 'p'),
  rt_file_write: S('p p i32', 'i32'),
  rt_fail: S('p i32'),
  rt_root_push: S('i32 i64'),
  rt_root_pop: S('', 'i64'),
  rt_root_count: S('', 'i32'),
  rt_root_kind: S('i32', 'i32'),
  rt_root_get: S('i32', 'i64'),
  rt_root_set: S('i32 i64'),
  rt_draw_clear: S('i64'),
  rt_draw_fade: S('f64'),
  rt_draw_dot: S('f64 f64 i64'),
  rt_draw_circle: S('f64 f64 f64 i64'),
  rt_draw_glow: S('f64 f64 f64 i64 f64'),
  rt_draw_ring: S('f64 f64 f64 i64 f64'),
  rt_draw_line: S('f64 f64 f64 f64 i64'),
  rt_screen_w: S('', 'f64'),
  rt_screen_h: S('', 'f64'),
  rt_touch_x: S('', 'f64'),
  rt_touch_y: S('', 'f64'),
  rt_touching: S('', 'i32'),
  rt_sin: S('f64', 'f64'),
  rt_cos: S('f64', 'f64'),
  rt_tan: S('f64', 'f64'),
  rt_exp: S('f64', 'f64'),
  rt_ln: S('f64', 'f64'),
  rt_pow: S('f64 f64', 'f64'),
  rt_atan2: S('f64 f64', 'f64'),
};
const I = {
    add: 0x6a,
    sub: 0x6b,
    mul: 0x6c,
    and: 0x71,
    or: 0x72,
    xor: 0x73,
    shl: 0x74,
    shr: 0x75,
    shru: 0x76,
    eq: 0x46,
    ne: 0x47,
    lt: 0x48,
    ltu: 0x49,
    gt: 0x4a,
    le: 0x4c,
    ge: 0x4e,
  },
  Lg = {
    add: 0x7c,
    sub: 0x7d,
    mul: 0x7e,
    and: 0x83,
    or: 0x84,
    xor: 0x85,
    shl: 0x86,
    shr: 0x87,
    shru: 0x88,
    eq: 0x51,
    ne: 0x52,
    lt: 0x53,
    ltu: 0x54,
    gt: 0x55,
    le: 0x57,
    ge: 0x59,
  };
const F = { add: 0x92, sub: 0x93, mul: 0x94, div: 0x95, eq: 0x5b, ne: 0x5c, lt: 0x5d, gt: 0x5e, le: 0x5f, ge: 0x60 },
  D = { add: 0xa0, sub: 0xa1, mul: 0xa2, div: 0xa3, eq: 0x61, ne: 0x62, lt: 0x63, gt: 0x64, le: 0x65, ge: 0x66 };
const OPS = { i32: I, r: I, p: I, i64: Lg, f32: F, f64: D };
const LOAD = {
    u8: [0x2d, 0],
    i32: [0x28, 2],
    r: [0x28, 2],
    p: [0x28, 2],
    i64: [0x29, 3],
    f32: [0x2a, 2],
    f64: [0x2b, 3],
  },
  STORE = { u8: [0x3a, 0], i32: [0x36, 2], r: [0x36, 2], p: [0x36, 2], i64: [0x37, 3], f32: [0x38, 2], f64: [0x39, 3] };

// A browser first makes simple code for a function, and swaps in fast code at a later call, never in the middle of one.
// A loop in code that is entered only once, such as the main program, would stay slow for good. So each of those loops
// moves into a function of its own, which is called for 1 round, then for 2, 4, 8, ...
const L = (t, id) => ({ k: 'l', t, id }),
  C = (t, v) => ({ k: 'c', t, v }),
  B = (t, op, a, b) => ({ k: 'b', t, op, a, b }),
  sel = (c, a, b) => ({ k: 'sel', t: a.t, c, a, b }),
  none = a => ({ k: 'u', t: 'i32', op: 'eqz', a });
const set = (v, e) => ({ s: 'set', id: v.id, e }),
  when = (c, ...a) => ({ s: 'if', c, a, b: [] }),
  br = lb => ({ s: 'br', lb }),
  ret = es => ({ s: 'ret', es });
// all steps and values in v
const each = (v, f) => {
  if (Array.isArray(v)) v.forEach(z => each(z, f));
  else if (v && (v.k || v.s)) {
    f(v);
    for (const k in v) each(v[k], f);
  }
};
const madeBy = s => (s.s === 'set' || s.s === 'lane' || s.s === 'for' ? [s.id] : s.s === 'call' ? s.rets : []);
function enterAgain(prog) {
  const callers = new Map(prog.funcs.map(f => [f.name, new Set()])),
    often = new Set([
      prog.frame,
      ...(prog.js?.exports || []),
      ...prog.funcs.filter(f => f.kid !== undefined).map(f => f.name),
    ]); // JavaScript calls its functions again and again
  const sites = (ss, f, loop) => {
    for (const s of ss) {
      if (s.s === 'call' && callers.has(s.f)) {
        callers.get(s.f).add(f);
        if (loop) often.add(s.f);
      }
      if (s.s === 'if') {
        sites(s.a, f, loop);
        sites(s.b, f, loop);
      } else if (s.body) sites(s.body, f, loop || s.s !== 'blk');
    }
  };
  for (const f of prog.funcs) sites(f.body, f.name, false);
  const climb = (n, seen) => {
      for (const c of callers.get(n))
        if (!seen.has(c)) {
          seen.add(c);
          climb(c, seen);
        }
      return seen;
    },
    above = new Map(prog.funcs.map(f => [f.name, climb(f.name, new Set())])),
    again = n => above.get(n).has(n);
  prog.recursive = prog.funcs.some(f => again(f.name));
  for (const f of prog.funcs.filter(
    f => f.user && ![f.name, ...above.get(f.name)].some(n => often.has(n) || again(n)),
  )) {
    const count = v => {
      const m = new Map(),
        add = id => m.set(id, (m.get(id) || 0) + 1);
      each(v, z => {
        if (z.k === 'l') add(z.id);
        else {
          madeBy(z).forEach(add);
          if (z.s === 'lane') add(z.of);
        }
      });
      return m;
    };
    const total = count(f.body),
      made = [],
      local = t => L(t, f.locals.push(t) - 1),
      mine = id => L(f.locals[id], id);
    const walk = ss =>
      ss.map(s =>
        s.s === 'if'
          ? { ...s, a: walk(s.a), b: walk(s.b) }
          : s.s === 'blk'
            ? { ...s, body: walk(s.body) }
            : s.s === 'loop' || s.s === 'for'
              ? move(s)
              : s,
      );
    const move = s => {
      const ranged = s.s === 'for',
        here = count(s.body),
        sets = new Set(),
        labels = new Set([s.lb]);
      let returns = false;
      each(s.body, z => {
        madeBy(z).forEach(id => sets.add(id));
        if (z.s === 'blk' || z.s === 'loop') labels.add(z.lb);
        if (z.s === 'ret') returns = true;
      });
      if (
        ranged &&
        (total.get(s.id) > (here.get(s.id) || 0) + 1 ||
          sets.has(s.id) ||
          !(s.hi.k === 'c' || (s.hi.k === 'l' && !sets.has(s.hi.id))))
      )
        return s;
      // the function gets every value that is used outside the loop too, or kept from one round to the next, and gives
      // back those that can change, then a number that says why it ended
      const kept = readFirst(s.body),
        ins = [...here.keys()].filter(id => id !== s.id && (total.get(id) > here.get(id) || kept.has(id))),
        result = returns ? f.rets.map(local) : [],
        outs = [...ins.filter(id => sets.has(id)), ...result.map(r => r.id)],
        ways = [];
      const g = { name: `${f.name}$${made.length + 1}`, user: true, rets: [...outs.map(id => f.locals[id]), 'i32'] },
        end = n => ret([...outs.map(mine), C('i32', n)]),
        leave = lb => end((ways.includes(lb) ? ways.indexOf(lb) : ways.push(lb) - 1) + 2);
      const inside = ss =>
        ss.flatMap(z =>
          z.s === 'br' && !labels.has(z.lb)
            ? [leave(z.lb)]
            : z.s === 'brif' && !labels.has(z.lb)
              ? [when(z.c, leave(z.lb))]
              : z.s === 'ret'
                ? [...z.es.map((e, i) => set(result[i], e)), leave('ret')]
                : z.s === 'if'
                  ? [{ ...z, a: inside(z.a), b: inside(z.b) }]
                  : z.body
                    ? [{ ...z, body: inside(z.body) }]
                    : [z],
        );
      const body = inside(s.body),
        t = ranged ? s.t : 'i32',
        [size, at, to] = [local(t), local(t), local(t)],
        why = local('i32'),
        go = g.name + 'go',
        over = g.name + 'over',
        top = g.name + 'top';
      g.params = [...ins, ...(ranged ? [at.id, to.id] : [size.id])];
      g.locals = f.locals.map((t, i) =>
        here.has(i) || i === s.id || g.params.includes(i) || outs.includes(i) ? t : null,
      );
      g.body = ranged
        ? [{ ...s, lo: at, hi: to, body }, end(0)]
        : [
            {
              s: 'loop',
              lb: top,
              body: [
                when(none(size), end(1)),
                set(size, B(t, 'sub', size, C(t, 1))),
                { s: 'blk', lb: s.lb, body: [...body, end(0)] },
                br(top),
              ],
            },
          ]; // 0: all done, 1: more to do
      made.push(g);
      const call = { s: 'call', f: g.name, args: g.params.map(mine), rets: [...outs, why.id] },
        jumps = ways.map((lb, i) => when(B('i32', 'eq', why, C('i32', i + 2)), lb === 'ret' ? ret(result) : br(lb)));
      const grow = [set(size, sel(B('i32', 'lt', size, C(t, 2 ** 28)), B(t, 'add', size, size), size)), br(go)],
        start = set(size, C(t, s.step || 1));
      // `ltu`: what is left may be more than the largest `int`, but it is never negative
      return {
        s: 'blk',
        lb: over,
        body: ranged
          ? [
              set(at, s.lo),
              start,
              {
                s: 'loop',
                lb: go,
                body: s.last
                  ? [
                      when(B('i32', 'gt', at, s.hi), br(over)),
                      set(
                        to,
                        sel(
                          B('i32', 'ltu', B(t, 'sub', size, C(t, 1n)), B(t, 'sub', s.hi, at)),
                          B(t, 'add', at, B(t, 'sub', size, C(t, 1n))),
                          s.hi,
                        ),
                      ),
                      call,
                      ...jumps,
                      when(B('i32', 'eq', to, s.hi), br(over)),
                      set(at, B(t, 'add', to, C(t, 1n))),
                      ...grow,
                    ]
                  : [
                      when(B('i32', 'ge', at, s.hi), br(over)),
                      set(to, sel(B('i32', 'ltu', size, B(t, 'sub', s.hi, at)), B(t, 'add', at, size), s.hi)),
                      call,
                      set(at, to),
                      ...jumps,
                      ...grow,
                    ],
              },
            ]
          : [start, { s: 'loop', lb: go, body: [call, when(none(why), br(over)), ...jumps, ...grow] }],
      };
    };
    f.body = walk(f.body);
    prog.funcs.push(...made);
    const left = count(f.body);
    f.locals = f.locals.map((t, i) => (left.has(i) || f.params.includes(i) ? t : null));
  }
}
// the locals that a round of a loop may read before it has set them itself
function readFirst(body) {
  const first = new Set(),
    jumped = new Map(),
    both = (a, b) => (!a ? b : !b ? a : new Set([...a].filter(x => b.has(x))));
  const read = (v, has) => {
    if (Array.isArray(v)) v.forEach(z => read(z, has));
    else if (v?.k === 'l') {
      if (!has.has(v.id)) first.add(v.id);
    } else if (v?.k) for (const k in v) read(v[k], has);
  };
  // `has`: what is surely set at this point, or null where the program never gets to
  const go = (ss, has) => {
    for (const s of ss) {
      if (!has) return null;
      if (s.s === 'if') {
        read(s.c, has);
        has = both(go(s.a, new Set(has)), go(s.b, new Set(has)));
      } else if (s.s === 'blk') has = both(go(s.body, has), jumped.get(s.lb));
      else if (s.s === 'loop') has = go(s.body, has);
      else if (s.s === 'for') {
        read([s.lo, s.hi], has);
        go(s.body, new Set([...has, s.id]));
      } else {
        if (s.s === 'lane') read(L('r', s.of), has);
        for (const k in s) read(s[k], has);
        madeBy(s).forEach(id => has.add(id));
        if (s.s === 'br' || s.s === 'brif')
          jumped.set(s.lb, jumped.has(s.lb) ? both(jumped.get(s.lb), has) : new Set(has));
        if (s.s === 'br' || s.s === 'ret' || s.s === 'unreachable') has = null;
      }
    }
    return has;
  };
  go(body, new Set());
  return first;
}

export function emitWasm(prog) {
  const trials = prog.splits && !prog.trace ? askTheHost(prog) : null;
  enterAgain(prog);
  const enc = new TextEncoder(),
    types = [],
    tkey = new Map(),
    imports = [],
    fidx = new Map(),
    gidx = new Map(),
    globals = [];
  const u = (a, v) => {
      do {
        let b = v & 0x7f;
        v >>>= 7;
        if (v) b |= 0x80;
        a.push(b);
      } while (v);
    },
    si = (a, v) => {
      let more = true;
      while (more) {
        let b = v & 0x7f;
        v >>= 7;
        if ((v === 0 && !(b & 0x40)) || (v === -1 && b & 0x40)) more = false;
        else b |= 0x80;
        a.push(b);
      }
    };
  const sl = (a, v) => {
    let more = true;
    while (more) {
      let b = Number(v & 0x7fn);
      v >>= 7n;
      if ((v === 0n && !(b & 0x40)) || (v === -1n && b & 0x40)) more = false;
      else b |= 0x80;
      a.push(b);
    }
  };
  const name = (a, s) => {
    const b = enc.encode(s);
    u(a, b.length);
    for (const x of b) a.push(x);
  };
  const type = (ps, rs) => {
    const k = ps.map(t => VT[t]).join() + '>' + rs.map(t => VT[t]).join();
    if (!tkey.has(k)) {
      tkey.set(k, types.length);
      types.push([ps, rs]);
    }
    return tkey.get(k);
  };
  // which runtime functions are used
  const calls = new Set(),
    scan = ss => {
      for (const s of ss) {
        if (s.s === 'call') calls.add(s.f);
        if (s.s === 'chk') calls.add('rt_trap');
        if (s.s === 'cgrow') calls.add('rt_col_grow');
        for (const k in s) {
          const v = s[k];
          if (k !== 'c' && Array.isArray(v) && (k === 'body' || k === 'a' || k === 'b')) scan(v);
          else if (v && v.k) ex(v);
          else if (Array.isArray(v)) v.forEach(z => z?.k && ex(z));
        }
      }
    };
  const ex = e => {
    if (e.k === 'chkop') {
      calls.add('rt_trap');
      if (e.op === 'mul') calls.add('rt_mul_ov');
    }
    for (const k in e)
      if (k !== 'c' || e.k === 'sel') {
        if (e[k]?.k) ex(e[k]);
      }
  };
  prog.funcs.forEach(f => scan(f.body));
  const local = new Set(prog.funcs.map(f => f.name));
  for (const c of calls)
    if (!local.has(c)) {
      const trace = c.startsWith('rt_trace$'),
        split = c === 'host$split';
      const sg = trace ? [c.split('$').slice(1)] : split ? S('i32 i32 i32 p', 'i32') : RTSIG[c];
      if (!sg) throw new Error('no signature for ' + c);
      fidx.set(c, imports.length);
      imports.push([
        trace || split ? 'env' : 'rt',
        trace ? 'rt_trace' : split ? 'split' : c,
        type(sg[0], sg[1] ? [sg[1]] : []),
      ]);
    }
  prog.funcs.forEach((f, i) => {
    fidx.set(f.name, imports.length + i);
    f.ti = type(
      f.params.map(p => f.locals[p]),
      f.rets,
    );
  });
  for (const c of prog.stores) {
    gidx.set(c, globals.length + 1);
    globals.push(0x7f);
  }
  for (const g of prog.globals) {
    gidx.set(g.id, globals.length + 1);
    globals.push(VT[g.t]);
  } // global 0 is the literal base
  // literals
  const data = [],
    toff = prog.texts.map(t => {
      const b = enc.encode(t),
        at = data.length;
      data.push(
        255,
        255,
        255,
        255,
        b.length & 255,
        (b.length >> 8) & 255,
        (b.length >> 16) & 255,
        b.length >>> 24,
        ...b,
      );
      while (data.length % 8) data.push(0);
      return at;
    }),
    moved = []; // where a list names a text or another list. Only the start of the program knows the addresses
  const loff = [],
    four = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24];
  for (const { lay, items } of prog.lists) {
    const at = data.length,
      raw = new DataView(new ArrayBuffer(Math.ceil((8 + items.length * lay.stride) / 8) * 8));
    raw.setInt32(0, items.length, true);
    raw.setInt32(4, items.length, true);
    items.forEach((l, i) =>
      l.forEach((e, k) => {
        const o = 8 + i * lay.stride + lay.off[k],
          w = lay.lv[k].w;
        if (e.k !== 'c') {
          raw.setInt32(o, e.k === 'sd' ? toff[e.id] : loff[e.id], true);
          moved.push(at + o);
        } else if (w === 'i64') raw.setBigInt64(o, e.v, true);
        else if (w === 'f64') raw.setFloat64(o, e.v, true);
        else if (w === 'f32') raw.setFloat32(o, e.v, true);
        else if (w === 'u8') raw.setUint8(o, e.v);
        else raw.setInt32(o, e.v, true);
      }),
    );
    loff.push(at);
    for (const b of new Uint8Array(raw.buffer)) data.push(b);
  }
  const mend = data.length;
  if (moved.length) for (const v of [moved.length, ...moved]) data.push(...four(v));

  const codes = prog.funcs.map(f => {
    const a = [];
    let labels = [],
      lmap = new Map(),
      extra = [],
      cached = new Map();
    const nP = f.params.length;
    // parameters come first, then locals grouped by type
    const order = f.locals.map((t, i) => i).filter(i => !f.params.includes(i));
    f.params.forEach((p, i) => lmap.set(p, i));
    const groups = [0x7f, 0x7e, 0x7d, 0x7c].map(v => [v, order.filter(i => VT[f.locals[i]] === v)]);
    let n = nP;
    for (const [, is] of groups) for (const i of is) lmap.set(i, n++);
    const newLocal = () => {
      extra.push(1);
      return n + extra.length - 1;
    };
    const lget = i => {
        a.push(0x20);
        u(a, lmap.get(i));
      },
      lset = i => {
        a.push(0x21);
        u(a, lmap.get(i));
      },
      i32 = v => {
        a.push(0x41);
        si(a, v | 0);
      };
    const base = c0 => {
      const c = c0.store || c0;
      if (cached.has(c)) {
        a.push(0x20);
        u(a, cached.get(c));
      } else {
        a.push(0x23);
        u(a, gidx.get(c));
      }
    };
    const caddr = (c, i) => {
      base(c);
      x(i);
      const s = c.store.size;
      if (s > 1) {
        if (s & (s - 1)) {
          i32(s);
          a.push(0x6c);
        } else {
          i32(31 - Math.clz32(s));
          a.push(0x74);
        }
      }
      a.push(0x6a);
    };
    const ld = (w, off) => {
        a.push(LOAD[w][0], LOAD[w][1]);
        u(a, off);
      },
      st = (w, off) => {
        a.push(STORE[w][0], STORE[w][1]);
        u(a, off);
      },
      call = nm => {
        a.push(0x10);
        u(a, fidx.get(nm));
      };
    const x = e => {
      switch (e.k) {
        case 'c':
          if (e.t === 'i64') {
            a.push(0x42);
            sl(a, BigInt(e.v));
          } else if (e.t === 'f64' || e.t === 'f32') {
            const d = new DataView(new ArrayBuffer(8));
            a.push(e.t === 'f64' ? 0x44 : 0x43);
            if (e.t === 'f64') {
              d.setFloat64(0, e.v, true);
              for (let i = 0; i < 8; i++) a.push(d.getUint8(i));
            } else {
              d.setFloat32(0, e.v, true);
              for (let i = 0; i < 4; i++) a.push(d.getUint8(i));
            }
          } else i32(e.v);
          return;
        case 'l':
          return lget(e.id);
        case 'g':
          a.push(0x23);
          return u(a, gidx.get(e.id));
        case 'sd':
          a.push(0x23, 0);
          if (toff[e.id]) {
            i32(toff[e.id]);
            a.push(0x6a);
          }
          return;
        case 'sl':
          a.push(0x23, 0);
          if (loff[e.id]) {
            i32(loff[e.id]);
            a.push(0x6a);
          }
          return;
        case 'len':
          x(e.p);
          return ld('i32', 0);
        case 'tlen':
          x(e.p);
          return ld('i32', 4); // address 0 holds zeros, so null reads as empty
        case 'ea':
          if (e.i.k === 'c' && Number(e.i.v) === 0) return x(e.p);
          x(e.p);
          if (e.i.k === 'c') i32(Number(e.i.v) * e.st);
          else {
            x(e.i);
            if (e.i.t === 'i64') a.push(0xa7);
            if (e.st !== 1) {
              i32(e.st);
              a.push(0x6c);
            }
          }
          a.push(0x6a);
          return;
        case 'ld':
          x(e.p);
          return ld(e.w, e.off);
        case 'col':
          caddr(e.c, e.i);
          return ld(e.c.w, e.c.off);
        case 'cptr':
          return base(e.c);
        case 'sel':
          x(e.a);
          x(e.b);
          x(e.c);
          a.push(0x1b);
          return;
        case 'full':
          x(e.n);
          x(e.p);
          ld('i32', 4);
          a.push(0x46);
          return;
        case 'room':
          x(e.need);
          x(e.p);
          ld('i32', 4);
          a.push(0xac, 0x55);
          return;
        case 'chkop': {
          if (e.op === 'mul') {
            x(e.a);
            x(e.b);
            i32(e.line);
            return call('rt_mul_ov');
          }
          // overflow happened if the result's sign disagrees with both inputs
          const op = Lg[e.op];
          x(e.a);
          x({ k: 'b', t: 'i64', op: e.op, a: e.a, b: e.b });
          a.push(0x85);
          if (e.op === 'add') {
            x(e.b);
            x({ k: 'b', t: 'i64', op: e.op, a: e.a, b: e.b });
            a.push(0x85);
          } else {
            x(e.a);
            x(e.b);
            a.push(0x85);
          }
          a.push(0x83, 0x42, 0, 0x53, 0x04, 0x40);
          i32(7);
          i32(e.line);
          a.push(0x42, 0, 0x42, 0);
          call('rt_trap');
          a.push(0x0b);
          x(e.a);
          x(e.b);
          a.push(op);
          return;
        }
        case 'b':
          x(e.a);
          x(e.b);
          a.push(OPS[e.a.t][e.op]);
          return;
        case 'u': {
          x(e.a);
          const f3 = e.a.t === 'f32';
          switch (e.op) {
            case 'eqz':
              a.push(0x45);
              return;
            case 'ext':
              a.push(0xac);
              return;
            case 'extu':
              a.push(0xad);
              return;
            case 'wrap':
            case 'i2r':
            case 'i2p':
              a.push(0xa7);
              return;
            case 'p2i':
              a.push(0xad);
              return;
            case 'w2r':
            case 'r2w':
              return;
            case 'neg':
              a.push(f3 ? 0x8c : 0x9a);
              return;
            case 'abs':
              a.push(f3 ? 0x8b : 0x99);
              return;
            case 'ceil':
              a.push(f3 ? 0x8d : 0x9b);
              return;
            case 'floor':
              a.push(f3 ? 0x8e : 0x9c);
              return;
            case 'trunc':
              a.push(f3 ? 0x8f : 0x9d);
              return;
            case 'sqrt':
              a.push(f3 ? 0x91 : 0x9f);
              return;
            case 'promote':
              a.push(0xbb);
              return;
            case 'demote':
              a.push(0xb6);
              return;
            case 'f2i':
              a.push(0xfc, 6);
              return;
            case 'i2f':
              a.push(e.t === 'f32' ? 0xb4 : 0xb9);
              return;
            case 'w2f':
              a.push(e.t === 'f32' ? 0xb2 : 0xb7);
              return;
          }
        }
      }
      throw new Error('wasm: ' + e.k + ' ' + e.op);
    };
    const br = (op, lb) => {
      const i = labels.lastIndexOf(lb);
      a.push(op);
      u(a, labels.length - 1 - i);
    };
    const colsIn = (ss, set) => {
      // columns touched by a loop, or null if something in it could move them
      const e = v => {
        if (!v || typeof v !== 'object') return;
        if (v.k === 'col') set.set(v.c.store, 1);
        for (const k in v)
          if (!((v.k === 'col' || v.k === 'cptr') && k === 'c')) {
            const y = v[k];
            if (y?.k) e(y);
          }
      };
      for (const s of ss) {
        if (
          s.s === 'cgrow' ||
          (s.s === 'call' && !s.f.startsWith('rt_') && !/^list_|^undo\$|\$(link|set|find)(\$u)?$/.test(s.f))
        )
          return false;
        if (s.s === 'call' && /\$(link|set)(\$u)?$/.test(s.f)) set.links = true;
        if (s.s === 'cst') set.set(s.c.store, 1);
        for (const k in s) {
          if (k === 'c' && (s.s === 'cst' || s.s === 'cfill' || s.s === 'ccopy')) continue;
          const v = s[k];
          if (Array.isArray(v)) {
            if (k === 'body' || ((k === 'a' || k === 'b') && s.s === 'if')) {
              if (!colsIn(v, set)) return false;
            } else v.forEach(e);
          } else e(v);
        }
      }
      return true;
    };
    const withCols = (body, f2) => {
      const m = new Map(),
        old = cached;
      if (colsIn(body, m)) {
        cached = new Map(cached);
        for (const c of m.keys())
          if (m.links && c.table.pool) cached.delete(c);
          else if (!cached.has(c)) {
            const l = newLocal();
            base(c);
            a.push(0x21);
            u(a, l);
            cached.set(c, l);
          }
      }
      f2();
      cached = old;
    };
    const stmts = ss => ss.forEach(stmt);
    const stmt = s => {
      switch (s.s) {
        case 'set':
          x(s.e);
          return lset(s.id);
        case 'gset':
          x(s.e);
          a.push(0x24);
          return u(a, gidx.get(s.id));
        case 'st':
          x(s.p);
          x(s.e);
          return st(s.w, s.off);
        case 'cst':
          caddr(s.c, s.i);
          x(s.e);
          return st(s.c.w, s.c.off);
        case 'call':
          s.args.forEach(x);
          call(s.f);
          for (let i = s.rets.length - 1; i >= 0; i--) lset(s.rets[i]);
          return;
        case 'if':
          x(s.c);
          a.push(0x04, 0x40);
          labels.push(null);
          stmts(s.a);
          if (s.b.length) {
            a.push(0x05);
            stmts(s.b);
          }
          a.push(0x0b);
          labels.pop();
          return;
        case 'blk':
          a.push(0x02, 0x40);
          labels.push(s.lb);
          stmts(s.body);
          a.push(0x0b);
          labels.pop();
          return;
        case 'loop':
          return withCols(s.body, () => {
            a.push(0x03, 0x40);
            labels.push(s.lb);
            stmts(s.body);
            a.push(0x0b);
            labels.pop();
          });
        case 'br':
          return br(0x0c, s.lb);
        case 'brif':
          x(s.c);
          return br(0x0d, s.lb);
        case 'for':
          return withCols(s.body, () => {
            const w = s.t === 'i64',
              lt = () => {
                lget(s.id);
                x(s.hi);
                a.push(w ? 0x53 : 0x48);
              },
              on = () => {
                lget(s.id);
                if (w) a.push(0x42, 1, 0x7c);
                else {
                  i32(s.step || 1);
                  a.push(0x6a);
                }
                lset(s.id);
              };
            x(s.lo);
            lset(s.id);
            if (s.last) {
              lget(s.id);
              x(s.hi);
              a.push(0x57);
            } else lt();
            a.push(0x04, 0x40, 0x03, 0x40);
            labels.push(null, null);
            stmts(s.body);
            if (s.last) {
              lget(s.id);
              on();
              x(s.hi);
              a.push(0x53);
            } else {
              on();
              lt();
            }
            a.push(0x0d, 0, 0x0b, 0x0b);
            labels.pop();
            labels.pop();
          });
        case 'lane':
          lget(s.of);
          i32(s.k);
          a.push(0x6a);
          return lset(s.id);
        case 'ret':
          s.es.forEach(x);
          a.push(0x0f);
          return;
        case 'chk':
          x(s.i);
          x(s.n);
          a.push(s.n.t === 'i64' ? 0 : 0xad, 0x5a, 0x04, 0x40);
          i32(1);
          i32(s.line);
          x(s.i);
          x(s.n);
          a.push(0xad);
          call('rt_trap');
          a.push(0x00, 0x0b);
          return;
        case 'copy':
          x(s.d);
          i32(8);
          a.push(0x6a);
          x(s.a);
          i32(8);
          a.push(0x6a);
          x(s.n);
          a.push(0xa7, 0xfc, 10, 0, 0);
          return;
        case 'fill':
          x(s.p);
          i32(s.v);
          x(s.n);
          a.push(0xa7, 0xfc, 11, 0);
          return;
        case 'cfill':
          base(s.c);
          i32(s.v);
          x(s.n);
          i32(SZ[s.c.w]);
          a.push(0x6c, 0xfc, 11, 0);
          return;
        case 'ccopy':
          if (s.back) {
            base(s.c);
            x(s.p);
          } else {
            x(s.p);
            base(s.c);
          }
          x(s.n);
          i32(SZ[s.c.w]);
          a.push(0x6c, 0xfc, 10, 0, 0);
          return;
        case 'cgrow':
          base(s.c);
          i32(s.c.size);
          x(s.cap);
          x(s.n);
          call('rt_col_grow');
          a.push(0x24);
          return u(a, gidx.get(s.c));
        case 'unreachable':
          a.push(0x00);
          return;
      }
      throw new Error('wasm: ' + s.s);
    };
    stmts(f.body);
    if (f.rets.length) a.push(0x00);
    a.push(0x0b);
    const h = [],
      gs = groups.filter(g => g[1].length);
    u(h, gs.length + (extra.length ? 1 : 0));
    for (const [v, is] of gs) {
      u(h, is.length);
      h.push(v);
    }
    if (extra.length) {
      u(h, extra.length);
      h.push(0x7f);
    }
    return [h, a];
  });
  // The first thing `main` does: every address noted in `moved` moves on by where the texts and lists ended up. It counts
  // down and leaves a zero, so a second `main` finds nothing to do
  const settle = moved.length ? { ti: type([], []) } : null;
  if (settle) {
    const a = [],
      db = [0x23, 0],
      sum = v => (a.push(...db, 0x41), si(a, v), a.push(0x6a)); // the address of byte v
    sum(mend);
    a.push(0x28, 2, 0, 0x41, 2, 0x74, 0x21, 0); // i = 4 times how many there are
    sum(mend);
    a.push(0x41, 0, 0x36, 2, 0);
    a.push(0x02, 0x40, 0x03, 0x40, 0x20, 0, 0x45, 0x0d, 1); // until i is 0
    sum(mend);
    a.push(0x20, 0, 0x6a, 0x28, 2, 0, ...db, 0x6a, 0x22, 1); // the place that note i names
    a.push(0x20, 1, 0x28, 2, 0, ...db, 0x6a, 0x36, 2, 0);
    a.push(0x20, 0, 0x41, 4, 0x6b, 0x21, 0, 0x0c, 0, 0x0b, 0x0b, 0x0b);
    const later = [];
    u(later, imports.length + prog.funcs.length);
    codes[prog.funcs.findIndex(f => f.name === prog.main)][1].unshift(0x10, ...later);
    codes.push([[1, 2, 0x7f], a]);
  }
  // assemble the module
  const out = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    sec = (id, f) => {
      const b = [];
      f(b);
      out.push(id);
      u(out, b.length);
      for (const z of b) out.push(z);
    };
  sec(1, b => {
    u(b, types.length);
    for (const [ps, rs] of types) {
      b.push(0x60);
      u(b, ps.length);
      ps.forEach(t => b.push(VT[t]));
      u(b, rs.length);
      rs.forEach(t => b.push(VT[t]));
    }
  });
  sec(2, b => {
    u(b, imports.length + 2);
    for (const [mod, n, t] of imports) {
      name(b, mod);
      name(b, n);
      b.push(0);
      u(b, t);
    }
    name(b, 'rt');
    name(b, 'memory');
    b.push(2, 0, 1);
    name(b, 'env');
    name(b, 'db');
    b.push(3, 0x7f, 0);
  });
  sec(3, b => {
    u(b, codes.length);
    [...prog.funcs, ...(settle ? [settle] : [])].forEach(f => u(b, f.ti));
  });
  sec(6, b => {
    u(b, globals.length);
    globals.forEach(t => {
      b.push(t, 1);
      if (t === 0x7e) b.push(0x42, 0);
      else b.push(0x41, 0);
      b.push(0x0b);
    });
  });
  sec(7, b => {
    const e = [['main', prog.main]];
    if (prog.frame) e.push(['frame', prog.frame]);
    if (local.has('relva_fini')) e.push(['fini', 'relva_fini']);
    for (const n of prog.js?.exports || []) e.push([n, n]);
    for (const f of prog.funcs) if (f.kid !== undefined) e.push([f.name, f.name]);
    // Only a traced program exposes the row counts and column bases to its host.
    const watch = prog.trace
      ? [...prog.tables.map(t => [t.n.id, t.n.id]), ...prog.stores.map(s => ['store' + s.id, s])]
      : [];
    u(b, e.length + watch.length + (trials ? globals.length : 0));
    for (const [n, f] of e) {
      name(b, n);
      b.push(0);
      u(b, fidx.get(f));
    }
    for (const [n, key] of watch) {
      name(b, n);
      b.push(3);
      u(b, gidx.get(key));
    }
    if (trials)
      globals.forEach((_, i) => {
        name(b, 'g' + i);
        b.push(3);
        u(b, i + 1);
      }); // a worker takes over the globals too
  });
  const total = [],
    body = [];
  u(body, codes.length);
  for (const [h, a] of codes) {
    u(body, h.length + a.length);
    for (const z of h) body.push(z);
    for (const z of a) body.push(z);
  }
  out.push(10);
  u(out, body.length);
  const bytes = new Uint8Array(out.length + body.length);
  bytes.set(out);
  bytes.set(body, out.length);
  void total;
  return { bytes, data: new Uint8Array(data), recursive: prog.recursive, trials }; // `trials`: for each loop that tries things, how many bytes a row hands back
}
