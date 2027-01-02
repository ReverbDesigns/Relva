// Puts the compiler, the runtime, the examples and the measured results into one page, docs/index.html, and the results into the README.
// Every example and every snippet is compiled and run first; the build stops if one of them misbehaves.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { execFileSync } from 'node:child_process';
import { compile, formatError } from '../src/relva.js'; import { instantiate } from '../src/host.js'; import { highlight, esc } from './highlight.js'; import { TOUR } from './tour.js';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8'), rtBytes = fs.readFileSync(path.join(root, 'runtime/rt.wasm')), rt = new WebAssembly.Module(rtBytes);
const die = m => { console.error(m); process.exit(1); };

// ---- modules become plain functions, so one ordinary script holds the compiler and nothing is minified
async function wrap(name, body = null) {
  const src = body ?? read(`src/${name}.js`), names = Object.keys(await import(`../src/${name}.js`));
  const plain = src.replace(/^import \{([^}]*)\} from '\.\/(\w+)\.js';$/gm, (_, a, m) => `const {${a}} = ${m}$;`).replace(/^export \{[^}]*\};$/gm, '').replace(/^export /gm, '');
  if (/^\s*(import|export)\b/m.test(plain)) die(`${name}: an import or export was left over`);
  return `// ===== src/${name}.js\nconst ${name}$ = (() => {\n${plain}\nreturn { ${names.join(', ')} };\n})();\n`;
}
let core = ''; for (const m of ['habits', 'syntax', 'types', 'endless', 'check', 'layout', 'follow', 'lower', 'trace_lower', 'split', 'emit_c', 'emit_wasm', 'relva']) core += await wrap(m);
core = `const Relva = (() => {\n${core}return relva$;\n})();`;
const worker = await wrap('host') + await wrap('trace') + `
const { instantiate, Stop } = host$; let P, fb, W, H, flush = () => {};
onmessage = ({ data: m }) => {
  const trace = m.trace && trace$.traceRecorder(m.trace);
  let sent = false; const finishTrace = () => { if (trace && !sent) { sent = true; postMessage({ replay: trace.result }); } };
  const capture = trace && ((...site) => { if (sent) return; trace.capture(...site); if (trace.result.limit) finishTrace(); }); // a program that never ends has a recording too
  try {
    if (m.rt) { // a new program
      const bits = []; let size = 0, last = performance.now();
      flush = () => { if (bits.length) postMessage({ out: bits.splice(0).join('') }); last = performance.now(); };
      const write = s => { size += s.length; if (size > 300000) throw Object.assign(new Stop('it printed more than this page can show'), { line: 0 }); bits.push(s); if (performance.now() - last > 50) flush(); };
      P = instantiate(new WebAssembly.Module(m.rt), m.bytes, m.data, { write, trace: capture }); if (m.w) { W = m.w; H = m.h; fb = P.screen(W, H); }
      const t = performance.now(); P.main(); flush(); finishTrace(); postMessage({ ms: performance.now() - t, frames: !!P.frame });
    } else { // the next picture
      if (!m.still) { P.touch(m.x, m.y, m.down); P.frame(m.t); flush(); }
      const buf = m.buf || new ArrayBuffer(W * H * 4); new Uint8Array(buf).set(P.pixels(fb, W, H)); postMessage({ px: buf }, [buf]);
    }
  } catch (e) { try { flush(); } catch {} finishTrace(); postMessage({ stop: e instanceof Stop ? e.message : 'the program could not run here: ' + e.message, line: e.line || 0 }); }
};`;

