// Relva: functions that call themselves on every way through them, so that they can never return.
//   Typed tree ("HIR", see check.js) -> groups of such functions. Whatever may not run, such as the body of a loop or the
//   right side of `and`, doesn't count, and neither does anything unknown: this only tells what is certain.

// all of their parts run, one after the other, unless the program stops
const WHOLE = new Set(
  (
    'Arith B Cast Cat Cmp Col Doomed Fld Idx Interp List ListCat New Not Print Struct Un Unwrap VArith Variant Wrap ' +
    'Assign Delete Expr Let'
  ).split(' '),
);

// Goes along all the ways through a function at once. Is there one on which it is done, or ends the program on purpose,
// without having called one of `fns`? If not: the calls that the ways come to first. `away` names the parts of the tree
// that lead somewhere else instead of further down
function firstCalls(body, fns, away) {
  const calls = [],
    tries = []; // the `attempt`s around this place: has a `reject` been reached?
  let free = true, // is there a way to this place without such a call?
    done = false;
  const out = () => {
    done ||= free;
    free = false;
  };
  // what may not run: nothing in it is certain, but it may leave the function
  const maybe = h => {
    const was = free;
    go(h);
    free = was;
  };
  const all = h => {
    for (const k in h) if (!away.has(k)) go(h[k]);
  };
  // what a loop goes through is looked up once, before the first turn
  const source = g => go([g.lo, g.hi, g.e, g.row]);
  // one of these runs, and no more
  const oneOf = parts => {
    const was = free;
    let any = false;
    for (const p of parts) {
      free = was;
      go(p);
      any ||= free;
    }
    free = any;
  };
  // only the first condition is always asked
  const conds = cs => {
    go(cs[0].e);
    const was = free;
    for (const c of cs.slice(1)) go(c.e);
    return was;
  };
  const tried = b => {
    tries.push(false);
    go(b);
    return tries.pop();
  };
  function go(h) {
    if (!free || !h || typeof h !== 'object') return;
    if (Array.isArray(h)) return h.forEach(go);
    if (h.blk) {
      go(h.ss);
      return go(h.val);
    }
    if (h.arg || (h.e && h.fmt !== undefined)) return go(h.e); // a value for a call, or one in a text
    const kind = h.h ?? h.s;
    if (WHOLE.has(kind)) return all(h);
    switch (kind) {
      case 'Call':
        go(h.args);
        if (free && fns.has(h.fn)) {
          calls.push(h);
          free = false;
        }
        return;
      case 'Return':
        go(h.e);
        return out();
      case 'Fail':
        go(h.e);
        return out();
      case 'Assert':
        go(h.c);
        done ||= free;
        return;
      case 'Reject':
        go(h.val);
        if (free) tries[tries.length - 1] = true;
        free = false;
        return;
      case 'If': {
        const other = conds(h.conds);
        go(h.then);
        const then = free;
        free = other;
        go(h.els);
        free ||= then;
        return;
      }
      case 'Match':
        go(h.e);
        for (const a of h.arms) maybe(a.guard);
        return oneOf(h.arms.map(a => a.b));
      case 'And':
      case 'Or':
      case 'Else':
        go(h.a);
        return maybe(h.b);
      case 'LetElse':
        go(h.e);
        return maybe(h.els);
      case 'Ahead':
        free = tried(h.b);
        return;
      case 'Attempt': {
        const rejected = tried(h.a),
          good = free;
        free = rejected;
        go(h.b);
        free ||= good;
        return;
      }
      case 'While': {
        const other = conds(h.conds);
        if (h.forever) {
          go(h.b);
          return out(); // a turn without such a call may be followed by any number of them
        }
        maybe(h.b);
        free = other;
        return;
      }
      case 'For':
        source(h.g);
        return maybe(h.b);
      case 'Agg':
      case 'Comp':
        source(h.gs[0]);
        return maybe([h.gs, h.body, h.order]);
      default:
        // whatever else there may be one day
        for (const k in h) if (!away.has(k)) maybe(h[k]);
    }
  }
  go(body);
  return done || free ? null : calls;
}

// The functions that can never return, in groups that only call each other: `[{ fns, calls }]`. A function that calls
// one of them without being in the group is left out, because the mistake isn't there
export function endless(all, away) {
  const calls = new Map(all.filter(f => f.body && !f.bad).map(f => [f, null])),
    asks = new Map(), // the functions that were kept because of this one
    todo = [...calls.keys()];
  while (todo.length) {
    const f = todo.pop();
    if (!calls.has(f)) continue;
    const cs = firstCalls(f.body, calls, away);
    if (cs) {
      calls.set(f, cs);
      for (const c of cs) asks.set(c.fn, (asks.get(c.fn) ?? new Set()).add(f));
    } else {
      calls.delete(f);
      todo.push(...(asks.get(f) ?? []));
    }
  }
  const reach = new Map();
  for (const f of calls.keys()) {
    const to = new Set(calls.get(f).map(c => c.fn));
    for (const g of to) for (const c of calls.get(g)) to.add(c.fn);
    reach.set(f, to);
  }
  const told = new Set(),
    out = [];
  for (const [f, to] of reach) {
    if (told.has(f) || ![...to].every(g => reach.get(g).has(f))) continue;
    for (const g of to) told.add(g);
    const fns = [f, ...[...to].filter(g => g !== f)];
    out.push({ fns, calls: fns.map(g => calls.get(g)[0]) });
  }
  return out;
}
