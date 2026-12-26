// The half of a C library that is the same for every program. It comes after rt.c, and the doors that src/emit_lib.js writes come after it.
// That file also sets LIB_NAME, what all names begin with, and LIB_TABLES, the tables whose rows C can hold.
// What it looks after:
//   - A program that stops hands the call back to C with a message. It never ends or harms the program around it on its own.
//   - A world and a row are pointers that nobody ever follows, only numbers: which world, and for a row, which place in the runtime's list of links in use.
//     A turn in each says how often that world or place was given out before. Every `commit` repairs the list. A pointer to a row or a world that is gone
//     is recognized, however old it is, so C has nothing to free but worlds, and nothing can dangle.
//   - Texts and lists that calls give to C live until C tidies up, all those of one world together.
//   - Tables and counters stay at fixed addresses, where the program is fastest. When a call names another world than the last one, everything there is put aside and exchanged.
#define LIB_NIL 0xFFFFFFFFu
#ifdef _WIN32
#define LIB_OUT __declspec(dllexport) // nothing else in here can be seen from outside
#define LIB_MARK(place) _setjmp(place, 0) // without the address of a frame, `longjmp` only goes back, and doesn't look for handlers on the way
#define LIB_JUMP(place) longjmp(place, 1)
#else
#define LIB_OUT __attribute__((visibility("default")))
#define LIB_MARK(place) _setjmp(place)
#define LIB_JUMP(place) _longjmp(place, 1)
#endif
enum { LIB_NONE, LIB_RUNS, LIB_STOPPED };
typedef struct Sheet { struct Sheet *next; size_t size, used; } __attribute__((aligned(16))) Sheet;
typedef struct { u32 turn, row; i32 table, next; } Held;
typedef struct { const char *name, *a_name; i32 kind; } LibTable;
static const LibTable lib_tables[] = { LIB_TABLES { 0 } };
typedef struct World {
  u32 slot, turn; int state, saying, threads; void (*print)(const char *, void *), (*error)(const char *, void *); void *user; char *why; // `why`: what stopped it
  char *q; size_t qn, qat, qcap; Sheet *sheets; // lines that wait to be handed over, and what C holds of texts and lists
  Held *held; i32 places, ncap, free; u32 last; struct { u32 *place; u32 cap; } at[sizeof lib_tables / sizeof *lib_tables]; // `place`: row number -> place + 1. `last`: the highest turn that a place has had
  RtKept rt; RelvaKept relva; // the state of the program, while another world is at the fixed addresses
} World;
static World *lib_worlds[4096], *W; static u64 lib_here = 1; // the world at the fixed addresses, and its number if it runs
static int lib_busy, lib_odd; static jmp_buf lib_door;
static const char lib_name[] = LIB_NAME; static void relva_open(void), relva_begin(void), relva_close(void);

// A number for C: 26 bits for the turn, 12 for the world, 26 for the place of a row. When all turns of a place or a world are used up, it is never given out again.
#define TURNS 0x3FFFFFFu
static inline u64 lib_number(u32 turn, u32 slot, u32 k) { return (u64)turn << 38 | (u64)slot << 26 | k; }
static inline u32 lib_slot_of(const void *p) { return (u32)((u64)(uintptr_t)p >> 26) & 4095; }
static inline u32 lib_turn_of(const void *p) { return (u32)((u64)(uintptr_t)p >> 38); }
static World *lib_world_of(const void *p) { World *w = lib_worlds[lib_slot_of(p)]; return w && w->state != LIB_NONE ? w : 0; }
static void lib_to(World *w) { if (w == W) return; if (W) { rt_keep(&W->rt); relva_keep(&W->relva); } W = w; rt_bring(&w->rt); relva_bring(&w->relva); rt_threads = w->threads; lib_listens = w->print != 0; lib_here = w->state == LIB_RUNS ? lib_number(w->turn, w->slot, 0) : 1; }

