// The same calls from JavaScript, from C and in a program of its own give the same answers, and those of a model.   node tests/ways.mjs [first seed] [how many programs] [every n-th also from C, and a quarter of those also as a native program and with `relva run`]
// The programs ask "what if?", questions inside questions, and hand values on through several functions, with a `commit` in the last one. After each call, everything is compared: the rows and their order, back lists in the order in which the rows were linked, texts and sums.
// JavaScript and C hold rows meanwhile. They have to be there afterwards if a change was only tried, and gone if it lasted. The numbers go up to the edges, beyond what JavaScript can hold, and the texts have accents and emoji. The programs and the model are made in tests/random/ways.mjs.
import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { Worker } from 'node:worker_threads'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { instantiate } from '../src/host.js'; import { gccOptions } from '../src/emit_c.js'; import { need, root, sh, twin, windows } from './twin.mjs'; import { INTS, TEXTS, lit, makeWays, say } from './random/ways.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), load = f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))), RUNTIMES = [load('../runtime/rt.wasm'), load('rt-check.wasm')];
const from = +(process.argv[2] || 1), many = +(process.argv[3] || 60), every = +(process.argv[4] ?? 6), plant = process.env.PLANT; let calls = 0, asked = 0, lasting = 0, far = 0, inC = 0, native = 0, bad = 0;
const safe = v => typeof v === 'bigint' ? Number.isSafeInteger(Number(v)) : Array.isArray(v) ? v.every(safe) : typeof v === 'object' && v && 'n' in v ? safe(v.n) : true, plain = v => typeof v === 'bigint' ? Number(v) : Array.isArray(v) ? v.map(plain) : typeof v === 'object' && v && 'n' in v ? { ...v, n: plain(v.n) } : v;

