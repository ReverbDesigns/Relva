// The same day of the same airline in plain JavaScript, and two ways to ask it a question. The third one, undoing by hand, is in byhand.js.
export function openDay(planes) {
  const flights = [], cities = Array.from({ length: 8 }, () => ({ flights: [] }));
  for (let p = 0; p < planes; p++) {
    let before = null;
    for (let leg = 0; leg < 6; leg++) {
      const leaves = 360 + p * 7 % 50 + leg * 125;
      const f = { number: p * 6 + leg, to: cities[(p + leg) % 8], leaves, lands: leaves + 95, free: (p * 5 + leg * 3) % 7, late: 0, next: null, bookings: [], cancelled: false };
      if (before) before.next = f;
      before = f;
      flights.push(f);
      f.to.flights.push(f);
      for (let k = 0; k < 4 + (p + leg) % 5; k++) f.bookings.push({ flight: f, worth: 80 + (p * 31 + leg * 17 + k * 41) % 300 });
    }
  }
  return flights;
}
const total = (xs, f) => xs.reduce((sum, x) => sum + f(x), 0);
export const theDay = flights => total(flights, f => f.number * 31 + f.free * 7 + f.late * 13 + f.bookings.length * 101 + (f.cancelled ? 1_000_000 : 0) + total(f.bookings, b => b.worth * (b.flight.number + 1)));

// ---- Work the answer out without touching anything. The fastest way, and a second copy of the rules, which has to know about everything they would have changed.
export const calculate = {
  late(flights, number, minutes, most) {
    let f = flights[number], late = minutes, sum = 0;
    while (f && late > 0) {
      sum += late;
      if (f.next) late = Math.max(0, f.lands + late + 30 - f.next.leaves);
      f = f.next;
    }
    return sum <= most;
  },
  cancel(flights, number, most) {
    const f = flights[number], taken = new Map();
    let lost = 0;
    for (const b of f.bookings) {
      const g = f.to.flights.find(g => g.leaves > f.leaves && g.free > (taken.get(g) ?? 0));
      if (g) taken.set(g, (taken.get(g) ?? 0) + 1); else lost += b.worth;
    }
    return lost <= most;
  },
};

// ---- Copy the whole day, change the copy, and throw it away. Nothing to forget, but it pays for everything that doesn't change.
function delay(first, minutes) {
  for (let f = first, late = minutes; f && late > 0; f = f.next) {
    f.late = late;
    if (f.next) late = Math.max(0, f.lands + late + 30 - f.next.leaves);
  }
}
function minutesLost(first) {
  let sum = 0;
  for (let f = first; f && f.late > 0; f = f.next) sum += f.late;
  return sum;
}
function cancel(f) {
  let lost = 0;
  const all = f.bookings;
  f.bookings = [];
  f.cancelled = true;
  for (const b of all) {
    const g = f.to.flights.find(g => g.leaves > f.leaves && g.free > 0);
    if (g) { b.flight = g; g.free--; g.bookings.push(b); } else { b.flight = null; lost += b.worth; }
  }
  return lost;
}
export const copying = {
  late(flights, number, minutes, most) { const f = structuredClone(flights)[number]; delay(f, minutes); return minutesLost(f) <= most; },
  cancel(flights, number, most) { return cancel(structuredClone(flights)[number]) <= most; },
};
