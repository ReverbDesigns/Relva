// Verdigris: the compiler's front door.
import { parse, formatError, lineCol, VgError } from './syntax.js';
import { Checker, describeEffects } from './check.js';
import { lower } from './lower.js';
import { emitC } from './emit_c.js';
import { emitWasm } from './emit_wasm.js';
export { formatError, lineCol, describeEffects };

// which fields the compiler decided to keep side by side in memory
export function describeLayout(prog) {
  const out = new Map(); for (const S of prog.stores) { const cols = S.cols.filter(c => !c.name.includes('$$')).map(c => c.name.split('$').slice(1).join('.')); if (!out.has(S.table.name)) out.set(S.table.name, []); if (cols.length) out.get(S.table.name).push(cols); }
  return [...out].map(([table, groups]) => ({ table, groups }));
}
export function check(src) {
  try { const ck = new Checker(parse(src)).run(); return { ok: !ck.errors.length, errors: ck.errors.filter(e => !e.silent), ck }; }
  catch (e) { if (!(e instanceof VgError)) throw e; return { ok: false, errors: [e] }; }
}
export function compile(src, { target = 'wasm', checked = false, leaks = false, runtime } = {}) {
  const r = check(src); if (!r.ok) return r;
  const prog = lower(r.ck, src, { ptr: target === 'c' ? 8 : 4, checked, leaks });
  return { ...r, prog, ...(target === 'c' ? { c: emitC(prog, { runtime }) } : emitWasm(prog)) };
}
