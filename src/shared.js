// Relva: sums that many trials share.
// `par for f in Flight { f.cost = attempt { delay(f, 80); reject sum(g.late for g in Flight) } }` asks for the same sum
// once for each flight, and every time only a few flights are late. So the first trial goes through the table and notes
// what the sum would be without its own changes. The ones after it take that number, and look only at the rows that they
// have changed themselves: what each of them counts for now, less what it counted for before.
//
// Both are known already. The undo log of a column says which cells a trial has changed and what was in them, and new
// rows stand at the end of the table. To see a row as it was, the cells in the log and those in the table change places
// for a moment, one column after the other.
//
// Nobody may notice, apart from the time it takes. So it only happens
// - for `count` and for sums of whole numbers: floats added up in another order have other last digits. Not with
//   `--checked` either, because a sum may get too large on its way in one order only,
// - if what is counted depends on nothing but numbers, bools, links and enums in the row itself, and can't stop the
//   program,
// - and in a loop outside of all trials that leaves the fields of the sum as they are, adds no rows to its table for
//   good, and has no `commit` that isn't only tried.
//
// For every sum there are four numbers. `at` is 0 as long as nobody shares it. Otherwise it is higher than the number of
// every attempt before the loop, and not higher than that of any attempt in it. `n0` is the number of rows when the loop
// began, and `base` the sum over them, once `have` is 1.
import { LINKS } from './check.js';
import { INT, isFloat, isInt } from './types.js';
import { Lower } from './lower.js';

const C = (t, v) => ({ k: 'c', t, v }),
  I = v => C('i32', v),
  J = v => C('i64', BigInt(v)),
  B = (op, t, a, b) => ({ k: 'b', op, t, a, b }),
  cmp = (op, a, b) => B(op, 'i32', a, b),
  LEN = p => ({ k: 'len', t: 'i32', p }),
  LD = (w, p, off) => ({ k: 'ld', t: w === 'u8' ? 'i32' : w, w, p, off }),
  EA = (p, i, st) => ({ k: 'ea', t: 'p', p, i, st }),
  CO = (c, i) => ({ k: 'col', t: c.mt, c, i });
const FEW = 64, // a table with fewer rows than this is quicker to go through
  DEAR = 4; // looking at a changed row takes as long as going past 2^4 rows of the table

class SharedLower extends Lower {
  constructor(ck, files, opt) {
    super(ck, files, opt);
    this.always = opt.shared === 'always';
  }
  // Which sums are shared, and in which loops. `followLinks` has to be through with the program first, so this waits
  // until somebody asks
  get shared() {
    if (this.found) return this.found;
    const { ck } = this,
      sums = new Map(), // the question in the typed tree -> what is known about it
      loops = new Map(), // the loop in the typed tree -> the sums that its trials share
      insts = [...ck.insts.values()].filter(i => i.body && i.eff);
    this.found = { sums, loops };
    const each = (h, f) => {
      if (Array.isArray(h)) return h.forEach(x => each(x, f));
      if (!h || typeof h !== 'object' || f(h) === false) return;
      for (const k in h) if (!LINKS.has(k)) each(h[k], f);
    };
    const tried = new Set(); // the fields that some trial changes
    for (const i of insts)
      each(i.body, h => {
        if (h.s === 'Attempt' || h.h === 'Ahead')
          for (const f of ck.effOf(h.s ? h.a : h.b, i).writes.keys()) tried.add(f);
        const fields = h.h === 'Agg' && ofTheRow(h, x => this.heap(x));
        if (fields?.size) sums.set(h, { id: sums.size, h, table: h.gs[0].table, fields });
      });
    if (!sums.size) return this.found;
    for (const i of insts)
      each(i.body, h => {
        if (!isLoop(h)) return;
        const asked = this.asked(h, true);
        if (!asked.size || leaves(h)) return;
        const e = ck.effOf(h, i);
        // what changes nothing at all exists only once, and may run in somebody else's trial
        if (e.commits || e.marks || !(e.writes.size + e.news.size + e.dels.size)) return;
        const S = [...asked].filter(
          s => !e.last.news.has(s.table) && !e.last.dels.has(s.table) && ![...s.fields].some(f => e.last.writes.has(f)),
        );
        if (S.length) loops.set(h, S);
      });
    const used = new Set([...loops.values()].flat());
    for (const [h, s] of sums)
      if (!used.has(s)) sums.delete(h);
      else s.tried = [...s.fields].filter(f => ck.hides || tried.has(f)); // a tried `commit` empties links as well
    return this.found;
  }
  // The sums that this code asks for, also in the functions that it calls. `trial`: only those in an `attempt`
  asked(node, trial) {
    const { sums } = this.found,
      out = new Set(),
      seen = [new Set(), new Set()],
      todo = [[node, !trial]];
    const go = (h, on) => {
      if (Array.isArray(h)) return h.forEach(x => go(x, on));
      if (!h || typeof h !== 'object') return;
      if (on && sums.has(h)) out.add(sums.get(h));
      if (h.h === 'Call' && !seen[+on].has(h.fn)) {
        seen[+on].add(h.fn);
        todo.push([h.fn.body, on]);
      }
      const what = h.s === 'Attempt' ? 'a' : h.h === 'Ahead' ? 'b' : null;
      for (const k in h) if (!LINKS.has(k)) go(h[k], on || k === what);
    };
    while (todo.length) go(...todo.pop());
    return out;
  }
  names(s) {
    const g = (n, t) => this.global(`sum$${n}${s.id}`, t);
    return {
      at: g('at', 'i64'),
      have: g('have', 'i32'),
      n0: g('rows', 'i32'),
      base: g('base', this.ty.leaves(s.h.t)[0].mt),
    };
  }

