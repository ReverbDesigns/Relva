// A festival planner that was written with nothing but the package and the guide, against the same rules in plain
// JavaScript: random changes, and the same answers after each of them. Every preview has to say what the real change
// then does.
//   node tests/festival.mjs [first seed] [how many]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile, formatError } from '../src/relva.js';
import { emitJs } from '../src/emit_js.js';
import { seedLarge, seedSmall } from './festival/data.mjs';
import { JsFestival } from './festival/rules.mjs';

const STEPS = 1000;
const here = path.dirname(fileURLToPath(import.meta.url));
const read = f => fs.readFileSync(path.join(here, f));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-festival-'));
const first = +(process.argv[2] ?? 1);
const many = +(process.argv[3] ?? 10);
const counts = {
  move: 0, assign: 0, unassign: 0, addAct: 0, delAct: 0,
  addSlot: 0, addCheck: 0, addStage: 0, unschedStage: 0, closeStage: 0,
  previewMove: 0, previewAll: 0, previewClose: 0,
};

async function build(name, options) {
  const src = read('festival/festival.rv').toString();
  const r = compile(src, { js: true, ...options });
  if (!r.ok) throw new Error(r.errors.map(e => formatError(src, e)).join('\n'));
  const x = emitJs(
    { js: r.prog.js, bytes: r.bytes, data: r.data, files: ['festival.rv'], leftOut: r.ck.leftOut, trials: r.trials },
    {
      name: 'festival.rv',
      glue: read('../src/glue.js').toString(),
      crew: read('../src/crew.js').toString(),
      runtime: read('../runtime/rt.wasm'),
      base64: b => Buffer.from(b).toString('base64'),
    },
  );
  if (x.error) throw new Error(x.error);
  const f = path.join(dir, `${name}.mjs`);
  fs.writeFileSync(f, x.text);
  return (await import(pathToFileURL(f).href)).start;
}

function assertEq(step, label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`MISMATCH at step ${step} (${label}):\n  Relva: ${a}\n  JS:    ${b}`);
  }
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

