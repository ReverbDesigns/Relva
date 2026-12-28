// Relva runtime. One source for both worlds:
//   native: included at the top of the generated C, so everything can be inlined
//   browser: compiled once to WebAssembly and shared by every program
//   library (RELVA_LIB): native, but inside somebody else's program. It never ends that program, takes no signals, and gives everything back. See lib.c
// It holds the few things the language cannot express: memory blocks, text, number formatting, sorting.
#if !defined(__wasm__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stddef.h>
typedef int32_t i32; typedef uint32_t u32; typedef int64_t i64; typedef uint64_t u64; typedef double f64; typedef float f32;
typedef unsigned char u8; typedef char *P;
// The same numbers where memory is copied in larger pieces than it was written in. Otherwise a C compiler may think that a copy of floats as integers has nothing to do with the floats, and move it to a place before they are written.
#define ANY(T) typedef T __attribute__((may_alias)) T##_;
ANY(i32) ANY(u32) ANY(i64) ANY(u64) ANY(f64) ANY(f32) ANY(P) typedef u8 u8_; typedef uint16_t __attribute__((may_alias)) u16_;

#ifdef __wasm__
#define RT(name) __attribute__((export_name(#name)))
#define HOST(name) __attribute__((import_module("host"), import_name(#name)))
HOST(write) void host_write(P p, i32 n);
HOST(trap) void host_trap(i32 code, i32 line, i64 a, i64 b);
HOST(clock) f64 host_clock(void);
HOST(input_len) i32 host_input_len(void);
HOST(input_read) void host_input_read(P p);
HOST(args_len) i32 host_args_len(void);
HOST(args_read) void host_args_read(P p);
HOST(file_open) i32 host_file_open(P path, i32 n);
HOST(file_read) void host_file_read(P p);
HOST(file_write) i32 host_file_write(P path, i32 n, P text, i32 m, i32 append);
extern unsigned char __heap_base;
#define memcpy __builtin_memcpy
#define memmove __builtin_memmove
#define memset __builtin_memset
static int memcmp_(const void *a, const void *b, size_t n) { const u8 *x = a, *y = b; for (; n; n--, x++, y++) if (*x != *y) return *x - *y; return 0; }
#define memcmp memcmp_
#else
#define RT(name) static inline __attribute__((unused))
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/stat.h>
#ifdef _WIN32
#include "windows.h"
#else
#include <sys/mman.h>
#include <signal.h>
#ifdef __APPLE__
#include <sys/ucontext.h>
#else
#include <ucontext.h>
#endif
static inline P rt_pages(size_t n) { P p = mmap(0, n, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0); return p == MAP_FAILED ? 0 : p; } // addresses without memory behind them
static inline int rt_pages_open(P p, size_t n) { return !mprotect(p, n, PROT_READ | PROT_WRITE); } // now with memory, all zero
static inline void rt_pages_end(P p, size_t n) { munmap(p, n); }
#endif
#ifdef RELVA_LIB
#include <setjmp.h>
#include <stdarg.h>
#include <stdbool.h>
#ifndef _WIN32
#include <pthread.h>
#endif
#ifdef __APPLE__
static inline void rt_stack_ends(void **lo, size_t *n) { pthread_t me = pthread_self(); *n = pthread_get_stacksize_np(me); *lo = (char *)pthread_get_stackaddr_np(me) - *n; } // the system names the upper end
#elif !defined(_WIN32)
static inline void rt_stack_ends(void **lo, size_t *n) { pthread_attr_t a; if (!pthread_getattr_np(pthread_self(), &a)) { pthread_attr_getstack(&a, lo, n); pthread_attr_destroy(&a); } }
#endif
#endif
#endif
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define COLD __attribute__((cold, noinline, unused))

typedef struct { P p; i64 n, cap; } Buf;
#ifdef RELVA_TRIALS
// The program has a loop whose trials may run on several threads, see split.h. Then this is what each of them has for itself: its memory, the text it builds, and where it goes when it stops.
// `lo`: a worker takes all its memory from one long range of addresses that begins here. Any other block belongs to the program, and a worker only reads it.
typedef struct { i64 live, mark, cut_at; P bins[64], bump, end, lo; Buf out, sb, *cur; i32 held, okv; void *door; } Own;
#ifdef __ELF__
#define RT_NEAR __attribute__((tls_model("initial-exec"))) // in a library, a thread would have to ask a function for its place otherwise
#else
#define RT_NEAR
#endif
static Own rt_first = { .cur = &rt_first.out }; static _Thread_local RT_NEAR Own *rt_own = &rt_first;
#define rt_live rt_own->live
#define rt_mark rt_own->mark
#define rt_cut_at rt_own->cut_at
#define rt_bins rt_own->bins
#define rt_bump rt_own->bump
#define rt_end rt_own->end
#define rt_out rt_own->out
#define rt_sb rt_own->sb
#define rt_cur rt_own->cur
#define rt_held rt_own->held
#define rt_okv rt_own->okv
#define RT_WORKER UNLIKELY(rt_own->lo != 0)
#define RT_LENT(p) (RT_WORKER && (u64)((P)(p) - rt_own->lo) >= RT_ARENA) // not this worker's own
#define RT_ARENA ((u64)1 << 34)
static COLD _Noreturn void rt_kid_stops(void); static P rt_kid_alloc(i64 n); static void rt_kid_free(P p, i64 n);
#else
static i64 rt_live, rt_mark, rt_cut_at; static Buf rt_out, rt_sb, *rt_cur = &rt_out; static i32 rt_held, rt_okv;
#define RT_WORKER 0
#define RT_LENT(p) 0
#define rt_kid_stops()
#define rt_kid_alloc(n) 0
#define rt_kid_free(p, n)
#endif

RT(rt_flush) void rt_flush(void);
// ---------------------------------------------------------------- failures: always loud, never undefined
enum { T_INDEX = 1, T_NONE, T_DIV, T_FAIL, T_ASSERT, T_DUP, T_OVERFLOW, T_MEM, T_RANGE, T_STACK };
#ifdef __wasm__
COLD _Noreturn void rt_trap_(i32 code, i32 line, i64 a, i64 b) { rt_flush(); host_trap(code, line, a, b); __builtin_trap(); }
#elif defined(RELVA_LIB)
static int rt_threads; // how many workers a loop that tries things may have in this world, see split.h
static const char *const *rt_files; static P rt_low; // functions that can call themselves stop when the stack gets below this
static COLD _Noreturn void rt_trap_(i32 code, i32 line, i64 a, i64 b);
#else
// The top byte of a line number says which file it is in. The main file is number 0 and goes without a name.
static const char *const *rt_files; static int rt_argc; static char **rt_argv;
static COLD const char *rt_at(i32 line) { static char b[600]; if (line >> 24) snprintf(b, sizeof b, "line %d of %s", line & 0xFFFFFF, rt_files[line >> 24]); else snprintf(b, sizeof b, "line %d", line); return b; }
static COLD _Noreturn void rt_trap_(i32 code, i32 line, i64 a, i64 b) {
  if (RT_WORKER) rt_kid_stops(); // without a word: the first thread finds out what to say
  rt_flush(); fflush(stdout);
  switch (code) {
    case T_INDEX: fprintf(stderr, "stopped at %s: index %lld is outside a list of length %lld\n", rt_at(line), (long long)a, (long long)b); break;
    case T_NONE: fprintf(stderr, "stopped at %s: `!` was used on `none`\n", rt_at(line)); break;
    case T_DIV: fprintf(stderr, "stopped at %s: division by zero\n", rt_at(line)); break;
    case T_ASSERT: fprintf(stderr, "stopped at %s: this assert is false\n", rt_at(line)); break;
    case T_DUP: fprintf(stderr, "stopped at %s: a row with this key already exists\n", rt_at(line)); break;
    case T_OVERFLOW: fprintf(stderr, "stopped at %s: the number got too big for its type\n", rt_at(line)); break;
    case T_MEM: fprintf(stderr, "stopped: out of memory\n"); break;
    case T_RANGE: fprintf(stderr, "stopped at %s: a size or count of %lld is not possible\n", rt_at(line), (long long)a); break;
    default: fprintf(stderr, "stopped at %s\n", rt_at(line));
  }
  fflush(stderr); _exit(101);
}
// Runaway recursion runs into the guard page below the stack. That is safe, but deserves words: say what happened and keep what was printed.
static int rt_dying;
static COLD _Noreturn void rt_too_deep(void) {
  if (RT_WORKER) rt_kid_stops();
  if (__atomic_exchange_n(&rt_dying, 1, __ATOMIC_SEQ_CST)) for (;;) pause(); // another thread is already saying it
  rt_flush(); fflush(stdout); fprintf(stderr, "stopped: too much recursion: a function kept calling itself\n"); fflush(stderr); _exit(101);
}
#ifdef _WIN32
static COLD long rt_fault(void *what) { if (rt_stack_is_full(what)) rt_too_deep(); return 0; } // anything else is a mistake in the compiler, so crash openly
static __attribute__((noinline, unused)) void rt_guard(void) { rt_watch_stack(rt_fault); }
#else
static _Thread_local char rt_alt[1 << 16];
#ifdef RELVA_PROFILE
#include "profile.h"
#endif
static COLD void rt_fault(int sig, siginfo_t *si, void *u) {
#ifdef RELVA_PROFILE
  if (rt_looking) siglongjmp(rt_look_over, 1);
#endif
  P sp = 0;
#if defined(__x86_64__) && defined(REG_RSP)
  sp = (P)((ucontext_t *)u)->uc_mcontext.gregs[REG_RSP];
#elif defined(__aarch64__) && defined(__linux__)
  sp = (P)((ucontext_t *)u)->uc_mcontext.sp;
#elif defined(__APPLE__) && defined(__aarch64__)
  sp = (P)__darwin_arm_thread_state64_get_sp(((ucontext_t *)u)->uc_mcontext->__ss);
#elif defined(__APPLE__)
  sp = (P)((ucontext_t *)u)->uc_mcontext->__ss.__rsp;
#endif
  i64 d = (P)si->si_addr - sp; if (sp && (d < -262144 || d > 262144)) { signal(sig, SIG_DFL); raise(sig); return; } // not the stack: a mistake in the compiler, so crash openly
  rt_too_deep();
}
// Not COLD: main always calls this, and gcc would then treat the whole program as rarely run and stop optimizing it.
static __attribute__((noinline, unused)) void rt_guard(void) { // once per thread
  stack_t s; struct sigaction a; memset(&s, 0, sizeof s); memset(&a, 0, sizeof a); s.ss_sp = rt_alt; s.ss_size = sizeof rt_alt; sigaltstack(&s, 0);
  a.sa_sigaction = rt_fault; a.sa_flags = SA_SIGINFO | SA_ONSTACK; sigaction(SIGSEGV, &a, 0); sigaction(SIGBUS, &a, 0);
}
#endif
#endif
#ifdef __wasm__
__attribute__((export_name("rt_trap")))
#else
static __attribute__((unused, cold))
#endif
void rt_trap(i32 code, i32 line, i64 a, i64 b) { rt_trap_(code, line, a, b); }

