// What you try is what you get: random programs that make a change with a `commit` in an `attempt`, and then for real.   node tests/trials.mjs [first seed] [how many programs] [every n-th also natively, under memory detectors and on several threads]
// Each round asks what the whole world would look like after a change, checks that nothing has changed, makes the change, and looks. The real `commit` is the model, and its own model is in tests/random.
// The changes delete, link, add rows (also with the key of one that is hidden), commit several times, call functions that commit, and hold rows in variables of every kind. They run at the top, and in loops over tables, lists and `back` lists. Trials sit in trials.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { instantiate } from '../src/host.js'; import { hire, split } from '../src/crew.js'; import { dice } from './random/common.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), load = f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))), runtimes = [['normal runtime', load('../runtime/rt.wasm')], ['checking runtime', load('rt-check.wasm')]], rtc = path.join(here, '../runtime/rt.c'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-t-'));
const from = +(process.argv[2] || 1), n = +(process.argv[3] || 40), every = +(process.argv[4] || 0);

export function program(seed, copied = false) { // `copied`: loops over `back` lists go through a copy, because the compiler refuses to walk a list whose links the loop changes
  const { R, pick, chance } = dice(seed, 2654435761), T = [], many = 2 + R(4), big = seed % 16 === 0, texts = !big && seed % 3 === 0; let uid = 0; // `texts`: the numbers that rows show have to be the same as well
  // ---- tables. `req` takes the row along, and so do `enum` and `pair`, which can't be without their row. `opt`, `list`, `some`, `pairs` and `ens` only lose something
  for (let i = 0; i < many; i++) T.push({ i, name: `T${i}`, size: [6, 14, 40, 90][R(4)], f: [], backs: [], key2: chance(25), word: chance(25) });
  if (big) T[0].size = 5000 + R(5000);
  for (const t of T) for (let k = 0, m = 1 + R(3); k < m; k++) {
    const kind = t.i && (k === 0 && chance(80) || chance(25)) ? 'req' : pick(['opt', 'opt', 'opt', 'list', 'enum', 'pair', 'some', 'pairs', 'ens']), to = kind === 'req' ? T[R(t.i)] : pick(T); t.f.push({ name: `f${uid++}`, kind, to });
  }
  for (const t of T) for (const f of t.f) if ((f.kind === 'req' || f.kind === 'opt') && chance(70)) { f.back = `b${uid++}`; f.to.backs.push({ name: f.back, of: f, from: t }); }
  const linkKey = t => t.key2 && t.f.find(f => f.kind === 'req' && !f.back), ty = f => ({ req: f.to.name, opt: f.to.name + '?', list: `[${f.to.name}]`, enum: `E${f.to.i}`, pair: `Q${f.to.i}`, some: `P${f.to.i}?`, pairs: `[P${f.to.i}]`, ens: `[E${f.to.i}]` })[f.kind];
  let src = 'fn mix(a: int, b: int) -> int = ((a * 31 + b) % 1000003 + 1000003) % 1000003\nfn word(t: text) -> int { var h = len(t); for i in 0..len(t) { h = mix(h, t[i]) }; return h }\n';
  for (const t of T) src += `enum E${t.i} { Nil${t.i}, At${t.i}(r: ${t.name}, s: text) }\nstruct P${t.i} { r: ${t.name}, n: int, s: text }\nenum Q${t.i} { No${t.i}, Two${t.i}(p: P${t.i}, o: ${t.name}?) }\n`;
  for (const t of T) { t.lk = linkKey(t); src += `table ${t.name} { ${t.word ? 'id: text' : 'id: int'} key, num: int, w: float, more: int = 0, say: text = ""${t.f.map(f => `, ${f.name}: ${ty(f)}${f === t.lk ? ' key' : ''}${{ req: '', opt: '', list: '', some: '', pairs: '', ens: '', enum: ` = Nil${f.to.i}`, pair: ` = No${f.to.i}` }[f.kind]}`).join('')}${t.backs.map(b => `, ${b.name}: back ${b.from.name}.${b.of.name}`).join('')} }\n`; }
  const key = (t, e) => t.word ? `"k{${e}}"` : e, val = (f, r, s = '"s"') => ({ req: r, opt: r, list: `[${r}]`, enum: `At${f.to.i}(${r}, ${s})`, pair: `Two${f.to.i}(P${f.to.i}(${r}, 3, ${s}), ${r})`, some: `P${f.to.i}(${r}, 4, ${s})`, pairs: `[P${f.to.i}(${r}, 5, ${s})]`, ens: `[At${f.to.i}(${r}, ${s}), Nil${f.to.i}]` })[f.kind];

  // ---- looking at everything, in every way there is
  const seen = (f, x) => ({
    req: `h = mix(h, ${x}.num)`, opt: `h = mix(h, ${x}?.num ?? -1)`, list: `h = mix(h, len(${x})); for y in ${x} { h = mix(h, y.num) }`, enum: `match ${x} { At${f.to.i}(r, s) => { h = mix(h, r.num + len(s)) }, _ => { h = mix(h, 7) } }`,
    pair: `match ${x} { Two${f.to.i}(p, o) => { h = mix(h, p.r.num + len(p.s)); h = mix(h, o?.num ?? -3) }, _ => { h = mix(h, 8) } }`, some: `if let p = ${x} { h = mix(h, p.r.num + p.n + len(p.s)) } else { h = mix(h, 9) }`,
    pairs: `h = mix(h, len(${x})); for p in ${x} { h = mix(h, p.r.num + p.n + len(p.s)) }`, ens: `h = mix(h, len(${x})); for e in ${x} { match e { At${f.to.i}(r, s) => { h = mix(h, r.num + len(s)) }, _ => { h = mix(h, 7) } } }` })[f.kind];
  for (const t of T) {
    const N = t.name, m = 2 + R(5);
    src += `fn see${t.i}() -> int {\n  var h = len(${N})\n  h = mix(h, first(${N})?.num ?? -2)\n  for x in ${N} {\n    h = mix(h, x.num + x.more); h = mix(h, len(x.say))\n${texts ? `    h = mix(h, word("{x}${t.f.map(f => ` {x.${f.name}}`).join('')}"))\n` : ''}${t.f.map(f => '    ' + seen(f, `x.${f.name}`) + '\n').join('')}${t.backs.map(b => `    h = mix(h, len(x.${b.name})); for y in x.${b.name} { h = mix(h, y.num) }\n`).join('')}  }\n`;
    src += `  h = mix(h, count(x in ${N}))\n`.replace(`count(x in ${N})`, `count(${N})`) + `  h = mix(h, count(x for x in ${N} where x.num % ${m} == 0)); h = mix(h, if any(x.num % 7 == ${R(7)} for x in ${N}) { 1 } else { 0 }); h = mix(h, if all(x.num % 9 != ${R(9)} for x in ${N}) { 1 } else { 0 })\n`;
    src += `  h = mix(h, min(x.num * ${1 + R(5)} % 17 for x in ${N}) ?? -4); h = mix(h, argmax(x.num * ${1 + R(9)} % 23 for x in ${N})?.num ?? -5); h = mix(h, sum(x.num for x in ${N})); h = mix(h, word("{sum(x.w for x in ${N})} {sum(x.w * 0.3 for x in ${N} where x.num % 3 != 1)} {max(x.w for x in ${N}) ?? 0.5}"))\n`;
    src += `  let xs = [x.num for x in ${N}]; h = mix(h, len(xs)); for v in xs { h = mix(h, v) }\n  for x in ${N} where x.num % 2 == 0 order by x.num % 5 desc { h = mix(h, x.num) }\n`;
    src += `  var s = 0.0; var c = 0\n  par for x in ${N} { s += x.w; c += x.num }\n  h = mix(h, word("{s}")); h = mix(h, c)\n  var s2 = 0.0\n  par for x in ${N} where x.num % 5 != 2 { let t = "{x.num}${texts ? '{x}' : ''}"; s2 += x.w * float(len(t)) }\n  h = mix(h, word("{s2}"))\n`;
    src += t.lk ? `  for q in ${t.lk.to.name} { for i in 0..12 { h = mix(h, ${N}[${key(t, 'i')}, q]?.num ?? -6) } }\n` : `  for i in 0..${Math.min(t.size, 400) + 30} { h = mix(h, ${N}[${key(t, 'i')}]?.num ?? -6) }\n`;
    src += '  return h\n}\n';
  }
  src += `fn look() -> int {\n  var h = 1\n${T.map(t => `  h = mix(h, see${t.i}())\n`).join('')}  return h\n}\n`;
  const fresh = (t, out) => { // a new row, if its key is free. Every link that it needs has to be there
    const x = `n${uid++}`, need = t.f.filter(f => f.kind === 'req'), nm = need.map(() => `n${uid++}`), k = R(t.size + 20), rest = t.f.filter(f => f.kind !== 'req' && chance(50)), rn = rest.map(() => `n${uid++}`);
    let s = `let ${x} = new ${t.name}(${key(t, k)}, ${k}, 0.${1 + R(998)}, say: "n{h}"${need.map((f, i) => `, ${f.name}: ${nm[i]}`).join('')}${rest.map((f, i) => `, ${f.name}: ${val(f, rn[i])}`).join('')}); h = mix(h, ${x}.num); ${out(x)}`;
    const lk = t.lk ? `, ${nm[need.indexOf(t.lk)]}` : ''; s = `if let old = ${t.name}[${key(t, k)}${lk}] { h = mix(h, old.num) } else { ${s} }`;
    [...need, ...rest].forEach((f, i) => { s = `if let ${[...nm, ...rn][i]} = ${chance(60) ? `first(${f.to.name})` : `first(z for z in ${f.to.name} where z.num % ${2 + R(4)} == ${R(2)})`} { ${s} }`; }); return s;
  };

  for (const t of T) src += `fn tally${t.i}(n: int) -> int = len(${t.name}) * 3 + count(x for x in ${t.name} where x.num % 4 == n % 4)\n`;

  // ---- changes. `V`: names of rows that are there, `X`: lists, optional rows, enums and structs that hold rows. After a `commit` a row may be gone, so the rest of the block asks again
  const fns = [], bind = (V, go) => { const W = V.map(v => ({ ...v, n: `r${uid++}` })); let s = go(W); V.forEach((v, i) => { s = `if let ${W[i].n} = ${v.n} { ${s} } else { h = mix(h, ${10 + i}) }`; }); return s; };
  const seeVar = x => x.k === 'list' ? `h = mix(h, len(${x.n})); for y in ${x.n} { h = mix(h, y.num) }` : x.k === 'opt' ? `h = mix(h, ${x.n}?.num ?? -8)` : x.k === 'lists' ? `for ys in ${x.n} { h = mix(h, len(ys)); for y in ys { h = mix(h, y.num) } }` : `for e in ${x.n} { match e { At${x.t.i}(r, s) => { h = mix(h, r.num + len(s)) }, _ => { h = mix(h, 5) } } }`;
  function block(V, X, d, left, c) { // c: { commits, loop } tells the caller whether something in here commits, and whether that is allowed
    if (left <= 0) return V.map(v => `h = mix(h, ${v.n}.num)`).join('; ') || 'h = mix(h, 2)';
    const [s, commits] = step(V, X, d, c); if (commits) c.commits = true; const more = V2 => block(V2, X, d, left - 1, c);
    return s + '\n' + (commits ? bind(V, more) : more(V));
  }
  function step(V, X, d, c) {
    const k = R(d > 2 ? 18 : 32) - 1, v = V.length ? pick(V) : null, t = v?.t, q = pick(T), again = () => step(V, X, d, c), x = X.length ? pick(X) : null;
    if (k < 0) { // rows go, and one of them comes back with its old key
      if (c.loop) return again(); const y = `y${uid++}`, old = `o${uid++}`, need = q.f.filter(f => f.kind === 'req'), nm = need.map(() => `n${uid++}`), lk = q.lk && nm[need.indexOf(q.lk)], at = R(q.size);
      let w = `new ${q.name}(${key(q, at)}, ${at}, 0.25, say: "again"${need.map((f, i) => `, ${f.name}: ${nm[i]}`).join('')}); h = mix(h, ${q.name}[${key(q, at)}${lk ? ', ' + lk : ''}]!.num)`; if (lk) w = `if ${q.name}[${key(q, at)}, ${lk}] == none { ${w} }`; need.forEach((f, i) => { w = `if let ${nm[i]} = first(${f.to.name}) { ${w} }`; });
      return [`delete ${y} for ${y} in ${q.name} where ${y}.num == ${at}${chance(40) ? ` or ${y}.num % 7 == 3` : ''}\ncommit\nif not any(${old}.num == ${at} for ${old} in ${q.name}) { ${w} }`, true]; }
    if (k === 27) { const m = `h${uid++}`; return [`let ${m} = attempt { let ${m}_ = attempt {\n${block(V, X, d + 2, 1 + R(2), {})}\ncommit\nreject mix(h, see${q.i}()) }; reject mix(${m}_, look()) }\nh = mix(h, ${m})`, false]; } // only the inner one commits
    if (k === 28) return v && !c.loop ? [`last${t.i}(${v.n})`, true] : again();
    if (k === 29) { const p = pick(T); return p.size * q.size > 1e6 ? again() : [`for y in ${q.name} { y.more = (y.more + tally${p.i}(y.num)) % 1000 }`, false]; } // every turn on its own, with a function that looks at a table. Two large ones would take minutes
    if (k === 30) return c.loop ? again() : [`commit\nclear ${q.name}\n${chance(50) ? `h = mix(h, len(${q.name}))\n` : ''}commit`, true];
    if (k < 2) return v ? [`delete ${v.n}`, false] : again();
    if (k === 2) return [`delete y for y in ${q.name} where y.num % ${5 + R(12)} == ${R(5)}`, false];
    if (k === 3) return ['h = mix(h, cascade())', false];
    if (k < 7) return c.loop ? again() : ['commit', true];
    if (k === 7) { const all = V.flatMap(a => a.t.f.filter(f => f !== a.t.lk).flatMap(f => V.filter(b => b.t === f.to).map(b => [a, f, b]))); if (!all.length) return again(); const [a, f, b] = pick(all); return [f.kind === 'list' && chance(70) ? `${a.n}.${f.name}.push(${b.n})` : `${a.n}.${f.name} = ${val(f, b.n, '"new"')}`, false]; }
    if (k === 8) { const f = v && pick(v.t.f); return f && f.kind === 'opt' ? [`${v.n}.${f.name} = none`, false] : again(); }
    if (k === 9) return [fresh(q, y => chance(50) ? `delete ${y}` : `h = mix(h, ${y}.num)`), false];
    if (k === 10) { const f = T.flatMap(a => a.f.filter(f => f.kind === 'opt' || f.kind === 'req' && f !== a.lk).map(f => [a, f])); if (!f.length) return again(); const [a, g] = pick(f), z = `z${uid++}`; return [`if let ${z} = first(${g.to.name}) { for y in ${a.name} where y.num % ${3 + R(6)} == ${R(3)} { y.${g.name} = ${z} } }`, false]; }
    if (k === 11) return chance(25) ? [`clear ${q.name}`, false] : [`for y in ${q.name} where y.num % 3 == ${R(3)} { y.more += 1; y.say = y.say + "!" }`, false];
    if (k === 12) return [`h = mix(h, see${q.i}())`, false];
    if (k === 13) { if (!x) return again(); const y = V.find(a => a.t === x.t); return [!y || chance(30) ? seeVar(x) : x.k === 'list' ? `${x.n}.push(${y.n})` : x.k === 'opt' ? `${x.n} = ${y.n}` : x.k === 'lists' ? `${x.n}.push([${y.n}, ${y.n}])` : `${x.n}.push(At${x.t.i}(${y.n}, "v"))`, false]; }
    if (k === 14) { const g = fns.length && pick(fns); if (!g || c.loop && g.commits) return again(); const as = g.V.map(p => V.filter(a => a.t === p.t)), ys = g.X.map(p => X.filter(a => a.t === p.t && a.k === p.k)); if (as.some(a => !a.length) || ys.some((a, i) => !a.length) || g.X.length > 1 && ys[0][0] === ys[1][0]) return again();
      const z = `c${uid++}`; return [`let ${z} = ${g.name}(${[...as.map(a => pick(a).n), ...ys.map((a, i) => (g.X[i].mut ? 'mut ' : '') + a[0].n), 'h'].join(', ')}); h = mix(h, ${z})`, g.commits]; }
    if (k === 15) return [`h = mix(h, len(doomed())); for dd in doomed() { h = mix(h, dd.rows + dd.emptied); h = mix(h, word(dd.name)) }`, false];
    if (k === 16) return [`par for y in ${q.name} { y.more = attempt { delete y; cascade(); reject count(z for z in ${pick(T).name} where not doomed(z)) % 1000 } }`, false, big].slice(0, 2);
    if (k < 20) { const m = `h${uid++}`; return [`let ${m} = attempt {\n${block(V, X, d + 1, 1 + R(3), {})}\n${chance(60) ? 'commit\n' : ''}reject mix(h, ${chance(50) ? `see${q.i}()` : 'look()'}) }\nh = mix(h, ${m})`, false]; }
    if (k === 20) { const z = {}; z.loop = true; return [`attempt {\n${block(V, X, d + 1, 1 + R(2), z)}\nif h % 2 == 0 { reject } } else { h = mix(h, 3) }`, false]; }
    if (k === 21) { const z = `z${uid++}`, i = R(q.size + 5), lk = q.lk; const w = block([...V, { n: z, t: q }], X, d + 1, 1 + R(3), c = { loop: c.loop }); return [`if let ${z} = ${lk ? `first(${q.name})` : `${q.name}[${key(q, i)}]`} {\n${w}\n}`, !!c.commits]; }
    if (k === 22) { // a loop that commits: whoever is here may be gone from its second round on
      if (c.loop) return again(); const z = {}, inner = W => block(W, X, d + 1, 1 + R(2), z); let s, seed0 = uid; const V2 = V.slice(0, 2); s = bind(V2, W => inner(W) + '\ncommit'); return [`for i${seed0} in 0..${1 + R(3)} {\n${s}\n}`, true]; }
    if (k === 23) { const z = `z${uid++}`, w = block([{ n: z, t: q }], X, d + 1, 1 + R(2), { loop: true }); return [`for ${z} in ${q.name} where ${z}.num % ${big ? 1500 : 4 + R(20)} == 1 {\n${w}\n}`, false]; }
    // trials inside loops over a table, a list or a `back` list
    const z = `z${uid++}`, inn = who => `h = mix(h, attempt {\n${block([...V, { n: z, t: who }], X, d + 1, 1 + R(3), {})}\ncommit\nreject mix(h, see${pick(T).i}()) })\nh = mix(h, ${z}.num)`;
    if (k === 24) return [`for ${z} in ${q.name} where ${z}.num % ${big ? 1500 : 3 + R(12)} == 1 {\n${inn(q)}\n}`, false];
    if (k === 25) { const b = v && v.t.backs.length ? pick(v.t.backs) : null; return b ? [`for ${z} in ${copied ? `[y for y in ${v.n}.${b.name}]` : `${v.n}.${b.name}`} where ${z}.num % ${big ? 1500 : 2 + R(3)} == 0 {\n${inn(b.from)}\n}`, false] : again(); }
    const l = X.find(a => a.k === 'list'); return l ? [`for ${z} in ${l.n} {\n${inn(l.t)}\n}`, false] : again();
  }
  for (const t of T) src += `fn last${t.i}(p: ${t.name}) {\n  commit\n  if let r = p { delete r }\n}\n`; // it comes back with a row that is only marked
  const kinds = t => ({ list: `[${t.name}]`, opt: `${t.name}?`, lists: `[[${t.name}]]`, ens: `[E${t.i}]` });
  for (let i = 0; i < 4; i++) {
    const V = Array.from({ length: 1 + R(2) }, (_, j) => ({ n: `p${j}`, t: pick(T) })), X = Array.from({ length: R(3) }, (_, j) => ({ n: `x${j}`, t: pick(T), k: pick(['list', 'opt', 'lists', 'ens']), mut: chance(60) })), c = { loop: chance(30) }, b = block(V, X.filter(x => x.mut), 1, 2 + R(4), c);
    src += `fn g${i}(${[...V.map(v => `${v.n}: ${v.t.name}`), ...X.map(x => `${x.mut ? 'mut ' : ''}${x.n}: ${kinds(x.t)[x.k]}`), 'h0: int'].join(', ')}) -> int {\n  var h = h0\n${b}\n${X.map(seeVar).join('\n')}\n  return h\n}\n`; fns.push({ name: `g${i}`, V, X, commits: !!c.commits });
  }
  // ---- the world
  src += 'fn begin() {\n';
  for (const t of T) {
    const req = t.f.filter(f => f.kind === 'req'); src += `  for i in 0..${t.size} { new ${t.name}(${key(t, 'i')}, i, float(i * ${1 + R(9)} % 101) * 0.1${req.map(f => `, ${f.name}: at${f.to.i}(i * ${1 + R(30)} + ${R(40)})`).join('')}) }\n`;
  }
  for (const t of T) for (const f of t.f) if (f.kind !== 'req') { const m = 2 + R(4), a = 1 + R(30), b = R(50); src += `  for x in ${t.name} where x.num % ${m} < ${1 + R(2)} { ${f.kind === 'list' ? `x.${f.name} = [at${f.to.i}(x.num * ${a} + ${b}), at${f.to.i}(${R(9)}), at${f.to.i}(x.num)]` : `x.${f.name} = ${val(f, `at${f.to.i}(x.num * ${a} + ${b})`, '"b{x.num}"')}`} }\n`; }
  src += '}\n' + T.map(t => `fn at${t.i}(n: int) -> ${t.name} { let k = n % ${t.size}; return first(x for x in ${t.name} where x.num == k)! }\n`.replace(/first\(x for x in \S+ where x.num == k\)!/, t.lk ? '$&' : `${t.name}[${key(t, 'k')}]!`)).join('');
  // ---- rounds
  src += 'begin()\nvar h = 1\n';
  for (let r = 0; r < 3 + R(3); r++) {
    const V = Array.from({ length: 1 + R(2) }, (_, j) => ({ n: `v${r}_${j}`, t: pick(T) })), X = ['list', 'opt', 'lists', 'ens'].filter(() => chance(60)).map((k, j) => ({ n: `x${r}_${j}`, t: V[R(V.length)].t, k }));
    const init = X.map(x => { const some = `y for y in ${x.t.name} where y.num % ${big ? 700 : 3 + R(8)} == ${R(3)}`; return `var ${x.n}: ${kinds(x.t)[x.k]} = ${x.k === 'list' ? `[${some}]` : x.k === 'opt' ? `first(${some})` : x.k === 'lists' ? `[[${some}], [${some}]]` : `[At${x.t.i}(y, "x") for y in ${x.t.name} where y.num % 9 == 2]`}`; }).join('\n');
    const body = block(V, X, 0, 2 + R(5), {}), end = `h = mix(h, look())\n${X.map(seeVar).join('\n')}`, vars = `h = 1\n${X.map(seeVar).join('\n')}\n`;
    let s = `${init}\nh = 1; let a${r} = look(); ${vars}let b${r} = h; h = ${R(1000)}; let i${r} = h\nlet c${r} = attempt {\n${body}\ncommit\n${end}\nreject h }\nif h != i${r} { print("round ${r}: h") }; if look() != a${r} { print("round ${r}: the trial has left something behind") }; ${vars}if h != b${r} { print("round ${r}: a variable has changed") }; h = i${r}\n`;
    s += `if true {\n${body}\n}\ncommit\n${end}\nif h != c${r} { print("round ${r}: tried {c${r}}, and got {h}") }\n`;
    V.forEach((v, i) => { s = `if let ${v.n} = ${v.t.lk || chance(20) ? `first(${v.t.name})` : `${v.t.name}[${key(v.t, R(v.t.size))}]`} {\n${s}} else { print("round ${r}: nobody") }\n`; }); src += s;
    // the same question to many rows at once, in loops of every kind. One of them comes true
    const t = pick(T), m = big ? 900 : 2 + R(4), ask = (x, w) => `attempt {\n${w}\ncommit\nreject mix(h, look()) }`, w = { }, x = `w${r}`, q = block([{ n: x, t }], [], 1, 1 + R(2), w), P = t.backs.length ? pick(t.backs) : null;
    src += `var ans${r}: [int] = []; h = 5; let l${r} = look()\nfor ${x} in ${[t.name, `[y for y in ${t.name}]`][R(2)]} where ${x}.num % ${m} == 1 { ans${r}.push(${ask(x, q)}); if look() != l${r} { print("round ${r}: a trial in a loop has left something behind") } }\n`;
    src += `if let ${x} = first(y for y in ${t.name} where y.num % ${m} == 1) { h = 5\nif true {\n${q}\n}\ncommit\nh = mix(h, look()); if h != ans${r}[0] { print("round ${r}: in a loop, tried {ans${r}[0]}, and got {h}") } }\n`;
    if (P) src += `if let o${r} = first(o for o in ${t.name} where len(o.${P.name}) > 1) { h = 6; let l = look(); var k = 0; for y${r} in o${r}.${P.name} { h = mix(h, attempt { delete y${r}; commit; reject look() }); h = mix(h, y${r}.num); k += 1; ${big ? 'if k == 12 { break }; ' : ''}if look() != l { print("round ${r}: a trial in a back list has left something behind") } }; if k != ${big ? `min(12, len(o${r}.${P.name}))` : `len(o${r}.${P.name})`} { print("round ${r}: the walk ended early") } }\n`;
  }
  return src + 'print("done {look() % 10}")\n';
}
// Random programs seldom meet this one: the lists have gaps when a trial begins that changes nothing itself, and the trial in it commits. Lists that are tidied all the time show it
const GAPS = `table T { n: int, to: T?, from: back T.to }
fn at(k: int) -> T = first(t for t in T where t.n == k)!
fn drop() { commit }
for i in 0..90 { new T(i, none) }
for t in T where t.n % 5 < 2 { t.to = at((t.n * 9 + 44) % 90) }
for t in T where t.n % 3 == 2 { t.to = at(0) }
print(attempt { drop(); reject len(T) })
clear T
let some = [t for t in T where t.n % 6 == 2]
for t in T where t.n % 8 == 1 { t.to = at(0) }
print(attempt { let left = attempt { commit; reject len(T) }; reject left * 100 + len(T) })
for t in some { assert(attempt { t.to = none; reject len(T) } == 90) }
print(len(at(0).from), sum(t.n for t in at(0).from))`;
const opt = seed => ({ leaks: true, sweeps: seed & 1 ? 1 : undefined, tidy: seed & 2 ? 0 : undefined, long: seed & 4 ? 4 : undefined, few: seed % 3 ? 0 : undefined }); // `few`: the marked rows come from the undo log in small tables too
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let ok = 0, bad = 0, nat = 0; const say = (seed, how, src, msg) => { fs.writeFileSync(`/tmp/trials-${seed}.rv`, src); console.log(`seed ${seed} [${how}] /tmp/trials-${seed}.rv\n  ${msg}`); bad++; };
  const wrong = out => out.trim().split('\n').filter(l => !/^(done \d+|round \d+: nobody)$/.test(l)), crew = every ? hire(3) : null; if (crew) { crew.always = true; if (!await crew.up) { console.log('the workers for WebAssembly could not be started'); process.exit(1); } }
  for (let seed = from; seed < from + n && bad < 5; seed++) {
    let src = ''; try {
      src = program(seed); let r = compile(src, opt(seed)); if (!r.ok && r.errors.every(e => /^this loop walks/.test(e.message))) r = compile(src = program(seed, true), opt(seed)); if (!r.ok) { say(seed, 'compile', src, r.errors.slice(0, 3).map(e => formatError(src, e)).join('\n')); continue; }
      let fine = true, first = null; for (const [how, rt] of seed % 16 ? runtimes : runtimes.slice(0, 1)) { // the checking runtime never uses memory twice, and that is too much for the large tables
        let o = ''; const x = instantiate(rt, r.bytes, r.data, { write: t => { o += t; } }); x.main(); const leak = x.fini(), w = wrong(o); if (w.length || leak || !o.includes('done')) { say(seed, how, src, w.slice(0, 4).join('\n  ') || (leak ? `leaks ${leak} blocks` : 'no end')); fine = false; break; } first ??= o;
      }
      if (fine && every && seed % every === 0) {
        { let o = ''; instantiate(runtimes[0][1], r.bytes, r.data, { write: t => { o += t; }, split: (it, world) => split(() => crew, r.trials, it, world, 3) }).main(); if (o !== first) { say(seed, 'workers in WebAssembly', src, o.slice(0, 500)); fine = false; } }
        if (!fine) continue;
        const f = path.join(tmp, 's' + seed);
        for (const [how, options, env] of [['memory detectors', [...gccOptions(true)], {}], ['native', gccOptions(false).map(o => o === '-O3' ? '-O2' : o).concat('-DRELVA_SPLIT_NOW=3'), { OMP_NUM_THREADS: '4', RELVA_THREADS: '4' }]]) {
          fs.writeFileSync(f + '.c', compile(src, { ...opt(seed), leaks: how !== 'native', target: 'c', runtime: rtc }).c); const g = spawnSync('gcc', [...options, '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }); if (g.status) { say(seed, 'gcc', src, g.stderr.slice(0, 900)); fine = false; break; }
          const x = spawnSync(f, [], { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1e9 }); if (x.status || x.stdout !== first) { say(seed, how, src, `exit ${x.status ?? x.signal}\n${x.stdout.slice(0, 500)}\n${x.stderr.slice(0, 1500)}`); fine = false; break; }
        }
        for (const e of ['', '.c', '.exe']) fs.rmSync(f + e, { force: true, maxRetries: 9 }); if (fine) nat++;
      }
      if (fine) ok++;
    } catch (e) { say(seed, 'stopped', src, `${e.message} line ${e.line}\n${(e.stack || '').split('\n').slice(1, 5).join('\n')}`); }
  }
  for (const [how, rt] of runtimes) { let o = ''; try { const r = compile(GAPS, { leaks: true, tidy: 0 }), x = instantiate(rt, r.bytes, r.data, { write: t => { o += t; } }); x.main(); o += x.fini(); } catch (e) { o += e.message; } if (o !== '90\n90\n38 1693\n0') say('gaps', how, GAPS, o); }
  // How the runtime finds the marked rows, against a plain look at each row. The log has some of the blocks in any order, and some of them twice. After the last row there are more
  // ones, which belong to nobody
  for (const [how, rt] of runtimes) {
    const imports = {};
    for (const { module, name } of WebAssembly.Module.imports(rt)) (imports[module] ??= {})[name] = () => 0;
    const x = new WebAssembly.Instance(rt, imports).exports;
    let seed = 7, found = 0, missing = 0, wrong = '';
    const R = k => (seed = seed * 48271 % 2147483647) % k;
    for (let i = 0; i < 4000 && !wrong; i++) {
      const n = 1 + R(200), some = 1 + R(12), hidden = R(6), size = 32, dead = Array.from({ length: n }, () => R(some) ? (R(9) < hidden ? 2 : 0) : 1), ones = dead.flatMap((d, r) => d === 1 ? [r] : []);
      if (!ones.length) continue;
      const blocks = [...new Set(ones.filter(() => R(8)).map(r => r >> 4))].flatMap(b => R(3) ? [b] : [b, b]).sort(() => R(3) - 1), room = n + 40, d = x.rt_alloc(BigInt(room)), log = x.rt_alloc(BigInt(8 + blocks.length * size)), mem = () => new Uint8Array(x.memory.buffer), int = () => new Int32Array(x.memory.buffer);
      mem().fill(1, d, d + room); mem().set(dead, d); int()[log >> 2] = blocks.length; blocks.forEach((b, k) => { mem().fill(1, log + 8 + k * size, log + 8 + (k + 1) * size); int()[(log + 8 + k * size) >> 2] = b; });
      const all = p => [...int().subarray(p >> 2, (p >> 2) + ones.length)], h = x.rt_marked(d, n, ones.length, log, size), full = ones.every(r => blocks.includes(r >> 4)), w = x.rt_holes(d, n, ones.length);
      if (full !== !!h) wrong = h ? 'rows are missing, and nobody says so' : 'nothing is missing, and it gives up'; else if (h && `${all(h).sort((a, b) => a - b)}` !== `${ones}`) wrong = `from the log: ${all(h)}`; else if (`${all(w)}` !== `${ones}`) wrong = `from the table: ${all(w)}`;
      if (dead.some((v, r) => mem()[d + r] !== v) || mem().subarray(d + n, d + room).some(v => v !== 1)) wrong += ' the marks have changed'; if (wrong) wrong = `${n} rows, marked ${ones}, blocks ${blocks}: ${wrong}`;
      full ? found++ : missing++; if (h) x.rt_free(h, BigInt(ones.length * 4)); x.rt_free(w, BigInt(ones.length * 4)); x.rt_free(d, BigInt(room)); x.rt_free(log, BigInt(8 + blocks.length * size));
    }
    if (wrong || found < 500 || missing < 200) { console.log(`marked rows, ${how}: ${wrong || `too few cases: ${found} and ${missing}`}`); bad++; }
  }
  crew?.end?.(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
  console.log(`${ok} of ${n} random programs: what was tried is what came true, and nothing was left behind${every ? `; ${nat} also native, under memory detectors and on several threads` : ''}`); process.exit(bad ? 1 : 0);
}
