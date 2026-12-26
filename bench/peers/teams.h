// Each proposal appends a transient job. A copy of the small source index
// lets us partition once instead of erasing the first element 50 times.
typedef struct {
  I no, hours, cost;
  int n;
  E jobs[101];
} Team;
typedef struct {
  E team;
  I hours, skill;
} Job;
ECS_COMPONENT_DECLARE(Team);
ECS_COMPONENT_DECLARE(Job);
static E teams[4000];
static I load_jobs(W *w, const Team *t) {
  I n = 0;
  for (int i = 0; i < t->n; i++)
    n += ecs_get(w, t->jobs[i], Job)->hours;
  return n;
}
static I quote(W *w, int k, int h) {
  E e = teams[k];
  E extra = ecs_insert(w, ecs_value(Job, {e, h, 3}));
  Team *t = ecs_get_mut(w, e, Team);
  I old = t->hours;
  int count = t->n;
  E before[51], move[51];
  t->jobs[t->n++] = extra;
  memcpy(before, t->jobs, t->n * sizeof(E));
  int n = 0;
  t->n = 0;
  for (int i = 0; i <= count; i++) {
    E b = before[i];
    if (ecs_get(w, b, Job)->skill == 1)
      move[n++] = b;
    else
      t->jobs[t->n++] = b;
  }
  for (int i = 0; i < n; i++) {
    Job *j = ecs_get_mut(w, move[i], Job);
    E to = teams[(k * 31 + j->hours) % 4000];
    if (to == e)
      abort(); // not present in this fixture
    j->team = to;
    Team *g = ecs_get_mut(w, to, Team);
    g->jobs[g->n++] = move[i];
    t->hours += g->hours - load_jobs(w, g);
  }
  I over = load_jobs(w, t) - t->hours;
  for (int i = n - 1; i >= 0; i--) {
    Job *j = ecs_get_mut(w, move[i], Job);
    Team *g = ecs_get_mut(w, j->team, Team);
    --g->n;
    j->team = e;
  }
  t->n = count;
  t->hours = old;
  memcpy(t->jobs, before, count * sizeof(E));
  ecs_delete(w, extra);
  return over > 0 ? over * 75 : 0;
}
// The Team table never changes shape. Only the last Job is appended/deleted.
// Validate that original entity numbers can index the Flecs columns directly.
typedef struct {
  E original[50], kept[50], moved[50];
  int keep, move;
} Partition;
typedef struct {
  Team *team;
  ecs_table_t *jobs;
  int column;
  E first, spare;
  Job *pool;
  I loads[4000];
  Partition parts[4000];
} Roster;
static void index_teams(W *w, Roster *r, bool pool) {
  ecs_table_t *table = ecs_get_table(w, teams[0]);
  if (ecs_table_count(table) != 4000 ||
      memcmp(teams, ecs_table_entities(table), sizeof teams))
    abort();
  r->team = ecs_table_get_id(w, table, ecs_id(Team), 0);
  r->jobs = ecs_get_table(w, r->team[0].jobs[0]);
  r->column = ecs_table_get_column_index(w, r->jobs, ecs_id(Job));
  if (ecs_table_count(r->jobs) != 200000)
    abort();
  const E *ids = ecs_table_entities(r->jobs);
  r->first = ids[0];
  for (int i = 0; i < 200000; i++)
    if (ids[i] != r->first + i)
      abort();
  const Job *jobs = ecs_table_get_column(r->jobs, r->column, 0);
  for (int k = 0; k < 4000; k++) {
    Team *t = &r->team[k];
    Partition *p = &r->parts[k];
    if (t->n != 50)
      abort();
    for (int i = 0; i < t->n; i++) {
      E b = p->original[i] = t->jobs[i];
      const Job *j = &jobs[b - r->first];
      r->loads[k] += j->hours;
      if (j->skill == 1)
        p->moved[p->move++] = b;
      else
        p->kept[p->keep++] = b;
    }
  }
  if (pool) {
    r->spare = ecs_insert(w, ecs_value(Job, {0}));
    r->pool = ecs_table_get_column(r->jobs, r->column, 0);
    if (ecs_table_entities(r->jobs)[200000] != r->spare)
      abort();
  }
}
static inline __attribute__((always_inline))
I quote_tuned(W *w, Roster *r, int k, int h, bool pool) {
  Job *jobs;
  E extra;
  if (pool) {
    jobs = r->pool;
    extra = r->spare;
    jobs[200000] = (Job){teams[k], h, 3};
  } else {
    extra = ecs_insert(w, ecs_value(Job, {teams[k], h, 3}));
    // The append may have moved the Job column.
    jobs = ecs_table_get_column(r->jobs, r->column, 0);
    if (ecs_table_entities(r->jobs)[200000] != extra)
      abort();
  }
  Team *t = &r->team[k];
  Partition *p = &r->parts[k];
  I old = t->hours, initial = r->loads[k];
  if (p->move) {
    memcpy(t->jobs, p->kept, p->keep * sizeof(E));
    t->n = p->keep;
  }
  t->jobs[t->n++] = extra;
  r->loads[k] += jobs[200000].hours;
  for (int i = 0; i < p->move; i++) {
    E b = p->moved[i];
    Job *j = &jobs[b - r->first];
    int to = (31 * k + j->hours) % 4000;
    if (to == k)
      abort();
    j->team = teams[to];
    Team *g = &r->team[to];
    g->jobs[g->n++] = b;
    r->loads[k] -= j->hours;
    r->loads[to] += j->hours;
    t->hours += g->hours - r->loads[to];
  }
  __asm__ volatile("" ::: "memory");
  I over = r->loads[k] - t->hours;
  for (int i = p->move - 1; i >= 0; i--) {
    Job *j = &jobs[p->moved[i] - r->first];
    int to = (31 * k + j->hours) % 4000;
    Team *g = &r->team[to];
    g->jobs[--g->n] = 0;
    r->loads[to] -= j->hours;
    j->team = teams[k];
  }
  t->jobs[--t->n] = 0;
  if (p->move) {
    memcpy(t->jobs, p->original, sizeof p->original);
    t->n = 50;
  }
  t->hours = old;
  r->loads[k] = initial;
  if (pool)
    jobs[200000] = (Job){0};
  else
    ecs_delete(w, extra);
  return over > 0 ? over * 75 : 0;
}

