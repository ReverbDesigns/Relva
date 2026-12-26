// Relva: how the tables of a program lie in memory, and why. This is what `relva layout` prints. layout.js decides, and
// keeps what it went by: `uses` says which fields of one row some code needs, how often, and whether it goes through
// the table row after row (`seq`). It is a file of its own, so that the playground doesn't have to carry it.
import { fileAt, lineCol } from './syntax.js';

const bytes = n => `${n} byte${n === 1 ? '' : 's'}`;
const listed = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// For every table: how many bytes a row takes, and its groups of fields. Those of one group lie side by side.
export function explainLayout(prog, files) {
  return prog.tables.map(T => {
    const { uses } = prog.plan.get(T.d),
      leaf = new Map(), // column -> what layout.js calls it, and what the reader calls it
      extra = new Map();
    for (const f of T.d.fields) {
      const e = T.f.get(f);
      if (f.back) leaf.set(e.list, { key: f.id + ':list', name: f.name });
      else e.forEach((c, i) => leaf.set(c, { key: f.id + ':' + i, name: c.name.split('$').slice(1).join('.') }));
      if (f.chain) extra.set(T.pos.get(f), `its place in the list \`${f.chain.owner.name}.${f.chain.name}\``);
    }
    if (T.dead) extra.set(T.dead, 'whether it was deleted');
    const names = new Map([...leaf.values()].map(l => [l.key, l.name])),
      groups = [],
      more = [];
    for (const S of T.stores) {
      const mine = S.cols.map(c => leaf.get(c)).filter(Boolean);
      if (mine.length) {
        const keys = mine.map(l => l.key),
          why = keys.length > 1 ? together(keys, uses, names, files) : alone(keys[0], uses, names);
        groups.push({ fields: mine.map(l => l.name), bytes: S.size, why });
      } else for (const c of S.cols) more.push({ what: extra.get(c), bytes: S.size });
    }
    return { table: T.d.label, bytes: T.stores.reduce((n, S) => n + S.size, 0), groups, more };
  });
}

// The code that needs most of these fields at once, for one row
function together(keys, uses, names, files) {
  let best = null;
  for (const u of uses) {
    const has = keys.filter(k => u.leaves.has(k)),
      worth = u.w * ((has.length * (has.length - 1)) / 2);
    if (!u.seq && worth > (best?.worth ?? 0)) best = { u, has, worth };
  }
  if (!best) return 'they belong to a larger group, which was cut after 64 bytes';
  const { u, has } = best,
    what = has.length === keys.length ? 'them' : listed(has.map(k => names.get(k)));
  return `${place(u, files)} needs ${what} for one row at a time`;
}

function place({ inst, pos }, files) {
  if (inst.decl.top && pos === inst.decl.pos) return 'the main program'; // outside of its loops
  const i = fileAt(files, pos),
    line = lineCol(files[i].text, pos - files[i].base).line,
    who = inst.decl.top ? 'the main program' : `\`${inst.name}\``;
  return `${who} (${i ? `${files[i].name}, ` : ''}line ${line})`;
}

// Why a field is by itself. The sums are those that layout.js decides by
function alone(key, uses, names) {
  const mine = uses.filter(u => u.leaves.has(key));
  if (!mine.length) return 'nothing uses it after `new`';
  if (mine.every(u => u.seq)) return 'only loops over the whole table use it';
  let best = null;
  for (const other of names.keys()) {
    if (other === key) continue;
    let both = 0,
      apart = 0,
      loops = 0;
    for (const u of uses) {
      const n = u.leaves.has(key) + u.leaves.has(other);
      if (u.seq) loops += [0, 1, 0.5][n] * u.w;
      else if (n === 2) both += 10 * u.w;
      else if (n) apart += u.w;
    }
    const sum = both - apart - loops;
    if (both && (!best || sum > best.sum)) best = { other, sum, apart, loops };
  }
  if (!best) return 'needed for one row at a time, but never together with another field';
  const with_ = `sometimes needed together with ${names.get(best.other)}, but `;
  if (best.sum > 0) return with_ + 'not with the others there';
  return (
    with_ + (best.loops >= best.apart ? 'more often in loops over the whole table' : 'more often one without the other')
  );
}

export function layoutText(tables) {
  if (!tables.length) return 'this program has no tables';
  const width = Math.max(8, ...tables.flatMap(t => t.groups.map(g => g.fields.join('  ').length)).filter(n => n <= 40)),
    size = Math.max(...tables.flatMap(t => [...t.groups, ...t.more].map(g => bytes(g.bytes).length)), 0),
    line = (a, b, c) => `  ${a.padEnd(width)}  ${bytes(b).padEnd(size)}  ${c}`;
  return tables
    .map(t =>
      [
        `${t.table}: ${bytes(t.bytes)} for each row`,
        ...t.groups.map(g =>
          line(g.fields.join('  '), g.bytes, `${g.fields.length > 1 ? 'side by side' : 'by itself'}: ${g.why}`),
        ),
        ...t.more.map(m => line('', m.bytes, m.what)),
      ].join('\n'),
    )
    .join('\n\n');
}
