// Runs Verdigris programs in the page, with the compiler exactly as it is in ../src.
//
// Two things the stock host does not do:
//  * The program's globals are exported, so the page can find each table in memory. A table is a dense run of
//    rows and a link is a row number, so the GPU can read tables, and follow their links, without any copying in between.
//  * A program can be replaced while it runs. All lasting state lives in tables, so new code can take over the old rows.
import { compile, formatError, describeLayout, describeEffects, effectText } from '../../src/verdigris.js';
import { Program, Stop } from './program.js';
export { formatError, describeLayout, describeEffects, effectText, Program, Stop };

export const stats = { compiles: 0, ms: 0, last: 0 };

// adds every global to the export section of a compiled program, as g1, g2, ...
function openUp(bytes, count) {
  const u = v => { const a = []; do { let b = v & 127; v >>>= 7; if (v) b |= 128; a.push(b); } while (v); return a; };
  let p = 8; const read = () => { let r = 0, s = 0, b; do { b = bytes[p++]; r |= (b & 127) << s; s += 7; } while (b & 128); return r; };
  while (p < bytes.length) {
    const at = p, id = bytes[p++], len = read(), body = p;
    if (id === 7) {
      const n = read(), rest = bytes.subarray(p, body + len), more = [];
      for (let i = 1; i <= count; i++) { const name = 'g' + i; more.push(name.length, ...[...name].map(c => c.charCodeAt(0)), 3, ...u(i)); }
      const head = u(n + count), size = u(head.length + rest.length + more.length), out = new Uint8Array(at + 1 + size.length + head.length + rest.length + more.length + bytes.length - body - len);
      let o = 0; const put = a => { out.set(a, o); o += a.length; };
      put(bytes.subarray(0, at)); put([7]); put(size); put(head); put(rest); put(more); put(bytes.subarray(body + len)); return out;
    }
    p = body + len;
  }
  throw new Error('no export section');
}

// Puts a counter into every loop and every function, so that a program somebody is editing can't keep the page for itself. When it reaches zero the program stops.
// Only edited programs get it: the ones the page starts with run exactly as the compiler made them.
function leash(bytes) {
  let p = 8; const read = () => { let r = 0, s = 0, b; do { b = bytes[p++]; r |= (b & 127) << s; s += 7; } while (b & 128); return r >>> 0; }, skip = () => { while (bytes[p++] & 128); }, u = v => { const a = []; do { let b = v & 127; v >>>= 7; if (v) b |= 128; a.push(b); } while (v); return a; };
  const parts = [bytes.subarray(0, 8)]; let g = 0, step;
  const section = (id, body) => parts.push(new Uint8Array([id, ...u(body.length)]), body), join = list => { const o = new Uint8Array(list.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of list) { o.set(a, i); i += a.length; } return o; };
  while (p < bytes.length) {
    const id = bytes[p++], len = read(), at = p, end = p + len;
    if (id === 2) { const n = read(); for (let i = 0; i < n; i++) { for (let k = 0; k < 2; k++) { const l = read(); p += l; } const kind = bytes[p++]; if (kind === 0) skip(); else if (kind === 2) { const f = read(); skip(); if (f & 1) skip(); } else if (kind === 3) { p += 2; g++; } } }
    if (id === 6) { const n = read(), rest = bytes.subarray(p, end); g += n; step = [0x23, ...u(g), 0x45, 0x04, 0x40, 0x00, 0x0b, 0x23, ...u(g), 0x41, 1, 0x6b, 0x24, ...u(g)]; section(6, join([u(n + 1), rest, [0x7f, 1, 0x41, 1, 0x0b]])); }
    else if (id === 7) { const n = read(), rest = bytes.subarray(p, end); section(7, join([u(n + 1), rest, [5, ...[...'steps'].map(c => c.charCodeAt(0)), 3, ...u(g)]])); }
    else if (id === 10) {
      const n = read(), out = [u(n)];
      for (let f = 0; f < n; f++) {
        const size = read(), stop = p + size, head = p, groups = read(); for (let i = 0; i < groups; i++) { skip(); p++; } const code = [bytes.subarray(head, p), step]; let from = p;
        while (p < stop) { const op = bytes[p++];
          if (op === 0x03) { p++; code.push(bytes.subarray(from, p), step); from = p; }
          else if (op === 0x02 || op === 0x04) p++; else if (op === 0x0c || op === 0x0d || op === 0x10 || (op >= 0x20 && op <= 0x24) || op === 0x41 || op === 0x42) skip(); else if (op >= 0x28 && op <= 0x3e) { skip(); skip(); }
          else if (op === 0x43) p += 4; else if (op === 0x44) p += 8; else if (op === 0xfc) { const k = read(); if (k === 10) p += 2; else if (k === 11) p++; else if (k > 7) throw new Error('unknown instruction 0xfc ' + k); }
          else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4))) throw new Error('unknown instruction 0x' + op.toString(16)); }
        code.push(bytes.subarray(from, stop)); const body = join(code); out.push(u(body.length), body);
      }
      section(10, join(out));
    } else section(id, bytes.subarray(at, end));
    p = end;
  }
  return join(parts);
}