async function changes(start, seed, options) {
  const rng = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

  const rv = await start(options);
  const js = new JsFestival();
  seedSmall(rv);
  seedSmall(js);

  let nextStageId = 100;
  let nextSlotId = 100;
  let nextActId = 100;
  let nextCheckId = 100;
  let reusableStageIds = [];

  for (let step = 1; step <= STEPS; step++) {
    const r = rng();
    const rvStages = rv.stages();
    const rvSlots = rv.slots();
    const rvActs = rv.acts();
    const rvCrew = rv.crew_list();

    if (r < 0.34 && rvActs.length > 0) {
      // move_act
      const act = pick(rvActs);
      const target = rng() < 0.18 || rvSlots.length === 0 ? null : pick(rvSlots);
      rv.move_act(act, target);
      js.move_act({ id: act.id }, target ? { id: target.id } : null);
      counts.move++;
    } else if (r < 0.46 && rvActs.length > 0 && rvCrew.length > 0) {
      // assign_crew
      const act = pick(rvActs);
      const crew = pick(rvCrew);
      rv.assign_crew(act, crew);
      js.assign_crew({ id: act.id }, { id: crew.id });
      counts.assign++;
    } else if (r < 0.56 && rvActs.length > 0 && rvCrew.length > 0) {
      // unassign_crew
      const act = pick(rvActs);
      const crew = pick(rvCrew);
      rv.unassign_crew(act, crew);
      js.unassign_crew({ id: act.id }, { id: crew.id });
      counts.unassign++;
    } else if (r < 0.66 && rvActs.length < 40) {
      // add_act
      const id = nextActId++;
      const target = rng() < 0.25 || rvSlots.length === 0 ? null : pick(rvSlots);
      const crowd = randInt(150, 1400);
      const a = rv.add_act(id, `Band ${id}`, 'Indie', crowd, target);
      js.add_act(id, `Band ${id}`, 'Indie', crowd, target ? { id: target.id } : null);
      if (rvCrew.length > 0) {
        const c = pick(rvCrew);
        rv.assign_crew(a, c);
        js.assign_crew({ id }, { id: c.id });
      }
      counts.addAct++;
    } else if (r < 0.72 && rvActs.length > 5) {
      // delete_act
      const act = pick(rvActs);
      const id = act.id;
      rv.delete_act(act);
      js.delete_act({ id });
      if (!act.gone) throw new Error(`step ${step}: deleted act.gone was false`);
      counts.delAct++;
    } else if (r < 0.80 && rvStages.length > 0 && rvSlots.length < 30) {
      // add_slot
      const st = pick(rvStages);
      const id = nextSlotId++;
      const startMin = 540 + randInt(0, 16) * 30;
      const dur = pick([45, 60, 90]);
      rv.add_slot(id, st, startMin, startMin + dur);
      js.add_slot(id, { id: st.id }, startMin, startMin + dur);
      counts.addSlot++;
    } else if (r < 0.87 && rvSlots.length > 0 && rvCrew.length > 0 && rv.soundchecks().length < 25) {
      // add_soundcheck
      const sl = pick(rvSlots);
      const crew = pick(rvCrew);
      const id = nextCheckId++;
      const startMin = sl.start - pick([15, 20, 30]);
      rv.add_soundcheck(id, sl, crew, startMin, sl.start, `SC ${id}`);
      js.add_soundcheck(id, { id: sl.id }, { id: crew.id }, startMin, sl.start, `SC ${id}`);
      counts.addCheck++;
    } else if (r < 0.92 && rvStages.length < 6) {
      // add_stage (sometimes reusing a deleted stage ID to test key reuse!)
      const id = reusableStageIds.length > 0 && rng() < 0.5 ? reusableStageIds.pop() : nextStageId++;
      const cap = randInt(250, 1300);
      const st = rv.add_stage(id, `Stage ${id}`, cap);
      js.add_stage(id, `Stage ${id}`, cap);
      // give the new stage 2 slots
      for (let k = 0; k < 2; k++) {
        const sid = nextSlotId++;
        const s0 = 600 + randInt(0, 10) * 45;
        rv.add_slot(sid, st, s0, s0 + 60);
        js.add_slot(sid, { id }, s0, s0 + 60);
      }
      counts.addStage++;
    } else if (r < 0.95 && rvStages.length > 0) {
      // unschedule_stage
      const st = pick(rvStages);
      rv.unschedule_stage(st);
      js.unschedule_stage({ id: st.id });
      counts.unschedStage++;
    } else if (rvStages.length > 2) {
      // Preview close stage -> assert preview == JS AND no mutation -> close for real -> assert real == preview == JS
      const st = pick(rvStages);
      const stId = st.id;
      const stSlots = st.slots;
      const sumBefore = rv.summary();

      const rvPreview = rv.preview_close_stage(st);
      const jsPreview = js.preview_close_stage(js.stagesMap.get(stId));
      counts.previewClose++;

      assertEq(step, 'preview_close_stage vs JS', rvPreview, jsPreview);
      assertEq(step, 'summary unchanged after preview_close_stage', rv.summary(), sumBefore);
      if (st.gone) throw new Error(`step ${step}: st.gone became true during preview_close_stage!`);

      rv.close_stage(st);
      js.close_stage({ id: stId });
      counts.closeStage++;

      if (!st.gone) throw new Error(`step ${step}: closed stage.gone was false`);
      for (const sl of stSlots) {
        if (!sl.gone) throw new Error(`step ${step}: cascaded slot.gone was false`);
      }
      const sumAfter = rv.summary();
      assertEq(step, 'real close_stage vs preview_close_stage.after', sumAfter, rvPreview.after);
      assertEq(step, 'real close_stage vs JS', sumAfter, js.summary());
      reusableStageIds.push(stId);
    }

    // Compare summary + counts after EVERY single change
    const rvSum = rv.summary();
    const jsSum = js.summary();
    assertEq(step, 'summary', rvSum, jsSum);
    assertEq(step, 'table lengths',
      [rv.stages().length, rv.slots().length, rv.acts().length, rv.crew_list().length, rv.soundchecks().length],
      [js.stagesMap.size, js.slotsMap.size, js.actsMap.size, js.crewMap.size, js.checksMap.size]
    );

    // Check preview_move after every change (and ensure no state leaks)
    const curActs = rv.acts();
    const curSlots = rv.slots();
    if (curActs.length > 0) {
      const a = pick(curActs);
      const sl = rng() < 0.2 || curSlots.length === 0 ? null : pick(curSlots);
      const rvPM = rv.preview_move(a, sl);
      const jsPM = js.preview_move({ id: a.id }, sl ? { id: sl.id } : null);
      counts.previewMove++;
      assertEq(step, 'preview_move', rvPM, jsPM);
      assertEq(step, 'summary after preview_move', rv.summary(), rvSum);

      // Every 25th step, also compare preview_all_moves (par for inside attempt) + preview_close_stage
      if (step % 25 === 0) {
        const rvAll = rv.preview_all_moves(a).map((o) => ({ slotId: o.slot ? o.slot.id : null, preview: o.preview }));
        const jsAll = js.preview_all_moves({ id: a.id });
        counts.previewAll++;
        assertEq(step, 'preview_all_moves', rvAll, jsAll);
        assertEq(step, 'summary after preview_all_moves', rv.summary(), rvSum);

        const curStages = rv.stages();
        if (curStages.length > 0) {
          const st = pick(curStages);
          const rvPC = rv.preview_close_stage(st);
          const jsPC = js.preview_close_stage(js.stagesMap.get(st.id));
          counts.previewClose++;
          assertEq(step, 'periodic preview_close_stage', rvPC, jsPC);
          assertEq(step, 'summary after periodic preview_close_stage', rv.summary(), rvSum);
        }
      }
    }
  }
}