// ---------------------------------------------------------------- messages. The place that an error names is put together from the inside out: `cats` + [3] + .name + needs text
static char *lib_msg; // what went wrong last
static char *lib_text(const char *f, ...) {
  va_list a, b; va_start(a, f); va_copy(b, a); int n = vsnprintf(0, 0, f, a); va_end(a); char *s = malloc((size_t)n + 1); if (s) vsnprintf(s, (size_t)n + 1, f, b); va_end(b); return s;
}
static void lib_say(char *s) { free(lib_msg); lib_msg = s; }
static const char *lib_said_last(void) { return lib_msg ? lib_msg : "out of memory"; }
static COLD int lib_wrong(const char *s) { lib_say(lib_text("%s", s)); return 0; }
static COLD int lib_at(const char *s) { lib_say(lib_text("%s%s", s, lib_said_last())); return 0; }
static COLD int lib_item(size_t k) { lib_say(lib_text("[%zu]%s", k, lib_said_last())); return 0; }
static COLD int lib_case(const char *want, i64 got) { lib_say(lib_text(" needs one of %s, but got %lld", want, (long long)got)); return 0; }
static void lib_let_go(char **s) { free(*s); }
static COLD void lib_tell(void (*error)(const char *, void *), void *user) {
  fflush(stdout); if (!error) { fprintf(stderr, "%s\n", lib_said_last()); fflush(stderr); abort(); } // nobody to tell: a mistake ends everything, as a failed `assert` does in C
  __attribute__((cleanup(lib_let_go))) char *own = lib_msg; lib_msg = 0; error(own ? own : "out of memory", user); // a C++ handler may throw, and it may start or end worlds
}
static COLD void lib_tell_world(World *w) { // a mistake without a world, such as reading a field of NULL, goes to the world that was used last, or else to any that is there
  if (!w) w = W; for (u32 k = 1; !w && k < 4096 && lib_worlds[k]; k++) if (lib_worlds[k]->state != LIB_NONE) w = lib_worlds[k]; lib_tell(w ? w->error : 0, w ? w->user : 0);
}
static COLD _Noreturn void rt_trap_(i32 code, i32 line, i64 a, i64 b) {
  static const char *const what[] = { [T_NONE] = "`!` was used on `none`", [T_DIV] = "division by zero", [T_ASSERT] = "this assert is false", [T_DUP] = "a row with this key already exists",
    [T_OVERFLOW] = "the number got too big for its type", [T_MEM] = "out of memory", [T_STACK] = "too much recursion: a function kept calling itself" };
  if (RT_WORKER) rt_kid_stops(); // without a word: the thread that made the call finds out what to say
  if (code == T_INDEX) lib_say(lib_text("index %lld is outside a list of length %lld", (long long)a, (long long)b)); else if (code == T_RANGE) lib_say(lib_text("a size or count of %lld is not possible", (long long)a));
  else if (code == T_FAIL) lib_say(lib_text("%.*s", (int)b, (const char *)(intptr_t)a)); else lib_wrong(what[code]);
  if (line & 0xFFFFFF) lib_say(lib_text("%s (line %d of %s)", lib_said_last(), line & 0xFFFFFF, rt_files[line >> 24]));
  LIB_JUMP(lib_door);
}

