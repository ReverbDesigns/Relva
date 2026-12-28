// `relva profile`: does it name the right lines, and does it leave the program alone? It runs on Linux only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/relva.js';
import { work, profileText } from '../src/show_profile.js';
import { walk } from '../src/show_steps.js';

if (process.platform !== 'linux') {
  console.log('`relva profile` works on Linux only so far, so there is nothing to check here');
  process.exit(0);
}
const here = path.dirname(fileURLToPath(import.meta.url)),
  at = (...p) => path.join(here, ...p);
let n = 0;

// the C is the same, but for the lines that say where it comes from. And every function that a program can call has a name
// that people understand
let programs = 0;
for (const f of fs.readdirSync(here).filter(f => /^\d\d-.*\.txt$/.test(f)))
  for (const c of fs.readFileSync(at(f), 'utf8').split(/^=== /m).slice(1)) {
    const [src, ...more] = c.slice(c.indexOf('\n') + 1).split(/^\/\/@ /m),
      files = new Map(more.map(m => [m.slice(0, m.indexOf('\n')).trim(), m.slice(m.indexOf('\n') + 1)])),
      as = { target: 'c', runtime: 'rt.c', load: p => files.get(p) ?? null },
      plain = compile(src, as);
    if (!plain.ok) continue;
    const marked = compile(src, { ...as, lines: true }).c.split('\n');
    assert.equal(marked.filter(l => !/^#line /.test(l) && l !== '  rt_profile();').join('\n'), plain.c, c.split('\n')[0]);
    for (const g of plain.prog.funcs) {
      if (!g.user) assert.ok(work(g.name), g.name);
      walk(g.body, s => {
        if (s.s === 'call' && !plain.prog.funcs.some(f => f.name === s.f)) assert.ok(work(s.f), s.f);
      });
    }
    programs++;
  }
n++;

// which line each line of the C belongs to, also after a block, and in what a thread does for a loop
const c = compile(
  `table T { n: int, best: int = 0 }
fn add(k: int) -> int {
  var s = 0
  for i in 0..k {
    s += i
  }
  return s
}
for i in 0..add(3) { new T(i) }
par for t in T {
  t.best = attempt { t.n = 9; reject sum(x.n for x in T) }
}`,
  { target: 'c', runtime: 'rt.c', lines: true },
).c.split('\n');
const linesOf = head => {
  const from = c.findIndex(l => l.startsWith('static ') && l.includes(head) && l.endsWith('{')),
    lines = c.slice(from - 1, c.indexOf('}', from) + 1);
  return lines.flatMap((l, i) => (i % 2 ? [] : [`${l.match(/^#line (\d+) "\/relva\/0"$/)?.[1]} ${lines[i + 1].trim()}`]));
};
const add = linesOf(' f0_add('),
  loop = add.findIndex(l => l.startsWith('4 for'));
assert.ok(add[0].startsWith('2 static'));
assert.ok(loop > 0 && add.some(l => l.startsWith('5 l')) && add.at(-2).startsWith('7 return') && add.at(-1) === '2 }', add.join('\n'));
assert.equal(add.slice(loop).find(l => l.endsWith(' }')), '4 }');
const kid = linesOf(' kid$');
assert.ok(kid.length > 5 && kid.every(l => /^1[01] /.test(l)), kid.join('\n'));
n++;

for (const [name, what] of [
  ['tb$T$new$u', 'new T'],
  ['tb$T$grow', 'room for more rows of T'],
  ['tb$T$find', 'the keys of T'],
  ['tb$T$$js$move$u', 'the back list T.js'],
  ['tb$T$of$link', 'the back list that T.of is in'],
  ['relva_hide', 'commit'],
  ['undo$T$n$save', 'undo of an attempt'],
  ['rt_list_grow.part.0', 'lists'],
  ['main', null],
])
  assert.equal(work(name), what);
n++;

// programs of known shares, each doing its work in one line
const profile = (name, ...words) => {
  const r = spawnSync(process.execPath, [at('../bin/relva.js'), 'profile', at('profile', name), '--', ...words], { encoding: 'utf8', timeout: 60_000 }),
    share = what => {
      const l = r.stderr.split('\n').find(l => l.includes(what));
      assert.ok(l, `${name}: nothing about ${what} in\n${r.stderr}`);
      return parseInt(l);
    };
  return { ...r, share };
};
const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 12, `${what}: ${got}%, not about ${want}%`);

const parts = profile('parts.rv');
assert.equal(parts.stdout, 'true true true\n');
near(parts.share('parts.rv, line 4 '), 17, 'one part');
near(parts.share('parts.rv, line 9 '), 50, 'three parts');
near(parts.share('far.rv, line 4 '), 33, 'two parts, in another file');
near(parts.share('%  large'), 50, 'the function with three parts');
near(parts.share('%  far'), 33, 'the function in another file');
n++;

// the work of the threads of a `par for` with trials belongs to the lines that they run
const threads = profile('threads.rv');
assert.equal(threads.stdout, '282216480\n'); // it leaves out its own row, or the trials would share the sum and be done at once
assert.ok(threads.share('line 5 ') > 80, threads.stderr);
n++;

// what the system does for a line belongs to that line, and a `commit` says so
const system = profile('system.rv', 'a', 'b c');
assert.equal(system.stdout, 'true 0 ["a", "b c"]\n');
assert.match(system.stderr, /line 8 .*\n +of that .*\d+% commit/);
assert.match(system.stderr, /line 13 .*\n +of that .*\d+% sorting/);
// line 15 copies lists in lists, with several functions between the line and the work. In line 17, the system copies the
// memory, with a function that has no frame of its own
for (const [line, what] of [[4, 'maths'], [15, 'lists'], [17, 'lists']]) {
  const [, all, part] = system.stderr.match(new RegExp(`(\\d+)% +line ${line} .*\\n +of that (\\d+)% ${what}`)) ?? [];
  assert.ok(part / all > 0.7, `line ${line}\n${system.stderr}`);
}
assert.ok(!(parseInt(system.stderr.match(/\d+% +outside its lines/)?.[0]) > 5), system.stderr);
n++;

// a program that stops with an error does so here too, and still says where it was
const stops = profile('stops.rv');
assert.equal(stops.status, 101);
assert.match(stops.stderr, /^stopped at line 5: index 1004 is outside a list of length 2\n/);
assert.ok(stops.share('line 3 ') > 90);
const deep = profile('deep.rv');
assert.equal(deep.status, 101);
assert.match(deep.stderr, /too much recursion/);
assert.ok(deep.share('line 5 ') > 60, deep.stderr);
n += 2;

const none = { total: 0, elsewhere: 0, lines: [], functions: [] };
assert.match(profileText(none, { seconds: 0, lost: 0 }, []), /before anybody could look/);
n++;
console.log(`${n} of ${n} checks of \`relva profile\` pass, and ${programs} programs are the same C as without it`);
