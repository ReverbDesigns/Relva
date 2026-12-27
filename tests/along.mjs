// Random questions "what would go along?", asked by every row at once: `cascade()` over `back` lists in a `par for` with `attempt`.   node tests/along.mjs [first seed] [how many programs]
// Every answer is compared with a model that knows nothing of columns or lists, on 1 to 4 threads, in WebAssembly without and with workers, and sometimes under a detector for data races.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate } from '../src/host.js'; import { hire, split } from '../src/crew.js'; import { dice } from './random/common.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), rt = new WebAssembly.Module(fs.readFileSync(path.join(here, '../runtime/rt.wasm'))), rtc = path.join(here, '../runtime/rt.c'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-a-'));
const from = +(process.argv[2] || 1), n = +(process.argv[3] || 12), M = 1000003, mix = (a, b) => (a * 31 + b) % M, seen = { marks: 0, deep: 0, moved: 0, questions: 0 };

function program(seed) {
  const { R, pick, chance } = dice(seed, 1597334677), T = [], listed = seed % 2 === 1, many = listed ? 4 + R(4) : 3 + R(3); let uid = 0; // `listed`: each link that takes a row along has a `back` list, so a cascade can follow the lists
  // ---- tables. A required link and one in an enum take a row along, the others only lose it. Links that can't be there from the start (to a later table or the same one) are in enums or optional
  for (let i = 0; i < many; i++) T.push({ i, name: `T${i}`, size: [12, 40, 90, 200][R(4)], f: [], backs: [] });
  T[0].size = 20 + R(60); const chain = !listed && chance(70) ? pick(T) : null, down = chance(80); if (chain) chain.size = 60 + R(200); // `down`: each row needs the one behind it, so a sweep gets only one row further
  for (const t of T) for (let k = 0, m = t.i ? 1 + R(3) : R(2); k < m; k++) {
    const kind = t.i && (k === 0 || chance(30)) ? 'req' : pick(listed ? ['opt', 'opt', 'list'] : ['opt', 'opt', 'enum', 'list']), to = kind === 'req' ? T[R(t.i)] : pick(T); t.f.push({ name: `f${uid++}`, kind, to });
  }
  if (chain) chain.f.push({ name: 'next', kind: 'enum', to: chain, chain: true });
  for (const t of T) for (const f of t.f) if ((f.kind === 'req' || f.kind === 'opt') && (listed && f.kind === 'req' || chance(75))) { f.back = `b${uid++}`; f.to.backs.push({ name: f.back, of: f, from: t }); }
  const ty = f => ({ req: f.to.name, opt: f.to.name + '?', list: `[${f.to.name}]`, enum: `E${f.to.i}` })[f.kind], none = f => ({ opt: 'none', list: '[]', enum: `Nil${f.to.i}` })[f.kind];
  let src = T.map(t => `enum E${t.i} { Nil${t.i}, At${t.i}(r: ${t.name}) }`).join('\n') + '\n' + T.map(t => `table ${t.name} { id: int key, cost: int = 0, more: int = 0${t.f.map(f => `, ${f.name}: ${ty(f)}${f.kind === 'req' ? '' : ' = ' + none(f)}`).join('')}${t.backs.map(b => `, ${b.name}: back ${b.from.name}.${b.of.name}`).join('')} }`).join('\n') + '\nfn mix(a: int, b: int) -> int = (a * 31 + b) % 1000003\n';

  // ---- the model: a row is found by its number, and a link is such a number
  let W = T.map(() => new Map()); const copy = w => w.map(m => new Map([...m].map(([k, r]) => [k, { ...r, l: r.l.map(v => Array.isArray(v) ? v.slice() : v) }]))), row = (t, id) => W[t.i].get(id);
  const needs = f => f.kind === 'req' || f.kind === 'enum', lists = (b, id) => [...W[b.from.i].values()].filter(r => r.l[b.from.f.indexOf(b.of)] === id);
  const cascade = () => { let sum = 0, rounds = 0; for (let more = true; more; rounds++) { more = false; for (const t of T) for (const r of W[t.i].values()) if (!r.dead && t.f.some((f, k) => needs(f) && r.l[k] !== null && row(f.to, r.l[k]).dead)) { r.dead = more = true; sum++; } } seen.marks += sum; if (sum > 40) seen.deep++; return sum; };
  const commit = () => { cascade(); for (const t of T) for (const r of W[t.i].values()) if (!r.dead) t.f.forEach((f, k) => { if (f.kind === 'opt' && r.l[k] !== null && row(f.to, r.l[k]).dead) r.l[k] = null; if (f.kind === 'list') r.l[k] = r.l[k].filter(v => !row(f.to, v).dead); }); for (const t of T) for (const [k, r] of W[t.i]) if (r.dead) W[t.i].delete(k); };
  // ---- the world
  src += 'fn begin() {\n';
  for (const t of T) {
    const how = t.f.map(f => [1 + R(40), R(50)]);
    src += `  for i in 0..${t.size} { new ${t.name}(i${t.f.filter(f => f.kind === 'req').map(f => { const [a, b] = how[t.f.indexOf(f)]; return `, ${f.name}: ${f.to.name}[(i * ${a} + ${b}) % ${f.to.size}]!`; }).join('')}) }\n`;
    for (let i = 0; i < t.size; i++) W[t.i].set(i, { id: i, cost: 0, more: 0, dead: false, l: t.f.map((f, k) => f.kind === 'req' ? (i * how[k][0] + how[k][1]) % f.to.size : f.kind === 'list' ? [] : null) });
  }
  for (const t of T) t.f.forEach((f, k) => {
    if (f.kind === 'req') return; const [a, b, m, q] = [1 + R(40), R(50), 2 + R(4), 1 + R(2)], at = f.chain ? `x.id ${down ? '+' : '-'} 1` : `(x.id * ${a} + ${b}) % ${f.to.size}`, val = r => f.chain ? r.id + (down ? 1 : -1) : (r.id * a + b) % f.to.size, can = r => f.chain ? r.id > 0 && r.id < t.size - 1 && r.id % 97 !== 0 : r.id % m < q;
    src += `  for x in ${t.name} where ${f.chain ? `x.id > 0 and x.id < ${t.size - 1} and x.id % 97 != 0` : `x.id % ${m} < ${q}`} { ${f.kind === 'list' ? `x.${f.name} = [${f.to.name}[${at}]!, ${f.to.name}[0]!]` : `x.${f.name} = ${f.kind === 'enum' ? `At${f.to.i}(${f.to.name}[${at}]!)` : `${f.to.name}[${at}]!`}`} }\n`;
    for (const r of W[t.i].values()) if (can(r)) r.l[k] = f.kind === 'list' ? [val(r), 0] : val(r);
  });
  src += '}\n';

  // ---- what a question does. Each step is its text and what it does to the model. `V`: the rows at hand, `e`: their numbers, with `e.s` for the sum so far
  const step = (V, d, inLoop, s) => {
    const k = R(d > 2 ? 9 : 17), v = pick(V), t = v.t, id = e => e[v.n], bk = t.backs.length ? pick(t.backs) : null, at = bk && bk.from.f.indexOf(bk.of), q = pick(T);
    if (k < 2) return [`delete ${v.n}`, e => { row(t, id(e)).dead = true; }];
    if (k === 2) return [`${s} = mix(${s}, cascade())`, e => { e[s] = mix(e[s], cascade()); }];
    if (k === 3) return [`${s} = mix(${s}, sum(y.id for y in ${q.name} where doomed(y)))`, e => { let x = 0; for (const r of W[q.i].values()) if (r.dead) x += r.id; e[s] = mix(e[s], x); }];
    if (k < 6) { if (!bk) return step(V, d, inLoop, s); const y = `y${uid++}`; return [`${s} = mix(${s}, sum(${y}.id + 1 for ${y} in ${v.n}.${bk.name} where not doomed(${y})))`, e => { e[s] = mix(e[s], lists(bk, id(e)).reduce((a, r) => a + (r.dead ? 0 : r.id + 1), 0)); }]; }
    if (k === 6) { const f = pick(t.f.length ? t.f : [null]); if (!f || f.kind !== 'opt') return step(V, d, inLoop, s); const i = t.f.indexOf(f); return [`${v.n}.${f.name} = none`, e => { row(t, id(e)).l[i] = null; }]; }
    if (k < 9) { // another link
      const all = V.flatMap(a => a.t.f.flatMap(f => V.filter(b => b.t === f.to).map(b => [a, f, b]))); if (!all.length) return step(V, d, inLoop, s); const [a, f, b] = pick(all), i = a.t.f.indexOf(f);
      return f.kind === 'list' ? [`${a.n}.${f.name}.push(${b.n})`, e => { row(a.t, e[a.n]).l[i].push(e[b.n]); }] : [`${a.n}.${f.name} = ${f.kind === 'enum' ? `At${f.to.i}(${b.n})` : b.n}`, e => { seen.moved++; row(a.t, e[a.n]).l[i] = e[b.n]; }];
    }
    if (k === 9 || k === 10) { if (!bk) return step(V, d, inLoop, s); const y = `y${uid++}`, m = 1 + R(3), z = steps([...V, { n: y, t: bk.from }], d + 1, true, s, 1); return [`for ${y} in [${y} for ${y} in ${v.n}.${bk.name} order by ${y}.id] { if ${y}.id % ${m} == 0 { ${z[0]} } }`, e => { for (const r of lists(bk, id(e)).map(r => r.id).sort((a, b) => a - b)) if (r % m === 0) z[1]({ __proto__: null, e, r, y }, e, r, y); }, 'each']; }
    if (k === 11) { const z = `z${uid++}`, a = 1 + R(9), b = R(30), m = 5 + R(60), w = steps([...V, { n: z, t: q }], d + 1, inLoop, s); return [`if let ${z} = ${q.name}[(x.id * ${a} + ${b}) % ${m}] { ${w[0]} }`, e => { const c = (e.x * a + b) % m; if (row(q, c)) { e[z] = c; w[1](e); } }]; }
    if (k === 12) { const m = 3 + R(9), o = R(m); return [`delete y for y in ${q.name} where y.id % ${m} == ${o}`, () => { for (const r of W[q.i].values()) if (r.id % m === o) r.dead = true; }]; }
    if (k === 13 && !inLoop) { // a new row, if all it needs is at hand
      const fit = T.filter(t => t.f.every(f => f.kind !== 'req' || V.some(b => b.t === f.to))); if (!fit.length) return step(V, d, inLoop, s); const t = pick(fit), no = 1000000 * ++uid, l = t.f.map(f => f.kind === 'req' ? pick(V.filter(b => b.t === f.to)) : null), name = `n${uid}`;
      const w = steps([...V, { n: name, t }], d + 1, inLoop, s, 1); return [`let ${name} = new ${t.name}(${no} + x.id${l.map((b, i) => b ? `, ${t.f[i].name}: ${b.n}` : '').join('')}); ${w[0]}`, e => { W[t.i].set(no + e.x, { id: no + e.x, cost: 0, more: 0, dead: false, l: l.map((b, i) => b ? e[b.n] : t.f[i].kind === 'list' ? [] : null) }); e[name] = no + e.x; w[1](e); }];
    }
    if (k === 14 || k === 15) { const s2 = `s${uid++}`, w = steps(V, d + 1, inLoop, s2); return [`${s} = mix(${s}, attempt { var ${s2} = ${s}; ${w[0]}; let c${s2} = cascade(); reject mix(${s2}, c${s2}) })`, e => { const was = copy(W), old = e[s]; e[s2] = old; w[1](e); const a = mix(e[s2], cascade()); W = was; e[s] = mix(old, a); }]; }
    const m = 2 + R(2), w = steps(V, d + 1, inLoop, s); return [`attempt { ${w[0]}; if ${s} % ${m} == 0 { reject } }`, e => { const was = copy(W), old = e[s]; w[1](e); if (e[s] % m === 0) { W = was; e[s] = old; } }];
  };
  const steps = (V, d, inLoop, s, least = 1) => { const all = Array.from({ length: least + R(d ? 2 : 4) }, () => step(V, d, inLoop, s)); return [all.map(a => a[0]).join('; '), (e, ...loop) => { if (loop.length) { const [outer, r, y] = loop; outer[y] = r; e = outer; } for (const a of all) a[1](e); }]; };

  let out = '', main = 'begin()\n'; const finger = 'fn finger() {\n  var h = 7\n' + T.map(t => `  for x in ${t.name} { h = mix(h, x.id % 1000); h = mix(h, x.cost); h = mix(h, x.more); h = mix(h, int(doomed(x)))${t.f.map(f => f.kind === 'list' ? `; for y in x.${f.name} { h = mix(h, y.id) }` : f.kind === 'enum' ? `; h = mix(h, match x.${f.name} { Nil${f.to.i} => 1; At${f.to.i}(r) => r.id })` : `; h = mix(h, ${f.kind === 'opt' ? `x.${f.name}?.id ?? 1` : `x.${f.name}.id`})`).join('')}${t.backs.map(b => `; h = mix(h, sum(y.id for y in x.${b.name}))`).join('')} }\n`).join('') + '  print(h)\n}\n'; src += finger;
  const print = () => { let h = 7; const m = x => { h = mix(h, x); }; for (const t of T) for (const x of W[t.i].values()) { m(x.id % 1000); m(x.cost); m(x.more); m(+x.dead); t.f.forEach((f, k) => { if (f.kind === 'list') x.l[k].forEach(m); else m(x.l[k] ?? 1); }); for (const b of t.backs) m(lists(b, x.id).reduce((a, r) => a + r.id, 0)); } out += h + '\n'; };
  for (let k = 0, m = 2 + R(3); k < m; k++) {
    const t = pick(T.filter(t => t.backs.length).length && chance(85) ? T.filter(t => t.backs.length) : T), z = steps([{ n: 'x', t }], 0, false, 's', 2), first = chance(70), body = `var s = x.id + 1; ${first ? 'delete x; ' : ''}${z[0]}; let last = cascade(); reject mix(s, last)`, named = chance(50), field = pick(['cost', 'more']), sum = chance(50), where = chance(30) ? 2 + R(3) : 0;
    if (named) src += `${chance(50) ? 'pure ' : ''}fn ask${k}(x: ${t.name}) -> int = attempt { ${body} }\n`;
    main += `var total${k} = 0\npar for x in ${t.name}${where ? ` where x.id % ${where} > 0` : ''} { x.${field} = ${named ? `ask${k}(x)` : `attempt { ${body} }`}${sum ? `; total${k} += x.${field}` : ''} }\nprint(total${k})\nfinger()\n`;
    let total = 0; for (const id of [...W[t.i].keys()]) { if (where && !(id % where > 0)) continue; seen.questions++; const was = copy(W), e = { x: id, s: id + 1 }; if (first) row(t, id).dead = true; z[1](e); const a = mix(e.s, cascade()); W = was; row(t, id)[field] = a; if (sum) total += a; } out += total + '\n'; print();
    if (chance(60)) { const q = pick(T), m = 5 + R(20), o = R(m); main += `delete y for y in ${q.name} where y.id % ${m} == ${o}\n`; for (const r of W[q.i].values()) if (r.id % m === o) r.dead = true; if (chance(70)) { main += 'commit\nfinger()\n'; commit(); print(); } } // the next loop then starts with gaps that were closed, or with rows that are marked already
  }
  return { src: src + main, want: out };
}

