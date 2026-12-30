// A loop over a `back` list visits the rows that were there when it began.   node tests/walks.mjs [first seed] [how many programs] [every n-th also natively]
// Meanwhile, rows are added, deleted, given another parent and put at the end, also in questions that take everything
// back. Each program has a twin that puts the rows into a list first and goes through that. Both have to print the same.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js';
import { gccOptions } from '../src/emit_c.js';
import { instantiate } from '../src/host.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// `needed`: a row can't be without its parent, so it goes along with it. Then the list is `K.up`, otherwise `K.up?`
const HEAD = needed => `table P { n: int, kids: back K.up, more: back K.also }
table K { k: int, up: P${needed ? '' : '?'}, also: P? }
table Log { n: int }
let log = new Log(0)
fn note(x: int) { for l in Log { l.n = (l.n * 31 + x) % 1000003 } }
fn parent(i: int) -> P = first(p for p in P where p.n >= i % 4) ?? first(P)!
fn add(x: int) -> bool { if len(K) < 60 { new K(100 + len(K), parent(x), parent(x / 2)) }; return true }
fn many(x: int) -> bool { if len(K) < 60 { for i in 0..5 { new K(200 + i, parent(x), none) } }; return true }
fn away(x: int, to: int) -> bool { for y in K where y.k % 7 == x % 7 { y.up = parent(to) }; return true }
fn last(x: int) -> bool { for y in K where y.k % 5 == x % 5 { let p = y.up; y.up = parent(x + 1); y.up = p }; return true }
fn also(x: int) -> bool { for y in K where y.k % 3 == x % 3 { y.also = (if x % 2 == 0 { none } else { parent(x) }) }; return true }
fn kill(x: int) -> bool { for y in K where y.k % 6 == x % 6 { delete y }; return true }
fn asks(x: int) -> bool = attempt { kill(x); if x % 3 == 0 { delete parent(x) }; commit; if len(P) > 0 { add(x); last(x) }; reject len(K) } > 3
fn undone(x: int) -> bool { attempt { away(x, x + 1); add(x); if x % 2 == 0 { reject } }; return true }
fn long(p: P, x: int) -> bool { for i in 0..x % 4 { for k in p.kids { if len(K) < 60 { new K(k.k + 1, p) } } }; return true }
`;

