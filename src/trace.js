// Snapshot the live Wasm columns synchronously. No pointers or memory views survive a
// checkpoint: growth, compaction and rollback can all invalidate them.
export function traceRecorder({ sites, types, tables }) {
  const steps = [], stack = [], decode = new TextDecoder();
  const result = { tables: tables.map(t => ({ name: t.name, fields: t.fields.map(f => f.name) })), steps };
  let probes = 0, budget = 100000, chars = 2000000, commitLine = 0, previous = JSON.stringify(tables.map(() => []));
  const boundary = new Set(['Attempt', 'Keep', 'Reject', 'Restore', 'Commit', 'Cascade']);

  function capture(id, globals, memory, parts) {
    if (result.limit) return;
    if (++probes > 10000 || steps.length >= 500) return limit();
    const site = sites[id], view = new DataView(memory);
    if (site.kind === 'BeforeCommit') {
      commitLine = site.line;
      return;
    }
    const base = name => globals[name].value >>> 0;
    const read = (p, w) => {
      switch (w) {
        case 'i64': return view.getBigInt64(p, true);
        case 'f64': return view.getFloat64(p, true);
        case 'f32': return view.getFloat32(p, true);
        case 'u8': return view.getUint8(p);
        case 'p': return view.getUint32(p, true);
        default: return view.getInt32(p, true);
      }
    };
    const cell = (col, i) => read(base(col.base) + col.stride * i + col.offset, col.width);
    const shorten = () => {
      result.shortened = true;
      return '…';
    };
    const link = (name, n) => n === -1 ? 'none' : name + ' #' + (n + 1);

    function value(index, fields, depth = 0) {
      if (depth > 6 || --budget < 0) return shorten();
      const [kind, arg, layout, offsets, widths] = types[index], x = fields[0];
      const nested = (i, parts) => value(i, parts, depth + 1);
      switch (kind) {
        case 'row': return link(arg, x);
        case 'bool': return x ? 'true' : 'false';
        case 'text': {
          const n = read(x + 4, 'p');
          return JSON.stringify(decode.decode(new Uint8Array(memory, x + 8, Math.min(n, 120))) + (n > 120 ? shorten() : ''));
        }
        case 'opt': return types[arg][0] === 'row' ? nested(arg, fields) : x ? nested(arg, fields.slice(1)) : 'none';
        case 'list': {
          const n = read(x, 'p'), items = [];
          for (let i = 0; i < Math.min(n, 12); i++) {
            items.push(nested(arg, offsets.map((off, j) => read(x + 8 + i * layout + off, widths[j]))));
          }
          if (n > 12) items.push(shorten() + ' (' + n + ')');
          return '[' + items.join(', ') + ']';
        }
        case 'struct': return arg + '(' + layout.map(([name, i, start, n]) =>
          name + ': ' + nested(i, fields.slice(start, start + n))).join(', ') + ')';
        case 'enum': {
          const [name, args] = layout[x];
          return name + (args.length ? '(' + args.map(([, i, slots]) => nested(i, slots.map(j => fields[j]))).join(', ') + ')' : '');
        }
        default: return String(x);
      }
    }

    function field(f, i) {
      if (!f.back) return value(f.type, f.columns.map(c => cell(c, i)));
      // See Lower.eachIn. The low word holds the occupied span and a long-list bit.
      const packed = cell(f.list, i), start = Number(packed >> 32n), used = Number(packed & 0x7fffffffn);
      const items = [];
      for (let j = 0; j < Math.min(used, 64); j++) {
        const row = cell(f.pool, start + 1 + j);
        if (row !== -1) items.push(link(f.back, row));
      }
      if (used > 64) items.push(shorten());
      return '[' + items.join(', ') + ']';
    }

    const state = [];
    for (const table of tables) {
      const n = base(table.count), rows = [];
      if (n > 100 || (budget -= 1 + n * (1 + table.fields.length)) < 0) return limit();
      for (let i = 0; i < n; i++) {
        rows.push({ pending: !!(table.dead && cell(table.dead, i)), cells: table.fields.map(f => field(f, i)) });
      }
      state.push(rows);
    }
    const answer = site.answer === undefined ? undefined : value(site.answer, parts);
    const key = JSON.stringify(state);
    if (budget < 0 || (chars -= key.length + (answer?.length || 0)) < 0) return limit();
    if (!boundary.has(site.kind) && key === previous) return;
    previous = key;
    if (site.kind === 'Attempt') stack.push(steps.length);
    const step = { kind: site.kind, line: site.line, state, answer, depth: stack.length, attempt: stack.at(-1) };
    if (site.kind === 'Marked') { step.kind = 'Cascade'; step.line = commitLine; }
    if (site.kind === 'Keep') step.line = steps[step.attempt].line;
    if (site.kind === 'Restore') {
      step.line = steps.at(-1).line;
      step.answer = steps.at(-1).answer;
    }
    if (site.kind === 'Keep' || site.kind === 'Restore') {
      steps[stack.pop()].end = steps.length;
    }
    steps.push(step);
  }
  function limit() {
    result.limit = 'Trace limit reached. Try fewer iterations or smaller tables.';
  }
  return { capture, result };
}
