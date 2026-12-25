// The what-if questions, asked of a SQLite database in memory: SAVEPOINT, change, look, ROLLBACK TO.
// The rules are in C, with one prepared statement for each step. `./sqlite late-sql` has the late flight as one recursive statement.
#include "sqlite3.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
typedef sqlite3_int64 I;
typedef sqlite3_stmt S;
static sqlite3 *db;
static I ns(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000000000LL + t.tv_nsec;
}
static void stop(void) {
  fprintf(stderr, "SQLite: %s\n", sqlite3_errmsg(db));
  exit(1);
}
static void sql(const char *text) {
  if (sqlite3_exec(db, text, 0, 0, 0)) stop();
}
static S *prepare(const char *text) {
  S *s;
  if (sqlite3_prepare_v3(db, text, -1, SQLITE_PREPARE_PERSISTENT, &s, 0)) stop();
  return s;
}
static void set(S *s, int i, I value) {
  if (sqlite3_bind_int64(s, i, value)) stop();
}
static I get(S *s, int i) { return sqlite3_column_int64(s, i); }
static I link(S *s, int i) { return sqlite3_column_type(s, i) == SQLITE_NULL ? -1 : get(s, i); }
static int row(S *s) { // is there another row? Without one, the statement is ready for the next time
  int r = sqlite3_step(s);
  if (r == SQLITE_ROW) return 1;
  if (r != SQLITE_DONE) stop();
  sqlite3_reset(s);
  return 0;
}
static void run(S *s) {
  if (row(s)) stop();
}
static void one(S *s) {
  if (!row(s)) stop();
}
static I number(S *s) {
  one(s);
  I n = get(s, 0);
  sqlite3_reset(s);
  return n;
}
static S *begin, *back, *release;
static void attempt(void) { run(begin); }
static S *inside; // only for the check: what the data looks like before it is taken back
static void reject(void) {
  if (inside) printf("%lld\n", number(inside));
  run(back);
  run(release);
}