  // ---- the loops
  // Around a loop whose trials share sums. If a loop around this one shares a sum already, that goes on
  share(h, go) {
    const S = !this.trail && this.shared.loops.get(h);
    if (!S || this.dead) return go();
    const was = S.map(s => {
      const T = this.tmap.get(s.table),
        { at, have, n0 } = this.names(s),
        w = this.tmp(at);
      this.usesTable(T);
      this.iff(cmp('eq', w, J(0)), () => {
        this.gset(at, B('add', 'i64', this.global('relva_attempts', 'i64'), J(1)));
        this.gset(have, I(0));
        this.gset(n0, T.n);
      });
      return [at, w];
    });
    const r = go();
    for (const [at, w] of was) this.gset(at, w);
    return r;
  }
  // Around a loop whose rounds may run at the same time. Putting cells back for a moment would get in the way of others,
  // and a worker of a loop that is itself in a trial doesn't have the log of that trial
  alone(s, go) {
    const S = this.shared.sums.size ? [...this.asked(s, false)] : [];
    if (!S.length || this.dead) return go();
    const was = S.map(s => {
      const { at } = this.names(s),
        w = this.tmp(at);
      this.gset(at, J(0));
      return [at, w];
    });
    go();
    for (const [at, w] of was) this.gset(at, w);
  }
  sFor(s) {
    if (s.apart ? this.trail : s.par || s.indep) this.alone(s, () => super.sFor(s));
    else this.share(s, () => super.sFor(s));
  }
  sWhile(s) {
    this.share(s, () => super.sWhile(s));
  }
  eComp(h) {
    return this.share(h, () => super.eComp(h));
  }
  eAgg(h) {
    const s = this.shared.sums.get(h);
    if (!s) return this.share(h, () => super.eAgg(h));
    const { at } = this.names(s),
      r = this.dest(h.t);
    this.iff(
      cmp('eq', at, J(0)),
      () => this.set(r[0], super.eAgg(h).l[0]),
      () => this.set(r[0], this.call(this.sumFn(s), r[0].t, [])),
    );
    return { l: r, own: true };
  }