export function makeWalks(seed) {
  let x = (seed * 2654435761) >>> 0 || 1;
  const R = n => {
      x ^= x << 13;
      x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      return x % n;
    },
    chance = p => R(100) < p,
    pick = l => l[R(l.length)],
    twins = [[], []];
  let id = 0;
  const say = (a, b = a) => (twins[0].push(a), twins[1].push(b));
  const change = v =>
    pick([
      `add(${v})`,
      `many(${v})`,
      `away(${v}, ${R(9)})`,
      `last(${v})`,
      `also(${v})`,
      `kill(${v})`,
      `asks(${v})`,
      `undone(${v})`,
    ]);
  const ask = v =>
    `${chance(60) ? `${change(v)} and ` : ''}${pick([`${v} % 4 != ${R(4)}`, `${v} != ${R(20)}`, 'true'])}`;
  // what stands behind `in`, and its twin: a list made from it just before
  const walk = () => {
    const f = pick(['kids', 'kids', 'more']),
      from = `parent(${R(5)}).${f}`,
      l = `l${id++}`;
    return { list: `let ${l} = [x for x in ${from}]`, a: from, b: l };
  };
  const needed = chance(40),
    lines = 3 + R(6);
  say(HEAD(needed));
  say(
    `for i in 0..${1 + R(4)} { new P(i) }\nfor i in 0..${R(30)} { new K(i, parent(${pick(['i', 'i / 3', '0'])}), parent(i * 3)) }`,
  );
  for (let i = 0; i < lines; i++) {
    const g = walk(),
      w = chance(75) ? ` where ${ask('k.k')}` : '',
      order = chance(25)
        ? ` order by ${chance(40) ? `(if ${change('k.k')} { k.k % 4 } else { 0 })` : 'k.k % 4'}, -k.k`
        : '',
      value = chance(40) ? `(if ${change('k.k')} { k.k } else { 0 })` : 'k.k',
      both = f => say(`${g.list}\n${f(g.a)}`, `${g.list}\n${f(g.b)}`);
    switch (R(8)) {
      case 0:
        both(s => `print([${value} for k in ${s}${w}${order}])`);
        break;
      case 1:
        both(s => `print(sum(${value} for k in ${s}${w}))`);
        break;
      case 2: {
        const op = pick(['any', 'all']);
        both(s => `print(${op}(${value} ${op === 'any' ? '==' : '!='} 7 for k in ${s}${w}))`);
        break;
      }
      case 3:
        both(s => `print(first(${value} for k in ${s}${w}${order}))`);
        break;
      case 4: {
        // a loop in a loop, over the same list or another one
        const h = chance(50) ? g : walk(),
          only = chance(33) ? ' where j.k % 3 != 0' : '',
          f = (s, t) => `print([k.k * 1000 + j.k for k in ${s}${w} for j in ${t}${only}])`;
        // the inner list is read anew in each round, so its twin has to be as well
        say(`${g.list}\n${f(g.a, h.a)}`, `${g.list}\n${f(g.b, `[x for x in ${h.a}]`)}`);
        break;
      }
      case 5:
      case 6: {
        // a `for` may add and delete. Giving the rows of its own list another parent is refused
        const body = [`note(k.k)`];
        for (let n = 1 + R(3); n--;)
          body.push(
            pick([
              `add(k.k)`,
              `many(k.k)`,
              `kill(k.k)`,
              `if k.k % 4 == ${R(4)} { ${pick(['continue', 'break', 'delete k', 'note(9)'])} }`,
              `note(len(K))`,
              `note(attempt { let n = k.k; kill(n); commit; if len(P) > 0 { add(n) }; reject len(K) })`,
            ]),
          );
        const when = chance(40) ? ` where ${pick(['add(k.k)', 'many(k.k)', 'kill(k.k)'])}` : '';
        both(s => `for k in ${s}${when} { ${body.join('; ')} }\nprint(log.n)`);
        break;
      }
      default:
        say(
          pick(['commit', `kill(${R(9)})\ncommit`, `long(parent(0), ${R(9)})`, `away(${R(9)}, ${R(9)})`]) +
            '\nprint(len(K))',
        );
    }
  }
  say(
    'commit\nprint(len(P), [len(p.kids) for p in P], [k.k for p in P for k in p.kids], [k.k for p in P for k in p.more])',
  );
  return twins.map(t => t.join('\n') + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const from = +(process.argv[2] || 1),
    many = +(process.argv[3] || 1500),
    every = +(process.argv[4] ?? 100),
    RUNTIMES = ['../runtime/rt.wasm', 'rt-check.wasm'].map(
      f => new WebAssembly.Module(fs.readFileSync(path.join(here, f))),
    ),
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-walks-'));
  let bad = 0,
    ran = 0,
    native = 0;
  const fail = (seed, src, msg) => {
    if (bad++ > 7) return;
    const f = path.join(os.tmpdir(), `walks-${seed}.rv`);
    fs.writeFileSync(f, src);
    console.log(`FAIL ${seed} ${f}\n  ${msg.slice(0, 900)}`);
  };
  const run = (m, r) => {
    let out = '';
    const w = instantiate(m, r.bytes, r.data, { write: s => (out += s) });
    try {
      w.main();
      const left = w.fini();
      if (left) out += `leaks ${left} blocks`;
    } catch (e) {
      out += `stops: ${e.message}`;
    }
    return out;
  };
  for (let seed = from; seed < from + many; seed++) {
    const [src, twin] = makeWalks(seed),
      options = {
        leaks: true,
        sweeps: seed & 8 ? 1 : undefined,
        tidy: seed & 16 ? 0 : undefined,
        long: seed & 32 ? 4 : undefined,
      };
    let r, t;
    try {
      [r, t] = [src, twin].map(s => compile(s, options));
    } catch (e) {
      fail(seed, src, `the compiler broke: ${e.message}`);
      continue;
    }
    if (!r.ok || !t.ok) {
      const [s, q] = r.ok ? [twin, t] : [src, r];
      fail(seed, s, `refused\n${formatError(s, q.errors[0])}`);
      continue;
    }
    const want = run(RUNTIMES[0], t),
      got = RUNTIMES.map(m => run(m, r)).find(o => o !== want);
    if (got !== undefined || /leaks|stops/.test(want)) {
      fail(seed, src, `wanted ${JSON.stringify(want)}\n  got    ${JSON.stringify(got)}`);
      continue;
    }
    if (++ran % every || !every) continue;
    const f = path.join(tmp, `p${seed}`);
    fs.writeFileSync(
      f + '.c',
      compile(src, { ...options, target: 'c', runtime: path.join(here, '../runtime/rt.c') }).c,
    );
    for (const checked of [true, false]) {
      const g = spawnSync('gcc', [...gccOptions(checked), '-o', f, f + '.c', '-lm'], { encoding: 'utf8' }),
        x = g.status ? null : spawnSync(f, [], { encoding: 'utf8' });
      if (!x || x.status || x.stderr || x.stdout.replaceAll('\r\n', '\n') !== want) {
        fail(seed, src, `natively: ${x ? x.stderr || JSON.stringify(x.stdout) : g.stderr}`);
        break;
      }
    }
    native++;
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 9 });
  console.log(
    `${many} programs with loops over \`back\` lists that change meanwhile: ${ran} print the same as if the rows had been put into a list first, ${native} of them also natively under memory detectors; ${bad} problems`,
  );
  process.exitCode = bad ? 1 : 0;
}
