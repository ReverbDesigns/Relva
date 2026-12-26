// `relva layout`: does it say what the compiler really did, and are its reasons true?
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/relva.js';
import { explainLayout, layoutText } from '../src/show_layout.js';

const here = path.dirname(fileURLToPath(import.meta.url)),
  at = (...p) => path.join(here, ...p),
  runtime = at('../runtime/rt.c');
let n = 0,
  tables = 0,
  places = 0;
function shown(src) {
  const r = compile(src, { target: 'c', runtime });
  assert.ok(r.ok, r.errors?.[0]?.message);
  return explainLayout(r.prog, r.files);
}

// One small program for each reason, with the answer worked out by hand
function says(src, want) {
  const t = shown(src)[0];
  assert.deepEqual(Object.fromEntries(t.groups.map(g => [g.fields.join(' '), `${g.bytes}: ${g.why}`])), want);
  n++;
}
const T = 'table T { a: int, b: f32, c: bool, next: T? }\nlet t = new T(1, 2.0, true, none)\n',
  both = 'fn both(x: T) -> bool = x.c and x.a > 0\nprint(both(t))\n',
  no = 'nothing uses it after `new`';
says('table T { a: int }\nfn f(x: T) -> int = x.a\nnew T(1)', { a: `8: ${no}` }); // the program never calls `f`
says(T + 'for x in T {\n  if let y = x.next { print(y.a, y.b) }\n}', {
  'a b': '16: the main program (line 3) needs them for one row at a time',
  c: `1: ${no}`,
  next: '4: only loops over the whole table use it',
});
// a loop over the table is never the reason for `side by side`, however often it runs
says(T + 'if let y = t.next { print(y.a, y.b) }\nfor x in T { x.a += int(x.b) }', {
  'a b': '16: the main program needs them for one row at a time',
  c: `1: ${no}`,
  next: '4: needed for one row at a time, but never together with another field',
});
says(T + 'fn f(x: T) -> int = x.a\nprint(f(t))', {
  a: '8: needed for one row at a time, but never together with another field',
  b: `4: ${no}`,
  c: `1: ${no}`,
  next: `4: ${no}`,
});
says(T + both + 'for i in 0..9 {\n  for x in T { x.a += 1 }\n}', {
  a: '8: sometimes needed together with c, but more often in loops over the whole table',
  b: `4: ${no}`,
  c: '1: sometimes needed together with a, but more often in loops over the whole table',
  next: `4: ${no}`,
});
says(T + both + 'if let y = t.next {\n  for i in 0..9 { for j in 0..9 { y.a += 1 } }\n}', {
  a: '8: sometimes needed together with c, but more often one without the other',
  b: `4: ${no}`,
  c: '1: sometimes needed together with a, but more often one without the other',
  next: '4: needed for one row at a time, but never together with another field',
});
const twelve = [...Array(12)].map((_, i) => `f${i}`); // 96 bytes, and a group ends after 64
says(
  `table W { ${twelve.map(f => f + ': int').join(', ')} }
let w = new W(${twelve.map(() => 1).join(', ')})
print(${twelve.map(f => 'w.' + f).join(' + ')})`,
  {
    [twelve.slice(0, 8).join(' ')]: '64: the main program needs them for one row at a time',
    [twelve.slice(8).join(' ')]: '32: the main program needs them for one row at a time',
  },
);
assert.deepEqual(
  shown(`table Team { name: text, players: back Player.team }
table Player { team: Team }
let a = new Team("a")
new Player(a)
print(len(a.players))
delete a
commit`).map(t => [t.table, t.bytes, t.more]),
  [
    ['Team', 17, [{ what: 'whether it was deleted', bytes: 1 }]],
    [
      'Player',
      9,
      [
        { what: 'its place in the list `Team.players`', bytes: 4 },
        { what: 'whether it was deleted', bytes: 1 },
      ],
    ],
  ],
);
assert.equal(layoutText(shown('print(1)')), 'this program has no tables');
n += 2;

// Every program of the tests and the examples: compare with the C that was made, and look the places up in the source
const programs = [];
for (const f of fs.readdirSync(here).filter(f => /^\d\d-.*\.txt$/.test(f)))
  for (const c of fs.readFileSync(at(f), 'utf8').split(/^=== /m).slice(1)) {
    const [src, ...more] = c.slice(c.indexOf('\n') + 1).split(/^\/\/@ /m),
      files = new Map(more.map(m => [m.slice(0, m.indexOf('\n')).trim(), m.slice(m.indexOf('\n') + 1)]));
    programs.push([`${f}: ${c.split('\n')[0]}`, src, p => files.get(p) ?? null]);
  }
