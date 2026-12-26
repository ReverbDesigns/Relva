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
// Stable Flecs tables throughout the batch. Cache component addresses only
// after the last insert. Neither this index nor the schedule contains answers.
typedef struct {
  Flight *route[6];
  Flight *later[30];
  int n;
} Connections;
static Connections connections[240];
static Booking *ticket_at[2048];
static Flight *flight_at[2048];
static unsigned air_slot(E e) {
  if (e - ids[0] >= 2048)
    abort();
  return (unsigned)(e - ids[0]);
}
static void index_day(W *w) {
  for (int i = 0; i < 240; i++)
    flight_at[air_slot(ids[i])] = ecs_get_mut(w, ids[i], Flight);
  for (int i = 0; i < nbook; i++)
    ticket_at[air_slot(bookings[i])] = ecs_get_mut(w, bookings[i], Booking);
  for (int k = 0; k < 240; k++) {
    Connections *c = &connections[k];
    Flight *f = flight_at[air_slot(ids[k])];
    int legs = 0;
    for (Flight *p = f; p; p = p->next ? flight_at[air_slot(p->next)] : NULL) {
      if (legs == 6 || p->late != 0)
        abort();
      c->route[legs++] = p;
    }
    for (int i = 0; i < lengths[f->city]; i++) {
      Flight *g = flight_at[air_slot(cities[f->city][i])];
      if (g->leaves > f->leaves)
        c->later[c->n++] = g;
    }
  }
}
static bool delay_tuned(I k, I minutes) {
  Flight **route = connections[k].route;
  int n = 0;
  while (minutes > 0) {
    Flight *f = route[n++];
    f->late = minutes;
    if (!f->next)
      break;
    minutes += f->lands + 30 - route[n]->leaves;
  }
  __asm__ volatile("" ::: "memory");
  I lost = 0;
  while (n) {
    Flight *f = route[--n];
    lost += f->late;
    f->late = 0; // checked when building the index
  }
  return lost <= 200;
}
static bool cancel_tuned(I k) {
  Connections *c = &connections[k];
  Flight *f = c->route[0];
  const int n = f->count;
  f->count = 0;
  I lost = 0;
  int r = 0;
  for (int j = 0; j < n; j++) {
    E b = f->passengers[j];
    Booking *ticket = ticket_at[air_slot(b)];
    // Preserve city order. No exhausted destination can regain a seat here.
    while (r < c->n && !c->later[r]->free)
      r++;
    if (r < c->n) {
      Flight *g = c->later[r];
      --g->free;
      g->passengers[g->count++] = b;
      ticket->flight = ids[g->no];
    } else {
      lost += ticket->worth;
      ticket->flight = 0;
    }
  }
  f->cancelled = true;
  __asm__ volatile("" ::: "memory");
  f->cancelled = false;
  for (int j = n - 1; j >= 0; j--) {
    Booking *b = ticket_at[air_slot(f->passengers[j])];
    if (b->flight) {
      Flight *g = flight_at[air_slot(b->flight)];
      g->free++;
      g->passengers[--g->count] = 0;
    }
    b->flight = ids[k];
  }
  f->count = n;
  return lost <= 700;
}

static inline __attribute__((always_inline)) void air(bool tuned) {
  W *w = ecs_mini();
  open_day(w);
  if (tuned)
    index_day(w);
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
      a += tuned ? delay_tuned(q[i].k, q[i].m) : delay(w, q[i].k, q[i].m);
  I mid = ns();
  for (int r = 0; r < 40; r++)
    for (int i = 0; i < 5000; i++)
      b += tuned ? cancel_tuned(gone[i]) : cancel(w, gone[i]);
  I end = ns();
  printf("late %ld %ld\ncancel %ld %ld\nday %ld\n", a, mid - t, b, end - mid,
         day(w));
  I bits = 0;
  for (int i = 0; i < 55000; i++) {
    bool yes;
    if (i < 50000)
      yes = tuned ? delay_tuned(q[i].k, q[i].m) : delay(w, q[i].k, q[i].m);
    else
      yes = tuned ? cancel_tuned(gone[i - 50000]) : cancel(w, gone[i - 50000]);
    bits = bits * 2 + yes;
    if (i % 50 == 49) {
      printf("bits %ld\n", bits);
      bits = 0;
    }
  }
  printf("day %ld\n", day(w));
  ecs_fini(w);
}