// One slot with 120 acts, which is a long `back` list. Then its stage closes
async function crowded(start, seed, options) {
  const rv = await start(options);
  seedLarge(rv, 2000);

  // Force one slot to hold >100 acts (crossing long back-list threshold)
  const slots = rv.slots();
  const acts = rv.acts();
  const hotSlot = slots[0];
  for (let i = 0; i < 120; i++) rv.move_act(acts[i], hotSlot);

  // Run 50 random moves + previews + 2 stage closures, verifying preview == real and rollback == before
  const rng = makeRng(seed);
  const pick = (a) => a[Math.floor(rng() * a.length)];

  for (let step = 1; step <= 50; step++) {
    const curActs = rv.acts();
    const curSlots = rv.slots();
    const curStages = rv.stages();
    const a = pick(curActs);
    const to = rng() < 0.2 ? null : pick(curSlots);

    const before = rv.summary();
    const pm = rv.preview_move(a, to);
    if (JSON.stringify(rv.summary()) !== JSON.stringify(before)) {
      throw new Error(`step ${step}: preview_move mutated state!`);
    }
    rv.move_act(a, to);
    const after = rv.summary();
    if (after.cost !== pm.cost || after.stage_clashes !== pm.stage_clashes || after.crew_clashes !== pm.crew_clashes || after.crew_no_break !== pm.crew_no_break || after.unstaged !== pm.unstaged || after.over_capacity !== pm.over_capacity) {
      throw new Error(`step ${step}: move_act real ${JSON.stringify(after)} != preview ${JSON.stringify(pm)}`);
    }

    if (step === 20 || step === 40) {
      const st = curStages[0]; // closes the stage holding hotSlot (>100 acts!) on step 20!
      const b2 = rv.summary();
      const pc = rv.preview_close_stage(st);
      if (JSON.stringify(rv.summary()) !== JSON.stringify(b2)) {
        throw new Error(`step ${step}: preview_close_stage mutated state!`);
      }
      rv.close_stage(st);
      const real = rv.summary();
      if (JSON.stringify(real) !== JSON.stringify(pc.after)) {
        throw new Error(`step ${step}: close_stage real ${JSON.stringify(real)} != preview ${JSON.stringify(pc.after)}`);
      }
      if (!st.gone) throw new Error(`step ${step}: st.gone should be true`);
    }
  }
}

// The second one makes what is rare in small tables common: long lists, gaps that are closed at once, and the undo log
// in place of a look at every row
const builds = { usual: {}, rare: { long: 4, tidy: 0, sweeps: 1, few: 0 } };
let bad = 0;
for (const [name, options] of Object.entries(builds)) {
  const start = await build(name, options);
  for (let seed = first; seed < first + many && bad < 3; seed++)
    for (const workers of [1, 4])
      for (const run of seed === first ? [changes, crowded] : [changes])
        try {
          await run(start, seed, workers > 1 ? { workers } : {});
        } catch (e) {
          bad++;
          console.log(`seed ${seed}, ${name}, ${workers} at once: ${e.stack}`);
        }
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 });
const { previewMove, previewAll, previewClose, ...real } = counts;
const all = Object.values(real).reduce((a, b) => a + b);
console.log(
  `${bad} problems in a festival with ${all} random changes, ${real.closeStage} of them a closed stage, and ${previewMove + previewAll + previewClose} previews`,
);
process.exit(bad ? 1 : 0);