// ---------------------------------------------------------------- memory blocks: power-of-two size classes, freed with their size
static inline int rt_class(u64 n) { return n <= 16 ? 4 : 64 - __builtin_clzll(n - 1); }
#ifdef RELVA_LIB
// A library knows all memory it has asked for, so that it can give it back after a stop too. Each piece has 16 bytes in front that tie it to the others.
typedef struct Piece { struct Piece *prev, *next; } Piece;
static Piece rt_pieces = { &rt_pieces, &rt_pieces };
#ifdef __SANITIZE_ADDRESS__
#include <sanitizer/asan_interface.h>
#define UNSEEN __attribute__((no_sanitize("address"), noinline)) // the ties are closed to everybody else, so running out of a block backwards is noticed
#else
#define ASAN_POISON_MEMORY_REGION(p, n)
#define ASAN_UNPOISON_MEMORY_REGION(p, n)
#define UNSEEN
#endif
static UNSEEN P rt_get(size_t n) {
  Piece *q = malloc(n + sizeof(Piece)); if (!q) rt_trap_(T_MEM, 0, 0, 0);
  q->prev = &rt_pieces; q->next = rt_pieces.next; rt_pieces.next->prev = q; rt_pieces.next = q; ASAN_POISON_MEMORY_REGION(q, sizeof(Piece)); return (P)(q + 1);
}
static UNSEEN void rt_give(P p) { Piece *q = (Piece *)p - 1; q->prev->next = q->next; q->next->prev = q->prev; ASAN_UNPOISON_MEMORY_REGION(q, sizeof(Piece)); free(q); }
#else
#define rt_get malloc
#define rt_give free
#endif
#ifdef RELVA_ASAN
RT(rt_alloc) P rt_alloc(i64 n) { if (RT_WORKER) return rt_kid_alloc(n); rt_live++; return rt_get((size_t)n); }
RT(rt_free) void rt_free(P p, i64 n) { if (RT_WORKER) { rt_kid_free(p, n); return; } rt_live--; rt_give(p); }
static inline u64 rt_room(u64 n) { return n; }
#else
#ifndef RELVA_TRIALS
static P rt_bins[64], rt_bump, rt_end;
#endif
static inline u64 rt_room(u64 n) { return (u64)1 << rt_class(n); }
#ifdef __wasm__
static void rt_refill(u64 sz) {
  u64 at = (u64)__builtin_wasm_memory_size(0) << 16, want = sz > (1 << 18) ? sz : (1 << 18), pages = (want + 65535) >> 16;
  if (!rt_bump) { rt_bump = (P)(((u32)&__heap_base + 15) & ~15u); rt_end = (P)(u32)at; if ((u64)(rt_end - rt_bump) >= sz) return; }
  if (at + (pages << 16) > 0xFFFF0000ull || __builtin_wasm_memory_grow(0, (u32)pages) == (size_t)-1) rt_trap_(T_MEM, 0, 0, 0);
  if ((u64)(u32)rt_end != at) rt_bump = (P)(u32)at;
  rt_end = (P)(u32)(at + (pages << 16));
}
#else
static COLD void rt_refill(u64 sz) { u64 n = sz > (1 << 20) ? sz : (1 << 20); rt_bump = rt_get(n); if (!rt_bump) rt_trap_(T_MEM, 0, 0, 0); rt_end = rt_bump + n; }
#endif
#ifdef RELVA_CHECK // for the random tests: freed memory is overwritten and never handed out again, and freeing it twice stops the program
RT(rt_alloc) P rt_alloc(i64 n) { u64 sz = rt_room((u64)n); rt_live++; if ((u64)(rt_end - rt_bump) < sz || !rt_bump) rt_refill(sz); P p = rt_bump; rt_bump += sz; memset(p, 0xCD, (size_t)sz); return p; }
RT(rt_free) void rt_free(P p, i64 n) { u64 v; memcpy(&v, p, 8); if (v == 0xDBDBDBDBDBDBDBDBull) rt_trap_(T_ASSERT, 0, 0, 0); rt_live--; memset(p, 0xDB, (size_t)rt_room((u64)n)); }
#else
RT(rt_alloc) P rt_alloc(i64 n) {
  if (RT_WORKER) return rt_kid_alloc(n);
  int c = rt_class((u64)n); rt_live++;
#ifndef __wasm__
  if (UNLIKELY(c > 16)) { P q = rt_get((size_t)1 << c); if (!q) rt_trap_(T_MEM, 0, 0, 0); return q; }
#endif
  P p = rt_bins[c]; if (LIKELY(p != 0)) { rt_bins[c] = *(P *)p; return p; }
  u64 sz = (u64)1 << c; if ((u64)(rt_end - rt_bump) < sz || !rt_bump) rt_refill(sz);
  p = rt_bump; rt_bump += sz; return p;
}
RT(rt_free) void rt_free(P p, i64 n) {
  if (RT_WORKER) { rt_kid_free(p, n); return; }
  int c = rt_class((u64)n); rt_live--;
#ifndef __wasm__
  if (UNLIKELY(c > 16)) { rt_give(p); return; }
#endif
  *(P *)p = rt_bins[c]; rt_bins[c] = p;
}
#endif
#endif
RT(rt_blocks) i64 rt_blocks(void) { return rt_live; }

// ---------------------------------------------------------------- table columns
#ifdef RELVA_LIB
#define RT_ROWS ((size_t)1 << 28) // a library may hold thousands of worlds, and all of them share the addresses that a program can have
#else
#define RT_ROWS ((size_t)1 << 31)
#endif
#define RT_ASIDE(k) ((size_t)((k) & 63) * (5 * 4096 + 64))
#define RT_RANGE(w) (RT_ROWS * (size_t)(w) + ((size_t)1 << 21))
#if defined(__x86_64__) || defined(_WIN32)
#define RT_PAGE ((size_t)4096)
#elif !defined(__wasm__)
#define RT_PAGE ((size_t)sysconf(_SC_PAGESIZE)) // memory comes in pieces of this size. They are four times as large on a Mac with a processor from Apple, and on some Linux for ARM
#endif
#define RT_PAGE_LOW(p) ((size_t)(p) & ~(RT_PAGE - 1))
#define RT_PAGE_UP(p) RT_PAGE_LOW((size_t)(p) + RT_PAGE - 1)
#ifdef __wasm__
RT(rt_col_grow) P rt_col_grow(P b, i32 w, i32 oldcap, i32 newcap) {
  if ((u64)(u32)newcap * w > 0x70000000ull) rt_trap_(T_MEM, 0, 0, 0);
  P q = rt_alloc((i64)newcap * w); if (b) { memcpy(q, b, (size_t)oldcap * w); rt_free(b, (i64)oldcap * w); } rt_live -= b ? 0 : 1; return q;
}
#elif defined(RELVA_ASAN)
static __attribute__((unused)) P rt_col_reserve(i32 w, i32 k) { (void)w; (void)k; return 0; }
static __attribute__((unused)) void rt_col_drop(P b, i32 w, i32 k) { (void)b; (void)w; (void)k; } // it is a block like all others
static P rt_col_grow(P b, i32 w, i32 oldcap, i32 newcap) { P q = rt_get((size_t)newcap * w); if (b) { memcpy(q, b, (size_t)oldcap * w); rt_give(b); } return q; }
#else
// A column gets its whole address range up front and is backed with memory as it fills. It never moves and is never copied.
// Column number k begins a few pages and a line further into its range than the one before. If all of them began at the same place, the fields of one row would compete for the same places
// in the fast memory of the processor. Those from AMD then took up to eleven times as long for a loop over six columns.
static P rt_col_reserve(i32 w, i32 k) {
  P p = rt_pages(RT_RANGE(w)); if (!p) rt_trap_(T_MEM, 0, 0, 0); return p + RT_ASIDE(k);
}
static __attribute__((unused)) void rt_col_drop(P b, i32 w, i32 k) { rt_pages_end(b - RT_ASIDE(k), RT_RANGE(w)); }
static COLD P rt_col_grow(P b, i32 w, i32 oldcap, i32 newcap) {
  if ((u32)newcap > RT_ROWS) rt_trap_(T_MEM, 0, 0, 0);
  size_t p = RT_PAGE_LOW(b), a = oldcap ? RT_PAGE_UP((size_t)b + (size_t)(u32)oldcap * w) : p, z = RT_PAGE_UP((size_t)b + (size_t)(u32)newcap * w);
  if (z > a && !rt_pages_open((P)a, z - a)) rt_trap_(T_MEM, 0, 0, 0);
#ifdef MADV_HUGEPAGE
  if (z - p >= (4u << 20)) madvise((P)p, z - p, MADV_HUGEPAGE);
#endif
  return b;
}
#endif
RT(rt_next_cap) i32 rt_next_cap(i32 cap) {
#ifdef RELVA_ASAN
  return cap + 1;
#else
  if ((u32)cap >= 0x7fffffffu) rt_trap_(T_MEM, 0, 0, 0);
  return cap == 0 ? 256 : (u32)cap >= 0x40000000u ? 0x7fffffff : cap * 2;
#endif
}

