// A `par for` that tries things and takes them back. Every trial changes the real tables, so threads would get in each other's way.
// So each worker gets a small world of its own. The compiler knows which columns a trial can change: a worker copies those, and only those. Everything else it reads where it is.
// The workers are the only ones that run then, so what they share stays as it is. Texts and lists of the program are only lent to them: a worker neither counts nor frees them, and
// what it makes itself comes from its own range of addresses, which goes back in one piece at the end.
//
// What a turn may leave behind, some numbers in its own row and something added to a sum, goes back through a block of memory with room for every row.
// The order never shows. The first thread puts the rows back from first to last, and adds up the sums in that order too. If a worker stops with an error, or can't be started,
// nothing of its last piece has happened: the first thread then does that piece itself, and so says exactly what a plain `for` would have said.
//
// A program uses as many workers as OpenMP would, also on a Mac. A library starts threads only if its user asked for them, with `world_threads`.
#include <setjmp.h>
#include <stdbool.h>
#ifdef _WIN32
#include <process.h>
SYS U4 WaitForSingleObject(void *h, U4 ms);
SYS int CloseHandle(void *h);
#define KID_MARK(place) _setjmp(place, 0)
#define KID_JUMP(place) longjmp(place, 1)
#define KID_RANGE(n) rt_pages(n)
#define KID_OPEN(p, n) rt_pages_open(p, n)
#else
#include <pthread.h>
#include <signal.h>
#define KID_MARK(place) _setjmp(place)
#define KID_JUMP(place) _longjmp(place, 1) // these two belong together. On a Mac, `longjmp` would bring back which signals to wait for, and nobody has noted that
static inline P rt_kid_range(size_t n) { P p = mmap(0, n, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0); return p == MAP_FAILED ? 0 : p; } // a page gets memory when it is first used
#define KID_RANGE(n) rt_kid_range(n)
#define KID_OPEN(p, n) 1
#endif
#ifdef _OPENMP
int omp_get_max_threads(void);
#define rt_cores omp_get_max_threads
#elif defined(__APPLE__) && !defined(RELVA_ASAN)
static __attribute__((unused)) int rt_cores(void) { // Apple's compiler has no OpenMP, but these workers don't need it
  char *t = getenv("OMP_NUM_THREADS"); int n = t ? atoi(t) : 0; if (n < 1) n = (int)sysconf(_SC_NPROCESSORS_ONLN); return n < 1 ? 1 : n;
}
#else
#define rt_cores() 1
#endif
typedef struct Split Split;
struct Split {
  i32 n, lo, hi, first, chunk, at; // rows lo to hi are up now. The workers share out everything from `first` in pieces of `chunk` rows, and `at` is the piece that is up
  bool alone, shared, got; // no workers any more; there were workers; these rows were done by a worker
  i32 next, stop; // the piece that the next worker takes, and whether one of them stopped with an error
  i64 row, size, weight, rows, room; P share, out; u8 *done; f64 t0; // `row`: what a row hands back. `weight`: what a worker has to copy, both in bytes. `rows`: how many rows its columns have addresses for. `room`: all those addresses. `out`: where the rows that are up now left what they hand back
  void (*kid)(Split *); const void *with; // what a worker does, and the variables around the loop
};
#define KID_STACK ((size_t)1 << 24)
#define KID_SPARE ((size_t)1 << 18) // a function that can call itself stops when less than this is left. It is enough for every function that can't
static f64 rt_split_time(void) {
#ifdef _WIN32
  return rt_clock();
#else
  struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (f64)t.tv_sec + (f64)t.tv_nsec * 1e-9;
#endif
}

#define KID_GAP ((i64)1 << 21)

// ---------------------------------------------------------------- the memory of a worker: blocks of 2^c bytes from its own range
static COLD _Noreturn void rt_kid_stops(void) { KID_JUMP(*(jmp_buf *)rt_own->door); }
static COLD P rt_kid_more(i64 sz) {
  size_t have = (size_t)(rt_end - rt_own->lo), want = (size_t)(rt_bump - rt_own->lo) + (size_t)sz, to = have ? have * 2 : (size_t)1 << 20; while (to < want) to *= 2;
  if (to > RT_ARENA || !KID_OPEN(rt_end, to - have)) rt_kid_stops(); rt_end = rt_own->lo + to; P p = rt_bump; rt_bump += sz; return p;
}
static P rt_kid_alloc(i64 n) {
  int c = rt_class((u64)n); P p = rt_bins[c]; if (LIKELY(p != 0)) { rt_bins[c] = *(P_ *)p; return p; }
  i64 sz = (i64)1 << c; if (UNLIKELY(rt_end - rt_bump < sz)) return rt_kid_more(sz); p = rt_bump; rt_bump += sz; return p;
}
static void rt_kid_free(P p, i64 n) { if (RT_LENT(p)) return; int c = rt_class((u64)n); *(P_ *)p = rt_bins[c]; rt_bins[c] = p; }

