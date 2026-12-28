// A number as `print` shows it: 2.0 and not 2, and an `f32` with no more digits than it needs
function decimal(x, single) {
  if (x !== x) return 'nan';
  if (Math.abs(x) === Infinity) return x < 0 ? '-inf' : 'inf';
  if (single)
    for (let digits = 1; digits <= 9; digits++) {
      const y = +x.toPrecision(digits);
      if (Math.fround(y) === x) {
        x = y;
        break;
      }
    }
  const s = Object.is(x, -0) ? '-0' : String(x);
  return /^-?\d+$/.test(s) ? s + '.0' : s;
}

// Snapshot the live Wasm columns synchronously. No pointers or memory views survive a
// checkpoint: growth, compaction and rollback can all invalidate them.
export function traceRecorder({ sites, types, tables }) {
  const steps = [],
    stack = [],
    decode = new TextDecoder();
  const at = new Map(tables.map((t, i) => [t.name, i]));
  // Does a field hold nothing but links? Then the page can show the names of their rows.
  const links = f => {
    if (f.back) return true;
    let type = types[f.type];
    while (type[0] === 'opt' || type[0] === 'list') type = types[type[1]];
    return type[0] === 'row';
  };
  const result = {
    steps,
    tables: tables.map(t => ({
      name: t.name,
      fields: t.fields.map(f => ({ name: f.name, links: links(f) })),
      title: t.fields.findIndex(f => !f.back && types[f.type][0] === 'text'), // the field that names a row
    })),
  };
  // A commit moves rows up. Here every row keeps the number it got first, so that only real changes show.
  let ids = tables.map(() => []),
    next = tables.map(() => 1),
    dead = tables.map(() => []),
    why = tables.map(() => new Map());
  const lent = []; // the cells of fields that a running function has as `mut`, as they were before the call
  const starts = []; // `next` as it was when each open attempt began
  let probes = 0,
    budget = 100000,
    chars = 2000000,
    commitLine = 0,
    previous = JSON.stringify(tables.map(() => []));
  const boundary = new Set(['Attempt', 'Keep', 'Reject', 'Restore', 'Commit', 'Hide', 'Cascade']);

  function capture(id, globals, memory, parts) {
    if (result.limit) return;
    if (++probes > 10000 || steps.length >= 500) return limit(!steps.length);
    const site = sites[id],
      view = new DataView(memory);
    if (site.kind === 'BeforeCommit') {
      commitLine = site.line;
      return;
    }
    if (site.kind === 'Return') {
      lent.pop();
      return;
    }
    const base = name => globals[name].value >>> 0;
    const read = (p, w) => {
      switch (w) {
        case 'i64':
          return view.getBigInt64(p, true);
        case 'f64':
          return view.getFloat64(p, true);
        case 'f32':
          return view.getFloat32(p, true);
        case 'u8':
          return view.getUint8(p);
        case 'p':
          return view.getUint32(p, true);
        default:
          return view.getInt32(p, true);
      }
    };
    const cell = (col, i) => read(base(col.base) + col.stride * i + col.offset, col.width);
    const shorten = () => {
      result.shortened = true;
      return '…';
    };
    const link = (name, n) => (n === -1 ? 'none' : name + ' #' + ids[at.get(name)][n]);

    function value(index, fields, depth = 0) {
      if (depth > 6 || --budget < 0) return shorten();
      const [kind, arg, layout, offsets, widths] = types[index],
        x = fields[0];
      const nested = (i, parts) => value(i, parts, depth + 1);
      switch (kind) {
        case 'row':
          return link(arg, x);
        case 'bool':
          return x ? 'true' : 'false';
        case 'float':
        case 'f32':
          return decimal(x, kind === 'f32');
        case 'text': {
          const n = read(x + 4, 'p');
          return JSON.stringify(
            decode.decode(new Uint8Array(memory, x + 8, Math.min(n, 120))) + (n > 120 ? shorten() : ''),
          );
        }
        case 'opt':
          return types[arg][0] === 'row' ? nested(arg, fields) : x ? nested(arg, fields.slice(1)) : 'none';
        case 'list': {
          const n = read(x, 'p'),
            items = [];
          for (let i = 0; i < Math.min(n, 12); i++) {
            items.push(
              nested(
                arg,
                offsets.map((off, j) => read(x + 8 + i * layout + off, widths[j])),
              ),
            );
          }
          if (n > 12) items.push(shorten() + ' (' + n + ')');
          return '[' + items.join(', ') + ']';
        }
        case 'struct':
          return (
            arg +
            '(' +
            layout.map(([name, i, start, n]) => name + ': ' + nested(i, fields.slice(start, start + n))).join(', ') +
            ')'
          );
        case 'enum': {
          const [name, args] = layout[x];
          return (
            name +
            (args.length
              ? '(' +
                args
                  .map(([, i, slots]) =>
                    nested(
                      i,
                      slots.map(j => fields[j]),
                    ),
                  )
                  .join(', ') +
                ')'
              : '')
          );
        }
        default:
          return String(x);
      }
    }

    function field(f, i, id) {
      for (const cells of lent) if (cells.get(f)?.has(id)) return cells.get(f).get(id);
      if (!f.back)
        return value(
          f.type,
          f.columns.map(c => cell(c, i)),
        );
      // See Lower.eachIn. The low word holds the occupied span and a long-list bit.
      const packed = cell(f.list, i),
        start = Number(packed >> 32n),
        used = Number(packed & 0x7fffffffn);
      const items = [];
      for (let j = 0; j < Math.min(used, 64); j++) {
        const row = cell(f.pool, start + 1 + j);
        if (row !== -1) items.push(link(f.back, row));
      }
      if (used > 64) items.push(shorten());
      return '[' + items.join(', ') + ']';
    }

    // Which required link of this value points at a row that is going?
    function lost(index, fields) {
      const [kind, arg, layout] = types[index],
        x = fields[0];
      if (kind === 'row') return dead[at.get(arg)][x] ? link(arg, x) : undefined;
      const inside =
        kind === 'struct'
          ? layout.map(([, i, start, n]) => [i, fields.slice(start, start + n)])
          : kind === 'enum'
            ? layout[x][1].map(([, i, slots]) => [i, slots.map(j => fields[j])])
            : [];
      for (const [i, parts] of inside) {
        const found = lost(i, parts);
        if (found) return found;
      }
    }

    const counts = tables.map(t => base(t.count));
    if (counts.some(n => n > 100)) return limit();
    if (site.kind === 'Commit') ids = ids.map((list, t) => list.filter((_, i) => !dead[t][i]));
    if (site.kind === 'Restore') next = starts.at(-1);
    ids = ids.map((list, t) => {
      list = list.slice(0, counts[t]);
      while (list.length < counts[t]) list.push(next[t]++);
      return list;
    });
    const before = dead.map((flags, t) => new Set(ids[t].filter((_, i) => flags[i])));
    dead = tables.map((t, k) => ids[k].map((_, i) => (t.dead ? cell(t.dead, i) : 0))); // 1: marked. 2: gone after a `commit` in a trial. Such a row keeps its place, because `reject` brings it back

    if (site.kind === 'Lend') {
      lent.push(
        new Map(
          site.fields.map(([t, f]) => {
            const it = tables[t].fields[f];
            return [it, new Map(ids[t].map((id, i) => [id, field(it, i, id)]))];
          }),
        ),
      );
      return;
    }

    const state = [];
    for (const [t, table] of tables.entries()) {
      const rows = [];
      if ((budget -= 1 + counts[t] * (1 + table.fields.length)) < 0) return limit();
      for (const [i, id] of ids[t].entries()) {
        if (dead[t][i] === 2) continue;
        const row = { id, pending: !!dead[t][i], cells: table.fields.map(f => field(f, i, id)) };
        if (row.pending && !before[t].has(id)) {
          let cause;
          if (site.kind === 'Cascade' || site.kind === 'Marked')
            for (const f of table.fields) {
              if (!f.back)
                cause ??= lost(
                  f.type,
                  f.columns.map(c => cell(c, i)),
                );
            }
          why[t].set(id, cause);
        }
        if (row.pending && why[t].get(id)) row.why = why[t].get(id);
        rows.push(row);
      }
      state.push(rows);
    }
    const answer = site.answer === undefined ? undefined : value(site.answer, parts);
    const key = JSON.stringify(state);
    if (budget < 0 || (chars -= key.length + (answer?.length || 0)) < 0) return limit();
    if (!boundary.has(site.kind) && key === previous) return;
    previous = key;
    if (site.kind === 'Attempt') {
      stack.push(steps.length);
      starts.push([...next]);
    }
    const step = { kind: site.kind, line: site.line, state, answer, depth: stack.length, attempt: stack.at(-1) };
    if (site.kind === 'Hide') step.kind = 'Commit';
    if (site.kind === 'Marked') {
      step.kind = 'Cascade';
      step.line = commitLine;
    }
    if (site.kind === 'Keep') step.line = steps[step.attempt].line;
    if (site.kind === 'Restore') {
      step.line = steps.at(-1).line;
      step.answer = steps.at(-1).answer;
    }
    if (site.kind === 'Keep' || site.kind === 'Restore') {
      steps[stack.pop()].end = steps.length;
      starts.pop();
    }
    steps.push(step);
  }
  function limit(nothing = false) {
    result.limit = nothing
      ? 'The program ran for a while without changing a table, so there is nothing to show. If it never ends, press Stop.'
      : 'The recording ends here, because there was too much to record. The program itself went on.';
  }
  return { capture, result };
}
