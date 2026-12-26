// Runs every version on the same questions, in turns, so that a slow moment hits them all. Works in Node and in a page.
import { openDay, theDay, calculate, copying } from './plain.js'; import { byHand } from './byhand.js';
export async function race({ start }, { rounds = 21, planes = 40, many = 50_000, now = () => performance.now(), pause = async () => {} } = {}) {
  const flights = openDay(planes), world = await start(); world.open_day(planes); const day = theDay(flights); if (world.the_day() !== day) throw new Error('the two days are not the same');
  const late = Array.from({ length: many }, (_, i) => ({ number: i * 7 % flights.length, minutes: 20 + i * 11 % 180 })), gone = Array.from({ length: many / 10 }, (_, i) => i * 7 % flights.length), MINUTES = 200, MONEY = 700, few = 200;
  const js = way => ({ late: qs => { let n = 0; for (const q of qs) if (way.late(flights, q.number, q.minutes, MINUTES)) n++; return n; }, cancel: qs => { let n = 0; for (const k of qs) if (way.cancel(flights, k, MONEY)) n++; return n; } });
  const ways = {
    'JavaScript, only calculates': js(calculate), 'JavaScript, undo by hand': js(byHand), 'JavaScript, copies everything': { ...js(copying), slow: true },
    'Relva, one call for all': { late: qs => world.late_ones(qs, MINUTES), cancel: qs => world.cancelled_ones(qs, MONEY) },
    'Relva, one call for each': { late: qs => { let n = 0; for (const q of qs) if (world.late_is_fine(q.number, q.minutes, MINUTES)) n++; return n; }, cancel: qs => { let n = 0; for (const k of qs) if (world.cancelling_is_fine(k, MONEY)) n++; return n; } },
  };
  const tests = { late: { title: 'A flight leaves late: a few numbers change', questions: late }, cancel: { title: 'A flight is cancelled: bookings move and disappear', questions: gone } }, out = {};
  for (const [name, t] of Object.entries(tests)) {
    const rows = Object.keys(ways).map(k => ({ way: k, times: [], n: ways[k].slow ? few : t.questions.length })), right = ways['JavaScript, only calculates'][name](t.questions), rightFew = ways['JavaScript, only calculates'][name](t.questions.slice(0, few));
    for (let r = 0; r < rounds; r++) { for (const row of rows) { const qs = row.n === few ? t.questions.slice(0, few) : t.questions, from = now(), answer = ways[row.way][name](qs); row.times.push((now() - from) / qs.length * 1e6); if (answer !== (row.n === few ? rightFew : right)) throw new Error(`${row.way}: ${answer} is the wrong answer`); } await pause(); }
    out[name] = { title: t.title, questions: t.questions.length, fine: right, rows: rows.map(({ way, times }) => { const s = [...times].sort((a, b) => a - b); return { way, first: s.length && times[0], best: s[0], median: s[s.length >> 1] }; }) };
  }
  // the rounds only compare how many questions end well. So here every version answers them one by one. This comes last, so that it warms nothing up for the first round
  for (const [name, t] of Object.entries(tests)) for (const [k, way] of Object.entries(ways)) { const other = ways['JavaScript, only calculates']; (way.slow ? t.questions.slice(0, few) : t.questions).forEach((q, i) => { if (way[name]([q]) !== other[name]([q])) throw new Error(`${k}: a wrong answer to question ${i}`); }); }
  if (theDay(flights) !== day || world.the_day() !== day) throw new Error('something was not taken back'); return out;
}
export const table = out => Object.values(out).map(t => [`${t.title}. ${t.questions.toLocaleString('en')} questions, ${t.fine.toLocaleString('en')} end well`, ...t.rows.map(r => `  ${r.way.padEnd(31)}${r.median.toFixed(0).padStart(9)} ns each (best ${r.best.toFixed(0)}, first round ${r.first.toFixed(0)})`)].join('\n')).join('\n\n');
