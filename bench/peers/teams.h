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
static void schedule(void) {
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
  I sum = 0, start = ns();
  for (int k = 0; k < 4000; k++) {
    for (int h = 1; h <= 60; h++) {
      I cost = quote(w, k, h);
      ecs_get_mut(w, teams[k], Team)->cost += cost;
    }
    sum += ecs_get(w, teams[k], Team)->cost;
  }
  I elapsed = ns() - start, weighted = 0;
  for (int k = 0; k < 4000; k++) {
    const Team *t = ecs_get(w, teams[k], Team);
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
  ecs_fini(w);
}