// ---------------------------------------------------------------- what the program prints: whole lines, handed over when the call is done. A handler may call any world again, and end this one
static void lib_quiet(World **w) { (*w)->saying = 0; }
static void lib_lines(World *w, int last) {
  if (w->saying) return; __attribute__((cleanup(lib_quiet), unused)) World *on = w; w->saying = 1; u32 turn = w->turn; // called from a handler: the lines wait their turn
  while (w->print && w->qat < w->qn) {
    char *a = w->q + w->qat, *z = memchr(a, '\n', w->qn - w->qat); if (!z && !last) break; size_t n = z ? (size_t)(z - a) : w->qn - w->qat, k = 0;
    __attribute__((cleanup(lib_let_go))) char *line = malloc(n + 1); if (!line) break; for (size_t i = 0; i < n; i++) if (a[i]) line[k++] = a[i]; line[k] = 0; // a text ends at a zero byte in C, so those are left out
    w->qat += n + (z != 0); w->print(line, w->user); if (w->turn != turn) return; // this world has ended in the meantime
  }
  if (w->qat) { memmove(w->q, w->q + w->qat, w->qn - w->qat); w->qn -= w->qat; w->qat = 0; }
}
static void lib_said(void) {
  if (LIKELY(!rt_out.n)) return; World *w = W; if (!w->print) { rt_flush(); return; } size_t n = (size_t)rt_out.n;
  if (w->qn + n > w->qcap) { size_t c = (w->qn + n) * 2; char *q = realloc(w->q, c); if (q) { w->q = q; w->qcap = c; } else n = 0; } if (n) memcpy(w->q + w->qn, rt_out.p, n); w->qn += n; rt_out.n = 0; lib_lines(w, 0);
}

// ---------------------------------------------------------------- calls
// A function that can call itself looks at the stack first (see emit_c.js). The stack is the caller's, so its size has to be found out, once per thread.
static P lib_lo, lib_hi;
static COLD void lib_stack(P sp) {
  void *lo = 0; size_t n = 0; rt_stack_ends(&lo, &n);
  size_t spare = 1 << (sizeof(P) == 8 ? 16 : 15);
#ifdef RELVA_ASAN
  spare *= 4;
#endif
  if (sp >= (P)lo && sp < (P)lo + n) { lib_lo = lo; lib_hi = (P)lo + n; rt_low = lib_lo + (n / 4 < spare ? n / 4 : spare); }
  else { lib_lo = sp - 65536; lib_hi = sp + 65536; rt_low = 0; } // a fiber on a stack of its own: nobody knows where that ends
}
static COLD int lib_refuse(const void *world, const char *door) { // why a call can't be made, or 1 if it can after all, because only the world had to change
  World *w = lib_world_of(world); int known = w && w->turn == lib_turn_of(world);
  if (lib_busy) lib_say(lib_text("%s: another call is still running. A library takes calls from one thread at a time", door));
  else if (!world) lib_say(lib_text("%s: needs a world, but got NULL. %s_world_start gives you one", door, lib_name));
  else if (!known) lib_say(lib_text("%s: this world has ended", door));
  else if (w->state == LIB_STOPPED) lib_say(lib_text("%s: this world stopped earlier, so it takes no more calls: %s", door, w->why ? w->why : "out of memory"));
  else { lib_to(w); return 1; }
  lib_tell_world(known ? w : 0); return 0;
}
static inline int lib_enter(const void *world, const char *door) {
  if (UNLIKELY((u64)(uintptr_t)world != lib_here || lib_busy) && !lib_refuse(world, door)) return 0; lib_busy = 1;
  P sp = (P)__builtin_frame_address(0); if (UNLIKELY(sp < lib_lo || sp >= lib_hi)) lib_stack(sp); return 1;
}
static COLD void lib_refused(const char *door) { lib_busy = 0; lib_say(lib_text("%s: %s", door, lib_said_last())); lib_tell_world(W); } // C passed something that doesn't fit: nothing has happened yet, and the world goes on
static COLD void lib_after(void) { void (*error)(const char *, void *) = W->error; void *user = W->user; char *own = lib_msg; lib_msg = 0; lib_said(); lib_say(own); lib_tell(error, user); } // first what was printed before it, then the error
static COLD void lib_fell(void) { W->state = LIB_STOPPED; lib_here = 1; lib_busy = lib_odd = 0; free(W->why); W->why = lib_text("%s", lib_said_last()); lib_after(); }
static inline int lib_left(const char *door) { // whether C can hold the answer
  lib_busy = 0; if (UNLIKELY(lib_odd)) { lib_odd = 0; lib_say(lib_text("%s: %s", door, lib_said_last())); lib_after(); return 0; } lib_said(); return 1;
}