async function one(seed) {
  const { src, W, doors, T, dice: { R, pick, chance } } = makeWays(seed, { plant }), c = every && (seed - from) % every === 0 ? 1 + (seed - from) / every : 0, rows = new Map(), names = new Map(), own = [], out = []; let z = 0; // `rows`: what JavaScript holds for a row of the model. `own`, `out`: the program of its own, and what it has to print
  const odd = { sweeps: seed & 1 ? 1 : undefined, tidy: seed & 2 ? 0 : undefined, long: seed & 4 ? 4 : undefined, few: seed % 3 ? 0 : undefined }; // small tables are treated like large ones, as in trials.mjs
  const line = (s, ...says) => { own.push(s); out.push(...says); };
  await twin(src, async w => {
    const see = doors.find(d => d.name === 'see'), alive = t => W.rows[t.i], held = t => [...rows.keys()].filter(r => r.t === t);
    const hold = (m, row, s) => { if (rows.has(m)) assert.equal(rows.get(m), row, 'JavaScript got another object for the same row'); else { assert.ok(![...rows.values()].includes(row), 'one object for two rows'); rows.set(m, row); names.set(m, `h${names.size}`); line(`var ${names.get(m)}: ${m.t.name}? = ${s}`); } };
    const call = (d, ...args) => {
      const said = W.out.length, v = d.run(...args); w.known = v;
      calls++; const at = w.want.length, got = w.call(d.name, ...args.map((a, i) => d.params[i].t ? a && rows.get(a) : typeof a === 'bigint' && safe(a) && chance(90) ? Number(a) : a)), lines = W.out.slice(said), name = `z${z++}`;
      assert.deepEqual(w.want.slice(at, -1), lines.map(l => '0| ' + l), `what \`${d.name}\` prints`); const wrong = `\`${d.name}\`(${args.map(a => a?.f ? `${a.t.name} ${a.f.no}` : a === null ? 'none' : lit(a)).join(', ')})`;
      line(`let ${name} = ${d.name}(${args.map((a, i) => d.params[i].t ? a ? names.get(a) + (d.params[i].sure ? '!' : '') : 'none' : lit(a)).join(', ')})`, ...lines);
      if (d.ret === 'row' || d.ret === 'rows') { const list = d.ret === 'row' ? [v] : v; assert.equal(d.ret === 'row' ? 1 : got.length, list.length, wrong); list.forEach((m, i) => { hold(m, d.ret === 'row' ? got : got[i], d.ret === 'row' ? name : `${name}[${i}]`); line(`print(${d.ret === 'row' ? name : `${name}[${i}]`} == ${names.get(m)})`, 'true'); }); }
      else if (d.ret === 'cards') { assert.deepEqual(got, v, wrong); line(`print(len(${name}))`, String(v.length)); }
      else { if (safe(v)) assert.deepEqual(got, plain(v), wrong); else tooLarge(got, v, wrong); line(`print("= {${name}}")`, '= ' + say(v)); }
    };
    const tooLarge = (e, v, what) => { far++; assert.equal(e?.name, 'RangeError', what); const n = [v].flat().find(x => !safe(x.n ?? x)); assert.ok(e.message.endsWith(`${n.n ?? n} is too large for a JavaScript number`), `${what}: ${e.message}`); }; // it names the first one
    const look = () => { // the whole world, and the rows that are held
      call(see); for (const [m, row] of rows) assert.equal(row.gone, m.gone, `${m.t.name} ${m.f.no} is ${m.gone ? 'gone' : 'there'}`); w.gone();
      if (rows.size) line(`print([${[...rows.keys()].map(m => `${names.get(m)} == none`).join(', ')}])`, `[${[...rows.keys()].map(m => m.gone).join(', ')}]`);
      for (const [m, row] of rows) if (!m.gone && chance(25)) { const k = w.held.findIndex(h => h.row === row), got = w.look(k, 'say'); assert.equal(got, m.f.say); for (const f of ['num', 'many', 'at']) { w.known = m.f[f]; const x = w.look(k, f); if (safe(m.f[f])) assert.deepEqual(x, plain(m.f[f])); else tooLarge(x, m.f[f], `${m.t.name}.${f}`); } for (const l of m.t.links) if (l.kind !== 'list') { const to = m.f[l.name], x = w.look(k, l.name); if (to && rows.has(to)) assert.equal(x, rows.get(to)); else if (!to) assert.equal(x, null); } }
    };
    const value = p => p === 'int' ? chance(35) ? pick(INTS) : BigInt(R(200) - 60) : p === 'text' ? pick(TEXTS) : p.sure ? pick(alive(p.t).filter(r => rows.has(r))) : chance(12) ? null : pick(held(p.t)) ?? null; // a row that is gone counts as `none`
    const grow = () => { for (const t of T) { for (let k = alive(t).length; k < 5 + R(5); k++) { const d = doors.find(d => d.name === `add${t.i}`), args = d.params.map(value); if (args.every((a, i) => a || !d.params[i].sure)) call(d, ...args); } call(doors.find(d => d.name === `rows${t.i}`)); } };
    await w.begin(); grow(); look();
    for (let round = 0; round < 7; round++) {
      const d = pick(doors.filter(d => d.kind === 'ask')), args = d.params.map(value); if (args.some((a, i) => a === undefined)) { grow(); continue; }
      const before = see.run(); call(d, ...args); asked++; if (!plant) assert.equal(see.run(), before); look();
      if (chance(75)) { call(doors.find(e => e.name === d.name.replace('ask', 'do').replace('try', 'through')), ...args); lasting++; look(); call(pick(doors.filter(d => d.kind === 'rows'))); call(pick(doors.filter(d => d.kind === 'cards'))); }
      if (chance(40)) { const e = doors.find(d => d.kind === 'spots'); call(e, ...e.params.map(value)); look(); }
      if (T.some(t => alive(t).length < 4)) grow();
    }
  }, { ways: !c ? [] : c % 4 === 1 ? ['C'] : ['memory'], fast: true, compile: odd, save: process.env.SAVE });
  // ---- the same calls, one after the other, in a program of its own
  const all = `${src}\n${own.join('\n')}\n`, want = out.join('\n') + '\n', same = (how, got) => { if (got === want) return; const a = got.split('\n'), k = out.findIndex((x, i) => x !== a[i]); throw new Error(`[${how}] line ${k + 1} of ${out.length}\n  wanted ${out[k]?.slice(0, 1500)}\n  got    ${a[k]?.slice(0, 1500)}`); };
  const r = compile(all, { ...odd, leaks: true }); if (!r.ok) throw new Error(r.errors.slice(0, 3).map(e => formatError(all, e)).join('\n')); let got = ''; const x = instantiate(RUNTIMES[seed % 2], r.bytes, r.data, { write: t => { got += t; } }); try { x.main(); } catch (e) { got += `stopped: ${e.message} line ${e.line}`; } same('a program of its own', got); assert.equal(Number(x.fini()), 0, 'memory is left'); if (c) inC++;
  if (c % 4 === 1) {
    const dir = path.join(root, `own${seed}`), file = path.join(dir, 'own.rv'); fs.mkdirSync(dir); fs.writeFileSync(file, all); fs.writeFileSync(path.join(dir, 'own.c'), compile(all, { ...odd, target: 'c', leaks: true, runtime: path.join(here, '../runtime/rt.c') }).c);
    need(await sh('gcc', [...gccOptions(true), '-O0', '-o', 'own', 'own.c', '-lm'], { cwd: dir })); same('native, under memory detectors', need(await sh(path.join(dir, windows ? 'own.exe' : 'own'), [], { cwd: dir }))); same('relva run', need(await sh('node', [path.join(here, '../bin/relva.js'), 'run', file], { cwd: dir }))); native++; fs.rmSync(dir, { recursive: true, maxRetries: 9 });
  }
}
// A program that never ends would hold up this thread, so another one watches: if nothing moves for a minute, it names the seeds and stops the test
const beat = new Int32Array(new SharedArrayBuffer(12)); setInterval(() => beat[0]++, 500).unref();
new Worker(`const { workerData: b } = require('node:worker_threads'), fs = require('node:fs'); let was = -1, still = 0; setInterval(() => { still = b[0] === was ? still + 1 : 0; was = b[0]; if (still > 11) { fs.writeSync(1, 'FAIL seed ' + b[1] + ' or ' + b[2] + ': a program does not end\\n'); process.kill(process.pid, 'SIGKILL'); } }, 5000);`, { eval: true, workerData: beat }).unref();
const seeds = Array.from({ length: many }, (_, k) => from + k), work = async i => { for (let s; (s = seeds.shift()) !== undefined && bad < 5;) try { beat[i] = s; await one(s); } catch (e) { bad++; console.log(`FAIL seed ${s}\n${e.stack.slice(0, 3500)}\n`); } };
await Promise.all([work(1), work(2)]);
console.log(`${many - bad} of ${many} random programs give the same answers from JavaScript and on the command line, ${inC} of them also from C, and those of the model: ${calls} calls, ${asked} of them questions that leave nothing behind, and ${lasting} changes that last. ${far} numbers are too large for JavaScript, which says so. ${native} programs also native${bad ? `; ${bad} problems` : ''}`); process.exit(bad ? 1 : 0);
