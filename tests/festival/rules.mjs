// The rules of festival.rv once more, in plain JavaScript and written separately. A preview copies everything, and
// then really makes the change.
export class JsFestival {
  constructor() {
    this.reset_all();
  }
  reset_all() {
    this.stagesMap = new Map();
    this.slotsMap = new Map();
    this.actsMap = new Map();
    this.crewMap = new Map();
    this.assignments = []; // { actId, crewId }
    this.checksMap = new Map();
  }
  format_time(mins) {
    const h = Math.trunc(mins / 60);
    const m = mins % 60;
    return `${h < 10 ? '0' + h : h}:${m < 10 ? '0' + m : m}`;
  }
  add_stage(id, name, capacity) {
    if (this.stagesMap.has(id)) throw new Error(`dup stage ${id}`);
    const st = { id, name, capacity };
    this.stagesMap.set(id, st);
    return st;
  }
  add_slot(id, stage, start, end) {
    if (this.slotsMap.has(id)) throw new Error(`dup slot ${id}`);
    const sl = { id, stageId: stage.id, start, end, label: `${this.format_time(start)}-${this.format_time(end)}` };
    this.slotsMap.set(id, sl);
    return sl;
  }
  add_act(id, name, genre, crowd, slot) {
    if (this.actsMap.has(id)) throw new Error(`dup act ${id}`);
    const a = { id, name, genre, crowd, slotId: slot ? slot.id : null };
    this.actsMap.set(id, a);
    return a;
  }
  add_crew(id, name, role, min_break) {
    if (this.crewMap.has(id)) throw new Error(`dup crew ${id}`);
    const c = { id, name, role, min_break };
    this.crewMap.set(id, c);
    return c;
  }
  assign_crew(act, crew) {
    if (!this.assignments.some((x) => x.actId === act.id && x.crewId === crew.id)) {
      this.assignments.push({ actId: act.id, crewId: crew.id });
    }
  }
  unassign_crew(act, crew) {
    this.assignments = this.assignments.filter((x) => !(x.actId === act.id && x.crewId === crew.id));
  }
  add_soundcheck(id, slot, crew, start, end, note) {
    if (this.checksMap.has(id)) throw new Error(`dup check ${id}`);
    const ch = { id, slotId: slot.id, crewId: crew.id, start, end, note };
    this.checksMap.set(id, ch);
    return ch;
  }
  move_act(act, to) {
    this.actsMap.get(act.id).slotId = to ? to.id : null;
  }
  unschedule_stage(stage) {
    for (const a of this.actsMap.values()) {
      if (a.slotId != null && this.slotsMap.get(a.slotId)?.stageId === stage.id) {
        a.slotId = null;
      }
    }
  }
  delete_act(act) {
    this.actsMap.delete(act.id);
    this.assignments = this.assignments.filter((x) => x.actId !== act.id);
  }
  close_stage(stage) {
    const deadSlots = new Set();
    for (const sl of this.slotsMap.values()) {
      if (sl.stageId === stage.id) deadSlots.add(sl.id);
    }
    this.stagesMap.delete(stage.id);
    for (const sid of deadSlots) this.slotsMap.delete(sid);
    for (const [cid, ch] of this.checksMap.entries()) {
      if (deadSlots.has(ch.slotId)) this.checksMap.delete(cid);
    }
    for (const a of this.actsMap.values()) {
      if (a.slotId != null && deadSlots.has(a.slotId)) a.slotId = null;
    }
  }
  clone() {
    const c = new JsFestival();
    for (const [k, v] of this.stagesMap) c.stagesMap.set(k, { ...v });
    for (const [k, v] of this.slotsMap) c.slotsMap.set(k, { ...v });
    for (const [k, v] of this.actsMap) c.actsMap.set(k, { ...v });
    for (const [k, v] of this.crewMap) c.crewMap.set(k, { ...v });
    c.assignments = this.assignments.map((x) => ({ ...x }));
    for (const [k, v] of this.checksMap) c.checksMap.set(k, { ...v });
    return c;
  }
  summary() {
    let stage_clashes = 0;
    for (const st of this.stagesMap.values()) {
      const spans = [];
      for (const a of this.actsMap.values()) {
        if (a.slotId == null) continue;
        const sl = this.slotsMap.get(a.slotId);
        if (sl.stageId === st.id) spans.push({ start: sl.start, end: sl.end, id: a.id });
      }
      spans.sort((x, y) => x.start - y.start || x.end - y.end || x.id - y.id);
      for (let i = 0; i < spans.length; i++) {
        for (let j = i + 1; j < spans.length && spans[j].start < spans[i].end; j++) stage_clashes++;
      }
    }

    let crew_clashes = 0;
    let crew_no_break = 0;
    for (const c of this.crewMap.values()) {
      const spans = [];
      for (const l of this.assignments) {
        if (l.crewId !== c.id) continue;
        const a = this.actsMap.get(l.actId);
        if (a.slotId == null) continue;
        const sl = this.slotsMap.get(a.slotId);
        spans.push({ start: sl.start, end: sl.end, id: a.id * 2 });
      }
      for (const ch of this.checksMap.values()) {
        if (ch.crewId !== c.id) continue;
        spans.push({ start: ch.start, end: ch.end, id: ch.id * 2 + 1 });
      }
      spans.sort((x, y) => x.start - y.start || x.end - y.end || x.id - y.id);
      let max_end = -1;
      for (let i = 0; i < spans.length; i++) {
        for (let j = i + 1; j < spans.length && spans[j].start < spans[i].end; j++) crew_clashes++;
        if (i > 0 && spans[i].start >= max_end && spans[i].start - max_end < c.min_break) {
          crew_no_break++;
        }
        if (spans[i].end > max_end) max_end = spans[i].end;
      }
    }

    let unstaged = 0;
    let over_capacity = 0;
    for (const a of this.actsMap.values()) {
      if (a.slotId == null) unstaged++;
      else {
        const sl = this.slotsMap.get(a.slotId);
        const st = this.stagesMap.get(sl.stageId);
        if (a.crowd > st.capacity) over_capacity++;
      }
    }

    const cost = stage_clashes * 100 + crew_clashes * 100 + crew_no_break * 40 + unstaged * 60 + over_capacity * 25;
    return { cost, stage_clashes, crew_clashes, crew_no_break, unstaged, over_capacity };
  }
  buildPreview(before, after) {
    const reasons = [];
    if (after.stage_clashes > before.stage_clashes) reasons.push(`+${after.stage_clashes - before.stage_clashes} stage clash`);
    if (after.crew_clashes > before.crew_clashes) reasons.push(`+${after.crew_clashes - before.crew_clashes} crew clash`);
    if (after.crew_no_break > before.crew_no_break) reasons.push(`+${after.crew_no_break - before.crew_no_break} crew without break`);
    if (after.unstaged > before.unstaged) reasons.push(`+${after.unstaged - before.unstaged} act without a stage`);
    if (after.over_capacity > before.over_capacity) reasons.push('over stage capacity');
    return {
      cost: after.cost,
      delta_cost: after.cost - before.cost,
      stage_clashes: after.stage_clashes,
      crew_clashes: after.crew_clashes,
      crew_no_break: after.crew_no_break,
      unstaged: after.unstaged,
      over_capacity: after.over_capacity,
      reasons,
    };
  }
  preview_move(act, to) {
    const before = this.summary();
    const copy = this.clone();
    copy.move_act(act, to);
    const after = copy.summary();
    return this.buildPreview(before, after);
  }
  preview_all_moves(act) {
    const before = this.summary();
    const sortedSlots = [...this.slotsMap.values()].sort((a, b) => a.stageId - b.stageId || a.start - b.start || a.id - b.id);
    const out = sortedSlots.map((sl) => {
      const copy = this.clone();
      copy.move_act(act, sl);
      return { slotId: sl.id, preview: this.buildPreview(before, copy.summary()) };
    });
    const copyNone = this.clone();
    copyNone.move_act(act, null);
    out.push({ slotId: null, preview: this.buildPreview(before, copyNone.summary()) });
    return out;
  }
  preview_close_stage(stage) {
    const before = this.summary();
    const hadSlot = [...this.actsMap.values()].filter((a) => a.slotId != null).map((a) => a.id);
    const slotsBefore = this.slotsMap.size;
    const checksBefore = this.checksMap.size;
    const copy = this.clone();
    copy.close_stage(stage);
    const after = copy.summary();
    const delSlots = slotsBefore - copy.slotsMap.size;
    const delChecks = checksBefore - copy.checksMap.size;
    const orphaned = hadSlot
      .map((id) => copy.actsMap.get(id))
      .filter((a) => a && a.slotId == null)
      .sort((a, b) => a.id - b.id);
    const doomed = [{ name: 'Stage', rows: 1, emptied: 0 }];
    if (delSlots > 0) doomed.push({ name: 'Slot', rows: delSlots, emptied: 0 });
    if (orphaned.length > 0) doomed.push({ name: 'Act.slot', rows: 0, emptied: orphaned.length });
    if (delChecks > 0) doomed.push({ name: 'Soundcheck', rows: delChecks, emptied: 0 });
    return {
      stage_name: stage.name,
      deleted_slots: delSlots,
      deleted_checks: delChecks,
      orphaned_acts: orphaned.map((a) => a.name),
      orphaned_ids: orphaned.map((a) => a.id),
      after,
      delta_cost: after.cost - before.cost,
      doomed_report: doomed,
    };
  }
}
