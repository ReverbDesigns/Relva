// Random programs against an independent model.   node tests/fuzz.mjs [first seed] [how many] [every n-th of each kind also natively under memory detectors]
// Of every eight, one is about links, one about `attempt`, with and without an answer, one about values and five about loops over lists, which are the quickest to try. They are made in tests/random.
// Every program runs on the normal runtime and on one that overwrites freed memory and never hands it out again, so that reading something too late shows.
// Half of the first two kinds settle deletions link by link from the start, which the compiler normally keeps for deep chains.
// Every other sixteen close the gaps between back lists whenever they may, which the compiler normally puts off.
// Every other thirty-two treat a back list as a long one, with holes in it, from 4 rows on instead of 64.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError, describeEffects } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate, Stop } from '../src/host.js';
import { TooBig } from './random/common.mjs'; import { makeLinks } from './random/links.mjs'; import { makeUndo } from './random/undo.mjs'; import { makeValues } from './random/values.mjs'; import { makeLoops } from './random/loops.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), load = f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))), runtimes = [['normal runtime', load('../runtime/rt.wasm')], ['checking runtime', load('rt-check.wasm')]], rtc = path.join(here, '../runtime/rt.c');
const kind = seed => [null, makeLinks, makeUndo, makeValues][seed % 8] || makeLoops, program = seed => { for (let k = 0; ; k++) try { return kind(seed)(seed + k * 1e7); } catch (e) { if (!(e instanceof TooBig)) throw e; } };
const from = +(process.argv[2] || 1), n = +(process.argv[3] || 500), every = +(process.argv[4] || 0), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-f-')), jobs = []; let ok = 0, bad = 0, nat = 0, lines = 0, stops = 0;
const opt = seed => ({ leaks: true, sweeps: seed & 8 ? 1 : undefined, tidy: seed & 16 ? 0 : undefined, long: seed & 32 ? 4 : undefined, few: seed & 64 ? 0 : undefined }), made = new Map(), nth = f => { const k = made.get(f) || 0; made.set(f, k + 1); return k; };
const sh = (c, a, env) => new Promise(r => { const p = spawn(c, a, { env: { ...process.env, ...env } }); let out = '', err = ''; for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8'); p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('close', (code, sig) => r({ out, err, code: sig || code })); });
const report = (seed, how, p, msg) => { if (bad++ < 5) { fs.writeFileSync(`/tmp/fuzz-${seed}.rv`, p.src); console.log(`seed ${seed} [${how}] /tmp/fuzz-${seed}.rv\n  ${msg}`); } return false; };
// the output has to match, and the program has to end the way the model says
function judge(seed, how, p, out, stop) {
  const a = p.out.trimEnd().split('\n'), b = out.trimEnd().split('\n'), i = Array.from({ length: Math.max(a.length, b.length) }).findIndex((_, j) => a[j] !== b[j]);
  if (i >= 0) return report(seed, how, p, `line ${i + 1}: wanted ${a[i] ?? 'nothing'}\n  got    ${b[i] ?? 'nothing'}${stop ? `\n  and it stopped: ${stop}` : ''}`);
  if (!!stop !== !!p.stop || stop && !/index \S+ is outside|`!`/.test(stop)) return report(seed, how, p, stop ? `stopped: ${stop}` : 'ran to the end, but it should have stopped'); return true;
}
function check(seed, p) {
  const r = compile(p.src, opt(seed)); if (!r.ok) return report(seed, 'compile', p, r.errors.map(e => formatError(p.src, e)).join('\n'));
  for (const [how, rt] of runtimes) {
    let o = '', stop = '', leak = 0; const x = instantiate(rt, r.bytes, r.data, { write: t => { o += t; } }); try { x.main(); leak = x.fini(); } catch (e) { if (!(e instanceof Stop)) throw e; stop = e.message; }
    if (!judge(seed, how, p, o, stop)) return false; if (leak) return report(seed, how, p, `leaks ${leak} blocks`);
  }
  const e = describeEffects(r.ck).find(x => x.name === 'program'), hidden = [...p.along || []].filter(x => !e.along.includes(x)).concat([...p.emptied || []].filter(x => !e.empties.includes(x))); return hidden.length ? report(seed, 'effects', p, `effects says nothing about ${hidden}`) : true;
}
for (let seed = from; seed < from + n && bad < 5; seed++) {
  let p = { src: '', out: '' }; try { p = program(seed); if (!check(seed, p)) continue; } catch (e) { report(seed, 'crash', p, e.stack.split('\n').slice(0, 5).join('\n')); continue; }
  ok++; lines += p.out.trimEnd().split('\n').length; if (p.stop) stops++; if (every && nth(kind(seed)) % every === 0) jobs.push([seed, p]);
}
await Promise.all([0, 1].map(async () => { while (jobs.length) {
  const [seed, p] = jobs.shift(), f = path.join(tmp, 's' + seed); fs.writeFileSync(f + '.c', compile(p.src, { ...opt(seed), target: 'c', runtime: rtc }).c);
  const g = await sh('gcc', [...gccOptions(true), '-o', f, f + '.c', '-lm']); if (g.code) { report(seed, 'gcc', p, g.err.slice(0, 800)); continue; }
  const x = await sh(f, [], p.stop ? { ASAN_OPTIONS: 'detect_leaks=0' } : {}); if (x.code && x.code !== 101) report(seed, `memory detectors, exit ${x.code}`, p, x.err.slice(0, 1500)); else if (judge(seed, 'memory detectors', p, x.out, x.code ? x.err.trim() : '')) nat++; for (const e of ['', '.c', '.exe']) fs.rmSync(f + e, { force: true, maxRetries: 9 });
} }));
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
console.log(`${ok} of ${n} random programs match the model, ${stops} of them by stopping where they have to; ${lines} lines of output in all${every ? `; ${nat} also native under memory detectors` : ''}; ${bad} problems`); process.exit(bad ? 1 : 0);
