// Change the real day, note every change, and put everything back by hand. `set` is all that keeps the notes, so every change has to go through it.
const notes = [];
function set(object, field, value) {
  notes.push(object, field, object[field]);
  object[field] = value;
}
function add(list, item) { // only the end of the list changes, so there is no need to copy it
  notes.push(list, null, null);
  list.push(item);
}
function putBack() {
  while (notes.length) {
    const was = notes.pop(), field = notes.pop(), object = notes.pop();
    if (field === null) object.pop(); else object[field] = was;
  }
}

function delay(first, minutes) {
  let f = first;
  let late = minutes;
  while (f) {
    if (late === 0) break;
    set(f, 'late', late);
    if (f.next) late = Math.max(0, f.lands + late + 30 - f.next.leaves);
    f = f.next;
  }
}
function minutesLost(first) {
  let f = first;
  let sum = 0;
  while (f) {
    if (f.late === 0) break;
    sum += f.late;
    f = f.next;
  }
  return sum;
}
function cancel(f) {
  let lost = 0;
  const all = f.bookings;
  set(f, 'bookings', []);
  set(f, 'cancelled', true);
  for (const b of all) {
    const g = f.to.flights.find(g => g.leaves > f.leaves && g.free > 0);
    if (g) {
      set(b, 'flight', g);
      set(g, 'free', g.free - 1);
      add(g.bookings, b);
    } else {
      set(b, 'flight', null);
      lost += b.worth;
    }
  }
  return lost;
}

export const byHand = {
  late(flights, number, minutes, most) {
    delay(flights[number], minutes);
    const fine = minutesLost(flights[number]) <= most;
    putBack();
    return fine;
  },
  cancel(flights, number, most) {
    const fine = cancel(flights[number]) <= most;
    putBack();
    return fine;
  },
};
