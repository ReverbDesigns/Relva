// The half of a C library that is the same for every program. It comes after rt.c, and the doors that src/emit_lib.js writes come after it.
// That file also sets LIB_NAME, what all names begin with, and LIB_TABLES, the tables whose rows C can hold.
// What it looks after:
//   - A program that stops hands the call back to C with a message. It never ends or harms the program around it on its own.
//   - A row in C is a pointer that nobody ever follows: the number of a place in the runtime's list of links in use, and which row in turn has that place.
//     Every `commit` repairs that list. A pointer to a row that is gone is recognized, however old it is, so C has nothing to free and nothing can dangle.
//   - Texts and lists that calls give to C live until C tidies up, all of them together.
#define LIB_NIL 0xFFFFFFFFu
#define LIB_OUT __attribute__((visibility("default"))) // nothing else in here can be seen from outside
enum { LIB_NONE, LIB_RUNS, LIB_STOPPED };
static int lib_state, lib_busy, lib_saying, lib_odd; static u32 lib_world; static jmp_buf lib_door; static void (*lib_error)(const char *);
static const char lib_name[] = LIB_NAME; static void relva_open(void), relva_begin(void), relva_close(void);

// ---------------------------------------------------------------- messages. The place that an error names is put together from the inside out: `cats` + [3] + .name + needs text
static char *lib_msg, *lib_why; // what went wrong last, and what stopped the world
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
static COLD void lib_tell(void) {
  fflush(stdout); if (!lib_error) { fprintf(stderr, "%s\n", lib_said_last()); fflush(stderr); abort(); } // nobody to tell: a mistake ends everything, as a failed `assert` does in C
  __attribute__((cleanup(lib_let_go))) char *own = lib_msg; lib_msg = 0; lib_error(own ? own : "out of memory"); // a C++ handler may throw, and it may start a new world
}
static COLD _Noreturn void rt_trap_(i32 code, i32 line, i64 a, i64 b) {
  static const char *const what[] = { [T_NONE] = "`!` was used on `none`", [T_DIV] = "division by zero", [T_ASSERT] = "this assert is false", [T_DUP] = "a row with this key already exists",
    [T_OVERFLOW] = "the number got too big for its type", [T_MEM] = "out of memory", [T_STACK] = "too much recursion: a function kept calling itself" };
  if (code == T_INDEX) lib_say(lib_text("index %lld is outside a list of length %lld", (long long)a, (long long)b)); else if (code == T_RANGE) lib_say(lib_text("a size or count of %lld is not possible", (long long)a));
  else if (code == T_FAIL) lib_say(lib_text("%.*s", (int)b, (const char *)(intptr_t)a)); else lib_wrong(what[code]);
  if (line & 0xFFFFFF) lib_say(lib_text("%s (line %d of %s)", lib_said_last(), line & 0xFFFFFF, rt_files[line >> 24]));
  longjmp(lib_door, 1);
}

// ---------------------------------------------------------------- what the program prints: whole lines, handed over when the call is done. A handler may call the program again
static char *lib_q; static size_t lib_qn, lib_qat, lib_qcap;
static void lib_quiet(int *on) { (void)on; lib_saying = 0; }
static void lib_lines(int last) {
  if (lib_saying) return; __attribute__((cleanup(lib_quiet), unused)) int on = lib_saying = 1; // called from a handler: the lines wait their turn
  while (lib_print && lib_qat < lib_qn) {
    char *a = lib_q + lib_qat, *z = memchr(a, '\n', lib_qn - lib_qat); if (!z && !last) break; size_t n = z ? (size_t)(z - a) : lib_qn - lib_qat, k = 0;
    __attribute__((cleanup(lib_let_go))) char *line = malloc(n + 1); if (!line) break; for (size_t i = 0; i < n; i++) if (a[i]) line[k++] = a[i]; line[k] = 0; // a text ends at a zero byte in C, so those are left out
    lib_qat += n + (z != 0); lib_print(line);
  }
  if (lib_qat) { memmove(lib_q, lib_q + lib_qat, lib_qn - lib_qat); lib_qn -= lib_qat; lib_qat = 0; }
}
static void lib_said(void) {
  if (LIKELY(!rt_out.n)) return; if (!lib_print) { rt_flush(); return; } size_t n = (size_t)rt_out.n;
  if (lib_qn + n > lib_qcap) { size_t c = (lib_qn + n) * 2; char *q = realloc(lib_q, c); if (q) { lib_q = q; lib_qcap = c; } else n = 0; } if (n) memcpy(lib_q + lib_qn, rt_out.p, n); lib_qn += n; rt_out.n = 0; lib_lines(0);
}

