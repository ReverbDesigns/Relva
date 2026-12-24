// Stable entities, ordered indexes, fixed capacities for this fixture only.
// Manual rollback records destinations. No structural changes during a trial.
typedef struct {
  I no, city, leaves, lands, free, late;
  E next, passengers[16];
  int count;
  bool cancelled;
} Flight;
typedef struct {
  E flight;
  I worth;
} Booking;
ECS_COMPONENT_DECLARE(Flight);
ECS_COMPONENT_DECLARE(Booking);
static E ids[240], cities[8][30], bookings[1440];
static int lengths[8], nbook;
static void open_day(W *w) {
  ECS_COMPONENT_DEFINE(w, Flight);
  ECS_COMPONENT_DEFINE(w, Booking);
  for (int p = 0; p < 40; p++) {
    E prev = 0;
    for (int l = 0; l < 6; l++) {
      I k = 6 * p + l, d = (p + l) % 8, start = 360 + p * 7 % 50 + l * 125;
      E e = ids[k] =
          ecs_insert(w, ecs_value(Flight, {.no = k,
                                           .city = d,
                                           .leaves = start,
                                           .lands = start + 95,
                                           .free = (p * 5 + l * 3) % 7}));
      cities[d][lengths[d]++] = e;
      if (prev)
        ecs_get_mut(w, prev, Flight)->next = e;
      prev = e;
      for (int j = 0; j < 4 + (p + l) % 5; j++) {
        E b = bookings[nbook++] = ecs_insert(
            w, ecs_value(Booking, {e, 80 + (p * 31 + l * 17 + j * 41) % 300}));
        Flight *f = ecs_get_mut(w, e, Flight);
        f->passengers[f->count++] = b;
      }
    }
  }
}
static I day(W *w) {
  I s = 0;
  for (int i = 0; i < 240; i++) {
    const Flight *f = ecs_get(w, ids[i], Flight);
    s += f->no * 31 + f->free * 7 + f->late * 13 + f->count * 101 +
         (f->cancelled ? 1000000 : 0);
    for (int j = 0; j < f->count; j++)
      if (ecs_get(w, f->passengers[j], Booking)->flight != ids[i])
        abort();
  }
  for (int i = 0; i < nbook; i++) {
    const Booking *b = ecs_get(w, bookings[i], Booking);
    s += b->worth * (ecs_get(w, b->flight, Flight)->no + 1);
  }
  return s;
}
static bool delay(W *w, I k, I minutes) {
  Flight *changed[6];
  I old[6];
  int n = 0;
  for (E a = ids[k]; a && minutes > 0;) {
    Flight *f = ecs_get_mut(w, a, Flight);
    changed[n] = f;
    old[n++] = f->late;
    f->late = minutes;
    a = f->next;
    if (a)
      minutes = f->lands + minutes + 30 - ecs_get(w, a, Flight)->leaves;
  }
  I lost = 0;
  for (E a = ids[k]; a;) {
    const Flight *f = ecs_get(w, a, Flight);
    if (!f->late)
      break;
    lost += f->late;
    a = f->next;
  }
  while (n) {
    --n;
    changed[n]->late = old[n];
  }
  return lost <= 200;
}
static bool cancel(W *w, I k) {
  Flight *f = ecs_get_mut(w, ids[k], Flight);
  const int n = f->count;
  f->count = 0;
  I lost = 0;
  for (int j = 0; j < n; j++) {
    E b = f->passengers[j];
    Booking *ticket = ecs_get_mut(w, b, Booking);
    E dest = 0;
    for (int r = 0; r < lengths[f->city]; r++) {
      E a = cities[f->city][r];
      const Flight *g = ecs_get(w, a, Flight);
      if (g->leaves > f->leaves && g->free > 0) {
        dest = a;
        break;
      }
    }
    if (dest) {
      Flight *g = ecs_get_mut(w, dest, Flight);
      --g->free;
      g->passengers[g->count++] = b;
    } else
      lost += ticket->worth;
    ticket->flight = dest;
  }
  f->cancelled = true;
  __asm__ volatile("" : : "r"(w) : "memory");
  f->cancelled = false;
  for (int j = n - 1; j >= 0; j--) {
    Booking *b = ecs_get_mut(w, f->passengers[j], Booking);
    if (b->flight) {
      Flight *g = ecs_get_mut(w, b->flight, Flight);
      g->free++;
      g->passengers[--g->count] = 0;
    }
    b->flight = ids[k];
  }
  f->count = n;
  return lost <= 700;
}
static void air(void) {
  W *w = ecs_mini();
  open_day(w);
  static struct {
    I k, m;
  } q[50000];
  static I gone[5000];
  for (int i = 0; i < 50000; i++) {
    q[i].k = i * 7 % 240;
    q[i].m = 20 + i * 11 % 180;
  }
  for (int i = 0; i < 5000; i++)
    gone[i] = i * 7 % 240;
  printf("day %ld\n", day(w));
  I a = 0, b = 0, t = ns();
  for (int r = 0; r < 40; r++)
    for (int i = 0; i < 50000; i++)
      a += delay(w, q[i].k, q[i].m);
  I mid = ns();
  for (int r = 0; r < 40; r++)
    for (int i = 0; i < 5000; i++)
      b += cancel(w, gone[i]);
  I end = ns();
  printf("late %ld %ld\ncancel %ld %ld\nday %ld\n", a, mid - t, b, end - mid,
         day(w));
  I bits = 0;
  for (int i = 0; i < 55000; i++) {
    bits = bits * 2 +
           (i < 50000 ? delay(w, q[i].k, q[i].m) : cancel(w, gone[i - 50000]));
    if (i % 50 == 49) {
      printf("bits %ld\n", bits);
      bits = 0;
    }
  }
  printf("day %ld\n", day(w));
  ecs_fini(w);
}