// ---- the airline of bench/whatif/airline.rv
static S *set_late, *get_late, *get_flight, *get_next, *passengers, *seat, *rebook, *take, *lose, *cancel_flight, *all_late, *sum_late, *day_flights, *day_bookings;
static void open_day(void) {
  sql("create table flight(no integer primary key, city int not null, leaves int not null, lands int not null, free int not null,"
      " late int not null default 0, next int references flight(no) on delete set null)");
  sql("create table booking(id integer primary key, flight int not null references flight(no) on delete cascade, worth int not null)");
  sql("begin");
  S *f = prepare("insert into flight values(?, ?, ?, ?, ?, 0, null)"), *b = prepare("insert into booking(flight, worth) values(?, ?)"),
    *n = prepare("update flight set next = ? where no = ?");
  for (int p = 0; p < 40; p++)
    for (int l = 0; l < 6; l++) {
      I k = 6 * p + l, start = 360 + p * 7 % 50 + l * 125;
      set(f, 1, k), set(f, 2, (p + l) % 8), set(f, 3, start), set(f, 4, start + 95), set(f, 5, (p * 5 + l * 3) % 7), run(f);
      if (l) set(n, 1, k), set(n, 2, k - 1), run(n);
      for (int j = 0; j < 4 + (p + l) % 5; j++) set(b, 1, k), set(b, 2, 80 + (p * 31 + l * 17 + j * 41) % 300), run(b);
    }
  sql("create index flight_city on flight(city, no)");
  sql("create index flight_next on flight(next)");
  sql("create index booking_flight on booking(flight)");
  sql("commit");
  sql("analyze");
  set_late = prepare("update flight set late = ? where no = ?");
  get_next = prepare("select f.next, f.lands, n.leaves from flight f left join flight n on n.no = f.next where f.no = ?");
  get_late = prepare("select late, next from flight where no = ?");
  get_flight = prepare("select leaves, city from flight where no = ?");
  passengers = prepare("select id, worth from booking where flight = ? order by id");
  seat = prepare("select no from flight where city = ? and leaves > ? and free > 0 order by no limit 1");
  rebook = prepare("update booking set flight = ? where id = ?");
  take = prepare("update flight set free = free - 1 where no = ?");
  lose = prepare("delete from booking where id = ?");
  cancel_flight = prepare("delete from flight where no = ?");
  all_late = prepare("with recursive d(no, late, next, lands) as (select no, ?2, next, lands from flight where no = ?1"
                     " union all select n.no, d.lands + d.late + 30 - n.leaves, n.next, n.lands from d join flight n on n.no = d.next"
                     " where d.lands + d.late + 30 - n.leaves > 0) update flight set late = d.late from d where flight.no = d.no");
  sum_late = prepare("with recursive d(late, next) as (select late, next from flight where no = ?"
                     " union all select n.late, n.next from d join flight n on n.no = d.next where n.late > 0) select sum(late) from d");
  day_flights = prepare("select sum(no * 31 + free * 7 + late * 13 + (select count(*) from booking where flight = no) * 101) from flight");
  day_bookings = prepare("select sum(worth * (flight + 1)) from booking");
}
static int late(I number_, I minutes) {
  attempt();
  for (I at = number_, m = minutes; at >= 0 && m;) {
    set(set_late, 1, m), set(set_late, 2, at), run(set_late);
    set(get_next, 1, at), one(get_next);
    at = link(get_next, 0);
    m = get(get_next, 1) + m + 30 - get(get_next, 2);
    if (m < 0) m = 0;
    sqlite3_reset(get_next);
  }
  I sum = 0;
  for (I at = number_; at >= 0;) {
    set(get_late, 1, at), one(get_late);
    I m = get(get_late, 0);
    at = m ? link(get_late, 1) : -1;
    sum += m;
    sqlite3_reset(get_late);
  }
  reject();
  return sum <= 200;
}
static int late_sql(I number_, I minutes) {
  attempt();
  set(all_late, 1, number_), set(all_late, 2, minutes), run(all_late);
  set(sum_late, 1, number_);
  I sum = number(sum_late);
  reject();
  return sum <= 200;
}
static int cancel(I number_) {
  I lost = 0, id[8], worth[8];
  int n = 0;
  attempt();
  set(get_flight, 1, number_), one(get_flight);
  I leaves = get(get_flight, 0), city = get(get_flight, 1);
  sqlite3_reset(get_flight);
  set(passengers, 1, number_);
  while (row(passengers)) id[n] = get(passengers, 0), worth[n++] = get(passengers, 1);
  for (int i = 0; i < n; i++) {
    set(seat, 1, city), set(seat, 2, leaves);
    if (row(seat)) {
      I other = get(seat, 0);
      sqlite3_reset(seat);
      set(rebook, 1, other), set(rebook, 2, id[i]), run(rebook);
      set(take, 1, other), run(take);
    } else {
      lost += worth[i];
      set(lose, 1, id[i]), run(lose);
    }
  }
  set(cancel_flight, 1, number_), run(cancel_flight);
  reject();
  return lost <= 700;
}
static I day(void) { return number(day_flights) + number(day_bookings); }
static void air(int (*delay)(I, I)) {
  open_day();
  printf("day %lld\n", day());
  sql("begin");
  I a = 0, b = 0, t = ns();
  for (int i = 0; i < 50000; i++) a += delay(i * 7 % 240, 20 + i * 11 % 180);
  I mid = ns();
  for (int i = 0; i < 5000; i++) b += cancel(i * 7 % 240);
  I end = ns();
  printf("late %lld %lld\ncancel %lld %lld\nday %lld\n", a, mid - t, b, end - mid, day());
  I bits = 0;
  for (int i = 0; i < 55000; i++) {
    bits = bits * 2 + (i < 50000 ? delay(i * 7 % 240, 20 + i * 11 % 180) : cancel((i - 50000) * 7 % 240));
    if (i % 50 == 49) printf("bits %lld\n", bits), bits = 0;
  }
  sql("commit");
  printf("day %lld\n", day());
}

