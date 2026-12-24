// Specialized upper bound for this test world only. Guard all entity slots.
enum { SLOTS = 410000 };
typedef struct {
  E entity;
  Pos pos;
} Cached;
static Cached cache[SLOTS];
static inline size_t slot(E e) {
  size_t i = e & ECS_ENTITY_MASK;
  if (i >= SLOTS)
    abort();
  return i;
}
// Allocate all replacement entities at once, then fill component columns in
// creation order. The recent ring can reference an earlier unit in this batch.
static void replace_batch(W *w, int n, bool use_cache) {
  if (!n)
    return;
  const E *ids = ecs_bulk_init(
      w, &(ecs_bulk_desc_t){.count = n,
                            .ids = {ecs_id(Pos), ecs_id(Vel), ecs_id(Hp),
                                    ecs_id(Target), ecs_id(Info)}});
  if (!ids)
    abort();
  // One archetype, no observers. Verify the new tail before writing it.
  const ecs_table_t *table = ecs_get_table(w, ids[0]);
  int off = ecs_table_count(table) - n;
  if (off < 0 || memcmp(ecs_table_entities(table) + off, ids, n * sizeof(E)))
    abort();
  Pos *p = ecs_table_get(w, table, Pos, off);
  Vel *v = ecs_table_get(w, table, Vel, off);
  Hp *h = ecs_table_get(w, table, Hp, off);
  Target *links = ecs_table_get(w, table, Target, off);
  Info *info = ecs_table_get(w, table, Info, off);
  for (int i = 0; i < n; i++) {
    E e = ids[i];
    float x = roll(1000);
    float y = roll(1000);
    I hp = roll(300) + 1;
    E t = recent[roll(4096)];
    if (t && !ecs_is_alive(w, t))
      t = 0;
    p[i] = (Pos){x, y};
    v[i] = (Vel){0, 0};
    h[i] = (Hp){hp};
    links[i] = (Target){t};
    info[i] = (Info){made, 0, made % 4};
    if (use_cache)
      cache[slot(e)] = (Cached){e, {x, y}};
    recent[made % 4096] = e;
    ++made;
  }
}
