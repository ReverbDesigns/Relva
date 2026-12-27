// Relva: automatic data layout.
// No program can observe where a field lives, so the compiler is free to decide. Fields that are reached together
// through links (random access) are stored side by side, so one cache miss brings them all. Fields that loops scan on
// their own stay in separate columns, so scans touch nothing they don't need and can use vector instructions.
import { LINKS } from './check.js';

// For every table: the groups of leaves that go side by side, and the uses that this was decided by. show_layout.js says
// them in words.
export function planLayout(ck, roots) {
  const ty = ck.ty,
    regions = [],
    fnW = new Map(),
    seqParam = new Map(),
    queue = [];
  const visit = (inst, w, rec) => {
    const old = fnW.get(inst) || 0;
    if (w <= old || (rec && old)) return;
    fnW.set(inst, w);
    queue.push(inst);
  };
  roots.forEach(r => visit(r, 1));
  const work = [];
  for (let guard = 0; queue.length && guard < 2000; guard++) {
    const inst = queue.shift(),
      recs = [];
    work.push([inst, recs]);
    const alias = new Map(),
      scans = new Set();
    inst.params.forEach((p, i) => {
      if (seqParam.get(inst)?.[i]) scans.add(p);
    });
    const region = (w, pos) => {
      const r = { w, inst, pos, rows: new Map() };
      recs.push(r);
      return r;
    };
    const keyOf = h =>
      h.h === 'Var'
        ? alias.get(h.v) || 'v' + h.v.id
        : h.h === 'Col'
          ? keyOf(h.row) + '.' + h.f.id
          : h.h === 'Unwrap'
            ? keyOf(h.e)
            : null;
    let un = 0;
    const touch = (reg, rowH, table, leaves, key) => {
      const k = key || keyOf(rowH) || 'u' + un++,
        seq = rowH?.h === 'Var' && scans.has(rowH.v);
      let e = reg.rows.get(k + table.sym);
      if (!e) reg.rows.set(k + table.sym, (e = { table, seq, leaves: new Set() }));
      leaves.forEach(l => e.leaves.add(l));
    };
    const fl = (f, a = 0, n = ty.leaves(f.t).length) => Array.from({ length: n }, (_, i) => f.id + ':' + (a + i));
    const go = (h, reg, w) => {
      if (Array.isArray(h)) return h.forEach(x => go(x, reg, w));
      if (!h || typeof h !== 'object') return;
      if (h.h === 'Fld' || h.h === 'Col') {
        // narrow p.pos.x to the one leaf it needs
        let x = h,
          a = 0,
          n = null;
        while (x.h === 'Fld') {
          a += x.e.t.off[x.f.i];
          n ??= ty.leaves(x.t).length;
          x = x.e;
        }
        if (x.h === 'Col') {
          touch(reg, x.row, x.f.owner, fl(x.f, a, n ?? undefined));
          return go(x.row, reg, w);
        }
        return go(x, reg, w);
      }
      if (h.h === 'Find') {
        touch(
          reg,
          null,
          h.table,
          h.table.keys.flatMap(k => fl(k)),
          'find' + h.table.sym,
        );
        return go(h.args, reg, w);
      }
      if (h.h === 'BackLen') {
        touch(reg, h.row, h.f.owner, [h.f.id + ':list']);
        return go(h.row, reg, w);
      }
      if ((h.s === 'Let' || h.s === 'LetElse' || h.cond) && h.v) {
        let e = h.e;
        while (e.h === 'Unwrap' || e.h === 'Else' || e.h === 'Wrap') e = e.h === 'Else' ? e.a : e.e;
        if (e.h === 'Find') alias.set(h.v, 'find' + e.table.sym);
      }
      if (h.h === 'Call') {
        const c = h.fn,
          sq =
            seqParam.get(c) ||
            seqParam
              .set(
                c,
                h.args.map(() => true),
              )
              .get(c);
        let ch = false;
        h.args.forEach((a, i) => {
          const s = a.e.h === 'Var' && scans.has(a.e.v);
          if (sq[i] && !s) {
            sq[i] = false;
            ch = true;
          }
        });
        const rec = c === inst;
        visit(c, rec ? 0 : Math.min(1e6, w), rec);
        if (ch && fnW.has(c) && !queue.includes(c)) queue.push(c);
        if (rec) recs.selfCall = true;
      }
      if (h.s === 'For' || h.gs || h.s === 'While') {
        const w2 = Math.min(1e6, w * 10),
          r2 = region(w2, h.pos ?? reg.pos),
          gens = h.s === 'For' ? [h.g] : h.gs || [];
        for (const g of gens) {
          if (g.kind === 'table') scans.add(g.v);
          if (g.kind === 'back') {
            touch(reg, g.row, g.f.owner, [g.f.id + ':list']);
            go(g.row, reg, w);
          } else {
            go(g.e, reg, w);
            go(g.lo, reg, w);
            go(g.hi, reg, w);
          }
          go(g.where, r2, w2);
        }
        for (const k in h) if (!LINKS.has(k) && k !== 'g' && k !== 'gs') go(h[k], r2, w2);
        return;
      }
      for (const k in h) if (!LINKS.has(k)) go(h[k], reg, w);
      if (h.p === 'const') go(h.v, reg, w);
    };
    go(inst.body, region(fnW.get(inst), inst.decl.pos), fnW.get(inst));
    if (recs.selfCall)
      recs.forEach(r => {
        r.w *= 10;
      });
  }
  const last = new Map(work);
  for (const recs of last.values()) regions.push(...recs);
  // score every pair of leaves of a table, then merge greedily while it pays
  const out = new Map(),
    usesOf = new Map(ck.tables.map(t => [t, []]));
  for (const r of regions)
    for (const e of r.rows.values()) usesOf.get(e.table)?.push({ w: r.w, inst: r.inst, pos: r.pos, ...e });
  for (const t of ck.tables) {
    const seen = new Map(),
      pair = new Map(),
      key = (a, b) => (a < b ? a + '|' + b : b + '|' + a),
      bump = (a, b, v) => pair.set(key(a, b), (pair.get(key(a, b)) || 0) + v);
    const uses = usesOf.get(t);
    uses.forEach(u => u.leaves.forEach(l => seen.set(l, 1)));
    const all = [...seen.keys()];
    for (const u of uses)
      for (let i = 0; i < all.length; i++)
        for (let j = i + 1; j < all.length; j++) {
          const a = u.leaves.has(all[i]),
            b = u.leaves.has(all[j]);
          if (!a && !b) continue;
          bump(all[i], all[j], u.seq ? (a && b ? -0.5 : -1) * u.w : a && b ? 10 * u.w : -1 * u.w);
        }
    let cl = all.map(x => [x]);
    const score = (x, y) => {
      let s = 0;
      for (const a of x) for (const b of y) s += pair.get(key(a, b)) || 0;
      return s / (x.length * y.length);
    };
    for (;;) {
      let best = 0,
        bi = -1,
        bj = -1;
      for (let i = 0; i < cl.length; i++)
        for (let j = i + 1; j < cl.length; j++) {
          if (cl[i].length + cl[j].length > 12) continue;
          const s = score(cl[i], cl[j]);
          if (s > best) {
            best = s;
            bi = i;
            bj = j;
          }
        }
      if (bi < 0) break;
      cl[bi] = cl[bi].concat(cl[bj]);
      cl.splice(bj, 1);
    }
    out.set(t, { groups: cl.filter(c => c.length > 1), uses });
  }
  return out;
}