// ---------------------------------------------------------------- what calls give to C stays on these sheets until C tidies up
static COLD Sheet *lib_sheet(size_t n) {
#ifndef RELVA_ASAN // there every piece gets a sheet of its own, so that using it too late is noticed
  size_t c = W->sheets ? W->sheets->size * 2 : 1 << 16; if (c > n) n = c;
#endif
  Sheet *s = malloc(sizeof(Sheet) + n); if (!s) rt_trap_(T_MEM, 0, 0, 0); s->next = W->sheets; s->size = n; s->used = 0; return W->sheets = s;
}
static inline void *lib_new(size_t n) {
#ifndef RELVA_ASAN
  n = (n + 15) & ~(size_t)15;
#endif
  Sheet *s = W->sheets; if (UNLIKELY(!s || s->size - s->used < n)) s = lib_sheet(n); void *p = (char *)(s + 1) + s->used; s->used += n; return p;
}
static void lib_tidy(World *w, int all) { // the newest sheet is the largest. It stays for the next frame
  Sheet *s = w->sheets, *keep = 0; if (!s) return;
#ifndef RELVA_ASAN
  if (!all) { keep = s; s = s->next; keep->next = 0; keep->used = 0; }
#endif
  while (s) { Sheet *n = s->next; free(s); s = n; } w->sheets = keep;
}
static const char *lib_give(P p) {
  i32 n = TLEN(p); if (!n) return ""; if (UNLIKELY(memchr(p + 8, 0, (size_t)n) != 0)) { lib_odd = 1; lib_wrong("the answer has a text with a zero byte in it, and for C the text would end there. Return the bytes as `[byte]` instead"); return ""; }
  char *s = lib_new((size_t)n + 1); memcpy(s, p + 8, (size_t)n); s[n] = 0; return s;
}
static inline P lib_take(const char *s) { return rt_text_of(s, (i64)strlen(s)); }