static inline __attribute__((always_inline)) void schedule(bool tuned, bool pool) {
  W *w = ecs_mini();
  ECS_COMPONENT_DEFINE(w, Team);
  ECS_COMPONENT_DEFINE(w, Job);
  for (int i = 0; i < 4000; i++)
    teams[i] =
        ecs_insert(w, ecs_value(Team, {.no = i, .hours = 20 + 7 * i % 41}));
  for (int i = 0; i < 200000; i++) {
    E t = teams[i * 31 % 4000];
    E j = ecs_insert(w, ecs_value(Job, {t, i * 13 % 9, i % 5}));
    Team *f = ecs_get_mut(w, t, Team);
    f->jobs[f->n++] = j;
  }
  Roster *r = NULL;
  if (tuned) {
    r = calloc(1, sizeof *r);
    if (!r)
      abort();
    index_teams(w, r, pool);
  }
  I sum = 0, start = ns();
  for (int k = 0; k < 4000; k++) {
    for (int h = 1; h <= 60; h++) {
      if (tuned)
        r->team[k].cost += quote_tuned(w, r, k, h, pool);
      else {
        I cost = quote(w, k, h);
        ecs_get_mut(w, teams[k], Team)->cost += cost;
      }
    }
    sum += ecs_get(w, teams[k], Team)->cost;
  }
  I elapsed = ns() - start, weighted = 0;
  if (pool)
    ecs_delete(w, r->spare);
  if (tuned && ecs_table_count(r->jobs) != 200000)
    abort();
  for (int k = 0; k < 4000; k++) {
    const Team *t = ecs_get(w, teams[k], Team);
    if (tuned && r->loads[k] != load_jobs(w, t))
      abort();
    weighted += (k + 1) * t->cost;
    if (t->n != 50 || t->hours != 20 + 7 * k % 41)
      abort();
    for (int i = 0; i < 50; i++) {
      int id = (k * 3871) % 4000 + i * 4000;
      const Job *j = ecs_get(w, t->jobs[i], Job);
      if (j->hours != id * 13 % 9 || j->skill != id % 5 || j->team != teams[k])
        abort();
    }
  }
  printf("teams %ld %ld\njobs %ld 0\n", sum, elapsed, weighted);
  free(r);
  ecs_fini(w);
}
