// Relva: a `par for` that tries things and takes them back, with its workers. Every trial changes the tables, so each
// worker needs a world of its own.
// In C, a worker is a thread that copies the columns its trials can change: runtime/split.h. In WebAssembly it is a
// second instance of the program with a copy of the whole memory: crew.js.
// Both emitters ask here what they have to know about such a loop. lower.js marks it with `split`: `own` are the
// columns, and `sums` the variables, in which a row hands something back.

// the variables that are set around the loop `s` of function `f` and used in it
function taken(f, s) {
  const inside = new Set(),
    outside = new Set(f.params),
    each = v => {
      if (Array.isArray(v)) v.forEach(each);
      else if (v && typeof v === 'object' && (v.k || v.s)) {
        if (v.k === 'l') inside.add(v.id);
        if (v.s === 'lane') inside.add(v.of);
        for (const k in v) if (k !== 'c' || v.k === 'sel' || v.s === 'if' || v.s === 'brif') each(v[k]);
      }
    };
  const around = ss => {
    for (const z of ss) {
      if (z === s) continue;
      if (z.s === 'set' || z.s === 'for' || z.s === 'lane') outside.add(z.id);
      if (z.s === 'call') z.rets.forEach(i => outside.add(i));
      for (const b of [z.body, z.a, z.b]) if (Array.isArray(b)) around(b);
    }
  };
  around(f.body);
  each(s.body.slice(0, -1));
  return [...inside].filter(i => i !== s.id && outside.has(i));
}
const loopsIn = (ss, f, found) => {
  ss.forEach((s, i) => {
    if (s.split) found.push({ s, f, ss, i });
    for (const b of [s.body, s.a, s.b]) if (Array.isArray(b)) loopsIn(b, f, found);
  });
  return found;
};

// For C, for every loop that tries things: the functions that its workers can get to, the columns and key indexes that
// can change in there
export function workers(prog) {
  const fm = new Map(prog.funcs.map(f => [f.name, f])),
    loops = [],
    funcs = new Set(),
    stores = new Set(),
    globals = new Set(),
    keys = new Map(prog.tables.filter(T => T.h).map(T => [T.h.id, T])),
    ex = (v, f) => {
      if (Array.isArray(v)) v.forEach(z => ex(z, f));
      else if (v && typeof v === 'object' && (v.k || v.s)) {
        f(v);
        for (const k in v)
          if (!(
            (v.k === 'col' ||
              v.k === 'cptr' ||
              v.s === 'cst' ||
              v.s === 'cfill' ||
              v.s === 'ccopy' ||
              v.s === 'cgrow') &&
            k === 'c'
          ))
            ex(v[k], f);
      }
    };
  const look = new Map(),
    at = ss => {
      // what these steps call, read and change themselves
      if (look.has(ss)) return look.get(ss);
      const r = { calls: new Set(), reads: new Set(), changes: new Set(), globals: new Set() },
        from = new Map(),
        all = [],
        add = (m, k, v) => {
          if (!m.has(k)) m.set(k, new Set());
          const s = m.get(k),
            n = s.size;
          s.add(v);
          return s.size > n;
        };
      ex(ss, z => {
        if (z.s) all.push(z);
        if (z.k === 'col' || z.k === 'cptr') r.reads.add(z.c.store);
        if (z.k === 'g') r.globals.add(z.id);
        if (z.s === 'gset') {
          r.globals.add(z.id);
          if (keys.has(z.id)) r.changes.add(keys.get(z.id));
        }
        if (z.s === 'call' && fm.has(z.f)) r.calls.add(z.f);
        if (z.s === 'cst' || z.s === 'cfill' || z.s === 'ccopy' || z.s === 'cgrow') {
          const S = z.c.store || z.c;
          r.reads.add(S);
          if (z.s !== 'ccopy' || z.back) r.changes.add(S);
        }
      });
      // the address of a column, or of a key index, may lie in a variable first
      const sources = e => {
          const s = new Set();
          ex(e, z => {
            if (z.k === 'cptr') s.add(z.c.store);
            if (z.k === 'g' && keys.has(z.id)) s.add(keys.get(z.id));
            if (z.k === 'l') from.get(z.id)?.forEach(y => s.add(y));
          });
          return s;
        },
        places = e => (e.k === 'ld' || e.k === 'len' || e.k === 'tlen' || e.t !== 'p' ? new Set() : sources(e));
      for (let more = true; more;) {
        more = false;
        for (const z of all) if (z.s === 'set') for (const y of places(z.e)) more = add(from, z.id, y) || more;
      }
      for (const z of all)
        for (const e of z.s === 'st' || z.s === 'fill'
          ? [z.p]
          : z.s === 'copy'
            ? [z.d]
            : z.s === 'call'
              ? z.args
              : z.s === 'ret'
                ? z.es
                : z.s === 'gset'
                  ? [z.e]
                  : [])
          places(e).forEach(y => r.changes.add(y));
      look.set(ss, r);
      return r;
    };
  prog.funcs.forEach(f => loopsIn(f.body, f, loops));
  loops.forEach((l, i) => {
    l.id = i;
    l.takes = taken(l.f, l.s);
    l.changed = new Set(l.s.split.own.map(c => c.store));
    l.keys = [];
    const seen = new Set(),
      todo = [l.s.body.slice(0, -1)];
    l.changed.forEach(S => stores.add(S));
    while (todo.length) {
      const x = at(todo.pop());
      x.reads.forEach(S => stores.add(S));
      x.globals.forEach(g => globals.add(g));
      x.changes.forEach(y => {
        if (keys.has(y.h?.id)) {
          if (!l.keys.includes(y)) l.keys.push(y);
        } else l.changed.add(y);
      });
      for (const n of x.calls)
        if (!seen.has(n)) {
          seen.add(n);
          funcs.add(fm.get(n));
          todo.push(fm.get(n).body);
        }
    }
  });
  return {
    loops,
    funcs: prog.funcs.filter(f => funcs.has(f)),
    stores: prog.stores.filter(S => stores.has(S)),
    globals: prog.globals.filter(g => globals.has(g.id)),
  };
}