// ---------------------------------------------------------------- rows. Row numbers change with a commit, places don't. A place that is free again gives its next row another turn.
// Rows of a table from which nothing is ever deleted keep their numbers, so they need no place. Their turn is the one of the world.
static COLD void *lib_wider(void *p, size_t from, size_t to) { char *q = realloc(p, to); if (!q) rt_trap_(T_MEM, 0, 0, 0); memset(q + from, 0, to - from); return q; }
static COLD void lib_full(void) { lib_wrong("C can't hold more than 67 million rows of one world"); LIB_JUMP(lib_door); }
static void *lib_row(i32 t, u32 row) {
  i32 kind = lib_tables[t].kind; if (row == LIB_NIL) return 0; if (!kind) { if (UNLIKELY(row >= TURNS)) lib_full(); return (void *)(uintptr_t)lib_number(W->turn, W->slot, row + 1); }
  if (UNLIKELY(row >= W->at[t].cap)) { u32 c = row < 128 ? 256 : row < 0x40000000u ? row * 2 : 0x80000000u; W->at[t].place = lib_wider(W->at[t].place, (size_t)W->at[t].cap * 4, (size_t)c * 4); W->at[t].cap = c; }
  u32 *place = W->at[t].place, k = place[row]; if (k) return (void *)(uintptr_t)lib_number(W->held[k - 1].turn, W->slot, k); // the same row is always the same pointer
  i32 at = W->free; if (at >= 0) { W->free = W->held[at].next; rt_roots[at].kind = kind; rt_roots[at].v = row; }
  else {
    at = W->places; if (UNLIKELY((u32)at >= TURNS)) lib_full(); rt_root_push(kind, row); // C only runs while the program doesn't, so its places are always at the bottom of the list
    if (at >= W->ncap) { i32 c = W->ncap ? W->ncap * 2 : 64; W->held = lib_wider(W->held, (size_t)W->ncap * sizeof(Held), (size_t)c * sizeof(Held)); W->ncap = c; } W->held[at].turn = W->turn; W->places++;
  }
  Held *h = &W->held[at]; h->row = row; h->table = t; place[row] = (u32)at + 1; return (void *)(uintptr_t)lib_number(h->turn, W->slot, (u32)at + 1);
}
static inline u32 lib_find(i32 t, const void *p) { // the row's number, or none if it is gone, was never there, or is a row of another world
  i32 kind = lib_tables[t].kind; u32 k = ((u32)(uintptr_t)p & TURNS) - 1, turn = lib_turn_of(p); if (!p || lib_slot_of(p) != W->slot) return LIB_NIL;
  if (!kind) return turn == W->turn ? k : LIB_NIL; return k < (u32)W->places && W->held[k].turn == turn && rt_roots[k].kind == kind ? (u32)rt_roots[k].v : LIB_NIL;
}
static void lib_moved(void) { // after a commit
  i32 n = W->places, any = 0; Held *held = W->held; for (i32 k = 0; k < n; k++) if (rt_roots[k].kind && (u32)rt_roots[k].v != held[k].row) { W->at[held[k].table].place[held[k].row] = 0; any = 1; } if (!any) return;
  for (i32 k = 0; k < n; k++) if (rt_roots[k].kind && (u32)rt_roots[k].v != held[k].row) {
    Held *h = &held[k]; u32 r = (u32)rt_roots[k].v; if (r != LIB_NIL) { h->row = r; W->at[h->table].place[r] = (u32)k + 1; continue; }
    rt_roots[k].kind = 0; if (++h->turn > W->last) W->last = h->turn; if (h->turn < TURNS) { h->next = W->free; W->free = k; } // gone
  }
}
// Whether the row is there, in another world. Looking means changing worlds for a moment.
static COLD int lib_elsewhere(i32 t, const void *p) { World *here = W, *w = p ? lib_world_of(p) : 0; if (!w || w == here || w->state != LIB_RUNS) return 0; lib_to(w); int r = lib_find(t, p) != LIB_NIL; lib_to(here); return r; }
static COLD int lib_no_row(i32 t, const void *p) { const char *n = lib_tables[t].name; lib_say(!p ? lib_text(" needs %s, but got NULL", lib_tables[t].a_name) : lib_elsewhere(t, p) ? lib_text(" needs %s, but got %s of another world", lib_tables[t].a_name, lib_tables[t].a_name) : lib_text(": this %s is gone", n)); return 0; }
static inline int lib_is_row(i32 t, const void *p) { return LIKELY(lib_find(t, p) != LIB_NIL) || lib_no_row(t, p); }
static inline int lib_may_be_row(i32 t, const void *p) { return !p || LIKELY(lib_slot_of(p) == W->slot) || !lib_elsewhere(t, p) || lib_no_row(t, p); } // one that is gone counts as none
static inline u32 lib_look(i32 t, const void *p, const char *door) { // a row knows its world
  World *w = W; if (UNLIKELY(!w || lib_here == 1 || lib_busy || lib_slot_of(p) != w->slot)) {
    w = p ? lib_world_of(p) : 0; if (lib_busy || w && w->state == LIB_STOPPED) { lib_refuse(w ? (void *)(uintptr_t)lib_number(w->turn, w->slot, 0) : p, door); return LIB_NIL; } if (w) lib_to(w); }
  u32 r = w ? lib_find(t, p) : LIB_NIL; if (LIKELY(r != LIB_NIL)) return r;
  const char *n = lib_tables[t].name; lib_say(p ? lib_text("%s: this %s is gone. Ask %s_%s_gone first", door, n, lib_name, n) : lib_text("%s: needs %s, but got NULL", door, lib_tables[t].a_name)); lib_tell_world(w); return LIB_NIL;
}
static inline int lib_gone(i32 t, const void *p) { World *w = p ? lib_world_of(p) : 0; if (!w || w->state != LIB_RUNS || lib_busy) return 1; lib_to(w); return lib_find(t, p) == LIB_NIL; }