  // ---- the sum while it is shared
  sumFn(s) {
    const { h, table, tried } = s,
      g = h.gs[0],
      mt = this.ty.leaves(h.t)[0].mt;
    return this.later(`sum$${s.id}`, [], [mt], () => {
      const T = this.tmap.get(table),
        { at, have, n0, base } = this.names(s);
      this.usesTable(T);
      this.trail = !!T.hid; // rows that a tried `commit` hides don't count
      this.push();
      const n = this.tmp(T.n),
        old = this.tmp(n0),
        logs = [...tried.flatMap(f => this.tmap.get(f.owner).f.get(f)), ...(T.hid ? [T.dead] : [])].map(c => ({
          c,
          u: this.undoOf(c),
        })),
        all = () => super.eAgg(h).l[0];
      if (!this.always) {
        // is it worth it?
        const work = logs.reduce(
          (a, { u }) => B('add', 'i64', a, B('shl', 'i64', this.ext(LEN(u.log)), J(u.sh))),
          this.ext(B('sub', 'i32', n, old)),
        );
        this.iff(B('or', 'i32', cmp('lt', n, I(FEW)), cmp('gt', B('shl', 'i64', work, J(DEAR)), this.ext(n))), () =>
          this.ret([all()]),
        );
      }
      const now = this.loc(mt),
        d = this.loc(mt),
        num = (op, a, b) => this.num(op, h.t, a, b);
      this.set(now, C(mt, mt === 'i64' ? 0n : 0));
      this.iff(this.not(have), () => this.set(now, all()));
      this.set(d, C(mt, mt === 'i64' ? 0n : 0));
      // what the rows from `lo` to `hi` count for
      const count = (lo, hi, op) => {
        const r = this.loc('r'),
          x = this.into(() =>
            this.blk(cont => {
              this.vmap.set(g.v, { l: [r], own: false });
              this.weakFlag(g.v);
              this.push();
              if (T.hid) this.brif(this.not(this.shown(T, r)), cont);
              this.where(g, cont);
              this.set(d, num(op, d, h.op === 'count' ? J(1) : this.ev(h.body).l[0]));
              this.pop();
            }),
          );
        this.emit({ s: 'for', id: r.id, t: 'r', lo, hi, body: x.r });
      };
      // The blocks of a column that were saved in this loop. If a trial sits in a trial, a block may be there twice. Then
      // the first one holds what was in the cells before
      const blocks = ({ c, u }, f) => {
        const p = this.tmp(u.log);
        this.forN(
          this.tmp(LEN(p)),
          i => {
            const e = this.tmp(EA(p, i, u.size));
            this.iff(cmp('lt', LD('i64', e, 16), at), () => {
              const b = this.tmp(LD('i32', e, 8)),
                lo = this.tmp(u.sh ? B('shl', 'i32', b, I(u.sh)) : b),
                k = this.tmp(B('sub', 'i32', old, lo)),
                m = this.tmp({ k: 'sel', t: 'i32', c: cmp('lt', k, I(1 << u.sh)), a: k, b: I(1 << u.sh) });
              f(lo, this.tmp(B('add', 'i32', lo, m)), () =>
                this.forN(
                  m,
                  j => {
                    const r = this.tmp(B('add', 'i32', lo, j)),
                      q = this.tmp(EA(e, j, u.w)),
                      x = this.tmp(LD(c.w, q, 24)),
                      y = this.tmp(CO(c, r));
                    this.cst(c, r, x);
                    this.st(c.w, q, 24, y);
                  },
                  'i32',
                ),
              );
            });
          },
          'i32',
        );
      };
      count(old, n, '+');
      for (const l of logs)
        blocks(l, (lo, hi, swap) => {
          count(lo, hi, '+');
          swap();
          count(lo, hi, '-');
        });
      for (const l of logs) blocks(l, (lo, hi, swap) => swap());
      this.iff(this.not(have), () => {
        this.gset(base, num('-', now, d));
        this.gset(have, I(1));
        this.ret([now]);
      });
      this.pop();
      this.ret([num('+', base, d)]);
    });
  }
}

const isLoop = h => h.s === 'For' || h.s === 'While' || h.h === 'Agg' || h.h === 'Comp';

// Can this loop end in the middle, and the function or a loop around it with it? Then nobody would note that it is over
function leaves(h) {
  const go = (x, inside) => {
    if (Array.isArray(x)) return x.some(y => go(y, inside));
    if (!x || typeof x !== 'object') return false;
    if (x.s === 'Return' || (!inside && (x.s === 'Break' || x.s === 'Continue'))) return true;
    const loop = x.s === 'For' || x.s === 'While';
    for (const k in x) if (!LINKS.has(k) && go(x[k], inside || (loop && k === 'b'))) return true;
    return false;
  };
  return go(h, false);
}

// The fields that a `count` or a sum of whole numbers looks at, if it goes through one table, and if what a row counts
// for depends on nothing but this row, and can't stop the program. Otherwise null
function ofTheRow(h, heap) {
  const g = h.gs[0],
    fields = new Set();
  if (h.gs.length > 1 || g.kind !== 'table' || Array.isArray(g.where)) return null;
  if (h.op !== 'count' && (h.op !== 'sum' || !isInt(h.t))) return null;
  const own = e => {
    if (heap(e.t)) return false;
    switch (e.h) {
      case 'Const':
      case 'None':
        return true;
      case 'Var':
        return e.v === g.v;
      case 'Col':
        if (e.row.h !== 'Var' || e.row.v !== g.v || e.f.owner !== g.table || e.f.back || heap(e.f.t)) return false;
        fields.add(e.f);
        return true;
      case 'Fld':
      case 'Not':
      case 'Cast':
      case 'Un':
      case 'Wrap':
        return own(e.e);
      case 'Cmp':
      case 'And':
      case 'Or':
      case 'Else':
        return own(e.a) && own(e.b);
      case 'Arith': // dividing by 0 stops a program
        return (
          own(e.a) &&
          own(e.b) &&
          (isFloat(e.t) || !['/', '%'].includes(e.op) || (e.b.h === 'Const' && Number(e.b.v) !== 0))
        );
      case 'Variant':
        return !e.args.length;
      case 'B':
        return ['min', 'max', 'abs'].includes(e.f) && !e.place && e.args.every(own);
    }
    return false;
  };
  return (!g.where || own(g.where)) && (h.op === 'count' || own(h.body)) ? fields : null;
}

export function lowerShared(ck, files, options) {
  return new SharedLower(ck, files, options).run();
}