// ---- run things
function run(src, what) {
  const c = compile(src); if (!c.ok) return { errors: c.errors.map(e => formatError(src, e)) };
  let out = ''; const p = instantiate(rt, c.bytes, c.data, { write: s => { out += s; } }); p.screen(320, 320);
  try { p.main(); if (p.frame) for (let i = 0; i < 120; i++) p.frame(i / 60); } catch (e) { die(`${what} stopped: ${e.message} (line ${e.line})`); } return { out };
}
const EXAMPLES = [['whatif', 'What if?'], ['rollback', 'Trace a rollback'], ['cities', 'Delete a city'], ['koi', 'Koi pond'], ['maze', 'Maze'], ['undo', 'All or nothing'], ['words', 'Count words'], ['sparks', '12,000 sparks'], ['stale', 'Caught: deleted row', 1], ['race', 'Caught: data race', 1]].map(([id, name, no]) => {
  const src = read(`examples/${id}.rv`), r = run(src, id); if (!!r.errors !== !!no) die(`${id}: ${r.errors ? r.errors.join('\n') : 'this should not compile'}`); return { id, name, src, no: no || 0 };
});
EXAMPLES.push({ id: 'guide', name: 'From the guide', src: TOUR[0].c, no: 0 }, { id: 'own', name: 'Blank page', src: 'print("Hello")\n', no: 0 });
const cards = TOUR.map((x, i) => { const r = run(x.c, x.t); if (r.errors) die(`${x.t}: ${r.errors.join('\n')}`); console.log(`${x.t}: ${JSON.stringify(r.out)}`); return `<article><h3>${esc(x.t)}</h3><p>${esc(x.d).replace(/`([^`]+)`/g, '<code>$1</code>')}</p><pre>${highlight(x.c)}</pre><pre>${esc(r.out.trimEnd())}</pre><button class="quiet" type="button" data-n="${i}">Try it</button></article>`; }).join('\n    ');

// ---- the measured results
const R = JSON.parse(read('bench/results.json')), NAMES = { particles: ['Move a million particles', '200 rounds over a table of a million rows'], trees: ['Build and walk trees', 'Made, summed and thrown away again and again'], graph: ['Rank a million web pages', '8 million links, 20 rounds'], world: ['A game world', '200,000 units chase each other, die and are replaced'], words: ['Count three million words', 'Look each one up in a table'], sieve: ['Primes below 50 million', 'A plain list of true and false'], nbody: ['Orbits of five planets', '5 million steps of arithmetic'] };
const tally = { win: 0, draw: 0, loss: 0 }, n0 = n => Math.round(n).toLocaleString('en-US');
const bars = Object.entries(NAMES).map(([k, [name, sub]]) => {
  const r = R[k], all = [['var(--relva)', r.relva, 'Relva'], ['var(--rs)', r.rust, 'Rust, the usual safe way'], r.rust_expert && ['var(--rx)', r.rust_expert, 'Rust, tuned by hand']].filter(Boolean), top = Math.max(...all.map(a => a[1].ms)), q = r.rust.ms / r.relva.ms; tally[q > 1.1 ? 'win' : q > 0.9 ? 'draw' : 'loss']++;
  return `<article><h3>${name}</h3><small>${sub}</small>${all.map(([c, x, who]) => `<div role="img" aria-label="${who}: ${n0(x.ms)} milliseconds"><i style="--c:${c};width:${(x.ms / top * 78).toFixed(1)}%"></i><b>${n0(x.ms)}</b></div>`).join('')}</article>`;
}).join('\n    ');
const said = 'Against Rust: four wins, one draw, two losses', page0 = fs.readFileSync(path.join(here, 'page.html'), 'utf8'); if (!page0.includes(said) || tally.win !== 4 || tally.draw !== 1 || tally.loss !== 2) die(`the heading no longer matches the results: ${JSON.stringify(tally)}`);
const tok = k => Object.values(R).reduce((a, r) => a + r[k].tokens, 0), a = tok('relva'), b = tok('rust'), x1 = n => String(Math.round(n * 10) / 10); if (a / b < 0.47 || a / b > 0.53) die('"Half the code" is no longer true');
const big = [['Half', `the code. All seven programs take ${n0(a)} words and symbols, against ${n0(b)} in safe Rust.`], [`${x1(R.trees.rust.ms / R.trees.relva.ms)}×`, 'faster than safe Rust at building trees, where every node is normally an allocation of its own.'], [`${x1(R.words.relva.ms / R.words.rust_expert.ms)}×`, 'slower than hand-tuned Rust at counting words, its weakest result here.']].map(([n, t]) => `<div><strong>${n}</strong>${t}</div>`).join('');
const T = JSON.parse(read('tests/results.json')), tests = `How this was checked: ${T.run} test programs, each run four ways, one of them as native code under memory detectors, and ${T.refused} more that the compiler has to refuse. Then ${n0(T.random)} random programs, whose ${n0(T.lines)} lines of output all matched a separate model of the rules, and ${n0(T.loops)} random parallel loops, ${n0(T.trials)} of them with questions that take everything back. They gave the same answers on one to four processors. That is good evidence and not a proof.`;

const fill = { DEBUGGER: read('web/debugger.js'), SHARE: read('web/share.js').replace(/^export /gm, ''), LINES: String(EXAMPLES.find(e => e.id === 'koi').src.trimEnd().split('\n').length), BARS: bars, BIG: big, TOUR: cards, TESTS: tests, RUNTIME: rtBytes.toString('base64'), WORKER: worker, CORE: core, HIGHLIGHT: read('web/highlight.js').replace(/^export /gm, '') };
let page = page0.replace('/*EXAMPLES*/[]', () => JSON.stringify(EXAMPLES, null, 1).replace(/</g, '\\u003c'));
for (const [k, v] of Object.entries(fill)) { if (['DEBUGGER', 'SHARE', 'WORKER', 'CORE', 'HIGHLIGHT', 'RUNTIME'].includes(k) && /<\/script|<!--/i.test(v)) die(`${k} would end its script early`); if (!page.includes(`<!--${k}-->`)) die(`no place for ${k}`); page = page.replace(`<!--${k}-->`, () => v); }
fs.writeFileSync(path.join(root, 'docs/index.html'), page); console.log(`docs/index.html: ${(page.length / 1024).toFixed(0)} KB`, tally);

// ---- the bakery's rota, as a page of its own at /rota/
const rota = f => path.join(root, 'examples/rota', f), live = path.join(root, 'docs/rota'); execFileSync(process.execPath, [path.join(root, 'bin/relva.js'), 'build', rota('rota.rv'), '--js', '-o', rota('rota.js')]);
const lines = read('examples/rota/rota.rv').trimEnd().split('\n').length; if (!read('examples/rota/index.html').includes(`${lines} lines of Relva`)) die(`rota.rv has ${lines} lines, and its page says something else`);
fs.mkdirSync(live, { recursive: true }); for (const f of ['index.html', 'rota.js']) fs.copyFileSync(rota(f), path.join(live, f));

// ---- Dress Rehearsal, at /rehearsal/
const stage = f => path.join(root, 'examples/rehearsal', f), shown = path.join(root, 'docs/rehearsal'); execFileSync(process.execPath, [path.join(root, 'bin/relva.js'), 'build', stage('engine.rv'), '--js', '-o', stage('engine.js')]);
const written = fs.readdirSync(stage('.')).filter(f => f.endsWith('.rv')).reduce((n, f) => n + fs.readFileSync(stage(f), 'utf8').trimEnd().split('\n').length, 0); if (!read('examples/rehearsal/index.html').includes(`${written} lines of Relva`)) die(`Dress Rehearsal has ${written} lines, and its page says something else`);
fs.mkdirSync(shown, { recursive: true }); for (const f of ['index.html', 'engine.js', 'questions.js']) fs.copyFileSync(stage(f), path.join(shown, f));

// ---- the README takes its numbers from the same files
const cell = x => x ? `${n0(x.ms)} ms, ${Math.round(x.mb)} MB` : 'not written', table = ['| | Relva | Safe Rust | Tuned Rust | Size, Relva / safe Rust |', '|---|---|---|---|---|', ...Object.entries(NAMES).map(([k, [name]]) => `| ${name} | ${cell(R[k].relva)} | ${cell(R[k].rust)} | ${cell(R[k].rust_expert)} | ${n0(R[k].relva.tokens)} / ${n0(R[k].rust.tokens)} |`), `| All seven | | | | ${n0(a)} / ${n0(b)} |`].join('\n');
const checks = `* ${T.run} test programs run four ways each, one of them as native code under memory detectors, and ${T.refused} more must be refused.\n* ${n0(T.broken)} programs with one to three changed words got an error with a line, or ran and leaked nothing.\n* ${n0(T.random)} random programs printed ${n0(T.lines)} lines, and all of them matched a separate model of the rules.\n* ${n0(T.loops)} random parallel loops, ${n0(T.trials)} of them with trials in an \`attempt\`, gave the same answers on 1, 2, 3 and 4 processors, and row by row.\n* ${n0(T.called)} random programs called from JavaScript gave ${n0(T.values)} values back unchanged, and kept every row right.\n* ${n0(T.fromC)} random programs called from C gave the same ${n0(T.answers)} answers and errors as from JavaScript, also under memory detectors.\n* \`sin\`, \`exp\`, \`pow\` and their relatives gave the same bits as native code and as WebAssembly, for ${n0(T.maths)} values.\n* Every code block on this page is run by the tests.`;
let readme = read('README.md'); for (const [k, v] of [['results', table], ['checks', checks]]) { const rx = new RegExp(`<!-- ${k} -->[\\s\\S]*?<!-- /${k} -->`); if (!rx.test(readme)) die(`README.md has no place for ${k}`); readme = readme.replace(rx, () => `<!-- ${k} -->\n${v}\n<!-- /${k} -->`); }
fs.writeFileSync(path.join(root, 'README.md'), readme);
