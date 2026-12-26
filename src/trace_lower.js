// Only the playground's Debug build takes this path. The base class reports the
// few checkpoints inside transactions and compaction that a statement can't see.
import { Lower } from './lower.js';

class TraceLower extends Lower {
  sites = [];

  run() {
    const program = super.run();
    program.trace = this.traceLayout();
    return program;
  }

  traceStep(kind, node, parts = []) {
    if (this.dead) return;
    const id = this.sites.length;
    this.sites.push({ kind, line: this.line(node?.pos), answer: kind === 'Reject' ? node.val?.t : undefined });
    // Reuse the evaluated answer locals. Each Wasm signature imports the same callback.
    const args = [{ k: 'c', t: 'i32', v: id }, ...(parts || [])];
    this.callv('rt_trace$' + args.map(e => e.t).join('$'), args);
  }

  stmt(s) {
    if (this.dead) return;
    if (s.s === 'Commit') this.traceStep('BeforeCommit', s);
    if (s.s === 'Attempt') this.traceStep('Attempt', s);
    super.stmt(s);
    if (s.pos !== undefined && s.s !== 'Attempt') this.traceStep(s.s === 'Commit' && this.trail ? 'Hide' : s.s, s); // in a trial, no row moves
  }

  eAhead(h) {
    this.traceStep('Attempt', h);
    return super.eAhead(h);
  }

  eCascade(h) {
    const result = super.eCascade(h);
    if (this.ck.cascading.length) this.traceStep('Cascade', h);
    return result;
  }

  // A function that gets a field as `mut` works on a value of its own until it returns. Meanwhile the
  // column holds an old one, whose memory may be used again. So the recorder keeps the cells it sees before the call.
  traceLend(h, start) {
    const fields = h.args
      .filter(a => a.mut && this.heap(a.e.t))
      .map(a => this.ck.root(a.e))
      .filter(p => p.h === 'Col')
      .map(p => p.f);
    if (!fields.length) return;
    const id = this.sites.length;
    this.sites.push({ kind: start ? 'Lend' : 'Return', line: this.line(h.pos), fields: [...new Set(fields)] });
    this.callv('rt_trace$i32', [{ k: 'c', t: 'i32', v: id }]);
  }

  // Describe only the fields and offsets needed to read the live Wasm columns.
  // Intern types before descending, since lists can refer back to their element type.
  traceLayout() {
    const types = [],
      ids = new Map();
    const type = t => {
      if (ids.has(t)) return ids.get(t);
      const id = types.length;
      ids.set(t, id);
      types.push(null);
      this.ty.leaves(t); // establishes struct offsets and enum slots
      switch (t.k) {
        case 'link':
          types[id] = ['row', t.table.label];
          break;
        case 'opt':
          types[id] = ['opt', type(t.of)];
          break;
        case 'list': {
          const { stride, off, lv } = this.layout(t.of);
          types[id] = ['list', type(t.of), stride, off, lv.map(l => l.w)];
          break;
        }
        case 'struct':
          types[id] = [
            'struct',
            t.d.name,
            t.d.fields.map((f, j) => [f.name, type(f.t), t.off[j], this.ty.leaves(f.t).length]),
          ];
          break;
        case 'enum':
          types[id] = [
            'enum',
            t.d.name,
            t.d.variants.map((v, k) => [v.name, v.fields.map((f, j) => [f.name, type(f.t), t.slots[k][j]])]),
          ];
          break;
        default:
          types[id] = [t.k];
      }
      return id;
    };
    const column = c => ({ base: 'store' + c.store.id, stride: c.store.size, offset: c.off, width: c.w });
    const tables = this.tables.map(t => ({
      name: t.d.label,
      count: t.n.id,
      dead: t.dead && column(t.dead),
      fields: t.d.fields.map(f => {
        const data = t.f.get(f);
        return f.back
          ? { name: f.name, back: f.link.owner.label, pool: column(data.pool.row), list: column(data.list) }
          : { name: f.name, type: type(f.t), columns: data.map(column) };
      }),
    }));
    const sites = this.sites.map(({ kind, line, answer, fields }) => ({
      kind,
      line,
      answer: answer && type(answer),
      fields: fields?.map(f => [this.tables.findIndex(t => t.d === f.owner), f.owner.fields.indexOf(f)]),
    }));
    return { sites, types, tables };
  }
}

export function lowerTraced(ck, files, options) {
  return new TraceLower(ck, files, options).run();
}