// ---------------------------------------------------------------- output and text building
#ifdef RELVA_LIB
static int lib_listens; // whether somebody gets the lines of this world
#endif
static COLD void rt_more(Buf *b, i64 n) {
  i64 c = b->cap ? b->cap : 4096; while (c < b->n + n) c *= 2;
  P q = rt_alloc(c); if (b->p) { memcpy(q, b->p, (size_t)b->n); rt_free(b->p, b->cap); } else rt_live--; b->p = q; b->cap = c;
}
static inline void rt_put(const char *s, i64 n) {
  Buf *b = rt_cur; if (UNLIKELY(b->n + n > b->cap)) { if (b == &rt_out && b->n > 32768 && !rt_held) rt_flush(); if (b->n + n > b->cap) rt_more(b, n); }
  if (n) memcpy(b->p + b->n, s, (size_t)n); b->n += n;
}
RT(rt_flush) void rt_flush(void) {
  if (!rt_out.n) return;
#ifdef __wasm__
  host_write(rt_out.p, (i32)rt_out.n);
#else
#ifdef RELVA_LIB
  if (lib_listens) return; // the lines wait until the call is over, see lib_said
#endif
  fwrite(rt_out.p, 1, (size_t)rt_out.n, stdout);
#endif
  rt_out.n = 0;
}
// What an `attempt` prints waits in the buffer until the outermost one succeeds. A `reject` cuts it off again. If the program stops, rt_flush shows it after all.
RT(rt_hold) i64 rt_hold(void) { rt_held++; return rt_out.n; }
RT(rt_unhold) void rt_unhold(i64 back_to) { rt_held--; if (back_to >= 0) rt_out.n = back_to; }
#define TLEN(p) ((p) ? *(i32 *)((p) + 4) : 0)
#define TRC(p) (*(i32 *)(p))
RT(rt_put_char) void rt_put_char(i32 c) { char x = (char)c; rt_put(&x, 1); }
RT(rt_put_text) void rt_put_text(P p) { if (p) rt_put(p + 8, TLEN(p)); }
RT(rt_put_bool) void rt_put_bool(i32 b) { if (b) rt_put("true", 4); else rt_put("false", 5); }
RT(rt_put_int) void rt_put_int(i64 v) {
  char t[24]; int i = 24; u64 u = v < 0 ? 0 - (u64)v : (u64)v; do { t[--i] = (char)('0' + u % 10); u /= 10; } while (u); if (v < 0) t[--i] = '-'; rt_put(t + i, 24 - i);
}

// exact decimal conversion with small big-integers (Steele & White / Dybvig), so every machine prints the same digits
typedef struct { int n; u32 w[44]; } Big;
static const u32 P10[] = {1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000};
static void b_set(Big *b, u64 v) { b->n = 0; while (v) { b->w[b->n++] = (u32)v; v >>= 32; } }
static void b_mul(Big *b, u32 m) { u64 c = 0; for (int i = 0; i < b->n; i++) { c += (u64)b->w[i] * m; b->w[i] = (u32)c; c >>= 32; } if (c) b->w[b->n++] = (u32)c; while (b->n && !b->w[b->n - 1]) b->n--; }
static void b_pow10(Big *b, int e) { for (; e >= 9; e -= 9) b_mul(b, P10[9]); if (e > 0) b_mul(b, P10[e]); }
static void b_shl(Big *b, int s) {
  int k = s / 32, r = s % 32; if (!b->n) return;
  if (r) { u32 c = 0; for (int i = 0; i < b->n; i++) { u32 v = b->w[i]; b->w[i] = (v << r) | c; c = v >> (32 - r); } if (c) b->w[b->n++] = c; }
  if (k) { for (int i = b->n - 1; i >= 0; i--) b->w[i + k] = b->w[i]; for (int i = 0; i < k; i++) b->w[i] = 0; b->n += k; }
}
static int b_cmp(const Big *a, const Big *b) { if (a->n != b->n) return a->n < b->n ? -1 : 1; for (int i = a->n - 1; i >= 0; i--) if (a->w[i] != b->w[i]) return a->w[i] < b->w[i] ? -1 : 1; return 0; }
static void b_add(Big *a, const Big *b) { u64 c = 0; int n = a->n > b->n ? a->n : b->n; for (int i = 0; i < n; i++) { c += (u64)(i < a->n ? a->w[i] : 0) + (i < b->n ? b->w[i] : 0); a->w[i] = (u32)c; c >>= 32; } a->n = n; if (c) a->w[a->n++] = (u32)c; }
static void b_sub(Big *a, const Big *b) { i64 c = 0; for (int i = 0; i < a->n; i++) { c += (i64)a->w[i] - (i < b->n ? b->w[i] : 0); a->w[i] = (u32)c; c >>= 32; } while (a->n && !a->w[a->n - 1]) a->n--; }
static int rt_digits(u64 f, int e, int low, int minexp, char *out, int *kp) { // shortest digits that read back exactly
  Big r, s, mp, mm; int even = !(f & 1);
  if (e >= 0) { b_set(&r, f); b_shl(&r, e + 1 + low); b_set(&s, low ? 4 : 2); b_set(&mm, 1); b_shl(&mm, e); mp = mm; if (low) b_shl(&mp, 1); }
  else { b_set(&r, f); b_shl(&r, 1 + low); b_set(&s, 1); b_shl(&s, -e + 1 + low); b_set(&mm, 1); mp = mm; if (low) b_shl(&mp, 1); }
  (void)minexp;
  int bits = 64 - __builtin_clzll(f); f64 est = (e + bits - 1) * 0.30102999566398114 - 1e-10; int k = (int)est; if ((f64)k < est) k++;
  if (k >= 0) b_pow10(&s, k); else { b_pow10(&r, -k); b_pow10(&mp, -k); b_pow10(&mm, -k); }
  Big t = r; b_add(&t, &mp); int c = b_cmp(&t, &s);
  if (even ? c >= 0 : c > 0) k++; else { b_mul(&r, 10); b_mul(&mp, 10); b_mul(&mm, 10); }
  int n = 0;
  for (;;) {
    int d = 0; while (b_cmp(&r, &s) >= 0) { b_sub(&r, &s); d++; }
    int c1 = b_cmp(&r, &mm); t = r; b_add(&t, &mp); int c2 = b_cmp(&t, &s), lo = even ? c1 <= 0 : c1 < 0, hi = even ? c2 >= 0 : c2 > 0;
    if (!lo && !hi) { out[n++] = (char)('0' + d); b_mul(&r, 10); b_mul(&mp, 10); b_mul(&mm, 10); continue; }
    if (lo && hi) { t = r; b_shl(&t, 1); int q = b_cmp(&t, &s); if (q > 0 || (q == 0 && (d & 1))) d++; } else if (hi) d++; // ties go to the even digit
    out[n++] = (char)('0' + d); break;
  }
  *kp = k; return n;
}
static void rt_put_num(int neg, const char *d, int n, int k) {
  if (neg) rt_put("-", 1);
  if (n <= k && k <= 21) { rt_put(d, n); for (int i = n; i < k; i++) rt_put("0", 1); rt_put(".0", 2); }
  else if (0 < k && k <= 21) { rt_put(d, k); rt_put(".", 1); rt_put(d + k, n - k); }
  else if (-6 < k && k <= 0) { rt_put("0.", 2); for (int i = k; i < 0; i++) rt_put("0", 1); rt_put(d, n); }
  else { rt_put(d, 1); if (n > 1) { rt_put(".", 1); rt_put(d + 1, n - 1); } rt_put("e", 1); if (k - 1 >= 0) rt_put("+", 1); rt_put_int(k - 1); }
}
static inline u64 rt_bits(f64 x) { u64 u; memcpy(&u, &x, 8); return u; }
RT(rt_put_float) void rt_put_float(f64 x) {
  u64 u = rt_bits(x), m = u & 0xFFFFFFFFFFFFFull; int neg = (int)(u >> 63), e = (int)(u >> 52) & 2047;
  if (e == 2047) { if (m) rt_put("nan", 3); else rt_put(neg ? "-inf" : "inf", 3 + neg); return; }
  if (!e && !m) { rt_put(neg ? "-0.0" : "0.0", 3 + neg); return; }
  char d[24]; int k, n = e ? rt_digits(m | (1ull << 52), e - 1075, !m && e > 1, 0, d, &k) : rt_digits(m, -1074, 0, 0, d, &k); rt_put_num(neg, d, n, k);
}
RT(rt_put_f32) void rt_put_f32(f32 x) {
  u32 u; memcpy(&u, &x, 4); u32 m = u & 0x7FFFFF; int neg = u >> 31, e = (u >> 23) & 255;
  if (e == 255) { if (m) rt_put("nan", 3); else rt_put(neg ? "-inf" : "inf", 3 + neg); return; }
  if (!e && !m) { rt_put(neg ? "-0.0" : "0.0", 3 + neg); return; }
  char d[24]; int k, n = e ? rt_digits(m | (1u << 23), e - 150, !m && e > 1, 0, d, &k) : rt_digits(m, -149, 0, 0, d, &k); rt_put_num(neg, d, n, k);
}
RT(rt_put_fixed) void rt_put_fixed(f64 x, i32 p) { // exact, ties away from zero
  u64 u = rt_bits(x), m = u & 0xFFFFFFFFFFFFFull; int neg = (int)(u >> 63), e = (int)(u >> 52) & 2047;
  if (e == 2047) { rt_put_float(x); return; }
  if (e) { m |= 1ull << 52; e -= 1075; } else e = -1074;
  Big b; b_set(&b, m); b_pow10(&b, p);
  if (e >= 0) b_shl(&b, e);
  else { Big h; b_set(&h, 1); b_shl(&h, -e - 1); b_add(&b, &h); int s = -e, k = s / 32, r = s % 32;
    if (k >= b.n) b.n = 0; else { for (int i = k; i < b.n; i++) b.w[i - k] = b.w[i]; b.n -= k; if (r) for (int i = 0; i < b.n; i++) b.w[i] = (b.w[i] >> r) | (i + 1 < b.n ? b.w[i + 1] << (32 - r) : 0); while (b.n && !b.w[b.n - 1]) b.n--; } }
  char t[400]; int i = 400; int any = b.n > 0;
  while (b.n) { u64 c = 0; for (int j = b.n - 1; j >= 0; j--) { c = (c << 32) | b.w[j]; b.w[j] = (u32)(c / 1000000000u); c %= 1000000000u; } while (b.n && !b.w[b.n - 1]) b.n--; for (int j = 0; j < 9; j++) { t[--i] = (char)('0' + c % 10); c /= 10; if (!b.n && !c) break; } }
  while (400 - i < p + 1) t[--i] = '0';
  if (neg && any) rt_put("-", 1);
  rt_put(t + i, 400 - i - p); if (p) { rt_put(".", 1); rt_put(t + 400 - p, p); }
}
RT(rt_pad_begin) void rt_pad_begin(void) { rt_put("", 0); rt_mark = rt_cur->n; }
RT(rt_pad_end) void rt_pad_end(i32 w, i32 how) { // 0: spaces in front, 1: spaces behind, 2: zeros in front, after a minus
  Buf *b = rt_cur; i64 n = 0, len = b->n - rt_mark; for (i64 i = 0; i < len; i++) n += (b->p[rt_mark + i] & 0xC0) != 0x80;
  if (n >= w) return; i64 k = w - n; if (b->n + k > b->cap) rt_more(b, k);
  if (how == 1) memset(b->p + b->n, ' ', (size_t)k);
  else {
    i64 at = how == 2 && b->p[rt_mark] == '-'; char c = how == 2 ? b->p[rt_mark + at] : 0, with = c >= '0' && c <= '9' ? '0' : ' '; if (with == ' ') at = 0; // `inf` and `nan` get spaces
    memmove(b->p + rt_mark + at + k, b->p + rt_mark + at, (size_t)(len - at)); memset(b->p + rt_mark + at, with, (size_t)k);
  }
  b->n += k;
}