// For WebAssembly. The loop becomes one that asks its host before each step: `split(k, at, n, take)`. The answer is the
// row up to which workers have done everything from row `at` on, and `take` then begins with the address of what these
// rows hand back. Or the program does the next rows itself, so that the host can see how long they take: as many as the
// answer says with a minus in front, or after 0 twice as many as in the step before. A loop over a single row doesn't
// ask.
// A worker calls `kid<k>(take, lo, hi, out)`. Rows lo to hi leave there first what they add to each sum, and then one
// column after the other
const SZ = { u8: 1, i32: 4, f32: 4, r: 4, p: 4, i64: 8, f64: 8 };
export function askTheHost(prog) {
  const found = prog.funcs.flatMap(f => loopsIn(f.body, f, [])),
    made = [],
    L = (t, id) => ({ k: 'l', t, id }),
    C = (t, v) => ({ k: 'c', t, v }),
    B = (t, op, a, b) => ({ k: 'b', t, op, a, b }),
    EA = (p, i, st) => ({ k: 'ea', t: 'p', p, i, st }),
    LD = (t, p, off, w = t) => ({ k: 'ld', t, w, p, off });
  const set = (v, e) => ({ s: 'set', id: v.id, e }),
    call = (f, args, rets = []) => ({ s: 'call', f, args, rets: rets.map(r => r.id) });
  // inner loops first: the steps of an outer one then hold what became of them
  [...found].reverse().forEach(({ s, f, ss, i }, j) => {
    const k = found.length - 1 - j,
      { own, sums } = s.split,
      takes = taken(f, s),
      row = sums.length * 8 + own.reduce((a, c) => a + SZ[c.w], 0),
      size = C('i64', BigInt(16 + takes.length * 8)),
      work = s.body.slice(0, -1),
      add = s.body.slice(-1);
    const rows = (lo, hi, body) => ({ s: 'for', id: s.id, t: 'r', lo, hi, body }),
      r = L('r', s.id),
      dist = lo => B('i32', 'sub', r, lo);
    const cells = (local, lo, hi, out, go) => {
      const q = local('p');
      let off = sums.length * 8;
      return own.flatMap(c => {
        const at = set(q, EA(out, B('i32', 'sub', hi, lo), off));
        off += SZ[c.w];
        return [at, rows(lo, hi, [go(c, EA(q, dist(lo), SZ[c.w]))])];
      });
    };
    const part = (l, x, lo, hi, out) => EA(EA(out, B('i32', 'sub', hi, lo), x * 8), dist(lo), 8);
    {
      // the worker
      const locals = f.locals.slice(),
        local = t => L(t, locals.push(t) - 1),
        [take, lo, hi, out] = ['p', 'r', 'r', 'p'].map(local);
      const body = [
        ...takes.map((id, x) => set(L(f.locals[id], id), LD(f.locals[id], take, 16 + x * 8))),
        rows(lo, hi, [...work, ...sums.map((l, x) => ({ s: 'st', w: l.t, p: part(l, x, lo, hi, out), off: 0, e: l }))]),
        ...cells(local, lo, hi, out, (c, p) => ({ s: 'st', w: c.w, p, off: 0, e: { k: 'col', t: c.mt, c, i: r } })),
      ];
      made.push({
        name: `kid$${k}`,
        kid: k,
        user: true,
        rets: [],
        params: [take, lo, hi, out].map(v => v.id),
        locals,
        body,
      });
    }
    const local = t => L(t, f.locals.push(t) - 1),
      [take, at, to, n, out, step] = ['p', 'r', 'r', 'r', 'p', 'i32'].map(local),
      go = `split${k}go`,
      over = `split${k}over`;
    ss[i] = {
      s: 'blk',
      lb: over,
      body: [
        call('rt_alloc', [size], [take]),
        ...takes.map((id, x) => ({ s: 'st', w: f.locals[id], p: take, off: 16 + x * 8, e: L(f.locals[id], id) })),
        set(at, C('r', 0)),
        set(step, C('i32', 1)),
        set(n, s.hi),
        {
          s: 'loop',
          lb: go,
          body: [
            {
              s: 'if',
              c: B('i32', 'gt', n, C('r', 1)),
              a: [call('host$split', [C('i32', k), at, n, take], [to])],
              b: [set(to, C('r', -(2 ** 30)))],
            },
            { s: 'brif', c: B('i32', 'ge', at, n), lb: over },
            {
              s: 'if',
              c: B('i32', 'gt', to, C('r', 0)),
              a: [
                set(out, LD('p', take, 0)),
                ...(sums.length
                  ? [rows(at, to, [...sums.map((l, x) => set(l, LD(l.t, part(l, x, at, to, out), 0))), ...add])]
                  : []),
                ...cells(local, at, to, out, (c, p) => ({ s: 'cst', c, i: r, e: LD(c.mt, p, 0, c.w) })),
              ],
              b: [
                set(step, { k: 'sel', t: 'i32', c: to, a: B('i32', 'sub', C('i32', 0), to), b: step }),
                set(to, {
                  k: 'sel',
                  t: 'r',
                  c: B('i32', 'lt', step, B('i32', 'sub', n, at)),
                  a: B('i32', 'add', at, step),
                  b: n,
                }),
                set(step, {
                  k: 'sel',
                  t: 'i32',
                  c: B('i32', 'lt', step, C('i32', 2 ** 29)),
                  a: B('i32', 'add', step, step),
                  b: step,
                }),
                rows(at, to, s.body),
              ],
            },
            set(at, to),
            { s: 'br', lb: go },
          ],
        },
      ],
    };
    ss.splice(i + 1, 0, call('rt_free', [take, size]));
  });
  prog.funcs.push(...made.reverse());
  return found.map(({ s }) => s.split.sums.length * 8 + s.split.own.reduce((a, c) => a + SZ[c.w], 0));
}
