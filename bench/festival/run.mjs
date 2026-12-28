// Times what-if questions about a festival with many acts, and checks every answer: node bench/festival/run.mjs
// It asks the festival planner of tests/festival as it is, and two copies of it that are changed by hand below, to see what
// a change would save. The rules in plain JavaScript have to give the same answers. See README.md
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedLarge } from '../../tests/festival/data.mjs';
import { JsFestival } from '../../tests/festival/rules.mjs';

const at = p => fileURLToPath(new URL(p, import.meta.url)),
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-festival-'));
const change = (text, ...pairs) =>
  pairs.reduce((s, [from, to]) => {
    if (s.split(from).length !== 2)
      throw new Error(`festival.rv or ask.rv has changed, and this isn't in it once: ${from}`);
    return s.replace(from, () => to);
  }, text);
const planner = fs.readFileSync(at('../../tests/festival/festival.rv'), 'utf8'),
  ask = fs.readFileSync(at('ask.rv'), 'utf8').replaceAll('../../tests/festival/festival.rv', 'festival.rv');

const VERSIONS = {
  'as it is': [planner, ask],
  // `order by a, b, c` sorts once for each key. Here the three are one number. It needs ids below 16 million
  'one sort key': [
    change(
      planner,
      ['order by sl.start, sl.end, a.id]', 'order by (sl.start * 4096 + sl.end) * 16777216 + a.id]'],
      ['order by s.start, s.end, s.id]', 'order by (s.start * 4096 + s.end) * 16777216 + s.id]'],
    ),
    ask,
  ],
  // each stage and each of the crew keeps its own result, and a question works out again only those that it touches
  'only what changed': [
    change(
      planner,
      ['  slots: back Slot.stage\n}', '  slots: back Slot.stage\n  sc: int = 0\n  hit: bool = false\n}'],
      [
        '  checks: back Soundcheck.crew\n}',
        '  checks: back Soundcheck.crew\n  cc: int = 0\n  nb: int = 0\n  hit: bool = false\n}',
      ],
      [
        `pub fn summary() -> Summary {
  var sc = 0
  for st in Stage { sc += stage_clash_count(st) }
  var cc = 0
  var nb = 0
  for c in Crew {
    let ci = crew_issues(c)
    cc += ci.clashes
    nb += ci.no_break
  }
`,
        `pub fn keep() {
  for st in Stage { st.sc = stage_clash_count(st) }
  for c in Crew { let ci = crew_issues(c); c.cc = ci.clashes; c.nb = ci.no_break }
}
fn touch(a: Act) {
  if let sl = a.slot { sl.stage.hit = true }
  for l in a.crew_links { l.crew.hit = true }
}
fn redo() {
  for st in Stage where st.hit { st.sc = stage_clash_count(st); st.hit = false }
  for c in Crew where c.hit { let ci = crew_issues(c); c.cc = ci.clashes; c.nb = ci.no_break; c.hit = false }
}
pub fn summary() -> Summary {
  let sc = sum(st.sc for st in Stage)
  let cc = sum(c.cc for c in Crew)
  let nb = sum(c.nb for c in Crew)
`,
      ],
      [
        '  move_act(a, to)\n  reject summary()',
        '  touch(a)\n  move_act(a, to)\n  touch(a)\n  redo()\n  reject summary()',
      ],
      [
        '  close_stage(st)\n  let after',
        '  for sl in st.slots { for a in sl.acts { touch(a) }; for ch in sl.checks { ch.crew.hit = true } }\n  close_stage(st)\n  redo()\n  let after',
      ],
    ),
    change(ask, ['use add_stage,', 'use keep, add_stage,'], ['let stages = [', 'keep()\nlet stages = [']),
  ],
};

// question, acts, stages, rounds
const ASKED = [
  ['only-close', 2000, 8, 20000],
  ['summary', 2000, 8, 500],
  ['move', 2000, 8, 300],
  ['close', 2000, 8, 300],
  ['all-moves', 2000, 8, 20],
  ['move', 16000, 64, 30],
  ['close', 16000, 64, 30],
  ['close', 16000, 8, 10],
];

const js = new JsFestival();
seedLarge(js, 2000);
const stages = [...js.stagesMap.values()],
  acts = [...js.actsMap.values()],
  slots = [...js.slotsMap.values()],
  closed = stages.map(st => js.preview_close_stage(st)),
  add = (n, f) => Array.from({ length: n }, (_, i) => f(i)).reduce((a, b) => a + b, 0);
const RULES = {
  summary: n => js.summary().cost * n,
  move: n => add(n, i => js.preview_move(acts[(i * 31) % acts.length], slots[(i * 17) % slots.length]).cost),
  close: n => add(n, i => closed[i % 8].after.cost + closed[i % 8].orphaned_ids.length + closed[i % 8].deleted_checks),
  'all-moves': n =>
    add(n, i => js.preview_all_moves(acts[(i * 31) % acts.length]).reduce((s, o) => s + o.preview.cost, 0)),
};

const run = (file, words) => {
  const r = spawnSync(process.execPath, [at('../../bin/relva.js'), 'run', file, '--', ...words.map(String)], {
    encoding: 'utf8',
  });
  if (r.status) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim().split(' ').map(Number);
};
try {
  const files = Object.entries(VERSIONS).map(([name, [f, a]], i) => {
    const d = path.join(dir, String(i));
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'festival.rv'), f);
    fs.writeFileSync(path.join(d, 'ask.rv'), a);
    return [name, path.join(d, 'ask.rv')];
  });
  console.log(
    `microseconds for one question, the middle one of 5 runs\n\n${'question'.padEnd(12)}${'acts'.padStart(7)}${'stages'.padStart(8)}${files.map(([n]) => n.padStart(20)).join('')}`,
  );
  for (const [what, n, st, rounds] of ASKED) {
    let line = `${what.padEnd(12)}${String(n).padStart(7)}${String(st).padStart(8)}`,
      answer = n === 2000 ? RULES[what]?.(rounds) : undefined;
    for (const [name, file] of what === 'only-close' || what === 'summary' ? files.slice(0, 1) : files) {
      const all = Array.from({ length: 5 }, () => run(file, [what, n, st, rounds]));
      for (const [, got] of all)
        if (got !== (answer ??= got)) throw new Error(`${what}, ${n} acts, ${name}: ${got}, not ${answer}`);
      line += all
        .map(r => r[0])
        .sort((a, b) => a - b)[2]
        .toFixed(1)
        .padStart(20);
    }
    console.log(line);
  }
  console.log('\nAll versions give the same answers, and with 2,000 acts so do the rules in plain JavaScript');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