static void look_inside(int (*delay)(I, I)) {
  open_day();
  sql("begin");
  inside = prepare("select (select sum((free * 1000 + late) * (no + 1)) from flight) + (select sum(worth * (flight + 1)) from booking)");
  for (int i = 0; i < 240; i++) delay(i, 20 + i * 11 % 180), cancel(i);
  sql("commit");
}

// ---- the teams of bench/whatif/teams.rv
static void teams(void) {
  sql("create table team(no integer primary key, hours int not null, cost int not null default 0)");
  sql("create table job(id integer primary key, team int not null references team(no), hours int not null, skill int not null)");
  sql("begin");
  S *t = prepare("insert into team(no, hours) values(?, ?)"), *book = prepare("insert into job(team, hours, skill) values(?, ?, ?)");
  for (int i = 0; i < 4000; i++) set(t, 1, i), set(t, 2, 20 + i * 7 % 41), run(t);
  for (int i = 0; i < 200000; i++) set(book, 1, i * 31 % 4000), set(book, 2, i * 13 % 9), set(book, 3, i % 5), run(book);
  sql("create index job_team on job(team, skill, hours)");
  sql("commit");
  sql("analyze");
  S *simple = prepare("select id, hours from job where team = ? and skill = 1"), *give = prepare("update job set team = ? where id = ?"),
    *load = prepare("select sum(hours) from job where team = ?"), *hours = prepare("select hours from team where no = ?"),
    *more = prepare("update team set hours = hours + ? where no = ?"), *cost = prepare("update team set cost = cost + ? where no = ?");
  sql("begin");
  I all = 0, start = ns();
  for (int k = 0; k < 4000; k++) {
    I sum = 0;
    for (int h = 1; h <= 60; h++) {
      I id[64], length[64];
      int n = 0;
      attempt();
      set(book, 1, k), set(book, 2, h), set(book, 3, 3), run(book);
      set(simple, 1, k);
      while (row(simple)) id[n] = get(simple, 0), length[n++] = get(simple, 1);
      for (int i = 0; i < n; i++) {
        I to = (k * 31 + length[i]) % 4000;
        set(give, 1, to), set(give, 2, id[i]), run(give);
        set(hours, 1, to), set(load, 1, to);
        set(more, 1, number(hours) - number(load)), set(more, 2, k), run(more);
      }
      set(load, 1, k), set(hours, 1, k);
      I over = number(load) - number(hours);
      reject();
      if (over > 0) sum += over * 75;
    }
    set(cost, 1, sum), set(cost, 2, k), run(cost);
    all += sum;
  }
  I end = ns();
  sql("commit");
  I weighted = number(prepare("select sum((no + 1) * cost) from team"));
  I wrong = number(prepare("select count(*) from team where hours <> 20 + no * 7 % 41"));
  wrong += number(prepare("select count(*) from job where team <> (id - 1) * 31 % 4000 or hours <> (id - 1) * 13 % 9 or skill <> (id - 1) % 5"));
  wrong += number(prepare("select count(*) <> 200000 from job"));
  printf("teams %lld %lld\njobs %lld %lld\n", all, end - start, weighted, wrong);
}
int main(int argc, char **argv) {
  if (argc != 2) return 2;
  if (sqlite3_initialize() || sqlite3_open(":memory:", &db)) stop();
  sql("pragma page_size = 512"); // faster here than 1024 or 4096: a question saves whole pages
  sql("pragma foreign_keys = on");
  sql("pragma cache_size = -200000");
  sql("pragma temp_store = memory");
  begin = prepare("savepoint question"), back = prepare("rollback to question"), release = prepare("release question");
  if (!strcmp(argv[1], "air")) air(late);
  else if (!strcmp(argv[1], "late-sql")) air(late_sql);
  else if (!strcmp(argv[1], "inside")) look_inside(late);
  else if (!strcmp(argv[1], "inside-sql")) look_inside(late_sql);
  else if (!strcmp(argv[1], "teams")) teams();
  else return 2;
  return 0;
}