// ---------------------------------------------------------------- text: immutable bytes with a reference count; null is ""
static inline P rt_text_make(i64 n) { if (n > 0x7ffffff0) rt_trap_(T_MEM, 0, 0, 0); P p = rt_alloc(8 + n); TRC(p) = 1; *(i32 *)(p + 4) = (i32)n; return p; }
static inline P rt_text_of(const char *s, i64 n) { if (!n) return 0; P p = rt_text_make(n); memcpy(p + 8, s, (size_t)n); return p; }
RT(rt_text_keep) P rt_text_keep(P p) { if (p && !RT_LENT(p)) { if (TRC(p) >= 0) TRC(p)++; else if (TRC(p) == -2) return rt_text_of(p + 8, TLEN(p)); } return p; } // -1: literal, -2: scratch space of a loop
RT(rt_text_dec) void rt_text_dec(P p) { if (p && !RT_LENT(p) && TRC(p) >= 0 && --TRC(p) == 0) rt_free(p, 8 + (i64)TLEN(p)); }
RT(rt_sb_begin) void rt_sb_begin(void) { rt_cur = &rt_sb; rt_sb.n = 0; }
RT(rt_sb_end) P rt_sb_end(void) { rt_cur = &rt_out; return rt_text_of(rt_sb.p, rt_sb.n); }
// Characters follow their length in memory, so a load that ends at the last character and reaches back into the length
// is always in bounds and equal for equal texts: short texts need no loop and no library call.
static inline u64 rt_l64(P p) { u64 v; memcpy(&v, p, 8); return v; }
static inline u32 rt_l32(P p) { u32 v; memcpy(&v, p, 4); return v; }
RT(rt_text_eq) i32 rt_text_eq(P a, P b) {
  i32 n = TLEN(a); if (a == b) return 1; if (n != TLEN(b)) return 0; if (n < 4) return n == 0 || rt_l32(a + 4 + n) == rt_l32(b + 4 + n);
  if (rt_l64(a + n) != rt_l64(b + n)) return 0; if (n <= 8) return 1; if (n <= 16) return rt_l64(a + 8) == rt_l64(b + 8); return !memcmp(a + 8, b + 8, (size_t)n - 8);
}
RT(rt_text_cmp) i32 rt_text_cmp(P a, P b) { i32 n = TLEN(a), m = TLEN(b), k = n < m ? n : m, c = k ? memcmp(a + 8, b + 8, (size_t)k) : 0; return c ? c : (n > m) - (n < m); }
RT(rt_text_hash) i64 rt_text_hash(P p) {
  u64 h = 0x9E3779B97F4A7C15ull; i32 n = TLEN(p); h ^= (u64)n;
#define MIX(v) { h = (h ^ (v)) * 0xD6E8FEB86659FD93ull; h ^= h >> 32; }
  for (i32 i = 0; i + 8 < n; i += 8) MIX(rt_l64(p + 8 + i))
  if (n >= 4) MIX(rt_l64(p + n)) else if (n) MIX(rt_l32(p + 4 + n)) return (i64)h;
}
RT(rt_text_cat) P rt_text_cat(P a, P b) { i64 n = TLEN(a), m = TLEN(b); if (!n && !m) return 0; P p = rt_text_make(n + m); if (n) memcpy(p + 8, a + 8, (size_t)n); if (m) memcpy(p + 8 + n, b + 8, (size_t)m); return p; }
RT(rt_text_append) P rt_text_append(P a, P b) { // takes over `a`; grows in place when nobody else holds it
  i64 n = TLEN(a), m = TLEN(b); if (!m) return a;
  if (a && !RT_LENT(a) && TRC(a) == 1 && rt_room(8 + (u64)n) >= (u64)(8 + n + m) && a != b) { memcpy(a + 8 + n, b + 8, (size_t)m); *(i32 *)(a + 4) = (i32)(n + m); return a; }
  P p = rt_text_cat(a, b); rt_text_dec(a); return p;
}
RT(rt_text_byte) i64 rt_text_byte(P p, i64 i, i32 line) { i32 n = TLEN(p); if (UNLIKELY((u64)i >= (u64)n)) rt_trap_(T_INDEX, line, i, n); return (u8)p[8 + i]; }
RT(rt_text_slice) P rt_text_slice(P p, i64 a, i64 b, i32 line) { i64 n = TLEN(p); if (b == INT64_MIN) b = n; if (UNLIKELY(a < 0 || a > n)) rt_trap_(T_INDEX, line, a, n); if (UNLIKELY(b < a || b > n)) rt_trap_(T_INDEX, line, b, n); return rt_text_of(p + 8 + a, b - a); }
RT(rt_text_case) P rt_text_case(P p, i32 up) { i32 n = TLEN(p); if (!n) return 0; P q = rt_text_make(n); for (i32 i = 0; i < n; i++) { char c = p[8 + i]; q[8 + i] = up ? (c >= 'a' && c <= 'z' ? c - 32 : c) : (c >= 'A' && c <= 'Z' ? c + 32 : c); } return q; }
static inline int rt_ws(char c) { return c == ' ' || c == '\n' || c == '\t' || c == '\r'; }
RT(rt_text_trim) P rt_text_trim(P p) { i32 a = 0, b = TLEN(p); while (a < b && rt_ws(p[8 + a])) a++; while (b > a && rt_ws(p[7 + b])) b--; return b > a ? rt_text_of(p + 8 + a, b - a) : 0; }
static i64 rt_find(P p, i64 from, P q) { i64 n = TLEN(p), m = TLEN(q); if (!m) return from <= n ? from : -1; for (i64 i = from; i + m <= n; i++) if (p[8 + i] == q[8] && !memcmp(p + 8 + i, q + 8, (size_t)m)) return i; return -1; }
RT(rt_text_find) i64 rt_text_find(P p, P q) { return rt_find(p, 0, q); }
RT(rt_text_starts) i32 rt_text_starts(P p, P q) { i32 n = TLEN(p), m = TLEN(q); return m <= n && (!m || !memcmp(p + 8, q + 8, (size_t)m)); }
RT(rt_text_ends) i32 rt_text_ends(P p, P q) { i32 n = TLEN(p), m = TLEN(q); return m <= n && (!m || !memcmp(p + 8 + n - m, q + 8, (size_t)m)); }
RT(rt_text_replace) P rt_text_replace(P p, P a, P b) {
  if (!TLEN(a)) { return rt_text_keep(p); } rt_sb_begin(); i64 at = 0, n = TLEN(p);
  for (i64 i; (i = rt_find(p, at, a)) >= 0;) { rt_put(p + 8 + at, i - at); if (b) rt_put(b + 8, TLEN(b)); at = i + TLEN(a); } if (p) rt_put(p + 8 + at, n - at); return rt_sb_end();
}
RT(rt_text_repeat) P rt_text_repeat(P p, i64 k, i32 line) { i64 n = TLEN(p); if (k < 0 || (n && k > 0x7ffffff0 / n)) rt_trap_(T_RANGE, line, k, 0); if (!n || !k) return 0; P q = rt_text_make(n * k); for (i64 i = 0; i < k; i++) memcpy(q + 8 + i * n, p + 8, (size_t)n); return q; }
RT(rt_ok) i32 rt_ok(void) { return rt_okv; }
RT(rt_text_to_int) i64 rt_text_to_int(P p) {
  i32 n = TLEN(p), i = 0, neg = 0; u64 v = 0; rt_okv = 0; while (n && rt_ws(p[7 + n])) n--; while (i < n && rt_ws(p[8 + i])) i++;
  if (i < n && (p[8 + i] == '-' || p[8 + i] == '+')) neg = p[8 + i++] == '-'; if (i >= n) return 0;
  for (; i < n; i++) { u32 d = (u32)(u8)p[8 + i] - '0'; if (d > 9 || v > 922337203685477580ull || (v == 922337203685477580ull && d > 7u + (u32)neg)) return 0; v = v * 10 + d; }
  rt_okv = 1; return neg ? (i64)(0 - v) : (i64)v;
}
static void b_mul64(Big *b, u64 m) { Big t = *b; b_mul(b, (u32)m); b_mul(&t, (u32)(m >> 32)); if (t.n) b_shl(&t, 32); b_add(b, &t); }
static f64 rt_from(u64 u) { f64 x; memcpy(&x, &u, 8); return x; }
static f64 rt_strtod(u64 d, int e) { // Clinger's AlgorithmR: guess, then correct with exact arithmetic
  static const f64 T[] = {1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22};
  if (!d || e < -345) return 0; if (d < (1ull << 53) && e >= -22 && e <= 22) return e < 0 ? (f64)d / T[-e] : (f64)d * T[e]; if (e > 309) return rt_from(0x7FF0000000000000ull);
  f64 z = (f64)d; int k = e; while (k > 0) { int s = k > 22 ? 22 : k; z *= T[s]; k -= s; } while (k < 0) { int s = -k > 22 ? 22 : -k; z /= T[s]; k += s; }
  u64 u = rt_bits(z); if (u >= 0x7FF0000000000000ull) u = 0x7FEFFFFFFFFFFFFFull; if (!u) u = 1;
  for (int it = 0; it < 2000; it++) {
    u64 m = u & 0xFFFFFFFFFFFFFull; int x = (int)(u >> 52); if (x) { m |= 1ull << 52; x -= 1075; } else x = -1074;
    Big a, b; b_set(&a, d); b_set(&b, m); if (e >= 0) b_pow10(&a, e); else b_pow10(&b, -e); if (x >= 0) b_shl(&b, x); else b_shl(&a, -x);
    int c = b_cmp(&a, &b); if (!c) return rt_from(u);
    Big df; if (c > 0) { df = a; b_sub(&df, &b); } else { df = b; b_sub(&df, &a); } b_mul64(&df, m); b_shl(&df, 1);
    int q = b_cmp(&df, &b), lowm = m == (1ull << 52) && c < 0 && x > -1074;
    if (q < 0) { if (lowm) { b_shl(&df, 1); if (b_cmp(&df, &b) > 0) { u--; continue; } } return rt_from(u); }
    if (!q) { if (!(m & 1)) { if (lowm) { u--; continue; } return rt_from(u); } return rt_from(c < 0 ? u - 1 : u + 1); }
    if (c < 0) u--; else { u++; if (u == 0x7FF0000000000000ull) return rt_from(u); }
  }
  return rt_from(u);
}
RT(rt_text_to_float) f64 rt_text_to_float(P p) {
  i32 n = TLEN(p), i = 0, neg = 0, any = 0, e = 0, dig = 0; u64 v = 0; rt_okv = 0; while (n && rt_ws(p[7 + n])) n--; while (i < n && rt_ws(p[8 + i])) i++; P s = p ? p + 8 : p;
  if (i < n && (s[i] == '-' || s[i] == '+')) neg = s[i++] == '-';
  for (; i < n && s[i] >= '0' && s[i] <= '9'; i++) { any = 1; if (dig < 19) { v = v * 10 + (u64)(s[i] - '0'); if (v) dig++; } else e++; }
  if (i < n && s[i] == '.') for (i++; i < n && s[i] >= '0' && s[i] <= '9'; i++) { any = 1; if (dig < 19) { v = v * 10 + (u64)(s[i] - '0'); if (v) dig++; e--; } }
  if (!any) return 0;
  if (i < n && (s[i] == 'e' || s[i] == 'E')) { int g = 0, x = 0, a2 = 0; i++; if (i < n && (s[i] == '-' || s[i] == '+')) g = s[i++] == '-'; for (; i < n && s[i] >= '0' && s[i] <= '9'; i++) { a2 = 1; if (x < 100000) x = x * 10 + (s[i] - '0'); } if (!a2) return 0; e += g ? -x : x; }
  if (i < n) return 0; rt_okv = 1; f64 r = rt_strtod(v, e); return neg ? -r : r;
}

