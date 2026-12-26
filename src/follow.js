// Relva: questions that follow links.
// `any(s.day == d for s in Shift where s.who == p)` asks every row of `Shift` who has it. If `Person` has a field
// `shifts: back Shift.who`, the rows of `p` are known already, and nobody else's have to be asked. So this step turns
// loops over a table into loops over a back list. It runs on the checked program, before anything decides where fields
// are kept in memory.
//
// Nobody may notice, apart from the time it takes. So it only happens where
// - the program can't tell in which order the rows come. A back list keeps its rows in the order in which they were
//   linked. If nothing ever links a row anew, that is the order of the table. Otherwise it has to be a question whose
//   answer is the same in any order, and that can never stop the program halfway,
// - nothing that comes before the question about the link could have stopped the program at another row,
// - and nothing inside the loop changes the link, the table or the row that it is compared with.
import { LINKS } from './check.js';
import { BOOL, INT, isFloat, isInt } from './types.js';

export function followLinks(ck, { checked = false } = {}) {
  let n = 0;
  for (const { put, g, at, link } of links(ck, checked))
    if (link.f.chain) {
      put(g, at, link);
      n++;
    }
  return n; // so many questions follow links now
}

// The questions that would follow links if there were a back list. Those that run once, at the top of the program, are
// left out
export function wishes(ck) {
  const out = new Map(),
    names = new Map(), // the link and the name that its list would get
    called = (link, to, from) => {
      const taken = n => to.fields.some(x => x.name === n) || [...names].some(([f, x]) => x.to === to && x.n === n),
        all = name(from);
      if (!names.has(link)) {
        let n = all;
        for (let i = 1; taken(n); i++) n = `${all}_by_${link.name}${i > 1 ? i : ''}`;
        names.set(link, { to, n });
      }
      return names.get(link).n;
    };
  for (const { g, link, often } of links(ck, false)) {
    const { f, pos } = link,
      to = (f.t.k === 'opt' ? f.t.of : f.t).table;
    if (f.chain || !often || pos === undefined || out.has(pos)) continue;
    out.set(pos, {
      pos,
      table: g.table.name,
      message: `this looks at every row of \`${g.table.name}\``,
      hint: `with a field such as \`${called(f, to, g.table)}: back ${g.table.name}.${f.name}\` in \`${to.name}\`, it looks only at the rows that link there`,
    });
  }
  return [...out.values()].sort((a, b) => a.pos - b.pos);
}

const name = t => t.name.toLowerCase().replace(/s?$/, 's');