// ---------------------------------------------------------------- calls
// A function that can call itself looks at the stack first (see emit_c.js). The stack is the caller's, so its size has to be found out, once per thread.
static P lib_lo, lib_hi;
static COLD void lib_stack(P sp) {
  pthread_attr_t a; void *lo = 0; size_t n = 0; if (!pthread_getattr_np(pthread_self(), &a)) { pthread_attr_getstack(&a, &lo, &n); pthread_attr_destroy(&a); }
  size_t spare = 1 << (sizeof(P) == 8 ? 16 : 15);
#ifdef RELVA_ASAN
  spare *= 4;
#endif
  if (sp >= (P)lo && sp < (P)lo + n) { lib_lo = lo; lib_hi = (P)lo + n; rt_low = lib_lo + (n / 4 < spare ? n / 4 : spare); }
  else { lib_lo = sp - 65536; lib_hi = sp + 65536; rt_low = 0; } // a fiber on a stack of its own: nobody knows where that ends
}
static COLD int lib_refuse(const char *door) {
  if (lib_busy) lib_say(lib_text("%s: another call is still running. A world takes calls from one thread at a time", door));
  else if (lib_state == LIB_STOPPED) lib_say(lib_text("%s: this world stopped earlier, so it takes no more calls: %s", door, lib_why ? lib_why : "out of memory"));
  else lib_say(lib_text("%s: there is no world yet. Call %s_world_start first", door, lib_name));
  lib_tell(); return 0;
}
static inline int lib_enter(const char *door) {
  if (UNLIKELY(lib_state != LIB_RUNS || lib_busy)) return lib_refuse(door); lib_busy = 1;
  P sp = (P)__builtin_frame_address(0); if (UNLIKELY(sp < lib_lo || sp >= lib_hi)) lib_stack(sp); return 1;
}
static COLD void lib_refused(const char *door) { lib_busy = 0; lib_say(lib_text("%s: %s", door, lib_said_last())); lib_tell(); } // C passed something that doesn't fit: nothing has happened yet, and the world goes on
static COLD void lib_after(void) { char *own = lib_msg; lib_msg = 0; lib_said(); lib_say(own); lib_tell(); } // first what was printed before it, then the error
static COLD void lib_fell(void) { lib_state = LIB_STOPPED; lib_busy = lib_odd = 0; free(lib_why); lib_why = lib_text("%s", lib_said_last()); lib_after(); }
static inline int lib_left(const char *door) { // whether C can hold the answer
  lib_busy = 0; if (UNLIKELY(lib_odd)) { lib_odd = 0; lib_say(lib_text("%s: %s", door, lib_said_last())); lib_after(); return 0; } lib_said(); return 1;
}