// ---------------------------------------------------------------- lists: one owned block [len, cap, items...]; null is []
#define LLEN(p) ((p) ? *(i32 *)(p) : 0)
#define LCAP(p) (*(i32 *)((p) + 4))
RT(rt_list_grow) P rt_list_grow(P p, i64 st, i64 need) {
  if (need > 0x7fffffff || (u64)need * (u64)st > 0x7fffffff0ull) rt_trap_(T_MEM, 0, 0, 0);
#ifdef RELVA_ASAN
  i64 cap = need;
#else
  i64 cap = (i64)((rt_room(8 + (u64)(need < 4 && st <= 16 ? 4 : need) * (u64)st) - 8) / (u64)st);
#endif
  P q = rt_alloc(8 + cap * st); i32 n = LLEN(p); if (p) { memcpy(q + 8, p + 8, (size_t)(n * st)); rt_free(p, 8 + (i64)LCAP(p) * st); } *(i32 *)q = n; LCAP(q) = (i32)cap; return q;
}
RT(rt_list_new) P rt_list_new(i64 st, i64 n, i32 line) { if (UNLIKELY(n < 0 || n > 0x7fffffff)) rt_trap_(T_RANGE, line, n, 0); if (!n) return 0; P q = rt_list_grow(0, st, n); *(i32 *)q = (i32)n; return q; }
RT(rt_list_free) void rt_list_free(P p, i64 st) { if (p) rt_free(p, 8 + (i64)LCAP(p) * st); }
static P rt_ptrs_push(P l, P t) { i32 n = LLEN(l); if (!l || n == LCAP(l)) l = rt_list_grow(l, sizeof(P), n + 1 > 2 * n ? n + 1 : 2 * n); ((P *)(l + 8))[n] = t; *(i32 *)l = n + 1; return l; }
RT(rt_text_split) P rt_text_split(P p, P q) { // by separator
  P l = 0; i64 at = 0, n = TLEN(p); if (!TLEN(q)) return rt_ptrs_push(0, rt_text_keep(p));
  for (i64 i; (i = rt_find(p, at, q)) >= 0;) { l = rt_ptrs_push(l, rt_text_of(p + 8 + at, i - at)); at = i + TLEN(q); } return rt_ptrs_push(l, p ? rt_text_of(p + 8 + at, n - at) : 0);
}
RT(rt_text_cut) P rt_text_cut(P p, i32 mode) { // 0 lines, 1 words, 2 characters
  P l = 0; i32 n = TLEN(p), i = 0;
  while (i < n) {
    i32 a = i;
    if (mode == 0) { while (i < n && p[8 + i] != '\n') i++; i32 z = i; if (z > a && p[7 + z] == '\r') z--; l = rt_ptrs_push(l, rt_text_of(p + 8 + a, z - a)); i++; }
    else if (mode == 1) { while (i < n && rt_ws(p[8 + i])) i++; a = i; while (i < n && !rt_ws(p[8 + i])) i++; if (i > a) l = rt_ptrs_push(l, rt_text_of(p + 8 + a, i - a)); }
    else { i++; while (i < n && (p[8 + i] & 0xC0) == 0x80) i++; l = rt_ptrs_push(l, rt_text_of(p + 8 + a, i - a)); }
  } return l;
}
// the same pieces one at a time, for loops: `for w in t.words()` never builds a list
RT(rt_cut_pos) i64 rt_cut_pos(void) { return rt_cut_at; }
RT(rt_scratch_free) void rt_scratch_free(P s) { if (s) rt_free(s - 8, 16 + *(i64 *)(s - 8)); }
static COLD P rt_scratch(P s, i64 n) { rt_scratch_free(s); i64 c = n < 48 ? 48 : n * 2; P b = rt_alloc(16 + c); *(i64 *)b = c; TRC(b + 8) = -2; return b + 8; }
RT(rt_cut) P rt_cut(P p, i64 at, i32 mode, P sep, P s) {
  i64 n = TLEN(p), i = at, a = at, z; const char *t = p ? p + 8 : p;
  if (mode == 1) while (i < n && rt_ws(t[i])) i++;
  if (mode == 3 ? i > n : i >= n) { rt_cut_at = -1; return s; } a = i;
  if (mode == 0) { while (i < n && t[i] != '\n') i++; z = i; if (z > a && t[z - 1] == '\r') z--; i++; }
  else if (mode == 1) { while (i < n && !rt_ws(t[i])) i++; z = i; }
  else if (mode == 2) { i++; while (i < n && (t[i] & 0xC0) == 0x80) i++; z = i; }
  else { i64 q = TLEN(sep) ? rt_find(p, a, sep) : -1; if (q < 0) { z = n; i = n + 1; } else { z = q; i = q + TLEN(sep); } }
  i64 m = z - a; if (UNLIKELY(!s || m > *(i64 *)(s - 8))) s = rt_scratch(s, m);
  char *d = s + 8; if (LIKELY(m <= 16 && a + 16 <= n)) memcpy(d, t + a, 16); else if (m) memcpy(d, t + a, (size_t)m); *(i32 *)(s + 4) = (i32)m; rt_cut_at = i; return s;
}
RT(rt_join) P rt_join(P l, P s) { rt_sb_begin(); i32 n = LLEN(l); for (i32 i = 0; i < n; i++) { if (i && s) rt_put(s + 8, TLEN(s)); P t = ((P *)(l + 8))[i]; if (t) rt_put(t + 8, TLEN(t)); } return rt_sb_end(); }

// sorting: stable merge sort over positions, and a radix sort for plain numbers
#define KEYLT(T, X, Y) (((T *)k)[X] < ((T *)k)[Y])
#define PSORT(NAME, LT) static void NAME(u32 *a, u32 *b, i32 n, P k, i32 desc) { \
  for (i32 i = 0; i < n; i += 8) { i32 z = i + 8 < n ? i + 8 : n; for (i32 j = i + 1; j < z; j++) { u32 v = a[j]; i32 h = j; while (h > i) { u32 w = a[h - 1]; if (desc ? !(LT(w, v)) : !(LT(v, w))) break; a[h--] = w; } a[h] = v; } } \
  for (i32 s = 8; s < n; s = s > 0x3fffffff ? n : s * 2) { for (i32 i = 0; i < n; i += 2 * s) { i32 m = i + s < n ? i + s : n, z = m + s < n && m + s > 0 ? m + s : n, x = i, y = m, o = i; \
    while (x < m && y < z) { u32 p = a[x], q = a[y]; int r = desc ? (LT(p, q)) : (LT(q, p)); b[o++] = r ? q : p; y += r; x += !r; } while (x < m) b[o++] = a[x++]; while (y < z) b[o++] = a[y++]; if (2 * s > n - i) break; } \
    memcpy(a, b, (size_t)n * 4); } }