function* links(ck, checked) {
  const insts = [...ck.insts.values()].filter(i => i.body && i.eff),
    anew = new Set(insts.flatMap(i => [...i.eff.writes.keys()])); // the fields that some code gives a new value
  for (const inst of insts) yield* walk(inst.body, !inst.decl.top);

  function* walk(h, often) {
    if (Array.isArray(h)) {
      for (const x of h) yield* walk(x, often);
      return;
    }
    if (!h || typeof h !== 'object') return;
    const gs = h.s === 'For' ? [h.g] : (h.h === 'Agg' || h.h === 'Comp') && h.gs;
    if (gs) for (let i = 0; i < gs.length; i++) yield* one(h, gs, i, often || i > 0);
    const loop = !!gs || h.s === 'While';
    for (const k in h) if (!LINKS.has(k)) yield* walk(h[k], often || loop);
  }

  function* one(h, gs, i, often) {
    const g = gs[i];
    if (g.kind !== 'table' || h.par) return; // a `par for` goes by row numbers: they say which rows are added up together
    // The same goes for sums of floats. In another order, their last digits would be others
    if (h.h === 'Agg' && h.op === 'sum' && !isInt(h.t)) return;
    const inner = h.h === 'Agg' && h.op === 'any' && i === gs.length - 1, // here, the body is one more condition
      asks = [...parts(g.where), ...(inner ? flat(h.body).map(e => ({ e, body: true })) : [])],
      names = new Set([g.v, ...asks.map(a => a.v)]);
    for (let at = 0; at < asks.length; at++) {
      const link = asks[at].v ? null : compared(asks[at].e, g, names);
      if (link) {
        const rest = [asks.filter((_, k) => k !== at).map(a => a.e), gs.slice(i + 1), h.s ? h.b : [h.body, h.order]];
        if (still(link, g, rest) && (!anew.has(link.f) || (order(h) && calm(rest)))) {
          yield {
            g,
            at,
            link,
            often,
            put: (g, at, link) => put(h, g, asks, at, link, gs.length === 1, anew.has(link.f)),
          };
          return;
        }
      }
      if (!calm(asks[at].e)) return;
    }
  }

  // `x.link == row`, either way round. The row has to be there: nobody has a list of the rows whose link is empty
  function compared(e, g, names) {
    if (e.h !== 'Cmp' || e.op !== '==') return null;
    for (const [a, b] of [
      [e.a, e.b],
      [e.b, e.a],
    ]) {
      const x = bare(a),
        row = bare(b);
      if (x.h !== 'Col' || x.row.h !== 'Var' || x.row.v !== g.v || x.f.owner !== g.table) continue;
      const path = fixed(row, names);
      if (path) return { f: x.f, row, path, pos: x.pos };
    }
    return null;
  }
  // the variable and the fields on the way to a row. If one of them may be empty, or if the row comes from the loop
  // itself, there is no such way
  function fixed(e, names) {
    const fields = [];
    while (e.t.k === 'link' || e.t.k === 'struct') {
      if (e.h === 'Var') return names.has(e.v) ? null : { v: e.v, fields };
      if (e.h === 'Col') {
        fields.push(e.f);
        e = e.row;
      } else if (e.h === 'Fld') e = e.e;
      else return null;
    }
    return null;
  }
  // Does everything that the comparison depends on stay as it is while the loop runs? The link does: if anything gives
  // it a new value, `calm` allows nothing in the loop that could
  function still({ path }, g, rest) {
    const eff = ck.effOf(rest, null); // a `commit` in it is only tried, because no other can stand in a loop over a table
    return !eff.news.has(g.table) && !eff.sets.includes(path.v) && !path.fields.some(x => eff.writes.has(x));
  }
  // The same answer in any order? With `--checked`, a sum isn't: on its way it may get too large in one order only
  function order(h) {
    return h.h === 'Agg' && (['any', 'all', 'count'].includes(h.op) || (h.op === 'sum' && !checked));
  }

  // Can this never stop the program, and never change anything? Then it doesn't matter whether and when it is asked
  function calm(e, inside = new Set()) {
    if (Array.isArray(e)) return e.every(x => calm(x, inside));
    if (!e) return true;
    const all = (...xs) => xs.every(x => calm(x, inside));
    if (e.gen)
      return (
        ['table', 'back', 'list', 'range'].includes(e.kind) &&
        all(e.row, e.e, e.lo, e.hi, ...parts(e.where).map(a => a.e))
      );
    switch (e.h) {
      case 'Const':
      case 'Text':
      case 'None':
      case 'Var':
      case 'Rows':
        return true;
      case 'Col':
      case 'BackLen':
        return e.row.t.k === 'link' && all(e.row);
      case 'Fld':
      case 'Not':
      case 'Wrap':
      case 'Doomed':
        return all(e.e);
      case 'Cmp':
      case 'And':
      case 'Or':
        return all(e.a, e.b);
      case 'Arith': // a whole number that gets too large stops a program with `--checked`, and dividing by 0 any program
        return (isFloat(e.t) || (!checked && ['+', '-', '*'].includes(e.op))) && all(e.a, e.b);
      case 'Agg':
        return ['any', 'all', 'count', 'sum'].includes(e.op) && !(checked && e.op === 'sum') && all(e.gs, e.body);
      case 'B':
        return ['len', 'contains'].includes(e.f) && !e.place && all(e.args);
      case 'Call': {
        const b = e.fn.body;
        if (inside.has(e.fn) || !b?.blk || b.ss.length || !b.val) return false; // a function that calls itself may never end
        return all(e.args.map(a => (a.mut ? { h: 'mut' } : a.e))) && calm(b.val, new Set([...inside, e.fn]));
      }
    }
    return false;
  }
}

const bare = e => (e.h === 'Wrap' ? e.e : e);
const flat = e => (e.h === 'And' ? [...flat(e.a), ...flat(e.b)] : [e]);
// the conditions after `where`, one by one. Those with a `v` give a name to what they find
const parts = w =>
  !w ? [] : Array.isArray(w) ? w.flatMap(c => (c.v ? [c] : flat(c.e).map(e => ({ e })))) : flat(w).map(e => ({ e }));
const both = es => es.reduce((a, b) => ({ h: 'And', a, b, t: BOOL }));

function put(h, g, asks, at, { f, row }, alone, mixed) {
  const rest = asks.filter((_, i) => i !== at),
    where = rest.filter(a => !a.body),
    body = rest.filter(a => a.body);
  if (asks.some(a => a.body)) h.body = body.length ? both(body.map(a => a.e)) : { h: 'Const', v: 1, t: BOOL };
  if (alone && h.op === 'count' && !where.length) {
    // how long the list is, the row knows by itself
    for (const k of ['op', 'gs', 'body']) delete h[k];
    Object.assign(h, { h: 'BackLen', row, f: f.chain, t: INT });
    return;
  }
  // A list with many of the rows takes longer than the table, whose rows lie side by side. So a small question is there
  // in both ways, and the length of the list decides while the program runs. The limit is an eighth of the table, and a
  // sixteenth if links change, because then the list may go back and forth in memory
  const whole = !h.s && !loops(rest.map(a => a.e)) && !loops([h.body, h.order]) && alone;
  if (whole) g.most = mixed ? 4 : 3; // so many times the size of the table is halved
  if (whole) g.whole = { gen: 1, kind: 'table', table: g.table, v: g.v, vt: g.vt, where: filter([asks[at], ...where]) };
  delete g.table;
  Object.assign(g, { kind: 'back', row, f: f.chain, where: filter(where) });
}
const filter = asks =>
  !asks.length
    ? undefined
    : asks.some(a => a.v)
      ? asks.map(a => (a.v ? a : { cond: 1, e: a.e }))
      : both(asks.map(a => a.e));
// is there another loop in here?
function loops(x) {
  if (Array.isArray(x)) return x.some(loops);
  return !!x && typeof x === 'object' && (!!x.gen || Object.keys(x).some(k => !LINKS.has(k) && loops(x[k])));
}
