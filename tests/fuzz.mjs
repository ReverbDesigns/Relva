// Random programs against an independent model.   node tests/fuzz.mjs [first seed] [how many] [every n-th also natively under memory detectors]
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/verdigris.js'; import { instantiate } from '../src/host.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), rt = new WebAssembly.Module(fs.readFileSync(path.join(root, 'runtime/rt.wasm'))), rtc = path.join(root, 'runtime/rt.c');

export function make(seed) {
  let s = (seed * 2654435761) >>> 0 || 1; const R = n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }, pick = a => a[R(a.length)], chance = p => R(100) < p;
  // ---- schema
  const N = 2 + R(3), T = 'ABCD'.slice(0, N).split('').map((name, i) => ({ name, i, f: [], rows: [], next: 1 }));
  for (const t of T) {
    const k = 2 + R(5); for (let j = 0; j < k; j++) { let kind = pick(['req', 'opt', 'opt', 'list', 'pair', 'pairs', 'goal', 'num', 'txt', 'texts', 'deep', 'ogoal', 'goals']); if (kind === 'req' && t.i === 0) kind = 'opt'; const to = kind === 'req' ? T[R(t.i)] : kind === 'goal' && t.i > 0 && chance(50) ? T[R(t.i)] : pick(T); t.f.push({ name: kind + j, kind, to, owner: t }); }
  }
  for (const t of T) for (const f of [...t.f]) if ((f.kind === 'req' || f.kind === 'opt') && chance(60)) { const b = { name: `bk${f.to.f.length}`, kind: 'back', of: f, to: t, owner: f.to }; f.back = b; f.to.f.push(b); }
  const ty = f => ({ req: f.to?.name, opt: f.to?.name + '?', list: `[${f.to?.name}]`, pair: `P${f.to?.name}?`, pairs: `[P${f.to?.name}]`, goal: `G${f.to?.name}`, ogoal: `G${f.to?.name}?`, goals: `[G${f.to?.name}]`, num: 'int', txt: 'text', texts: '[text]', deep: `[[${f.to?.name}]]`, back: `back ${f.to?.name}.${f.of?.name}` })[f.kind];
  let src = T.map(t => `table ${t.name} {\n  id: int key\n${t.f.map(f => `  ${f.name}: ${ty(f)}`).join('\n')}\n}\nstruct P${t.name} { n: int, a: ${t.name}, s: text }\nenum G${t.name} { Idle${t.name}, One${t.name}(${t.name}), Two${t.name}(${t.name}, ${t.name}?, text), Many${t.name}([${t.name}]) }\nfn s${t.name}(x: ${t.name}?) -> text = if let x = x { "${t.name}{x.id}{if doomed(x) { "x" } else { "" }}" } else { "-" }\nfn sP${t.name}(x: P${t.name}?) -> text = if let x = x { "({x.n} {s${t.name}(x.a)} {x.s})" } else { "-" }\nfn sG${t.name}(x: G${t.name}?) -> text = match x { none => "-"\n  Idle${t.name} => "i"\n  One${t.name}(a) => "o{s${t.name}(a)}"\n  Two${t.name}(a, b, s) => "t{s${t.name}(a)}{s${t.name}(b)}{s}"\n  Many${t.name}(l) => "m{[s${t.name}(y) for y in l].join("")}" }\n`).join('');
  // ---- model
  const show = { row: r => r ? r.t.name + r.id + (r.doomed ? 'x' : '') : '-', pair: p => p ? `(${p.n} ${show.row(p.a)} ${p.s})` : '-', goal: g => !g ? '-' : g.v === 'Idle' ? 'i' : g.v === 'One' ? 'o' + show.row(g.a) : g.v === 'Two' ? 't' + show.row(g.a) + show.row(g.b) + g.s : 'm' + g.l.map(show.row).join('') };
  const fmt = (f, r) => { const v = r[f.name]; switch (f.kind) { case 'req': case 'opt': return show.row(v); case 'list': return v.map(show.row).join(','); case 'pair': return show.pair(v); case 'pairs': return v.map(show.pair).join(','); case 'goal': case 'ogoal': return show.goal(v); case 'goals': return v.map(show.goal).join(','); case 'num': return String(v); case 'txt': return v; case 'texts': return v.join(','); case 'deep': return v.map(x => x.map(show.row).join('+')).join(','); case 'back': return v.map(show.row).join(',') + '#' + v.length; } };
  const rd = f => { const x = 'x.' + f.name, n = f.to?.name; switch (f.kind) { case 'req': case 'opt': return `{s${n}(${x})}`; case 'list': return `{[s${n}(y) for y in ${x}].join(",")}`; case 'pair': return `{sP${n}(${x})}`; case 'pairs': return `{[sP${n}(y) for y in ${x}].join(",")}`; case 'goal': case 'ogoal': return `{sG${n}(${x})}`; case 'goals': return `{[sG${n}(y) for y in ${x}].join(",")}`; case 'num': case 'txt': return `{${x}}`; case 'texts': return `{${x}.join(",")}`; case 'deep': return `{[[s${n}(z) for z in y].join("+") for y in ${x}].join(",")}`; case 'back': return `{[s${n}(y) for y in ${x}].join(",")}#{len(${x})}`; } };
  src += `fn dump(tag: int) {\n  print("== {tag}")\n${T.map(t => `  for x in ${t.name} { print("{s${t.name}(x)} ${t.f.map(rd).join(' | ')} {${t.name}[x.id] == x}") }`).join('\n')}\n}\n`;
  const out = []; let dumps = 0; const dump = () => { out.push('== ' + dumps); for (const t of T) for (const r of t.rows) out.push(`${show.row(r)} ${t.f.map(f => fmt(f, r)).join(' | ')} true`); return `dump(${dumps++})`; };
  const brokenG = g => !!g && (g.v === 'One' || g.v === 'Two') && g.a.doomed, fixG = g => g && (g.v === 'Two' && g.b?.doomed ? { ...g, b: null } : g.v === 'Many' ? { ...g, l: g.l.filter(x => !x.doomed) } : g);
  const commit = () => {
    for (let ch = true; ch;) { ch = false; for (const t of T) for (const r of t.rows) if (!r.doomed && t.f.some(f => (f.kind === 'req' && r[f.name].doomed) || (f.kind === 'goal' && brokenG(r[f.name])))) { r.doomed = true; ch = true; } }
    for (const t of T) for (const r of t.rows) if (!r.doomed) for (const f of t.f) { const v = r[f.name]; switch (f.kind) { case 'opt': if (v?.doomed) r[f.name] = null; break; case 'list': case 'back': r[f.name] = v.filter(x => !x.doomed); break; case 'pair': if (v?.a.doomed) r[f.name] = null; break; case 'pairs': r[f.name] = v.filter(x => !x.a.doomed); break; case 'goal': r[f.name] = fixG(v); break; case 'ogoal': r[f.name] = brokenG(v) ? null : fixG(v); break; case 'goals': r[f.name] = v.filter(g => !brokenG(g)).map(fixG); break; case 'deep': r[f.name] = v.map(x => x.filter(y => !y.doomed)); break; } }
    for (const sc of scopes) for (const v of sc) { const x = v.val; switch (v.kind) { case 'row': if (x?.doomed) v.val = null; v.weak = true; break; case 'orow': if (x?.doomed) v.val = null; break; case 'list': v.val = x.filter(y => !y.doomed); break; case 'pair': if (x?.a.doomed) v.val = null; v.weak = true; break; case 'goal': v.val = brokenG(x) ? null : fixG(x); v.weak = true; break; case 'goals': v.val = x.filter(g => !brokenG(g)).map(fixG); break; } }
    for (const t of T) t.rows = t.rows.filter(r => !r.doomed);
  };
  const setLink = (r, f, to) => { const o = r[f.name]; if (o === to) return; if (f.back && o) o[f.back.name] = o[f.back.name].filter(x => x !== r); r[f.name] = to; if (f.back && to) to[f.back.name] = [...to[f.back.name], r]; };
  // ---- expressions that name existing things; each returns [text, value]
  let scopes = [[]], vid = 0; const vars = (kind, t) => scopes[scopes.length - 1].filter(v => v.kind === kind && v.t === t);
  const row = t => { const vs = vars('row', t).filter(v => v.val), os = vars('orow', t).filter(v => v.val), ls = vars('list', t).filter(v => v.val.length); if (vs.length && chance(45)) { const v = pick(vs); return [v.name + (v.weak ? '!' : ''), v.val]; } if (os.length && chance(20)) { const v = pick(os); return [v.name + '!', v.val]; } if (ls.length && chance(25)) { const v = pick(ls), i = R(v.val.length); return [`${v.name}[${i}]`, v.val[i]]; } if (!t.rows.length) return null; const r = pick(t.rows); return [`${t.name}[${r.id}]!`, r]; };
  const orow = t => { if (chance(20)) return ['none', null]; if (chance(20)) { const id = R(t.next + 3) + 1; return [`${t.name}[${id}]`, t.rows.find(r => r.id === id) || null]; } const os = vars('orow', t); if (os.length && chance(30)) { const v = pick(os); return [v.name, v.val]; } return row(t) || ['none', null]; };
  const txt = () => pick([['"q"', 'q'], ['"lo" + "ng"', 'long'], ['"{1 + 2}z"', '3z'], ['""', ''], ['"ab".repeat(9)', 'ab'.repeat(9)]]);
  const many = (f, n = R(4)) => { const xs = []; for (let i = 0; i < n; i++) { const x = f(); if (x) xs.push(x); } return [`[${xs.map(x => x[0]).join(', ')}]`, xs.map(x => x[1])]; };
  const list = t => { const ls = vars('list', t); if (ls.length && chance(30)) { const v = pick(ls); return [v.name, [...v.val]]; } if (chance(20)) { const k = 2 + R(3); return [`[y for y in ${t.name} where y.id % ${k} == 0]`, t.rows.filter(r => r.id % k === 0)]; } return many(() => row(t)); };
  const pair = t => { const vs = vars('pair', t).filter(v => v.val); if (vs.length && chance(30)) { const v = pick(vs); return [v.name + (v.weak ? '!' : ''), v.val]; } const r = row(t), x = txt(), n = R(100); return r && [`P${t.name}(${n}, ${r[0]}, ${x[0]})`, { n, a: r[1], s: x[1] }]; };
  const goal = t => { const vs = vars('goal', t).filter(v => v.val); if (vs.length && chance(30)) { const v = pick(vs); return [v.name + (v.weak ? '!' : ''), v.val]; } const k = R(4), r = row(t); if (!k || !r) return [`Idle${t.name}`, { v: 'Idle' }]; if (k === 1) return [`One${t.name}(${r[0]})`, { v: 'One', a: r[1] }]; if (k === 2) { const o = orow(t), x = txt(); return [`Two${t.name}(${r[0]}, ${o[0]}, ${x[0]})`, { v: 'Two', a: r[1], b: o[1], s: x[1] }]; } const l = list(t); return [`Many${t.name}(${l[0]})`, { v: 'Many', l: l[1] }]; };
  const orNone = (f, p = 30) => t => chance(p) ? ['none', null] : f(t) || ['none', null];
  const val = f => { switch (f.kind) { case 'req': return row(f.to); case 'opt': return orow(f.to); case 'list': return list(f.to); case 'pair': return orNone(pair)(f.to); case 'pairs': return many(() => pair(f.to)); case 'goal': return goal(f.to); case 'ogoal': return orNone(goal)(f.to); case 'goals': { const g = scopes[scopes.length - 1].filter(v => v.kind === 'goals' && v.t === f.to); if (g.length && chance(30)) { const v = pick(g); return [v.name, v.val]; } return many(() => goal(f.to)); } case 'num': { const n = R(50); return [String(n), n]; } case 'txt': return txt(); case 'texts': return many(txt); case 'deep': return many(() => list(f.to)); } };
  const typed = { list: t => `: [${t.name}]`, goals: t => `: [G${t.name}]`, orow: t => `: ${t.name}?` };
  const declare = kind => { const t = pick(T), x = { row, orow, list, pair, goal, goals: t => many(() => goal(t)) }[kind](t); if (!x) return null; const v = { name: 'v' + vid++, kind, t, val: x[1], mut: chance(50) }; const text = `${v.mut ? 'var' : 'let'} ${v.name}${typed[kind]?.(t) || ''} = ${x[0]}`; scopes[scopes.length - 1].push(v); return text; };
  const showVar = v => ({ row: `s${v.t.name}(${v.name})`, orow: `s${v.t.name}(${v.name})`, list: `[s${v.t.name}(y) for y in ${v.name}].join(",")`, pair: `sP${v.t.name}(${v.name})`, goal: `sG${v.t.name}(${v.name})`, goals: `[sG${v.t.name}(y) for y in ${v.name}].join(",")` })[v.kind], valVar = v => ({ row: show.row, orow: show.row, list: x => x.map(show.row).join(','), pair: show.pair, goal: show.goal, goals: x => x.map(show.goal).join(',') })[v.kind](v.val);
  // ---- operations: each returns program text after applying itself to the model
  const fns = [];
  const newRow = t => { const id = t.next, fs = t.f.filter(f => f.kind !== 'back'), vs = fs.map(f => [f, val(f)]); if (vs.some(([, v]) => !v)) return null; t.next++; const r = { t, id, doomed: false }; for (const f of t.f) if (f.kind === 'back') r[f.name] = []; for (const [f, v] of vs) if (f.kind === 'req' || f.kind === 'opt') { r[f.name] = null; } else r[f.name] = v[1]; t.rows.push(r); for (const [f, v] of vs) if (f.kind === 'req' || f.kind === 'opt') setLink(r, f, v[1]); return [`new ${t.name}(${id}, ${vs.map(([f, v]) => chance(50) ? `${f.name}: ${v[0]}` : null).every(x => x) ? vs.map(([f, v]) => `${f.name}: ${v[0]}`).join(', ') : vs.map(([, v]) => v[0]).join(', ')})`, r]; };
  const op = (depth, noCommit, noFn) => {
    const k = R(100);
    if (k < 26) return newRow(pick(T))?.[0];
    if (k < 44) { const t = pick(T), r = row(t), f = pick(t.f.filter(f => f.kind !== 'back')); if (!r || !f) return null; const v = val(f); if (!v) return null; if (f.kind === 'req' || f.kind === 'opt') setLink(r[1], f, v[1]); else r[1][f.name] = v[1]; return `${r[0]}.${f.name} = ${v[0]}`; }
    if (k < 52) { const t = pick(T), r = row(t), f = pick(t.f.filter(f => ['list', 'pairs', 'goals', 'texts', 'deep'].includes(f.kind))); if (!r || !f) return null; const v = { list: () => row(f.to), pairs: () => pair(f.to), goals: () => goal(f.to), texts: txt, deep: () => list(f.to) }[f.kind](); if (!v) return null; r[1][f.name] = [...r[1][f.name], v[1]]; return `${r[0]}.${f.name}.push(${v[0]})`; }
    if (k < 60) { const r = row(pick(T)); if (!r) return null; r[1].doomed = true; return `delete ${r[0]}`; }
    if (k < 63) { const t = pick(T), m = 2 + R(4), q = R(m); t.rows.forEach(r => { if (r.id % m === q) r.doomed = true; }); return `delete x for x in ${t.name} where x.id % ${m} == ${q}`; }
    if (k < 67) { const t = pick(T), f = pick(t.f.filter(f => f.kind === 'opt')); if (!f) return null; const m = 2 + R(5), n = [...t.rows]; n.forEach(r => { const id = r.id % m + 1; setLink(r, f, f.to.rows.find(x => x.id === id) || null); }); return `for x in ${t.name} { x.${f.name} = ${f.to.name}[x.id % ${m} + 1] }`; }
    if (k < 76) return noCommit ? null : (commit(), 'commit');
    if (k < 84) return declare(pick(['row', 'row', 'orow', 'list', 'pair', 'goal', 'goals']));
    if (k < 87) { const vs = scopes[scopes.length - 1].filter(v => v.mut); if (!vs.length) return null; const v = pick(vs), x = { row, orow, list, pair, goal, goals: t => many(() => goal(t)) }[v.kind](v.t); if (!x) return null; v.val = x[1]; v.weak = false; return `${v.name} = ${x[0]}`; }
    if (k < 91) { const vs = scopes[scopes.length - 1]; if (!vs.length) return null; const v = pick(vs); out.push(`${v.name} ${valVar(v)}`); return `print("${v.name}", ${showVar(v)})`; }
    if (k < 93) return dump();
    if (noFn || depth > 2) return null;
    if (k < 97) return call(depth, noCommit);
    return attempt(depth);
  };
  const ops = (n, depth, noCommit, noFn) => { const r = []; for (let i = 0; i < n; i++) { const x = op(depth, noCommit, noFn); if (x) r.push(x); } return r; };
  const ind = xs => xs.map(x => x.split('\n').map(l => '  ' + l).join('\n')).join('\n');
  const call = (depth, noCommit) => { // a fresh function that is called exactly once
    const name = 'f' + fns.length; fns.push(''); const ps = [], as = []; for (let i = R(4); i > 0; i--) { const kind = pick(['row', 'orow', 'list', 'pair', 'goal', 'goals']), t = pick(T), x = { row, orow, list, pair, goal, goals: t => many(() => goal(t)) }[kind](t); if (!x) continue; ps.push({ name: 'v' + vid++, kind, t, val: x[1], mut: false }); as.push(x[0]); }
    const tn = p => ({ row: p.t.name, orow: p.t.name + '?', list: `[${p.t.name}]`, pair: 'P' + p.t.name, goal: 'G' + p.t.name, goals: `[G${p.t.name}]` })[p.kind];
    scopes.push([...ps]); const before = scopes[scopes.length - 2].map(v => v.weak); const body = ops(2 + R(7), depth + 1, noCommit); scopes.pop();
    if (body.includes('commit') || body.some(b => /^f\d+\(/.test(b) && fns[+/^f(\d+)/.exec(b)[1]].commits)) { fns[+name.slice(1)] = { commits: true }; } else { fns[+name.slice(1)] = {}; scopes[scopes.length - 1].forEach((v, i) => { v.weak = before[i]; }); }
    fns[+name.slice(1)].text = `fn ${name}(${ps.map(p => `${p.name}: ${tn(p)}`).join(', ')}) {\n${ind(body)}\n}\n`; return `${name}(${as.join(', ')})`;
  };
  const attempt = depth => {
    const snap = T.map(t => ({ rows: [...t.rows], next: t.next, vals: t.rows.map(r => ({ ...r })) })), vals = scopes[scopes.length - 1].map(v => ({ v, val: v.val, weak: v.weak })), outer = scopes[scopes.length - 1], sc = [...outer]; scopes[scopes.length - 1] = sc;
    const body = ops(2 + R(6), depth + 1, true), rej = chance(60); scopes[scopes.length - 1] = outer; const nexts = T.map(t => t.next);
    if (rej) { T.forEach((t, i) => { t.rows = snap[i].rows; t.rows.forEach((r, j) => Object.assign(r, snap[i].vals[j])); t.next = nexts[i]; }); for (const x of vals) { x.v.val = x.val; } }
    const weak = vals.map(x => x.weak); vals.forEach((x, i) => { x.v.weak = weak[i] || x.v.weak; }); // either path may have run
    const tag = R(1000); if (rej) out.push('rejected ' + tag); return `attempt {\n${ind(rej ? [...body, 'reject'] : body)}\n} else { print("rejected ${tag}") }`;
  };
  const main = []; for (const t of T) for (let i = 0; i < 2 + R(4); i++) { const x = newRow(t); if (x) main.push(x[0]); }
  main.push(...ops(25 + R(40), 0)); commit(); main.push('commit', dump());
  return { src: src + fns.map(f => f.text).join('') + main.join('\n') + '\n', out: out.join('\n') };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const from = +(process.argv[2] || 1), n = +(process.argv[3] || 500), every = +(process.argv[4] || 0), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vgf-')); let ok = 0, bad = 0, nat = 0, lines = 0; const jobs = [];
  const sh = (c, a) => new Promise(r => { const p = spawn(c, a); let out = '', err = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('close', (code, sig) => r({ out, err, code: sig || code })); });
  const report = (seed, how, p, got) => { if (bad++ < 3) { fs.writeFileSync(`/tmp/fuzz-${seed}.vg`, p.src); const a = p.out.split('\n'), b = got.split('\n'), i = a.findIndex((x, j) => x !== b[j]); console.log(`seed ${seed} [${how}] /tmp/fuzz-${seed}.vg\n  line ${i}: wanted ${a[i]}\n          got    ${b[i] ?? got.slice(0, 1500)}`); } };
  for (let seed = from; seed < from + n; seed++) {
    let p; try { p = make(seed); } catch (e) { console.log('generator', seed, e.stack.split('\n').slice(0, 3).join('\n')); bad++; continue; } lines += p.src.split('\n').length;
    let o = '', r; try { r = compile(p.src, { leaks: true }); if (!r.ok) { report(seed, 'compile', p, r.errors.map(e => formatError(p.src, e)).join('\n')); continue; } const x = instantiate(rt, r.bytes, r.data, { write: t => { o += t; } }); x.main(); const leak = x.fini(); if (o.trimEnd() !== p.out) { report(seed, 'wasm', p, o.trimEnd()); continue; } if (leak) { report(seed, 'leak ' + leak, p, 'leak'); continue; } } catch (e) { report(seed, 'crash', p, o + '\n' + e.stack.split('\n').slice(0, 5).join('\n')); continue; }
    ok++; if (every && seed % every === 0) jobs.push([seed, p]);
  }
  await Promise.all([0, 1].map(async () => { while (jobs.length) { const [seed, p] = jobs.shift(), f = path.join(tmp, 's' + seed), r = compile(p.src, { target: 'c', leaks: true, runtime: rtc }); fs.writeFileSync(f + '.c', r.c); const g = await sh('gcc', ['-O1', '-g', '-DVG_ASAN', '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-fno-sanitize=alignment', '-w', '-fwrapv', '-o', f, f + '.c', '-lm']); if (g.code) { report(seed, 'gcc', p, g.err.slice(0, 800)); continue; } const x = await sh(f, []); if (x.code || x.out.trimEnd() !== p.out) report(seed, 'detectors ' + x.code, p, x.code ? x.err.slice(0, 1500) : x.out.trimEnd()); else nat++; fs.rmSync(f, { force: true }); fs.rmSync(f + '.c'); } }));
  fs.rmSync(tmp, { recursive: true, force: true }); console.log(`${ok} of ${n} random programs (${lines} lines) match the model${every ? `, ${nat} of them also native under memory detectors` : ''}; ${bad} problems`); process.exit(bad ? 1 : 0);
}
