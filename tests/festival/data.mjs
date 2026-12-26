// Deterministic dataset builders for 10-act and 2,000-act one-day festivals.

export function seedSmall(engine) {
  engine.reset_all();
  const main = engine.add_stage(1, 'Main Meadow', 1200);
  const pine = engine.add_stage(2, 'Pine Tent', 500);
  const dock = engine.add_stage(3, 'Harbor Dock', 300);

  // Overlapping and back-to-back slots so clashes and crew-break rules show immediately
  const s1 = engine.add_slot(1, main, 600, 690); // 10:00-11:30
  const s2 = engine.add_slot(2, main, 720, 810); // 12:00-13:30
  const s3 = engine.add_slot(3, main, 840, 930); // 14:00-15:30
  const s4 = engine.add_slot(4, main, 960, 1050); // 16:00-17:30

  const s5 = engine.add_slot(5, pine, 630, 720); // 10:30-12:00 (tight before 12:00!)
  const s6 = engine.add_slot(6, pine, 750, 840); // 12:30-14:00
  const s7 = engine.add_slot(7, pine, 870, 960); // 14:30-16:00

  const s8 = engine.add_slot(8, dock, 690, 780); // 11:30-13:00
  const s9 = engine.add_slot(9, dock, 810, 900); // 13:30-15:00
  const s10 = engine.add_slot(10, dock, 930, 1020); // 15:30-17:00

  const sam = engine.add_crew(1, 'Sam', 'FOH Sound', 30);
  const maya = engine.add_crew(2, 'Maya', 'Lighting', 30);
  const leo = engine.add_crew(3, 'Leo', 'Stage Mgr', 30);
  const tessa = engine.add_crew(4, 'Tessa', 'Monitors', 30);

  engine.add_soundcheck(1, s1, sam, 570, 600, 'Main line check');
  engine.add_soundcheck(2, s5, maya, 600, 630, 'Pine rig focus');
  engine.add_soundcheck(3, s8, leo, 660, 690, 'Dock power check');

  const a1 = engine.add_act(1, 'Solar Drift', 'Indie', 950, s1);
  const a2 = engine.add_act(2, 'Copper Birds', 'Folk', 420, s5);
  const a3 = engine.add_act(3, 'Velvet Static', 'Synth', 1100, s2);
  const a4 = engine.add_act(4, 'Night Ferry', 'Jazz', 260, s8);
  const a5 = engine.add_act(5, 'Glass Orchards', 'Shoegaze', 480, s6);
  const a6 = engine.add_act(6, 'Kestrel Brass', 'Brass', 1150, s3);
  const a7 = engine.add_act(7, 'Paper Lanterns', 'Acoustic', 290, s9);
  const a8 = engine.add_act(8, 'Echo Harbor', 'Post-Rock', 520, s7);
  const a9 = engine.add_act(9, 'Neon Pines', 'Electronic', 1050, s4);
  const a10 = engine.add_act(10, 'Midnight Choir', 'Choral', 310, null); // starts unstaged

  engine.assign_crew(a1, sam);
  engine.assign_crew(a1, maya);
  engine.assign_crew(a2, leo);
  engine.assign_crew(a3, sam);
  engine.assign_crew(a3, tessa);
  engine.assign_crew(a4, maya);
  engine.assign_crew(a5, leo);
  engine.assign_crew(a5, tessa);
  engine.assign_crew(a6, sam);
  engine.assign_crew(a7, leo);
  engine.assign_crew(a8, maya);
  engine.assign_crew(a9, sam);
  engine.assign_crew(a9, tessa);
  engine.assign_crew(a10, maya);
}

export function seedLarge(engine, actCount = 2000) {
  engine.reset_all();
  const stageNames = [
    'Main Meadow', 'Pine Tent', 'Harbor Dock', 'Quarry Bowl',
    'Cedar Loft', 'Orchard Stage', 'River Deck', 'Lantern Barn',
  ];
  const genres = ['Indie', 'Folk', 'Synth', 'Jazz', 'Rock', 'Brass', 'Electronic', 'Soul'];
  const roles = ['FOH Sound', 'Lighting', 'Stage Mgr', 'Monitors', 'Rigger'];

  const stages = [];
  for (let s = 1; s <= stageNames.length; s++) {
    stages.push(engine.add_stage(s, stageNames[s - 1], 400 + s * 150));
  }

  const slots = [];
  let slid = 1;
  for (let si = 0; si < stages.length; si++) {
    const offset = (si % 3) * 15;
    for (let k = 0; k < 10; k++) {
      const start = 540 + offset + k * 75;
      slots.push(engine.add_slot(slid++, stages[si], start, start + 60));
    }
  }

  const crew = [];
  for (let c = 1; c <= 120; c++) {
    crew.push(engine.add_crew(c, `Crew #${c}`, roles[c % roles.length], 30));
  }

  let chid = 1;
  for (let i = 0; i < slots.length; i++) {
    const sl = slots[i];
    engine.add_soundcheck(chid++, sl, crew[i % crew.length], sl.start - 20, sl.start, `Check ${sl.label}`);
  }

  for (let a = 1; a <= actCount; a++) {
    const sl = a % 25 === 0 ? null : slots[(a * 7) % slots.length];
    const act = engine.add_act(
      a,
      `Act #${a}`,
      genres[a % genres.length],
      250 + ((a * 53) % 1300),
      sl
    );
    engine.assign_crew(act, crew[a % crew.length]);
    engine.assign_crew(act, crew[(a * 11 + 5) % crew.length]);
  }
}