#define LT_i64(X, Y) KEYLT(i64, X, Y)
#define LT_f64(X, Y) KEYLT(f64, X, Y)
#define LT_i32(X, Y) KEYLT(i32, X, Y)
#define LT_f32(X, Y) KEYLT(f32, X, Y)
#define LT_u8(X, Y) KEYLT(u8, X, Y)
#define LT_txt(X, Y) (rt_text_cmp(((P *)k)[X], ((P *)k)[Y]) < 0)
PSORT(psort_i64, LT_i64) PSORT(psort_f64, LT_f64) PSORT(psort_i32, LT_i32) PSORT(psort_f32, LT_f32) PSORT(psort_u8, LT_u8) PSORT(psort_txt, LT_txt)
// What is in order already stays as it is. With a NaN it never is, because no number is <= NaN
#define LE_txt(X, Y) (rt_text_cmp(((P *)k)[X], ((P *)k)[Y]) <= 0)
#define KEYLE(T, X, Y) (((T *)k)[X] <= ((T *)k)[Y])
#define LE_i64(X, Y) KEYLE(i64, X, Y)
#define LE_f64(X, Y) KEYLE(f64, X, Y)
#define LE_i32(X, Y) KEYLE(i32, X, Y)
#define LE_f32(X, Y) KEYLE(f32, X, Y)
#define LE_u8(X, Y) KEYLE(u8, X, Y)
#define UNLESS(T) { i32 i = 1; while (i < n && (desc ? LE_##T(a[i], a[i - 1]) : LE_##T(a[i - 1], a[i]))) i++; if (i < n) psort_##T(a, b, n, k, desc); break; }
static void rt_psort(u32 *a, u32 *b, i32 n, P k, i32 kind, i32 desc) {
  switch (kind) { case 0: UNLESS(i64) case 1: UNLESS(f64) case 2: UNLESS(i32) case 3: UNLESS(f32) case 4: UNLESS(u8) default: UNLESS(txt) }
}
RT(rt_sort_perm) P rt_sort_perm(P perm, P keys, i32 kind, i32 desc) {
  i32 n = LLEN(keys); if (!n) return perm; if (!perm) { perm = rt_list_new(4, n, 0); for (i32 i = 0; i < n; i++) ((u32 *)(perm + 8))[i] = (u32)i; }
  P tmp = rt_alloc((i64)n * 4); rt_psort((u32 *)(perm + 8), (u32 *)tmp, n, keys + 8, kind, desc); rt_free(tmp, (i64)n * 4); return perm;
}
// `order by` with several keys sorts by the first one, and then by each of the others only where all before it are equal. In
// `ties`, the byte of a place says if it is equal to the place before it, and the first byte if there are any such places.
// A NaN is neither less than anything nor more, so "equal" means nothing there: see rt_sort_nan
#define TIES(LT) for (i32 i = 1; i < n; i++) if (t[i]) { t[i] = desc ? !(LT(a[i], a[i - 1])) : !(LT(a[i - 1], a[i])); any |= t[i]; }
RT(rt_sort_ties) P rt_sort_ties(P ties, P perm, P keys, i32 kind, i32 desc) {
  i32 n = LLEN(keys); if (!n) return ties; if (!ties) { ties = rt_list_new(1, n, 0); memset(ties + 8, 1, (size_t)n); }
  u8 *t = (u8 *)(ties + 8), any = 0; u32 *a = (u32 *)(perm + 8); P k = keys + 8; if (!t[0]) return ties;
  switch (kind) { case 0: TIES(LT_i64) break; case 1: TIES(LT_f64) break; case 2: TIES(LT_i32) break; case 3: TIES(LT_f32) break; case 4: TIES(LT_u8) break; default: TIES(LT_txt) }
  t[0] = any; return ties;
}
RT(rt_sort_tied) void rt_sort_tied(P ties, P perm, P keys, i32 kind, i32 desc) {
  i32 n = LLEN(keys); if (!n || !*(u8 *)(ties + 8)) return; u8 *t = (u8 *)(ties + 8); u32 *a = (u32 *)(perm + 8); P tmp = rt_alloc((i64)n * 4);
  for (i32 i = 0, z; i < n; i = z) { z = i + 1; while (z < n && t[z]) z++; if (z - i > 1) rt_psort(a + i, (u32 *)tmp, z - i, keys + 8, kind, desc); }
  rt_free(tmp, (i64)n * 4);
}
RT(rt_sort_nan) i32 rt_sort_nan(P keys, i32 kind) { // is there a NaN in a list of floats? Then the keys are sorted by one after the other, the last one first
  i32 n = LLEN(keys), r = 0; if (kind == 1) for (i32 i = 0; i < n; i++) { f64 v = ((f64 *)(keys + 8))[i]; r |= v != v; } else for (i32 i = 0; i < n; i++) { f32 v = ((f32 *)(keys + 8))[i]; r |= v != v; }
  return r;
}
static inline u64 rt_fkey(u64 u) { return u ^ ((u64)((i64)u >> 63) | (1ull << 63)); }
static inline u64 rt_funkey(u64 u) { return u ^ ((u64)((i64)~u >> 63) | (1ull << 63)); }
RT(rt_sort) void rt_sort(P l, i32 kind) {
  i32 n = LLEN(l); if (n < 2) return;
  if (kind <= 1) { // 64-bit keys: byte-wise radix, skipping bytes that never vary
    u64_ *a = (u64_ *)(l + 8); if (kind) for (i32 i = 0; i < n; i++) a[i] = rt_fkey(a[i]); else for (i32 i = 0; i < n; i++) a[i] ^= 1ull << 63;
    if (n < 64) { for (i32 i = 1; i < n; i++) { u64 v = a[i]; i32 j = i; while (j && a[j - 1] > v) { a[j] = a[j - 1]; j--; } a[j] = v; } }
    else { P tb = rt_alloc((i64)n * 8), cb = rt_alloc(8 * 256 * 4); u64_ *b = (u64_ *)tb, *s = a, *d = b; u32 (*c)[256] = (u32 (*)[256])cb; memset(cb, 0, 8 * 256 * 4);
      for (i32 i = 0; i < n; i++) { u64 v = a[i]; for (int k = 0; k < 8; k++) c[k][(v >> (8 * k)) & 255]++; }
      for (int k = 0; k < 8; k++) { u32 *h = c[k]; if (h[(s[0] >> (8 * k)) & 255] == (u32)n) continue; u32 t = 0; for (int i = 0; i < 256; i++) { u32 x = h[i]; h[i] = t; t += x; } for (i32 i = 0; i < n; i++) { u64 v = s[i]; d[h[(v >> (8 * k)) & 255]++] = v; } u64_ *x = s; s = d; d = x; }
      if (s != a) memcpy(a, s, (size_t)n * 8); rt_free(tb, (i64)n * 8); rt_free(cb, 8 * 256 * 4); }
    if (kind) for (i32 i = 0; i < n; i++) a[i] = rt_funkey(a[i]); else for (i32 i = 0; i < n; i++) a[i] ^= 1ull << 63; return;
  }
  i32 w = kind == 5 ? (i32)sizeof(P) : kind == 4 ? 1 : 4; P perm = rt_sort_perm(0, l, kind, 0), t = rt_alloc((i64)n * w); memcpy(t, l + 8, (size_t)n * w); u32 *p = (u32 *)(perm + 8);
  if (w == 1) for (i32 i = 0; i < n; i++) ((u8 *)(l + 8))[i] = ((u8 *)t)[p[i]]; else if (w == 4) for (i32 i = 0; i < n; i++) ((u32_ *)(l + 8))[i] = ((u32_ *)t)[p[i]]; else for (i32 i = 0; i < n; i++) ((P *)(l + 8))[i] = ((P *)t)[p[i]];
  rt_free(t, (i64)n * w); rt_list_free(perm, 4);
}

// ---------------------------------------------------------------- numbers, time, input
#define RT_FIRST 0x2545F4914F6CDD1Dull
static u64 rt_rng = RT_FIRST;
RT(rt_seed) void rt_seed(i64 s) { rt_rng = (u64)s; }
RT(rt_seed_now) i64 rt_seed_now(void) { return (i64)rt_rng; }
RT(rt_next) i64 rt_next(void) { u64 z = (rt_rng += 0x9E3779B97F4A7C15ull); z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull; z = (z ^ (z >> 27)) * 0x94D049BB133111EBull; return (i64)(z ^ (z >> 31)); }
RT(rt_rand) f64 rt_rand(void) { return (f64)((u64)rt_next() >> 11) * 0x1p-53; }
RT(rt_rand_int) i64 rt_rand_int(i64 n, i32 line) { if (n <= 0) rt_trap_(T_RANGE, line, n, 0); u64 m = (u64)n, x = (u64)rt_next(); if (m <= 0xffffffffull) return (i64)(((x >> 32) * m) >> 32); return (i64)(x % m); }
RT(rt_div) i64 rt_div(i64 a, i64 b, i32 line) { if (UNLIKELY(b == 0)) rt_trap_(T_DIV, line, 0, 0); if (UNLIKELY(b == -1)) return (i64)(0 - (u64)a); i64 q = a / b; return q - ((a % b != 0) & ((a ^ b) < 0)); }
RT(rt_mod) i64 rt_mod(i64 a, i64 b, i32 line) { if (UNLIKELY(b == 0)) rt_trap_(T_DIV, line, 0, 0); if (UNLIKELY(b == -1)) return 0; i64 r = a % b; return r + (b & -(i64)((r != 0) & ((r ^ b) < 0))); }
RT(rt_mul_ov) i64 rt_mul_ov(i64 a, i64 b, i32 line) {
  u64 x = a < 0 ? 0 - (u64)a : (u64)a, y = b < 0 ? 0 - (u64)b : (u64)b, h = (x >> 32) * (u32)y + (y >> 32) * (u32)x, l = (u64)(u32)x * (u32)y, r = (h << 32) + l;
  if (UNLIKELY(((x >> 32) && (y >> 32)) || (h >> 32) || r < l || r > ((u64)1 << 63) - ((a ^ b) >= 0))) rt_trap_(T_OVERFLOW, line, 0, 0);
  return (i64)((u64)a * (u64)b);
}
#include "maths.c"
RT(rt_f2i) i64 rt_f2i(f64 x) { if (x != x) return 0; if (x >= 9223372036854775808.0) return INT64_MAX; if (x <= -9223372036854775808.0) return INT64_MIN; return (i64)x; }
#ifdef __wasm__
RT(rt_clock) f64 rt_clock(void) { return host_clock(); }
RT(rt_input) P rt_input(void) { i32 n = host_input_len(); if (!n) return 0; P p = rt_text_make(n); host_input_read(p + 8); return p; }
#else
#ifndef _WIN32
static f64 rt_clock(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (f64)t.tv_sec + (f64)t.tv_nsec * 1e-9; }
static inline size_t rt_read(char *b, size_t n) { return fread(b, 1, n, stdin); }
#endif
static char rt_typed[65536]; // not on the stack: in a library, that belongs to somebody else and may be small
static __attribute__((unused)) P rt_input(void) { rt_sb_begin(); char *b = rt_typed; size_t n; while ((n = rt_read(b, sizeof rt_typed)) > 0) rt_put(b, (i64)n); return rt_sb_end(); }
#endif
RT(rt_fail) void rt_fail(P msg, i32 line) {
#ifdef __wasm__
  rt_flush(); host_trap(T_FAIL, line, (i64)(u32)msg, TLEN(msg)); __builtin_trap();
#elif defined(RELVA_LIB)
  rt_trap_(T_FAIL, line, (i64)(intptr_t)(msg ? msg + 8 : ""), TLEN(msg));
#else
  if (RT_WORKER) rt_kid_stops(); rt_flush(); fflush(stdout); fprintf(stderr, "stopped at %s: %.*s\n", rt_at(line), TLEN(msg), msg ? msg + 8 : ""); fflush(stderr); _exit(101);
#endif
}