// ---------------------------------------------------------------- the columns of a worker, each in a range of its own, as in the program itself. They follow the blocks above
typedef struct { Own own; P next; i64 rows; } Kid0;
static void rt_kid_open(P b, i64 w, i64 from, i64 to) { // a trial that makes more rows than there are addresses for is left to the first thread
  size_t p = RT_PAGE_LOW(b), a = from ? RT_PAGE_UP((size_t)b + (size_t)(from * w)) : p, z = RT_PAGE_UP((size_t)b + (size_t)(to * w));
  if (to > ((Kid0 *)rt_own)->rows || (z > a && !KID_OPEN((P)a, z - a))) rt_kid_stops();
#ifdef MADV_HUGEPAGE
  if (z - p >= (4u << 20)) madvise((P)p, z - p, MADV_HUGEPAGE);
#endif
}
static __attribute__((unused)) P rt_kid_col(P from, i64 w, i32 n, i32 cap, i32 k) { // a copy of a column with n rows, and room for `cap`
  Kid0 *me = (Kid0 *)rt_own; P p = me->next + RT_ASIDE(k); me->next += me->rows * w + KID_GAP; if (cap) rt_kid_open(p, w, 0, cap); if (n) memcpy(p, from, (size_t)(n * w)); return p;
}
static __attribute__((unused)) P rt_kid_grow(P b, i64 w, i32 from, i32 to) { rt_kid_open(b, w, from, to); return b; }
static __attribute__((unused)) P rt_kid_copy(P from, i64 n) { if (!from) return 0; P p = rt_kid_alloc(n); memcpy(p, from, (size_t)n); return p; } // a block that a trial changes in place
static __attribute__((unused)) P rt_kid_list(P from, i64 w) { return rt_kid_copy(from, from ? 8 + LCAP(from) * w : 0); }

// ---------------------------------------------------------------- workers
#ifdef _WIN32
static unsigned __stdcall
#else
static void *
#endif
rt_kid_main(void *p) {
  Split *s = p; Kid0 me; jmp_buf door; memset(&me, 0, sizeof me); me.own.cur = &me.own.out; me.own.door = &door; size_t room = RT_ARENA + (size_t)s->room; P range = KID_RANGE(room);
  if (range) {
    me.own.lo = me.own.bump = me.own.end = range; me.next = range + RT_ARENA; me.rows = s->rows; rt_own = &me.own;
#if !defined(RELVA_LIB) && !defined(_WIN32) && !defined(RELVA_ASAN) // the address sanitizer has a signal stack of its own for every thread
    rt_guard();
#endif
    if (!KID_MARK(door)) s->kid(s); else __atomic_store_n(&s->stop, 1, __ATOMIC_RELAXED);
    rt_own = &rt_first; rt_pages_end(range, room);
  }
  return 0;
}
static COLD void rt_split_start(Split *s, int workers) {
  i32 left = s->n - s->at; if (workers > left) workers = left;
  i32 chunk = left / (workers * 16); if (chunk < 1) chunk = 1; i32 pieces = (left + chunk - 1) / chunk;
  s->size = (i64)left * s->row; s->alone = true; P m = calloc((size_t)(s->size + pieces), 1); if (!m) return;
  s->share = m; s->done = (u8 *)m + s->size; s->first = s->at; s->chunk = chunk; int k = 0;
#ifdef _WIN32
  void *kid[64]; for (; k < workers; k++) { kid[k] = (void *)_beginthreadex(0, (unsigned)KID_STACK, rt_kid_main, s, 0x10000 /* only the addresses, not the memory */, 0); if (!kid[k]) break; }
  for (int i = 0; i < k; i++) { WaitForSingleObject(kid[i], 0xFFFFFFFFu); CloseHandle(kid[i]); }
#else
  pthread_t kid[64]; pthread_attr_t a; sigset_t all, was; pthread_attr_init(&a); pthread_attr_setstacksize(&a, KID_STACK); sigfillset(&all); sigdelset(&all, SIGSEGV); sigdelset(&all, SIGBUS);
#ifdef RELVA_PROFILE
  sigdelset(&all, SIGPROF);
#endif
  pthread_sigmask(SIG_SETMASK, &all, &was); // signals go to the threads that were there before
  for (; k < workers; k++) if (pthread_create(&kid[k], &a, rt_kid_main, s)) break;
  pthread_sigmask(SIG_SETMASK, &was, 0); pthread_attr_destroy(&a); for (int i = 0; i < k; i++) pthread_join(kid[i], 0);
#endif
  if (k) { s->shared = true; s->at = 0; } else free(m);
}
static __attribute__((unused)) int rt_split_fit(Split *s, int workers) { // how many copies fit into half of the memory that is free
  if (workers > 64) workers = 64;
#ifdef __linux__
  if (s->weight * workers > (i64)1 << 28) {
    FILE *f = fopen("/proc/meminfo", "r"); char l[128]; long long kb = 0; if (!f) return 1; while (fgets(l, sizeof l, f) && sscanf(l, "MemAvailable: %lld", &kb) != 1); fclose(f);
    if ((f64)workers > (f64)kb * 512 / (f64)s->weight) workers = (int)((f64)kb * 512 / (f64)s->weight); if (workers < 1) workers = 1;
  }
#endif
  return workers;
}
static inline __attribute__((unused)) void rt_split_begin(Split *s, i32 n, i64 row, i64 weight, i64 width, i64 cols, i64 cap, void (*kid)(Split *), const void *with) { // `width`: bytes in a row of all the columns that a worker copies. `cap`: at least the rows that each of them has room for
  memset(s, 0, sizeof *s); s->rows = cap > (i64)1 << 22 ? (i64)RT_ROWS : (i64)1 << 24; s->room = width * s->rows + cols * KID_GAP; s->n = n; s->row = row; s->weight = weight; s->kid = kid; s->with = with; }
