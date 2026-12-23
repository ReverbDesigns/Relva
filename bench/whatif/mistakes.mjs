// Every slip of one line, in both programs: what happens?   node bench/whatif/mistakes.mjs [--list]
// A slip leaves out one line. In byhand.js there is one more kind: `f.late = late` in place of `set(f, 'late', late)`, and `xs.push(b)` in place of `add(xs, b)`, as everybody writes it everywhere else.
import fs from 'node:fs'; import os from 'node:os'; import { Worker, isMainThread, parentPort } from 'node:worker_threads'; import { compile } from '../../src/verdigris.js'; import { emitJs } from '../../src/emit_js.js'; import { openDay, theDay, calculate } from './plain.js';
const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8'), b64 = b => Buffer.from(b).toString('base64'), load = text => import('data:text/javascript;base64,' + b64(text));
const PLANES = 6, REFUSED = 0, STOPS = 1, WRONG = 2, SPOILED = 3, SAME = 4, HOW = ['refused before it runs', 'stops with an error, or never ends', 'wrong answers, but the day is as before', 'the day is spoiled, and nothing says so', 'no difference here'];

// 108 questions about late flights and 36 about cancelled ones. The day is looked at after each of them
async function judge([language, src]) {
  const right = openDay(PLANES), day = theDay(right), late = right.flatMap(f => [25, 130, 400].map(m => [f.number, m, 200])), gone = right.map(f => [f.number, 700]); let w;
  try {
    if (language === 'js') { const { byHand } = await load(src), flights = openDay(PLANES); w = { late: (...q) => byHand.late(flights, ...q), cancel: (...q) => byHand.cancel(flights, ...q), day: () => { try { return theDay(flights); } catch { return 'broken'; } } }; }
    else {
      const r = compile(src, { js: true }); if (!r.ok) return REFUSED; const x = emitJs({ js: r.prog.js, bytes: r.bytes, data: r.data, files: ['airline.vg'], leftOut: r.ck.leftOut }, { name: 'airline.vg', glue: read('../../src/glue.js'), runtime: fs.readFileSync(new URL('../../runtime/rt.wasm', import.meta.url)), base64: b64 });
      const v = await (await load(x.text)).start(); v.open_day(PLANES); w = { late: v.late_is_fine, cancel: v.cancelling_is_fine, day: v.the_day };
    }
  } catch { return REFUSED; }
  try {
    let same = true; for (const [ask, plain, qs] of [[w.late, calculate.late, late], [w.cancel, calculate.cancel, gone]]) for (const q of qs) { if (ask(...q) !== plain(right, ...q)) same = false; if (w.day() !== day) return SPOILED; }
    return same ? SAME : WRONG;
  } catch { return STOPS; }
}
if (!isMainThread) parentPort.on('message', async m => parentPort.postMessage(await judge(m)));
else {
  const slips = (src, from, to) => {
    const L = src.split('\n'), a = L.findIndex(l => from.test(l)), b = to ? L.findIndex(l => to.test(l)) : L.length, out = []; for (let i = a; i < b; i++) {
      const t = L[i].trim(); if (!t || t.startsWith('//') || /^[}\])\s;,]+$/.test(t)) continue; out.push([`without  ${t}`, L.toSpliced(i, 1).join('\n')]);
      const m = /^(\s*)set\((\w+), '(\w+)', (.*)\);$/.exec(L[i]); if (m) out.push([`${m[2]}.${m[3]} = ${m[4]}  in place of set(...)`, L.with(i, `${m[1]}${m[2]}.${m[3]} = ${m[4]};`).join('\n')]);
      const p = /^(\s*)add\(([\w.]+), (.*)\);$/.exec(L[i]); if (p) out.push([`${p[2]}.push(${p[3]})  in place of add(...)`, L.with(i, `${p[1]}${p[2]}.push(${p[3]});`).join('\n')]);
    } return out;
  };
  const one = async jobs => { let w; for (let j; (j = jobs.shift());) { w ??= new Worker(new URL(import.meta.url)); j.seen = await new Promise(go => { const late = setTimeout(() => { w.terminate(); w = null; go(STOPS); }, 5000); w.once('message', v => { clearTimeout(late); go(v); }); w.postMessage(j.job); }); } w?.terminate(); };
  const work = jobs => { const rest = [...jobs]; return Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, () => one(rest))); };
  for (const [file, language, from, to] of [['byhand.js', 'js', /^const notes/], ['airline.vg', 'vg', /^fn delay/, /^\/\/ ---- all the questions/]]) {
    const src = read(file), jobs = [['as it is', src], ...slips(src, from, to)].map(([what, text]) => ({ what, job: [language, text] })); await work(jobs); if (jobs[0].seen !== SAME) throw new Error(`${file} is not right to begin with: ${HOW[jobs[0].seen]}`);
    console.log(`${file}: ${jobs.length - 1} slips`); HOW.forEach((how, k) => { const s = jobs.slice(1).filter(j => j.seen === k); console.log(`  ${String(s.length).padStart(3)}  ${how}`); if (k === SPOILED || process.argv.includes('--list')) for (const j of s) console.log(`         ${j.what.slice(0, 120)}`); });
  }
}