// ---------------------------------------------------------------- what calls give to C stays on these sheets until C tidies up
typedef struct Sheet { struct Sheet *next; size_t size, used; } __attribute__((aligned(16))) Sheet;
static Sheet *lib_sheets;
static COLD Sheet *lib_sheet(size_t n) {
#ifndef RELVA_ASAN // there every piece gets a sheet of its own, so that using it too late is noticed
  size_t c = lib_sheets ? lib_sheets->size * 2 : 1 << 16; if (c > n) n = c;
#endif
  Sheet *s = malloc(sizeof(Sheet) + n); if (!s) rt_trap_(T_MEM, 0, 0, 0); s->next = lib_sheets; s->size = n; s->used = 0; return lib_sheets = s;
}
static inline void *lib_new(size_t n) {
#ifndef RELVA_ASAN
  n = (n + 15) & ~(size_t)15;
#endif
  Sheet *s = lib_sheets; if (UNLIKELY(!s || s->size - s->used < n)) s = lib_sheet(n); void *p = (char *)(s + 1) + s->used; s->used += n; return p;
}
static void lib_tidy(int all) { // the newest sheet is the largest. It stays for the next frame
  Sheet *s = lib_sheets, *keep = 0; if (!s) return;
#ifndef RELVA_ASAN
  if (!all) { keep = s; s = s->next; keep->next = 0; keep->used = 0; }
#endif
  while (s) { Sheet *n = s->next; free(s); s = n; } lib_sheets = keep;
}
static const char *lib_give(P p) {
  i32 n = TLEN(p); if (!n) return ""; if (UNLIKELY(memchr(p + 8, 0, (size_t)n) != 0)) { lib_odd = 1; lib_wrong("the answer has a text with a zero byte in it, and for C the text would end there. Return the bytes as `[byte]` instead"); return ""; }
  char *s = lib_new((size_t)n + 1); memcpy(s, p + 8, (size_t)n); s[n] = 0; return s;
}
static inline P lib_take(const char *s) { return rt_text_of(s, (i64)strlen(s)); }

// ---------------------------------------------------------------- rows. Row numbers change with a commit, places don't. A place that is free again gives its next row another turn.
// Rows of a table from which nothing is ever deleted keep their numbers, so they need no place. Their turn is the number of the world.
typedef struct { const char *name, *a_name; i32 kind; u32 *place; u32 cap; } LibTable; // `place`: row number -> place + 1
typedef struct { u32 turn, row; i32 table, next; } Held;
static LibTable lib_tables[] = { LIB_TABLES { 0 } }; static Held *lib_held; static i32 lib_places, lib_ncap, lib_free = -1; static u32 lib_turn = 1;
static COLD void *lib_wider(void *p, size_t from, size_t to) { char *q = realloc(p, to); if (!q) rt_trap_(T_MEM, 0, 0, 0); memset(q + from, 0, to - from); return q; }
static void *lib_row(i32 t, u32 row) {
  LibTable *x = &lib_tables[t]; if (row == LIB_NIL) return 0; if (!x->kind) return (void *)(uintptr_t)((u64)lib_world << 32 | ((u64)row + 1));
  if (UNLIKELY(row >= x->cap)) { u32 c = row < 128 ? 256 : row < 0x40000000u ? row * 2 : 0x80000000u; x->place = lib_wider(x->place, (size_t)x->cap * 4, (size_t)c * 4); x->cap = c; }
  u32 k = x->place[row]; if (k) return (void *)(uintptr_t)((u64)lib_held[k - 1].turn << 32 | k); // the same row is always the same pointer
  i32 at = lib_free; if (at >= 0) { lib_free = lib_held[at].next; rt_roots[at].kind = x->kind; rt_roots[at].v = row; }
  else {
    at = lib_places; rt_root_push(x->kind, row); // C only runs while the program doesn't, so its places are always at the bottom of the list
    if (at >= lib_ncap) { i32 c = lib_ncap ? lib_ncap * 2 : 64; lib_held = lib_wider(lib_held, (size_t)lib_ncap * sizeof(Held), (size_t)c * sizeof(Held)); lib_ncap = c; } lib_held[at].turn = lib_turn; lib_places++;
  }
  Held *h = &lib_held[at]; h->row = row; h->table = t; x->place[row] = (u32)at + 1; return (void *)(uintptr_t)((u64)h->turn << 32 | ((u64)at + 1));
}
static inline u32 lib_find(i32 t, const void *p) { // the row's number, or none if it is gone or was never there
  LibTable *x = &lib_tables[t]; u64 v = (u64)(uintptr_t)p; u32 k = (u32)v - 1, turn = (u32)(v >> 32); if (!v) return LIB_NIL;
  if (!x->kind) return turn == lib_world ? k : LIB_NIL; return k < (u32)lib_places && lib_held[k].turn == turn && rt_roots[k].kind == x->kind ? (u32)rt_roots[k].v : LIB_NIL;
}
static void lib_moved(void) { // after a commit
  i32 n = lib_places, any = 0; for (i32 k = 0; k < n; k++) if (rt_roots[k].kind && (u32)rt_roots[k].v != lib_held[k].row) { lib_tables[lib_held[k].table].place[lib_held[k].row] = 0; any = 1; } if (!any) return;
  for (i32 k = 0; k < n; k++) if (rt_roots[k].kind && (u32)rt_roots[k].v != lib_held[k].row) {
    Held *h = &lib_held[k]; u32 r = (u32)rt_roots[k].v; if (r != LIB_NIL) { h->row = r; lib_tables[h->table].place[r] = (u32)k + 1; continue; }
    rt_roots[k].kind = 0; if (++h->turn != LIB_NIL) { h->next = lib_free; lib_free = k; } // gone
  }
}
static COLD int lib_no_row(i32 t, const void *p) { lib_say(p ? lib_text(": this %s is gone", lib_tables[t].name) : lib_text(" needs %s, but got NULL", lib_tables[t].a_name)); return 0; }
static inline int lib_is_row(i32 t, const void *p) { return LIKELY(lib_find(t, p) != LIB_NIL) || lib_no_row(t, p); }
static inline u32 lib_look(i32 t, const void *p, const char *door) {
  if (UNLIKELY(lib_state != LIB_RUNS || lib_busy)) { lib_refuse(door); return LIB_NIL; } u32 r = lib_find(t, p);
  if (UNLIKELY(r == LIB_NIL)) { lib_say(p ? lib_text("%s: this %s is gone. Ask %s_%s_gone first", door, lib_tables[t].name, lib_name, lib_tables[t].name) : lib_text("%s: needs %s, but got NULL", door, lib_tables[t].a_name)); lib_tell(); } return r;
}
static inline int lib_gone(i32 t, const void *p) { return lib_state != LIB_RUNS || lib_find(t, p) == LIB_NIL; }