// Everything that decides how a program begins: its top-level statements, and the constants and functions they use, directly or not.
// If an edit changes any of that, the program starts again. Otherwise the new code can carry on with the rows that are there.
export function startOf(src) {
  const items = []; let depth = 0, text = '', fresh = true; const close = () => { if (text.trim()) items.push(text.trim()); text = ''; };
  for (const [t] of src.matchAll(/\/\/[^\n]*|"(?:[^"\\]|\\.)*"|[A-Za-z_]\w*|\s+|[\s\S]/g)) { if (t.startsWith('//')) continue; if (/^\s/.test(t)) { if (t.includes('\n') && depth === 0) { close(); fresh = true; } else text += ' '; continue; } if ('{(['.includes(t)) depth++; else if ('})]'.includes(t)) depth--; text += t; fresh = false; } close(); void fresh;
  const named = new Map(), start = []; for (const i of items) { const m = /^(?:const|fn)\s+(\w+)/.exec(i); if (m) named.set(m[1], i); else if (!/^(table|struct|enum|import)\b/.test(i)) start.push(i); }
  const used = new Set(), look = i => { for (const [w] of i.replace(/"(?:[^"\\]|\\.)*"/g, s => (s.match(/\{[^}]*\}/g) || []).join(' ')).matchAll(/[A-Za-z_]\w*/g)) if (named.has(w) && !used.has(w)) { used.add(w); look(named.get(w)); } }; start.forEach(look);
  return [...start, ...[...used].sort().map(n => named.get(n))].join('\n');
}

export function build(src, opt = {}) {
  const t0 = performance.now(), r = compile(src, { name: opt.name || 'main.vg', load: opt.load || null, checked: !!opt.checked });
  const ms = performance.now() - t0; stats.compiles++; stats.last = ms; stats.ms += ms;
  if (!r.ok) return { ok: false, ms, errors: r.errors, text: r.errors.map(e => formatError(e.file?.text ?? src, e)) };
  const p = r.prog, stores = p.stores.map((s, i) => ({ g: 'g' + (i + 1), size: s.size, table: s.table.name, cols: s.cols.map(c => ({ name: c.name, w: c.w, off: c.off })) }));
  const globals = p.globals.map((g, i) => ({ g: 'g' + (1 + p.stores.length + i), id: g.id }));
  return { ok: true, ms, src, bytes: opt.leash ? leash(openUp(r.bytes, stores.length + globals.length)) : openUp(r.bytes, stores.length + globals.length), size: r.bytes.length, data: r.data, stores, globals, ck: r.ck, prog: p, begins: startOf(src), shape: JSON.stringify([stores, globals]) };
}