for (const f of fs.readdirSync(at('../examples')).filter(f => f.endsWith('.rv')))
  programs.push([f, fs.readFileSync(at('../examples', f), 'utf8'), () => null]);

for (const [name, src, load] of programs) {
  const r = compile(src, { target: 'c', runtime, load });
  if (!r.ok) continue;
  const all = explainLayout(r.prog, r.files),
    text = layoutText(all),
    sizes = [];
  assert.ok(!/undefined|NaN|null/.test(text), name + '\n' + text);
  // the C names the columns of every group behind its struct
  const structs = new Map(
    [...r.c.matchAll(/^typedef struct \{.*\} (T\$\S+); \/\/ (.*)$/gm)].map(m => [m[2].split(', ').sort().join(), m[1]]),
  );
  r.prog.tables.forEach(({ d, f: columns }, i) => {
    const t = all[i],
      want = d.fields.flatMap(f =>
        f.back ? [f.name] : columns.get(f).map(c => c.name.slice(d.sym.length + 1).replaceAll('$', '.')),
      ),
      column = f => `${d.sym}$${d.fields.some(x => x.back && x.name === f) ? '$' : ''}${f.replaceAll('.', '$')}`;
    assert.deepEqual(t.groups.flatMap(g => g.fields).sort(), want.sort(), name); // every field, and none twice
    assert.equal(
      t.bytes,
      [...t.groups, ...t.more].reduce((s, g) => s + g.bytes, 0),
      name,
    );
    assert.ok(
      t.more.every(m => m.what),
      name,
    );
    for (const g of t.groups) {
      if (g.fields.length > 1) {
        const s = structs.get(g.fields.map(column).sort().join());
        assert.ok(s, `${name}: the C has no struct of ${g.fields} in ${d.sym}`);
        sizes.push(`_Static_assert(sizeof(${s}) == ${g.bytes}, "${s}");`);
      }
      const m = g.why.match(/^(?:`(\w+)`|the main program)(?: \((?:(.+), )?line (\d+)\))? needs (.*) for one row at a time$/);
      if (!m) continue;
      places++; // the line is in that function, and the fields are named from there on
      const lines = (m[2] ? r.files.find(f => f.name === m[2]) : r.files[0]).text.split('\n'),
        rest = lines.slice((m[3] ?? 1) - 1).join('\n'),
        start = m[1] ? lines.findIndex(l => new RegExp(`\\bfn ${m[1]}\\b`).test(l)) : 0;
      assert.ok(start >= 0 && start < (m[3] ?? 1), `${name}: ${g.why}`);
      for (const f of (m[4] === 'them' ? g.fields : m[4].split(/, | and /)).map(f => f.split('.')[0])) {
        const key = d.fields.some(x => x.name === f && x.key); // `Bird[7]` needs the key without naming it
        assert.ok(new RegExp(`\\b${f}\\b${key ? `|\\b${d.name}\\[` : ''}`).test(rest), `${name}: no ${f} there. ${g.why}`);
      }
    }
    tables++;
  });
  if (name === 'koi.rv' && !spawnSync('gcc', ['--version']).error) {
    assert.ok(sizes.length > 1); // gcc says how large they really are
    const input = `${r.c}\n${sizes.join('\n')}\n`,
      x = spawnSync('gcc', ['-std=gnu11', '-w', '-fsyntax-only', '-x', 'c', '-'], { input, encoding: 'utf8' });
    assert.equal(x.status, 0, x.stderr);
    n++;
  }
}

// The command. A `pub fn` counts even if the program itself never calls it, and WebAssembly has smaller addresses
const cli = (...a) => spawnSync(process.execPath, [at('../bin/relva.js'), 'layout', ...a], { encoding: 'utf8' }),
  rota = at('../examples/rota/rota.rv');
assert.match(cli(rota).stdout, /^ {2}shifts {2}bakes +16 bytes +side by side: `problems` \(line \d+\) needs them/m);
assert.match(cli(rota).stdout, /^ {2}name +8 bytes/m);
assert.match(cli(rota, '--js').stdout, /^ {2}name +4 bytes/m);
assert.equal(cli(at('../examples/race.rv')).status, 1);
n += 4;
console.log(
  `${n} of ${n} checks of \`relva layout\` pass, and ${tables} tables are as in the C that was made, with ${places} places in the source that need several fields at once`,
);