// ---------------------------------------------------------------- worlds. Each starts with nothing left over from the one that had its place before
static void lib_world_end(const void *world) {
  World *w = world ? lib_world_of(world) : 0; if (!w || w->turn != lib_turn_of(world)) return; if (lib_busy) { lib_refuse(world, "world_end"); return; } // ending it twice is fine, as with `free(NULL)`
  u32 turn = w->turn; lib_lines(w, 1); if (w->turn != turn) return; lib_to(w); // a handler may have ended it, or looked at another world
#ifdef RELVA_FINI
  if (w->state == LIB_RUNS) { relva_fini(); if (rt_live) { fflush(stdout); fprintf(stderr, "LEAK: %lld blocks still held\n", (long long)rt_live); abort(); } }
#endif
  relva_close(); while (rt_pieces.next != &rt_pieces) rt_give((P)(rt_pieces.next + 1)); lib_tidy(w, 1); W = 0; lib_here = 1;
  for (size_t t = 0; t < sizeof w->at / sizeof *w->at; t++) free(w->at[t].place); free(w->held); free(w->q); free(w->why); lib_say(0);
  u32 slot = w->slot, next = w->last + 1; memset(w, 0, sizeof *w); w->slot = slot; w->turn = next; // no pointer from this world will ever fit a row of the next one here
}
static int lib_world_running(const void *world) { World *w = world ? lib_world_of(world) : 0; return w && w->turn == lib_turn_of(world) && w->state == LIB_RUNS; }
static void lib_world_tidy(const void *world) { World *w = world ? lib_world_of(world) : 0; if (lib_busy) lib_refuse(world, "world_tidy"); else if (w && w->turn == lib_turn_of(world)) lib_tidy(w, 0); }
static void lib_world_threads(const void *world, int threads) { World *w = world ? lib_world_of(world) : 0; if (!w || w->turn != lib_turn_of(world)) return; w->threads = threads; if (w == W) rt_threads = threads; }
static void lib_end_late(void **world) { lib_world_end(*world); }
static void *lib_world_start(void (*print)(const char *, void *), void (*error)(const char *, void *), void *user, i64 seed) {
  if (lib_busy) { lib_say(lib_text("world_start: another call is still running. A library takes calls from one thread at a time")); lib_tell(error, user); return 0; }
  u32 k = 1; while (k < 4096 && lib_worlds[k] && (lib_worlds[k]->state != LIB_NONE || lib_worlds[k]->turn >= TURNS)) k++;
  if (k < 4096 && !lib_worlds[k] && (lib_worlds[k] = calloc(1, sizeof(World)))) { lib_worlds[k]->slot = k; lib_worlds[k]->turn = 1; }
  if (k == 4096 || !lib_worlds[k]) { lib_say(k == 4096 ? lib_text("world_start: there is no room for more than 4095 worlds at a time") : 0); lib_tell(error, user); return 0; }
  World *w = lib_worlds[k]; w->state = LIB_RUNS; w->last = w->turn; w->print = print; w->error = error; w->user = user; w->threads = 0; w->free = -1; rt_fresh(&w->rt);
  void *number = (void *)(uintptr_t)lib_number(w->turn, k, 0); __attribute__((cleanup(lib_end_late))) void *late = number; // if nobody gets this world, it ends, also when a handler throws
  lib_to(w); if (seed) rt_seed(seed); lib_enter(number, "world_start"); if (LIB_MARK(lib_door)) { lib_fell(); return 0; } relva_open(); relva_begin(); lib_left("world_start"); late = 0; return number;
}
#undef COLD // a program may call something of its own by these names
#undef TURNS