static inline void rt_split_piece(Split *s, i32 at, i32 *lo, i32 *hi, P *out) { i64 a = s->first + (i64)at * s->chunk; *lo = (i32)a; *hi = s->n - a > s->chunk ? (i32)a + s->chunk : s->n; *out = s->share + (i64)at * s->chunk * s->row; }
// Which rows are next? False when there are none left.
static __attribute__((unused)) bool rt_split_next(Split *s) {
  if (!s->alone && s->n - s->at > 1) { // are the rows left worth a few threads, and the copies they need? The first ones tell how long a row takes
#ifdef RELVA_SPLIT_NOW
    int workers = RELVA_SPLIT_NOW; if (workers < 1) s->alone = true; else rt_split_start(s, workers); // the tests don't wait for the clock
#else
#ifdef RELVA_LIB
    int workers = rt_threads;
#else
    int workers = rt_cores();
#endif
    if (workers < 2) s->alone = true;
    else {
      // Only the latest rows count, because the very first ones take much longer. A copy takes about a third of a nanosecond for each byte, and has to pay off twice over. The more there is to copy, the longer this looks first
      f64 now = rt_split_time(), took = now - s->t0, left = took / (s->hi - s->lo + !s->at) * (s->n - s->at); s->t0 = now; workers = rt_split_fit(s, workers);
      if (s->at > 1 && took > 3e-5 + (f64)s->weight * 3e-11 && left * (workers - 1) / workers > 3e-4 + workers * 6e-5 + (f64)s->weight * 7e-10) rt_split_start(s, workers);
    }
#endif
  }
  if (s->shared) {
    if (s->first + (i64)s->at * s->chunk >= s->n) { free(s->share); return false; }
    rt_split_piece(s, s->at, &s->lo, &s->hi, &s->out); s->got = s->done[s->at++]; return true;
  }
  if (s->at >= s->n) return false;
  s->lo = s->at; i32 k = s->alone ? s->n : s->at ? s->at : 1; s->hi = s->n - s->lo > k ? s->lo + k : s->n; s->at = s->hi; return true;
}
// The same for a worker. `at` is the piece it has just done, or -1
static __attribute__((unused)) bool rt_kid_next(Split *s, i32 *at, i32 *lo, i32 *hi, P *out) {
  if (*at >= 0) s->done[*at] = 1; if (__atomic_load_n(&s->stop, __ATOMIC_RELAXED)) return false;
  *at = __atomic_fetch_add(&s->next, 1, __ATOMIC_RELAXED); if (s->first + (i64)*at * s->chunk >= s->n) return false; rt_split_piece(s, *at, lo, hi, out); return true;
}
// One column, with `w` bytes for each row and `gap` bytes from one row to the next: from a worker to the block (`out`), or from there to the program
static inline __attribute__((unused)) void rt_split_cells(P block, P base, i64 gap, i64 w, i32 lo, i32 hi, bool out) {
  P p = base + lo * gap; for (i32 i = lo; i < hi; i++, block += w, p += gap) if (out) memcpy(block, p, (size_t)w); else memcpy(p, block, (size_t)w);
}
