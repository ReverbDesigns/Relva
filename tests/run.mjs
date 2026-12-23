//   //> expected output   //! expected in the error   //0 must not be in the error   //x expected stop   //$ words for the program   //~ a line of `vg effects`   //@ name.vg starts another file
// Runs every case four ways and compares with the expected output: WebAssembly, WebAssembly with overflow checks and a runtime that never reuses freed memory, optimized native, native under memory detectors.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError, describeEffects, effectText } from '../src/verdigris.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate, Stop } from '../src/host.js';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), [rt, rtCheck] = ['runtime/rt.wasm', 'tests/rt-check.wasm'].map(f => new WebAssembly.Module(fs.readFileSync(path.join(root, f)))), rtc = path.join(root, 'runtime/rt.c'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vgt-'));
const only = process.argv.slice(2).find(a => !a.startsWith('-')), quick = process.argv.includes('--quick');
const cases = []; for (const f of fs.readdirSync(here).filter(f => f.endsWith('.txt')).sort()) for (const c of fs.readFileSync(path.join(here, f), 'utf8').split(/^=== /m).slice(1)) { const [name, ...body] = c.split('\n'), t = body.join('\n').trimEnd(); const [src, ...more] = (t.split('\n').filter(l => !/^\/\/[>!0x$~]/.test(l)).join('\n') + '\n').split(/^\/\/@ /m), files = new Map(more.map(m => [m.slice(0, m.indexOf('\n')).trim(), m.slice(m.indexOf('\n') + 1)])); cases.push({ name: name.trim(), src, opt: { load: p => files.get(p) ?? null }, eff: t.split('\n').filter(l => l.startsWith('//~')).map(l => l.slice(4)), args: t.split('\n').filter(l => l.startsWith('//$')).flatMap(l => l.slice(4).split(' ')), out: t.split('\n').filter(l => l.startsWith('//>')).map(l => l.slice(4)).join('\n'), err: t.split('\n').filter(l => l.startsWith('//!')).map(l => l.slice(4)), not: t.split('\n').filter(l => l.startsWith('//0')).map(l => l.slice(4)), stop: t.split('\n').filter(l => l.startsWith('//x')).map(l => l.slice(4))[0] }); }
const sh = (c, a, o = {}) => new Promise(r => { const p = spawn(c, a, o); let out = '', err = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('close', (code, sig) => r({ out, err, code: sig || code })); });
let pass = 0, fail = 0, n = 0; const bad = (c, how, msg) => { fail++; console.log(`FAIL ${c.name} [${how}]\n${msg}\n`); };
async function one(c, i) {
  if (c.err.length) { const r = compile(c.src, c.opt); if (r.ok) return bad(c, 'reject', 'was accepted, should say: ' + c.err[0]); const m = r.errors.map(e => formatError(c.src, e)).join('\n'), miss = c.err.find(e => !m.includes(e)), extra = c.not.find(e => m.includes(e)); return miss ? bad(c, 'reject', `wanted "${miss}", got:\n${m}`) : extra ? bad(c, 'reject', `did not want "${extra}", got:\n${m}`) : void pass++; }
  if (c.eff.length) { const r = compile(c.src, c.opt), e = r.ok ? describeEffects(r.ck).map(effectText).join('\n') : 'did not compile', miss = c.eff.find(l => !e.split('\n').includes(l)); if (miss) return bad(c, 'effects', `wanted "${miss}", got:\n${e}`); }
  let ok = true; const judge = (how, out, stop) => { if (out.trimEnd() !== c.out) { ok = false; bad(c, how, `--- wanted\n${c.out}\n--- got\n${out.trimEnd()}${stop ? '\n(' + stop + ')' : ''}`); } else if (!!stop !== !!c.stop || (c.stop && !stop.includes(c.stop))) { ok = false; bad(c, how, `wanted stop "${c.stop}", got "${stop}"`); } };
  for (const checked of [false, true]) {
    const r = compile(c.src, { ...c.opt, checked, leaks: true }); if (!r.ok) return bad(c, 'compile', r.errors.map(e => formatError(c.src, e)).join('\n')); let o = '', st = '', leak = 0;
    try { const p = instantiate(checked ? rtCheck : rt, r.bytes, r.data, { args: c.args, write: s => { o += s; }, clock: () => 0 }); try { p.main(); leak = p.fini(); } catch (e) { if (!(e instanceof Stop)) throw e; st = `line ${e.line}${e.file ? ' of ' + r.files[e.file].name : ''}: ${e.message}`; } } catch (e) { ok = false; bad(c, 'wasm', e.stack.split('\n').slice(0, 4).join('\n')); break; }
    judge('wasm' + (checked ? ' checked' : ''), o, st); if (leak) { ok = false; bad(c, 'wasm', `leaks ${leak} blocks`); }
  }
  for (const par of quick ? [true] : [false, true]) {
    const r = compile(c.src, { ...c.opt, target: 'c', leaks: par, checked: par, runtime: rtc }), f = path.join(tmp, `t${i}${par ? 'p' : ''}`); fs.writeFileSync(f + '.c', r.c);
    const g = await sh('gcc', [...gccOptions(par), '-o', f, f + '.c', '-lm']); if (g.code) { ok = false; bad(c, 'gcc', g.err.slice(0, 1500)); continue; }
    const x = await sh(f, c.args, { cwd: fs.mkdtempSync(path.join(tmp, 'd')) }); if (x.code !== 0 && x.code !== 101) { ok = false; bad(c, par ? 'detectors' : 'native', `exit ${x.code}\n${x.out.slice(0, 500)}\n${x.err.slice(0, 1800)}`); continue; } judge(par ? 'detectors' : 'native', x.out, x.code === 101 ? x.err.trim() : '');
  }
  if (ok) pass++;
}
const q = cases.map((c, i) => [c, i]).filter(([c]) => !only || c.name.includes(only)); n = q.length;
await Promise.all([0, 1].map(async () => { while (q.length) { const [c, i] = q.shift(); try { await one(c, i); } catch (e) { bad(c, 'crash', e.stack.split('\n').slice(0, 5).join('\n')); } } })); fs.rmSync(tmp, { recursive: true });
console.log(`${pass} of ${n} cases pass`); process.exit(fail ? 1 : 0);
