// What `relva profile` adds to a native program. A timer counts the work of all its threads, and every few milliseconds
// it interrupts the one that is working. This writes down where that one was, and who had called it. The file is memory
// that the system saves by itself, so it doesn't matter how the program ends. src/show_profile.js reads it.
#include <errno.h>
#include <setjmp.h>
#include <sys/time.h>
#define LOOKS_ROOM ((size_t)1 << 25) // bytes. Enough for about half an hour of work
#define LOOKS_DEEP 24
#define LOOK 0x4C4F4F4Bull
extern char __executable_start[], etext[];
static u64 *rt_looks; // next free place, where the program begins, nanoseconds of work, looks without room. Then the looks: LOOK and how many places, and the places
static _Thread_local sigjmp_buf rt_look_over; static _Thread_local volatile int rt_looking;
static inline int rt_is_ours(u64 at) { return at >= (u64)__executable_start && at < (u64)etext; }
static void rt_look(int sig, siginfo_t *si, void *u) {
  int was = errno; volatile int n = 0; u64 place[LOOKS_DEEP];
#ifdef __x86_64__
  greg_t *r = ((ucontext_t *)u)->uc_mcontext.gregs; u64 pc = (u64)r[REG_RIP], sp = (u64)r[REG_RSP], fp = (u64)r[REG_RBP];
#else
  mcontext_t *r = &((ucontext_t *)u)->uc_mcontext; u64 pc = r->pc, sp = r->sp, fp = r->regs[29];
#endif
  place[n++] = pc;
  if (!sigsetjmp(rt_look_over, 1)) { // a function of the system may use the register of the frames for something else, and then this reads where nothing is. rt_fault brings it back here
    rt_looking = 1;
    if (!rt_is_ours(pc)) { // most of the system's functions have no frame, and this is who called
#ifdef __x86_64__
      u64 by = *(u64 *)sp;
#else
      u64 by = r->regs[30];
#endif
      if (rt_is_ours(by)) place[n++] = by - 1;
    }
    for (int i = 0; i < 64 && n < LOOKS_DEEP && fp >= sp && !(fp & 7); i++) {
      u64 up = ((u64 *)fp)[0], by = ((u64 *)fp)[1]; if (rt_is_ours(by) && by - 1 != place[n - 1]) place[n++] = by - 1;
      if (up <= fp) break;
      fp = up;
    }
  }
  rt_looking = 0;
  u64 at = __atomic_fetch_add(&rt_looks[0], (u64)n + 1, __ATOMIC_RELAXED);
  if ((at + (u64)n + 1) * 8 > LOOKS_ROOM) { __atomic_fetch_sub(&rt_looks[0], (u64)n + 1, __ATOMIC_RELAXED); __atomic_fetch_add(&rt_looks[3], 1, __ATOMIC_RELAXED); }
  else { rt_looks[at] = LOOK << 32 | (u64)n; for (int i = 0; i < n; i++) rt_looks[at + 1 + i] = place[i]; }
  struct timespec t; clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &t); rt_looks[2] = (u64)t.tv_sec * 1000000000 + (u64)t.tv_nsec; errno = was;
}
static void rt_profile(void) {
  const char *to = getenv("RELVA_PROFILE"); int f = to ? open(to, O_RDWR) : -1; if (f < 0 || ftruncate(f, LOOKS_ROOM)) return;
  rt_looks = mmap(0, LOOKS_ROOM, PROT_READ | PROT_WRITE, MAP_SHARED, f, 0); close(f); if (rt_looks == MAP_FAILED) return;
  rt_looks[0] = 4; rt_looks[1] = (u64)__executable_start;
  struct sigaction a; memset(&a, 0, sizeof a); a.sa_sigaction = rt_look; a.sa_flags = SA_SIGINFO | SA_ONSTACK | SA_RESTART; sigaction(SIGPROF, &a, 0);
  struct itimerval t = { { 0, 1000 }, { 0, 1000 } }; setitimer(ITIMER_PROF, &t, 0); // the system rounds this up to its own beat, often 4 milliseconds
}
