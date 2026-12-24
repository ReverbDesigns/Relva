// A compiled Relva program next to the runtime. Needs no compiler, so it also runs where sound is made.
import { Stop } from '../../src/host.js';
export { Stop };

const WHY = { 1: (a, b) => `index ${a} is outside a list of length ${b}`, 2: () => '`!` was used on `none`', 3: () => 'division by zero', 5: () => 'this assert is false', 6: () => 'a row with this key already exists', 7: () => 'the number got too big for its type', 8: () => 'out of memory', 9: a => `a size or count of ${a} is not possible` };
const VIEW = { f32: Float32Array, i32: Int32Array, r: Int32Array, u8: Uint8Array, f64: Float64Array, i64: BigInt64Array };
// the audio thread has no TextDecoder and no TextEncoder; there only plain letters are needed
const reader = () => globalThis.TextDecoder ? new TextDecoder() : { decode: b => String.fromCharCode(...b) }, writer = () => globalThis.TextEncoder ? new TextEncoder() : { encode: s => Uint8Array.from(s, c => c.charCodeAt(0)) };
const BYTES = { f32: 4, i32: 4, r: 4, u8: 1, f64: 8, i64: 8, p: 4 };

// Gives the runtime's memory an upper limit. A program that asks for more stops with "out of memory" and the page goes on.
export function capped(bytes, megabytes = 384) {
  const b = new Uint8Array(bytes); let p = 8; const read = () => { let r = 0, s = 0, x; do { x = b[p++]; r |= (x & 127) << s; s += 7; } while (x & 128); return r; }, u = v => { const a = []; do { let x = v & 127; v >>>= 7; if (v) x |= 128; a.push(x); } while (v); return a; };
  while (p < b.length) { const at = p, id = b[p++], len = read(), body = p; if (id === 5) { read(); const has = read(), least = read(), sec = [1, 1, ...u(least), ...u(Math.max(least, megabytes * 16))], out = new Uint8Array(at + 1 + 1 + sec.length + b.length - body - len); out.set(b.subarray(0, at)); out.set([5, sec.length, ...sec], at); out.set(b.subarray(body + len), at + 2 + sec.length); void has; return out; } p = body + len; }
  throw new Error('the runtime has no memory of its own');
}

// do two programs have the same tables with the same columns, wherever in memory they lie?
export const carries = (a, b) => a.begins === b.begins && sameTables(a, b);
const sameTables = (a, b) => { const list = p => p.stores.flatMap(s => s.cols.filter(c => !c.name.endsWith('$$dead')).map(c => c.name + ':' + c.w)).sort().join(); return list(a) === list(b); };

