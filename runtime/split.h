// A `par for` that tries things and takes them back. Every trial changes the real tables, so threads would get in each other's way.
// Instead, each worker is a copy of the whole process. The system copies only the pages of memory that a trial really touches, and nobody sees them but that worker.
// What a turn may leave behind, some numbers in its own row and something added to a sum, goes back through memory that all of them share.
//
// The order never shows. The first process puts the rows back from first to last, and adds up the sums in that order too. If a worker stops with an error, or can't be started,
// nothing of its last piece has happened: the first process then does that piece itself, and so says exactly what a plain `for` would have said.
//
// Where a process can't be copied, as on Windows, the rows take turns.
#include <stdbool.h>
#ifndef _WIN32
#include <errno.h>
#include <sys/wait.h>
#include <sys/resource.h>
#ifdef __linux__
#include <sys/prctl.h>
#endif
#endif
#ifdef _OPENMP
int omp_get_max_threads(void); void omp_set_num_threads(int);
#endif
typedef struct {
  i32 n, lo, hi, first, chunk, at; // rows lo to hi are up now. The workers share out everything from `first` in pieces of `chunk` rows, and `at` is the piece that is up
  bool kid, got, alone, shared; // this is a worker; these rows were done by a worker; no workers any more; there were workers
  i64 row, off, size; P share; i32 *next; u8 *done; f64 t0;
} Split;
static f64 rt_split_time(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (f64)t.tv_sec + (f64)t.tv_nsec * 1e-9; }
static __attribute__((unused)) void rt_split_begin(Split *s, i32 n, i64 row) { memset(s, 0, sizeof *s); s->n = n; s->row = row; s->alone = rt_kid != 0; }
#ifndef _WIN32
static COLD void rt_split_start(Split *s, int workers) {
  i32 left = s->n - s->at; if (workers > 64) workers = 64; if (workers > left) workers = left;
  i32 chunk = left / (workers * 16); if (chunk < 1) chunk = 1; i32 pieces = (left + chunk - 1) / chunk;
  s->size = left * s->row + pieces + 64; P m = mmap(0, (size_t)s->size, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0); if (m == MAP_FAILED) { s->alone = true; return; }
  s->share = m; s->next = (i32 *)(m + ((s->size - 8) & ~7ll)); s->done = (u8 *)m + left * s->row; s->first = s->at; s->chunk = chunk; s->shared = s->alone = true;
  pid_t kid[64]; int k = 0;
  for (; k < workers; k++) {
    kid[k] = fork(); if (kid[k] < 0) break;
    if (!kid[k]) {
      rt_kid = 1; rt_kid_stop = s->next + 1; s->kid = true;
#ifdef __linux__
      prctl(PR_SET_PDEATHSIG, SIGKILL);
#endif
#ifdef _OPENMP
      omp_set_num_threads(1);
#endif
      return;
    }
  }
  // A worker that stops with an error ends the program, so nobody waits for the others then: one of them may be in a row that a plain `for` never reaches, and that never ends
  for (int going = k; going;) {
    pid_t p = waitpid(-1, 0, 0); if (p < 0) { if (errno == EINTR) continue; break; }
    int i = 0; while (i < k && kid[i] != p) i++; if (i == k) continue;
    kid[i] = 0; going--; if (__atomic_load_n(s->next + 1, __ATOMIC_RELAXED)) for (i = 0; i < k; i++) if (kid[i]) kill(kid[i], SIGKILL);
  }
  s->at = 0;
}
#endif
// Which rows are next? False when there are none left. A worker never gets that far.
static __attribute__((unused)) bool rt_split_next(Split *s) {
  s->off = 0;
  if (!s->alone && s->n - s->at > 1) { // are the rows left worth copying the process for? The first ones tell how long a row takes
#ifdef _WIN32
    s->alone = true;
#elif defined(RELVA_SPLIT_NOW)
    rt_split_start(s, RELVA_SPLIT_NOW); // the tests don't wait for the clock
#elif defined(_OPENMP)
    f64 now = rt_split_time(), left; int workers = omp_get_max_threads(); if (!s->at) s->t0 = now; else left = (now - s->t0) / s->at * (s->n - s->at);
    if (workers < 2) s->alone = true;
    else if (s->at && now - s->t0 > 1e-4 && left > 1e-3) { struct rusage u; getrusage(RUSAGE_SELF, &u); if (left > 1e-3 + 2 * workers * (1e-4 + (f64)u.ru_maxrss * 7e-9)) rt_split_start(s, workers); } // ru_maxrss: the memory in KB. Copying its map takes most of the time
#else
    s->alone = true;
#endif
  }
  if (s->kid) {
    if (__atomic_load_n(rt_kid_stop, __ATOMIC_RELAXED)) _exit(0);
    s->at = __atomic_fetch_add(s->next, 1, __ATOMIC_RELAXED); i64 lo = s->first + (i64)s->at * s->chunk; if (lo >= s->n) _exit(0);
    s->lo = (i32)lo; s->hi = s->n - s->lo > s->chunk ? s->lo + s->chunk : s->n; return true;
  }
  if (s->shared) {
    i64 lo = s->first + (i64)s->at * s->chunk; if (lo >= s->n) {
#ifndef _WIN32
      munmap(s->share, (size_t)s->size);
#endif
      return false;
    }
    s->lo = (i32)lo; s->hi = s->n - s->lo > s->chunk ? s->lo + s->chunk : s->n; s->got = __atomic_load_n(&s->done[s->at++], __ATOMIC_ACQUIRE); return true;
  }
  if (s->at >= s->n) return false;
  s->lo = s->at; i32 k = s->alone ? s->n : s->at ? s->at : 1; s->hi = s->n - s->lo > k ? s->lo + k : s->n; s->at = s->hi; return true;
}
// Where a worker leaves what row i adds to sum number k
static __attribute__((unused)) P rt_split_part(Split *s, i32 k, i64 i) { return s->share + ((i64)k * (s->n - s->first) + (i - s->first)) * 8; }
// One column, with `w` bytes for each row and `gap` bytes from one row to the next: out of a worker, or into the first process
static __attribute__((unused)) void rt_split_cells(Split *s, i32 parts, P base, i64 gap, i64 w) {
  if (!s->kid && !s->got) return; i64 all = s->n - s->first; if (!s->off) s->off = parts * 8 * all;
  P m = s->share + s->off + (s->lo - s->first) * w, p = base + s->lo * gap; s->off += all * w;
  for (i32 i = s->lo; i < s->hi; i++, m += w, p += gap) if (s->kid) memcpy(m, p, (size_t)w); else memcpy(p, m, (size_t)w);
}
static __attribute__((unused)) void rt_split_end(Split *s) { if (s->kid) __atomic_store_n(&s->done[s->at], 1, __ATOMIC_RELEASE); }