// ---------------------------------------------------------------- one world after the other. Each starts with nothing left over from the one before
static void lib_world_end(void) {
  if (lib_busy) { lib_refuse("world_end"); return; } if (lib_state != LIB_NONE) lib_lines(1); if (lib_state == LIB_NONE) return; // the second look is for a handler that ended it
#ifdef RELVA_FINI
  if (lib_state == LIB_RUNS) { relva_fini(); if (rt_live) { fflush(stdout); fprintf(stderr, "LEAK: %lld blocks still held\n", (long long)rt_live); abort(); } }
#endif
  for (i32 k = 0; k < lib_places; k++) if (lib_held[k].turn >= lib_turn) lib_turn = lib_held[k].turn + 1; // no pointer from this world will ever fit a row of the next
  for (LibTable *x = lib_tables; x->name; x++) { free(x->place); x->place = 0; x->cap = 0; } free(lib_held); lib_held = 0; lib_places = lib_ncap = 0; lib_free = -1;
  relva_close(); while (rt_pieces.next != &rt_pieces) rt_give((P)(rt_pieces.next + 1));
#ifndef RELVA_ASAN
  memset(rt_bins, 0, sizeof rt_bins); rt_bump = rt_end = 0;
#endif
  Buf none = { 0, 0, 0 }; rt_out = rt_sb = none; rt_cur = &rt_out; rt_live = rt_cut_at = rt_mark = 0; rt_held = rt_okv = 0; rt_roots = 0; rt_nroots = rt_croots = 0; rt_rng = RT_FIRST; rt_fb = 0; rt_fw = rt_fh = 360;
  free(lib_q); lib_q = 0; lib_qn = lib_qat = lib_qcap = 0; free(lib_why); lib_why = 0; lib_say(0); lib_tidy(1); lib_state = LIB_NONE;
}
static int lib_world_start(void (*print)(const char *), void (*error)(const char *), i64 seed) {
  if (lib_busy) return lib_refuse("world_start"); lib_world_end(); lib_print = print; lib_error = error; lib_world++; if (seed) rt_seed(seed); lib_state = LIB_RUNS;
  lib_enter("world_start"); if (_setjmp(lib_door)) { lib_fell(); return 0; } relva_open(); relva_begin(); return lib_left("world_start");
}
#undef COLD // a program may call something of its own that