export class Program {
  // `draw` may replace any of the runtime's functions, such as draw_line. `files` is what read_file and append_file see.
  constructor(rtModule, b, { write = () => {}, files = null, draw = {}, clock = () => performance.now() / 1000, saved = null } = {}) {
    const dec = reader(), enc = writer(); let opened = null; const mem = () => new Uint8Array(this.rt.memory.buffer), text = (p, n) => dec.decode(mem().slice(p, p + n));
    this.rtModule = rtModule; this.rt = new WebAssembly.Instance(rtModule, { host: {
      write: (p, n) => write(text(p, n)), clock, input_len: () => 0, input_read() {}, args_len: () => 0, args_read() {},
      file_open: (p, n) => { const t = files?.read(text(p, n)); opened = t == null ? null : typeof t === 'string' ? enc.encode(t) : t; return opened ? opened.length : -1; }, file_read: p => { mem().set(opened, p); opened = null; },
      file_write: (p, n, t, m, more) => files && files.write(text(p, n), text(t, m), !!more) !== false ? 1 : 0,
      trap: (code, line, a, c) => { const e = new Stop(code === 4 ? dec.decode(mem().slice(Number(a) + 8, Number(a) + 8 + Number(c))) : WHY[code] ? WHY[code](a, c) : 'stopped'); e.line = line & 0xFFFFFF; throw e; },
    } }).exports;
    this.api = { ...this.rt, ...(typeof draw === 'function' ? draw(this.rt) : draw) };
    if (saved) { const more = Math.ceil((saved.memory.length - this.rt.memory.buffer.byteLength) / 65536); if (more > 0) this.rt.memory.grow(more); new Uint8Array(this.rt.memory.buffer).set(saved.memory); } this.load(b, saved);
  }
  // Rows, lists and texts all lie in one block of memory, so a running program can be packed up and carry on somewhere else.
  save() { return { memory: new Uint8Array(this.rt.memory.buffer).slice(), db: this.db, globals: [...this.b.stores, ...this.b.globals].map(g => this.x[g.g].value) }; }
  load(b, saved) {
    const old = this.x && !this.broken && carries(this.b, b) ? this.x : null, was = this.b, db = saved ? saved.db : b.data.length ? this.rt.rt_alloc(BigInt(b.data.length)) : 0;
    if (b.data.length && !saved) new Uint8Array(this.rt.memory.buffer).set(b.data, db);
    const x = new WebAssembly.Instance(new WebAssembly.Module(b.bytes), { rt: this.api, env: { db }, math: { m_sin: Math.sin, m_cos: Math.cos, m_tan: Math.tan, m_exp: Math.exp, m_log: Math.log, m_pow: Math.pow, m_atan2: Math.atan2 } }).exports;
    if (old && was.shape === b.shape) for (const g of [...b.stores, ...b.globals]) x[g.g].value = old[g.g].value; // the new code takes over the old rows
    else if (old) this.move(was, old, b, x);
    if (saved) [...b.stores, ...b.globals].forEach((g, i) => { x[g.g].value = saved.globals[i]; }); this.db = db;
    this.most ??= 12e6; this.b = b; this.x = x; this.broken = false; this.at = new Map(); for (const s of b.stores) for (const c of s.cols) this.at.set(c.name.replace(/\$/g, '.'), { s, c });
    this.count = new Map(b.globals.filter(g => g.id.startsWith('n$')).map(g => [g.id.slice(2), g.g])); return !!old;
  }
  // The same tables, but the compiler now wants other columns side by side: every column moves to its new place.
  move(was, old, b, x) {
    const g0 = new Map(was.globals.map(g => [g.id, g.g])), g1 = new Map(b.globals.map(g => [g.id, g.g])), from = new Map(was.stores.flatMap(s => s.cols.map(c => [c.name, { s, c }])));
    for (const [id, g] of g1) if (g0.has(id) && !/^(us\$|ul\$|u0\$|relva_now$|relva_attempts$)/.test(id)) x[g].value = old[g0.get(id)].value; // what `attempt` keeps for itself is empty between two rounds
    for (const s of b.stores) { const cap = x[g1.get('cap$' + s.table)].value, n = x[g1.get('n$' + s.table)].value; if (!cap) continue; const to = this.rt.rt_col_grow(0, s.size, 0, cap), m = new Uint8Array(this.rt.memory.buffer); m.fill(0, to, to + cap * s.size); x[s.g].value = to;
      for (const c of s.cols) { const o = from.get(c.name); if (!o) continue; const w = BYTES[c.w]; let p = old[o.s.g].value + o.c.off, q = to + c.off; for (let i = 0; i < n; i++, p += o.s.size, q += s.size) for (let k = 0; k < w; k++) m[q + k] = m[p + k]; } }
    for (const s of was.stores) { const p = old[s.g].value; if (p) this.rt.rt_free(p, BigInt(old[g0.get('cap$' + s.table)].value) * BigInt(s.size)); }
  }
  guard(f) { if (this.x.steps) this.x.steps.value = this.most; try { return f(); } catch (e) { this.broken = true; if (this.x.steps && this.x.steps.value <= 0) throw new Stop(`one round took more than ${this.most / 1e6} million steps`); if (e instanceof WebAssembly.RuntimeError) throw new Stop(e.message); if (e instanceof RangeError || /stack|recursion/i.test(e.message)) throw new Stop('too much recursion: a function kept calling itself'); throw e; } finally { this.rt.rt_flush(); } }
  main() { this.guard(() => this.x.main()); return this; }
  frame(t) { this.guard(() => this.x.frame(t)); }
  len(table) { const g = this.count.get(table); if (!g) throw new Error(`no table ${table}`); return this.x[g].value; }
  // one column of a table: where it starts, how far apart its values are, and a view of the memory
  col(name) { const e = this.at.get(name); if (!e) throw new Error(`no column ${name}; there are ${[...this.at.keys()].join(' ')}`); const w = BYTES[e.c.w]; return { v: new VIEW[e.c.w](this.rt.memory.buffer), at: (this.x[e.s.g].value + e.c.off) / w, step: e.s.size / w }; }
  get(name, row = 0) { const c = this.col(name); return c.v[c.at + row * c.step]; }
  set(name, v, row = 0) { const c = this.col(name); c.v[c.at + row * c.step] = typeof c.v[0] === 'bigint' ? BigInt(v) : v; }
  // the raw bytes behind a column's group of columns, and where in each row the column sits
  store(name) { const e = this.at.get(name), n = this.len(e.s.table); return { group: e.s.g, bytes: new Uint8Array(this.rt.memory.buffer, this.x[e.s.g].value, n * e.s.size), n, size: e.s.size, off: e.c.off }; }
  memory() { return this.rt.memory.buffer.byteLength; }
}