const crew = hire(4); crew.always = true; if (!await crew.up) { console.log('the workers for WebAssembly could not be started'); process.exit(1); }
let bad = 0, refused = 0, ran = 0, races = 0, asked = 0; const why = new Map();
for (let seed = from; seed < from + n && bad < 5; seed++) {
  const { src, want } = program(seed), opt = { sweeps: seed & 8 ? 1 : undefined, tidy: seed & 16 ? 0 : undefined, long: seed & 4 ? 4 : undefined, few: seed & 2 ? 0 : undefined }, r = compile(src, opt); // these make what is rare in small tables common
  if (!r.ok) { refused++; const m = r.errors[0].message ?? r.errors[0].msg, k = String(m).replace(/`[^`]*`/g, '`_`'); if (!why.has(k)) why.set(k, [0, formatError(src, r.errors[0])]); why.get(k)[0]++; continue; }
  const same = (got, how) => { if (got === want) return; bad++; const f = path.join(os.tmpdir(), `along-${seed}.rv`); fs.writeFileSync(f, src); const a = got.split('\n'), b = want.split('\n'), i = b.findIndex((x, i) => x !== a[i]); console.log(`seed ${seed}, ${how}: line ${i + 1} is ${a[i]}, and the model says ${b[i]}. ${f}`); }; ran++; if (r.trials?.length) asked++;
  const wasm = split => { let got = ''; try { instantiate(rt, r.bytes, r.data, { write: s => { got += s; }, split }).main(); } catch (e) { got += `${e.message} (line ${e.line})`; } return got; };
  same(wasm(), 'WebAssembly'); if (bad) continue; for (const most of [2, 3, 4]) same(wasm((it, world) => split(() => crew, r.trials, it, world, most)), `${most} workers in WebAssembly`);
  const f = path.join(tmp, 'a' + seed), c = compile(src, { ...opt, target: 'c', runtime: rtc }).c; fs.writeFileSync(f + '.c', c);
  const g = spawnSync('gcc', [...gccOptions(false).map(o => o === '-O3' ? '-O1' : o), '-DRELVA_SPLIT_NOW=rt_cores()', '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }); if (g.status) { console.log(seed, g.stderr.slice(0, 800)); process.exit(1); }
  for (const threads of [1, 2, 3, 4, 4]) { const x = spawnSync(f, [], { encoding: 'utf8', env: { ...process.env, OMP_NUM_THREADS: String(threads) } }); same(x.stdout + x.stderr, `${threads} threads`); }
  if (seed % 5 === 0 && process.platform === 'linux' && !bad) for (const [what, more] of [['the detector for data races', ['-fsanitize=thread']], ['the detectors for memory', null]]) {
    const g = spawnSync('gcc', [...(more ? [...gccOptions(false).filter(o => o !== '-fopenmp').map(o => o === '-O3' ? '-O1' : o), '-g', ...more] : gccOptions(true)), '-DRELVA_SPLIT_NOW=3', '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }); if (g.status) { console.log(g.stderr.slice(0, 800)); bad++; continue; }
    let x = spawnSync(f, [], { encoding: 'utf8', env: { ...process.env, ASAN_OPTIONS: 'detect_leaks=0' } }); if (/unexpected memory mapping/.test(x.stderr)) x = spawnSync('setarch', ['-R', f], { encoding: 'utf8' }); same(x.stdout + x.stderr.slice(0, 3000), what); races++;
  }
  fs.rmSync(f, { force: true }); fs.rmSync(f + '.c');
}
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 }); for (const [k, [c, x]] of why) console.log(`${c} refused: ${process.argv[4] ? x : k}`);
console.log(`${ran} of ${n} programs ran, ${asked} with workers, ${bad ? `and at least ${bad} answers are wrong` : 'and every answer is what the model says'}. ${seen.questions} questions marked ${seen.marks} rows, ${seen.deep} times more than 40 at once, after ${seen.moved} changed links. ${races} runs under detectors`); process.exit(bad ? 1 : 0);