// ---------------------------------------------------------------- files and program arguments. A file that can't be read or written is an answer, not a crash.
#ifdef __wasm__
RT(rt_file_read) P rt_file_read(P path) { // rt_ok() says whether it worked
  i32 n = path ? host_file_open(path + 8, TLEN(path)) : -1; rt_okv = n >= 0; if (n <= 0) return 0; P p = rt_text_make(n); host_file_read(p + 8); return p;
}
RT(rt_file_write) i32 rt_file_write(P path, P t, i32 append) { return path ? host_file_write(path + 8, TLEN(path), t ? t + 8 : t, TLEN(t), append) : 0; }
RT(rt_args) P rt_args(void) { // each one ends with a zero byte
  i32 n = host_args_len(), a = 0; if (!n) return 0; P b = rt_alloc(n), l = 0; host_args_read(b);
  for (i32 i = 0; i < n; i++) if (!b[i]) { l = rt_ptrs_push(l, rt_text_of(b + a, i - a)); a = i + 1; } rt_free(b, n); return l;
}
#else
#ifdef RELVA_LIB
static const int rt_argc; static char **const rt_argv; // the words after a command belong to the program around it
#endif
static __attribute__((unused)) P rt_args(void) { P l = 0; for (int i = 1; i < rt_argc; i++) l = rt_ptrs_push(l, rt_text_of(rt_argv[i], (i64)strlen(rt_argv[i]))); return l; }
static int rt_path(P t, char *o) { i32 n = TLEN(t); if (!n || n > 4000 || memchr(t + 8, 0, (size_t)n)) return 0; memcpy(o, t + 8, (size_t)n); o[n] = 0; return 1; }
static __attribute__((unused)) P rt_file_read(P path) {
  char f[4096]; struct stat s; rt_okv = 0; if (!rt_path(path, f)) return 0; int h = open(f, O_RDONLY | O_CLOEXEC); if (h < 0) return 0; if (fstat(h, &s) || S_ISDIR(s.st_mode)) { close(h); return 0; }
  i64 n = 0, cap = S_ISREG(s.st_mode) && s.st_size > 0 ? s.st_size : 4096; P p = rt_text_make(cap);
  for (;;) {
    if (n == cap) { char x; ssize_t k = read(h, &x, 1); if (k < 0) goto bad; if (!k) break; P q = rt_text_make(cap * 2); memcpy(q + 8, p + 8, (size_t)n); rt_free(p, 8 + cap); p = q; cap *= 2; p[8 + n++] = x; }
    ssize_t k = read(h, p + 8 + n, (size_t)(cap - n)); if (k < 0) goto bad; if (!k) break; n += k;
  }
  close(h); rt_okv = 1; if (n == cap) return p; P q = rt_text_of(p + 8, n); rt_free(p, 8 + cap); return q; // a text always fills its block
bad: close(h); rt_free(p, 8 + cap); return 0;
}
static int rt_write_all(int h, P t) { i64 n = TLEN(t), at = 0; while (at < n) { ssize_t k = write(h, t + 8 + at, (size_t)(n - at)); if (k <= 0) return 0; at += k; } return 1; }
static __attribute__((unused)) i32 rt_file_write(P path, P t, i32 append) {
  char f[4096], g[4160]; struct stat s; if (!rt_path(path, f)) return 0; int old = !lstat(f, &s);
  if (!append && (!old || (S_ISREG(s.st_mode) && s.st_nlink == 1 && !access(f, W_OK)))) { // finish the new file next to the old one, then swap them
    snprintf(g, sizeof g, "%s.%ld.tmp", f, (long)getpid()); int h = open(g, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
    if (h >= 0) { int ok = (!old || !fchmod(h, s.st_mode & 07777)) && rt_write_all(h, t); if (close(h)) ok = 0; if (ok && !rename(g, f)) return 1; unlink(g); return 0; }
  }
  int h = open(f, O_WRONLY | O_CREAT | O_CLOEXEC | (append ? O_APPEND : O_TRUNC), 0666); if (h < 0) return 0; int ok = rt_write_all(h, t); return !close(h) && ok;
}
#endif

// ---------------------------------------------------------------- closing the gaps that deleted rows leave
#define ONES 0x0101010101010101ull
RT(rt_holes) P rt_holes(P dead, i32 n, i32 nd) { // sorted row numbers of the nd rows that have a 1 in `dead`. A row that was hidden before has a 2
  P h = rt_alloc((i64)nd * 4); u32 *o = (u32 *)h; i32 k = 0, i = 0;
  for (; i + 8 <= n && k < nd; i += 8) { u64 v; memcpy(&v, dead + i, 8); v &= ONES; while (v) { o[k++] = (u32)(i + (__builtin_ctzll(v) >> 3)); v &= v - 1; } }
  for (; i < n && k < nd; i++) if (dead[i] == 1) o[k++] = (u32)i; return h;
}
RT(rt_hidden) i32 rt_hidden(P dead, u32 r, i32 all) { // how many rows before row r have a 2, because a `commit` that is only tried deleted them. There are `all` in the whole table
  u32 i = 0; i32 k = 0; for (; i + 8 <= r && k < all; i += 8) { u64 v; memcpy(&v, dead + i, 8); k += __builtin_popcountll(v & ONES << 1); }
  for (; i < r && k < all; i++) k += dead[i] == 2; return k;
}
// The same rows, in any order, from the undo log of `dead`: it has an entry for each block of rows in which an `attempt` marked one, with the number of the block, a stamp, and
// what was there before. So a few rows are found quickly, however large the table is. The answer is 0 if some are missing, because they were marked before the `attempt` or made in it.
// A block can come twice, once for each `attempt` that is running, so a row that was found gets a 4 for a moment
RT(rt_marked) P rt_marked(P dead, i32 n, i32 nd, P log, i32 size) {
  u8 *d = (u8 *)dead; P h = rt_alloc((i64)nd * 4); u32 *o = (u32 *)h; i32 k = 0, w = size - 16;
  for (i32 e = LLEN(log); e-- && k < nd;) {
    i64 a = (i64)*(u32_ *)(log + 8 + (i64)e * size) * w, z = a + w;
    if (z <= n) for (; a < z; a += 8) { u64 v; memcpy(&v, d + a, 8); v &= ONES; while (v) { u32 r = (u32)(a + (__builtin_ctzll(v) >> 3)); o[k++] = r; d[r] = 4; v &= v - 1; } }
    else for (; a < n; a++) if (d[a] == 1) { d[a] = 4; o[k++] = (u32)a; }
  }
  for (i32 i = 0; i < k; i++) d[o[i]] = 1; if (k == nd) return h; rt_free(h, (i64)nd * 4); return 0;
}
RT(rt_renumber) P rt_renumber(P holes, i32 nd, i32 n) { // old row number -> new row number, or none
  P m = rt_alloc((i64)n * 4); u32 *o = (u32 *)m, *h = (u32 *)holes; i32 i = 0;
  for (i32 k = 0; k <= nd; k++) { i32 z = k < nd ? (i32)h[k] : n; for (; i < z; i++) o[i] = (u32)(i - k); if (i < n) o[i++] = 0xFFFFFFFFu; } return m;
}
// The same for the n numbers at p, in place. Among them may be other things: whatever is negative stays as it is, and so does a number that no row has any more. `links`: a row that goes becomes none.
// With a few holes, asking each number whether it is above them is quicker than looking it up, if the processor can ask many at a time
RT(rt_shift) void rt_shift(P p, i32 n, P holes, i32 nd, P map, i32 rows, i32 links) {
  i32_ *a = (i32_ *)p; const i32 *h = (const i32 *)holes, *m = (const i32 *)map;
#ifdef __wasm__
  if (nd > 1)
#else
  if (nd > 12)
#endif
  {
    if (links) { for (i64 i = 0; i < n; i++) { i32 y = a[i]; a[i] = y < 0 ? y : m[y]; } return; }
    for (i64 i = 0; i < n; i++) { i32 y = a[i]; if ((u32)y < (u32)rows) { i32 z = m[y]; a[i] = z >= 0 ? z : y; } } return;
  }
  for (i64 b = 0; b < n; b += 4096) {
    i32_ *q = a + b; i64 z = n - b < 4096 ? n - b : 4096;
    i32 k = nd;
    for (; !links && k > 3; k -= 4) { i32 x = h[k - 1], y = h[k - 2], v = h[k - 3], w = h[k - 4]; for (i64 i = 0; i < z; i++) { i32 r = q[i]; q[i] = r - (r > x) - (r > y) - (r > v) - (r > w); } }
    while (k--) { i32 x = h[k]; if (links) for (i64 i = 0; i < z; i++) { i32 y = q[i]; q[i] = y == x ? -1 : y - (y > x); } else for (i64 i = 0; i < z; i++) q[i] -= q[i] > x; }
  }
}
RT(rt_compact) void rt_compact(P b, i32 w, P holes, i32 nd, i32 n) { // slide the runs between holes together, keeping order
  u32 *h = (u32 *)holes; i64 to = h[0];
  if (w <= 8 && (w & (w - 1)) == 0 && nd > n / 24) { // many small runs: move item by item
#define RUNS(T) { T *a = (T *)b; for (i32 k = 0; k < nd; k++) { i64 z = k + 1 < nd ? h[k + 1] : n; for (i64 i = (i64)h[k] + 1; i < z; i++) a[to++] = a[i]; } return; }
    if (w == 8) RUNS(u64_) if (w == 4) RUNS(u32_) if (w == 2) RUNS(u16_) RUNS(u8)
  }
  for (i32 k = 0; k < nd; k++) { i64 a = (i64)h[k] + 1, z = k + 1 < nd ? h[k + 1] : n; if (z > a) { memmove(b + to * w, b + a * w, (size_t)((z - a) * w)); to += z - a; } }
}
RT(rt_unlist) void rt_unlist(P p, i32 n, u32 r) { // take row r out of the n rows of a short back list, which begin 4 bytes after p. It is in there once
  u32 *a = (u32 *)(p + 4); if (n <= 16) { u32 y = a[--n]; while (y != r) { u32 z = a[--n]; a[n] = y; y = z; } return; } // from the end, handing each item to the place before it
  i32 at = 0; for (i32 k = 0; k < n; k++) at |= a[k] == r ? k : 0; // every item is looked at, without a question after each one that the processor would have to guess. So it can compare many at a time
  memmove(a + at, a + at + 1, (size_t)(n - 1 - at) * 4);
}

// ---------------------------------------------------------------- links held in local variables, so a commit can repair them
typedef struct { i64 v; i32 kind; } Root;
static Root *rt_roots; static i32 rt_nroots, rt_croots;
RT(rt_root_push) void rt_root_push(i32 kind, i64 v) { if (rt_nroots == rt_croots) { i32 c = rt_croots ? rt_croots * 2 : 64; P q = rt_alloc((i64)c * 16); if (rt_roots) { memcpy(q, rt_roots, (size_t)rt_nroots * 16); rt_free((P)rt_roots, (i64)rt_croots * 16); } else rt_live--; rt_roots = (Root *)q; rt_croots = c; } rt_roots[rt_nroots].v = v; rt_roots[rt_nroots++].kind = kind; }
RT(rt_root_pop) i64 rt_root_pop(void) { return rt_roots[--rt_nroots].v; }
RT(rt_root_count) i32 rt_root_count(void) { return rt_nroots; }
RT(rt_root_kind) i32 rt_root_kind(i32 i) { return rt_roots[i].kind; }
RT(rt_root_get) i64 rt_root_get(i32 i) { return rt_roots[i].v; }
RT(rt_root_set) void rt_root_set(i32 i, i64 v) { rt_roots[i].v = v; }

// ---------------------------------------------------------------- drawing into a plain pixel buffer (the playground shows it)
static u32 *rt_fb; static i32 rt_fw = 360, rt_fh = 360; static f64 rt_tx, rt_ty; static i32 rt_td;
RT(rt_screen) P rt_screen(i32 w, i32 h) { if (rt_fb) rt_free((P)rt_fb, (i64)rt_fw * rt_fh * 4); else rt_live--; rt_fw = w; rt_fh = h; rt_fb = (u32 *)rt_alloc((i64)w * h * 4); for (i32 i = 0; i < w * h; i++) rt_fb[i] = 0xFF000000u; return (P)rt_fb; }
RT(rt_touch) void rt_touch(f64 x, f64 y, i32 d) { rt_tx = x; rt_ty = y; rt_td = d; }
static inline u32 rt_rgb(i64 c) { return 0xFF000000u | ((u32)c & 0xFF) << 16 | ((u32)c & 0xFF00) | ((u32)(c >> 16) & 0xFF); }
RT(rt_draw_clear) void rt_draw_clear(i64 c) { if (!rt_fb) rt_screen(rt_fw, rt_fh); u32 v = rt_rgb(c); for (i32 i = 0, n = rt_fw * rt_fh; i < n; i++) rt_fb[i] = v; }
RT(rt_draw_fade) void rt_draw_fade(f64 k) { if (!rt_fb) rt_screen(rt_fw, rt_fh); i32 m = (i32)((k < 0 ? 0 : k > 1 ? 1 : k) * 256); for (i32 i = 0, n = rt_fw * rt_fh; i < n; i++) { u32 v = rt_fb[i], a = (v & 0xFF00FF) * (u32)m >> 8 & 0xFF00FF, g = (v & 0xFF00) * (u32)m >> 8 & 0xFF00; rt_fb[i] = 0xFF000000u | a | g; } }
RT(rt_draw_dot) void rt_draw_dot(f64 x, f64 y, i64 c) { if (!rt_fb) rt_screen(rt_fw, rt_fh); if (x >= 0 && y >= 0 && x < rt_fw && y < rt_fh) rt_fb[(i32)y * rt_fw + (i32)x] = rt_rgb(c); }
static inline void rt_mix(i32 x, i32 y, u32 c, f64 a) { if (x < 0 || y < 0 || x >= rt_fw || y >= rt_fh || a <= 0) return; u32 *p = &rt_fb[y * rt_fw + x]; u32 k = a >= 1 ? 256 : (u32)(a * 256), v = *p, q = 256 - k; *p = 0xFF000000u | (((v & 0xFF00FF) * q + (c & 0xFF00FF) * k) >> 8 & 0xFF00FF) | (((v & 0xFF00) * q + (c & 0xFF00) * k) >> 8 & 0xFF00); }
RT(rt_draw_circle) void rt_draw_circle(f64 x, f64 y, f64 r, i64 c) {
  if (!rt_fb) rt_screen(rt_fw, rt_fh); if (!(x > -4096 && x < 65536 && y > -4096 && y < 65536 && r >= 0 && r < 8192)) return; u32 v = rt_rgb(c);
  i32 x0 = (i32)(x - r - 1), x1 = (i32)(x + r + 1), y0 = (i32)(y - r - 1), y1 = (i32)(y + r + 1); if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 >= rt_fw) x1 = rt_fw - 1; if (y1 >= rt_fh) y1 = rt_fh - 1;
  for (i32 j = y0; j <= y1; j++) for (i32 i = x0; i <= x1; i++) { f64 dx = i + 0.5 - x, dy = j + 0.5 - y; rt_mix(i, j, v, r + 0.5 - __builtin_sqrt(dx * dx + dy * dy)); }
}
RT(rt_draw_glow) void rt_draw_glow(f64 x, f64 y, f64 r, i64 c, f64 a) { // a soft blob of light or shade: strength `a` in the middle, nothing at the rim
  if (!rt_fb) rt_screen(rt_fw, rt_fh); if (!(x > -4096 && x < 65536 && y > -4096 && y < 65536 && r > 0 && r < 8192 && a > 0)) return;
  u32 v = rt_rgb(c), rb = v & 0xFF00FF, gg = v & 0xFF00; f32 q = (f32)(1 / (r * r)), m = (f32)((a > 1 ? 1 : a) * 256); i32 y0 = (i32)(y - r), y1 = (i32)(y + r + 1); if (y0 < 0) y0 = 0; if (y1 >= rt_fh) y1 = rt_fh - 1;
  for (i32 j = y0; j <= y1; j++) {
    f64 dy = j + 0.5 - y, w = r * r - dy * dy; if (w <= 0) continue; w = __builtin_sqrt(w); i32 x0 = (i32)(x - w), x1 = (i32)(x + w + 1); if (x0 < 0) x0 = 0; if (x1 >= rt_fw) x1 = rt_fw - 1;
    u32 *row = rt_fb + (i64)j * rt_fw; f32 k0 = 1 - (f32)(dy * dy) * q, cx = (f32)(x - 0.5);
    for (i32 i = x0; i <= x1; i++) { f32 dx = (f32)i - cx, k = k0 - dx * dx * q; k = k > 0 ? k : 0; u32 t = (u32)(i32)(k * k * m), z = 256 - t, p = row[i]; row[i] = 0xFF000000u | (((p & 0xFF00FF) * z + rb * t) >> 8 & 0xFF00FF) | (((p & 0xFF00) * z + gg * t) >> 8 & 0xFF00); }
  }
}
RT(rt_draw_ring) void rt_draw_ring(f64 x, f64 y, f64 r, i64 c, f64 a) { // a soft circle outline about three pixels wide
  if (!rt_fb) rt_screen(rt_fw, rt_fh); if (!(x > -4096 && x < 65536 && y > -4096 && y < 65536 && r >= 0 && r < 8192 && a > 0)) return; u32 v = rt_rgb(c); f64 lo = r > 2.5 ? (r - 2.5) * (r - 2.5) : -1, hi = (r + 2.5) * (r + 2.5);
  i32 x0 = (i32)(x - r - 3), x1 = (i32)(x + r + 3), y0 = (i32)(y - r - 3), y1 = (i32)(y + r + 3); if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 >= rt_fw) x1 = rt_fw - 1; if (y1 >= rt_fh) y1 = rt_fh - 1;
  for (i32 j = y0; j <= y1; j++) for (i32 i = x0; i <= x1; i++) { f64 dx = i + 0.5 - x, dy = j + 0.5 - y, q = dx * dx + dy * dy; if (q < lo || q > hi) continue; f64 e = (__builtin_sqrt(q) - r) / 2.5; rt_mix(i, j, v, (1 - e * e) * a); }
}
RT(rt_draw_line) void rt_draw_line(f64 x0, f64 y0, f64 x1, f64 y1, i64 c) {
  if (!rt_fb) rt_screen(rt_fw, rt_fh); f64 dx = x1 - x0, dy = y1 - y0, ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy, n = ax > ay ? ax : ay; if (!(n < 20000)) return; if (n < 1) n = 1; u32 v = rt_rgb(c); i32 m = (i32)n;
  for (i32 i = 0; i <= m; i++) { f64 t = i / n, x = x0 + dx * t, y = y0 + dy * t; if (!(x > -10 && y > -10 && x < rt_fw + 10 && y < rt_fh + 10)) continue; if (ax > ay) { i32 b = (i32)(y + 8) - 8; f64 f = y - b; rt_mix((i32)x, b, v, 1 - f); rt_mix((i32)x, b + 1, v, f); } else { i32 b = (i32)(x + 8) - 8; f64 f = x - b; rt_mix(b, (i32)y, v, 1 - f); rt_mix(b + 1, (i32)y, v, f); } }
}
RT(rt_screen_w) f64 rt_screen_w(void) { return rt_fw; }
RT(rt_screen_h) f64 rt_screen_h(void) { return rt_fh; }
RT(rt_touch_x) f64 rt_touch_x(void) { return rt_tx; }
RT(rt_touch_y) f64 rt_touch_y(void) { return rt_ty; }
RT(rt_touching) i32 rt_touching(void) { return rt_td; }

