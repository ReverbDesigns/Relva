// Flecs 4.2 C API, single archetype for the units, persistent cached queries.
#include "flecs.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
typedef int64_t I;
typedef ecs_entity_t E;
typedef ecs_world_t W;
static I ns(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000000000LL + t.tv_nsec;
}
typedef struct {
  float x, y;
} Pos, Vel;
typedef struct {
  I hp;
} Hp;
typedef struct {
  E e;
} Target;
typedef struct {
  I id, name_id, team;
} Info;
ECS_COMPONENT_DECLARE(Pos);
ECS_COMPONENT_DECLARE(Vel);
ECS_COMPONENT_DECLARE(Hp);
ECS_COMPONENT_DECLARE(Target);
ECS_COMPONENT_DECLARE(Info);
static I seed = 7, made;
static E recent[4096], dead[200000];
static I roll(I n) {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
}
static void spawn(W *w) {
  float x = roll(1000);
  float y = roll(1000);
  I hp = roll(300) + 1;
  E target = recent[roll(4096)];
  if (target && !ecs_is_alive(w, target))
    target = 0;
  recent[made % 4096] = ecs_insert(
      w, ecs_value(Pos, {x, y}), ecs_value(Vel, {0, 0}), ecs_value(Hp, {hp}),
      ecs_value(Target, {target}), ecs_value(Info, {made, 0, made % 4}));
  ++made;
}
#include "batch.h"
static inline
    __attribute__((always_inline)) void game(bool bulk, bool use_cache) {
  W *w = ecs_mini();
  ECS_COMPONENT_DEFINE(w, Pos);
  ECS_COMPONENT_DEFINE(w, Vel);
  ECS_COMPONENT_DEFINE(w, Hp);
  ECS_COMPONENT_DEFINE(w, Target);
  ECS_COMPONENT_DEFINE(w, Info);
  for (int i = 0; i < 200000; i++)
    spawn(w);
  ecs_query_t *chase =
      ecs_query(w, {.terms = {{.id = ecs_id(Pos), .inout = EcsIn},
                              {.id = ecs_id(Vel)},
                              {.id = ecs_id(Target)}},
                    .cache_kind = EcsQueryCacheAuto});
  ecs_query_t *step =
      ecs_query(w, {.terms = {{.id = ecs_id(Pos)},
                              {.id = ecs_id(Vel), .inout = EcsIn},
                              {.id = ecs_id(Hp)}},
                    .cache_kind = EcsQueryCacheAuto});
  if (use_cache) {
    ecs_iter_t it = ecs_query_iter(w, chase);
    while (ecs_query_next(&it)) {
      const Pos *p = ecs_field(&it, Pos, 0);
      for (int i = 0; i < it.count; i++) {
        E e = it.entities[i];
        cache[slot(e)] = (Cached){e, p[i]};
      }
    }
  }
  I start = ns();
  for (int frame = 0; frame < 200; frame++) {
    ecs_iter_t it = ecs_query_iter(w, chase);
    while (ecs_query_next(&it)) {
      const Pos *p = ecs_field(&it, Pos, 0);
      Vel *v = ecs_field(&it, Vel, 1);
      Target *t = ecs_field(&it, Target, 2);
      for (int i = 0; i < it.count; i++) {
        E e = t[i].e;
        if (!e)
          continue;
        if (use_cache ? cache[slot(e)].entity != e : !ecs_is_alive(w, e)) {
          t[i].e = 0;
          continue;
        }
        const Pos *other = use_cache ? &cache[slot(e)].pos : ecs_get(w, e, Pos);
        v[i].x += (other->x - p[i].x) * 0.001f;
        v[i].y += (other->y - p[i].y) * 0.001f;
      }
    }
    int ndead = 0;
    it = ecs_query_iter(w, step);
    while (ecs_query_next(&it)) {
      Pos *p = ecs_field(&it, Pos, 0);
      const Vel *v = ecs_field(&it, Vel, 1);
      Hp *h = ecs_field(&it, Hp, 2);
      for (int i = 0; i < it.count; i++) {
        p[i].x += v[i].x * 0.1f;
        p[i].y += v[i].y * 0.1f;
        if (--h[i].hp <= 0) {
          dead[ndead++] = it.entities[i];
          if (use_cache)
            cache[slot(it.entities[i])].entity = 0;
        } else if (use_cache)
          cache[slot(it.entities[i])].pos = p[i];
      }
    }
    for (int i = 0; i < ndead; i++)
      ecs_delete(w, dead[i]);
    if (bulk)
      replace_batch(w, ndead, use_cache);
    else
      for (int i = 0; i < ndead; i++)
        spawn(w);
  }
  I elapsed = ns() - start, links = 0, edges = 0, hp = 0, n = 0;
  double x = 0, y = 0;
  ecs_iter_t it = ecs_query_iter(w, chase);
  while (ecs_query_next(&it)) {
    const Pos *p = ecs_field(&it, Pos, 0);
    const Target *t = ecs_field(&it, Target, 2);
    for (int i = 0; i < it.count; i++) {
      E e = it.entities[i];
      n++;
      if (t[i].e && ecs_is_alive(w, t[i].e)) {
        edges +=
            (ecs_get(w, e, Info)->id + 1) * (ecs_get(w, t[i].e, Info)->id + 1);
        links++;
      }
      x += p[i].x;
      y += p[i].y;
      hp += ecs_get(w, e, Hp)->hp;
    }
  }
  if (n != 200000)
    abort();
  printf("%ld %ld %ld %.3f\ntime %.4f ms\nextra %ld %.3f\n", made, links, hp,
         x / n, elapsed / 1e6, edges, y / n);
  ecs_query_fini(chase);
  ecs_query_fini(step);
  ecs_fini(w);
}
#include "air.h"
#include "teams.h"
int main(int argc, char **argv) {
  if (argc != 2)
    return 2;
  if (!strcmp(argv[1], "world"))
    game(false, false);
  else if (!strcmp(argv[1], "batch"))
    game(true, false);
  else if (!strcmp(argv[1], "cache"))
    game(true, true);
  else if (!strcmp(argv[1], "air"))
    air(false);
  else if (!strcmp(argv[1], "air-tuned"))
    air(true);
  else if (!strcmp(argv[1], "teams"))
    schedule(false, false);
  else if (!strcmp(argv[1], "teams-tuned"))
    schedule(true, false);
  else if (!strcmp(argv[1], "teams-pool"))
    schedule(true, true);
  else
    return 2;
  return 0;
}
