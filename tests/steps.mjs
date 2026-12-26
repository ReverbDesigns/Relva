// `relva steps`: is every step there, once and in order, and does it say the same as the C that is made of it?
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/relva.js';
import { stepsText, walk } from '../src/show_steps.js';

const here = path.dirname(fileURLToPath(import.meta.url)),
  at = (...p) => path.join(here, ...p),
  runtime = at('../runtime/rt.c');
let n = 0,
  functions = 0,
  steps = 0,
  compared = 0;
const shown = (src, ...wanted) => {
  const r = compile(src, { target: 'c', runtime });
  assert.ok(r.ok, r.errors?.[0]?.message);
  return stepsText(r.prog, r.files, r.ck.ty, wanted);
};

// two variables with one name, a text with a bracket in it, and every kind of line. Compared with the C by hand
assert.equal(
  shown(
    `fn half(x: int) -> int {
  if x > 9 { return x / 2 }
  for x in 0..3 { print(-1.0, "a (b", x) }
  return x
}
print(half(7))`,
    'half',
  ).text,
  `f0_half(x.0: i64) -> i64   # line 1: fn half(x: int) -> int {
  # line 2: if x > 9 { return x / 2 }
  v1: i32 = x.0 > 9
  v2: i32 = v1
  if v2
    v3: i64 = x.0 >> 1
    v4: i64 = v3
    return v4
  # line 3: for x in 0..3 { print(-1.0, "a (b", x) }
  for x.5: i64 in 0..3
    rt_put_float(-1.0)
    rt_put_text(" a (b ")
    rt_put_int(x.5)
    rt_put_char(10)
  # line 4: return x
  v6: i64 = x.0
  return v6`,
);
// a variable that looks like a number, a loop to repeat and to leave, and no row
assert.equal(
  shown(
    `table T { next: T? }
fn down(v1: int) -> T? {
  var n = v1
  while n > 0 { if n == 5 { break }; n -= 1 }
  return none
}
print(down(3) == none)`,
    'down',
  ).text,
  `f0_down(v1.0: i64) -> row   # line 2: fn down(v1: int) -> T? {
  # line 3: var n = v1
  n: i64 = v1.0
  # line 4: while n > 0 { if n == 5 { break }; n -= 1 }
  block 1
    loop 2
      v2: i32 = n > 0
      v3: i32 = v2
      if not v3
        leave 1
      v4: i32 = n == 5
      v5: i32 = v4
      if v5
        leave 1
      v6: i64 = n - 1
      v7: i64 = v6
      n = v7
      repeat 2
  # line 5: return none
  return none`,
);
assert.deepEqual(shown('print(1)', 'nobody').missing, ['nobody']);
assert.match(shown('table T { a: int }\nnew T(1)').text, /The compiler also made .*tb\$T\$new.*\. Name one to see it\.$/);
n += 4;

// every function of every test program, also those that the compiler adds
const programs = [];
for (const f of fs.readdirSync(here).filter(f => /^\d\d-.*\.txt$/.test(f)))
  for (const c of fs.readFileSync(at(f), 'utf8').split(/^=== /m).slice(1)) {
    const [src, ...more] = c.slice(c.indexOf('\n') + 1).split(/^\/\/@ /m),
      files = new Map(more.map(m => [m.slice(0, m.indexOf('\n')).trim(), m.slice(m.indexOf('\n') + 1)]));
    programs.push([`${f}: ${c.split('\n')[0]}`, src, p => files.get(p) ?? null]);
  }
const word = s => s.replace(/"(\\.|[^"\\])*"/g, '""'), // what stands in a text is no step
  calls = (s, known) => [...s.matchAll(/([\w$.]+)\(/g)].map(m => m[1]).filter(x => known.has(x));
for (const [name, src, load] of programs) {
  for (const checked of [false, true]) {
    const r = compile(src, { target: 'c', runtime, load, checked });
    if (!r.ok) continue;
    const { prog } = r,
      known = new Set(['rt_trap', ...prog.funcs.map(f => f.name)]); // and those of the runtime that the program calls
    for (const f of prog.funcs) walk(f.body, s => s.s === 'call' && known.add(s.f));
    const parts = prog.funcs.map(f => stepsText(prog, r.files, r.ck.ty, [f.name]).text);
    prog.funcs.forEach((f, i) => {
      const text = parts[i],
        lines = text.split('\n').filter(l => !/^ *#/.test(l)),
        used = new Set();
      assert.ok(!/undefined|\[object|NaN/.test(word(text).replace(/^ *#.*$|   # .*$/gm, '')), `${name}\n${text}`);
      walk(f.body, s => (s.s === 'br' || s.s === 'brif') && used.add(s.lb));
      let want = 1; // one line for the head and one for each step, but none for a block that no step leaves
      walk(f.body, s => {
        steps++;
        want += ['blk', 'loop'].includes(s.s) && !used.has(s.lb) && !s.turn ? 0 : s.s === 'if' && s.b.length ? 2 : 1;
      });
      assert.equal(lines.length, want, `${name}: ${f.name}`);
      functions++;
      // the C calls the same functions in the same order. A loop with workers of its own is written elsewhere
      const head = r.c.lastIndexOf(`\nstatic ${r.c.match(new RegExp(`^static (.*[ *])${f.name.replaceAll('$', '\\$')}\\(`, 'm'))?.[1]}${f.name}(`);
      if (prog.splits || head < 0) return;
      compared++;
      const body = r.c.slice(r.c.indexOf('\n', head + 1), r.c.indexOf('\n}\n', head));
      assert.deepEqual(calls(lines.slice(1).map(word).join('\n').replaceAll('stop unless ', 'rt_trap('), known), calls(word(body), known), `${name}: ${f.name}`);
    });
  }
}

const cli = (...a) => spawnSync(process.execPath, [at('../bin/relva.js'), 'steps', ...a], { encoding: 'utf8' }),
  drones = at('../examples/drones/drones.rv');
assert.match(cli(drones, 'tick').stdout, /^f\d+_tick\(width: f64, height: f64\).*# line \d+: pub fn tick/);
assert.equal(cli(drones, 'nobody').status, 1);
n += 2;
console.log(`${n} of ${n} checks of \`relva steps\` pass, and ${functions} functions with ${steps} steps are shown whole. ${compared} of them call the same as their C`);