#ifdef RELVA_LIB
// ---------------------------------------------------------------- everything above that belongs to one world, put aside while another one is here
typedef struct { i64 live, mark, cut_at; Piece pieces; P bins[64], bump, end; Buf out, sb; i32 held, okv, nroots, croots, fw, fh, td; u64 rng; Root *roots; u32 *fb; f64 tx, ty; } RtKept;
static void rt_fresh(RtKept *k) { memset(k, 0, sizeof *k); k->rng = RT_FIRST; k->fw = k->fh = 360; k->pieces.prev = k->pieces.next = &rt_pieces; }
static void rt_keep(RtKept *k) {
  k->live = rt_live; k->mark = rt_mark; k->cut_at = rt_cut_at; k->pieces = rt_pieces; // the ring of blocks begins at a fixed address too, so both of its ends still fit when it comes back
#ifndef RELVA_ASAN
  memcpy(k->bins, rt_bins, sizeof rt_bins); k->bump = rt_bump; k->end = rt_end;
#endif
  k->out = rt_out; k->sb = rt_sb; k->held = rt_held; k->okv = rt_okv; k->nroots = rt_nroots; k->croots = rt_croots; k->fw = rt_fw; k->fh = rt_fh; k->td = rt_td; k->rng = rt_rng; k->roots = rt_roots; k->fb = rt_fb; k->tx = rt_tx; k->ty = rt_ty;
}
static void rt_bring(const RtKept *k) {
  rt_live = k->live; rt_mark = k->mark; rt_cut_at = k->cut_at; rt_pieces = k->pieces; rt_cur = &rt_out;
#ifndef RELVA_ASAN
  memcpy(rt_bins, k->bins, sizeof rt_bins); rt_bump = k->bump; rt_end = k->end;
#endif
  rt_out = k->out; rt_sb = k->sb; rt_held = k->held; rt_okv = k->okv; rt_nroots = k->nroots; rt_croots = k->croots; rt_fw = k->fw; rt_fh = k->fh; rt_td = k->td; rt_rng = k->rng; rt_roots = k->roots; rt_fb = k->fb; rt_tx = k->tx; rt_ty = k->ty;
}
#endif
