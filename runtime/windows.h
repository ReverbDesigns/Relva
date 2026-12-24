// What Windows does in its own way: memory for tables, the end of the stack, files, the words after a command, and the console.
// rt.c includes this where other systems get <sys/mman.h>, <signal.h> and <ucontext.h>. Built with gcc from MinGW-w64.
//
// The few functions of the system are declared here one by one. <windows.h> would bring thousands of names along, `small` and `near` among them, and makes every build slower.
#include <io.h>
#include <wchar.h>
#define SYS extern __declspec(dllimport)
typedef unsigned long U4; // `long` has 32 bits here
SYS void *VirtualAlloc(void *at, size_t size, U4 how, U4 access);
SYS int VirtualFree(void *at, size_t size, U4 how);
SYS U4 GetFullPathNameW(const wchar_t *name, U4 room, wchar_t *full, wchar_t **last);
SYS U4 GetFileAttributesW(const wchar_t *name);
SYS int MoveFileExW(const wchar_t *from, const wchar_t *to, U4 how);
SYS int ReplaceFileW(const wchar_t *old, const wchar_t *with, const wchar_t *backup, U4 how, void *, void *);
SYS int MultiByteToWideChar(unsigned page, U4 how, const char *from, int n, wchar_t *to, int room);
SYS int WideCharToMultiByte(unsigned page, U4 how, const wchar_t *from, int n, char *to, int room, const char *, int *);
SYS int SetThreadStackGuarantee(U4 *size);
SYS void *AddVectoredExceptionHandler(U4 first, long (*f)(void *));
SYS void Sleep(U4 ms);
SYS int QueryPerformanceCounter(i64 *ticks);
SYS int QueryPerformanceFrequency(i64 *a_second);
SYS void *GetStdHandle(U4 which);
SYS int GetConsoleMode(void *h, U4 *mode);
SYS unsigned GetConsoleOutputCP(void);
SYS int SetConsoleOutputCP(unsigned page);
SYS int ReadConsoleW(void *h, void *to, U4 room, U4 *n, void *);
#define UTF8 65001

// ---------------------------------------------------------------- memory for tables: first the addresses, then, as a table fills, memory behind them
static inline P rt_pages(size_t n) { return VirtualAlloc(0, n, 0x2000 /* reserve */, 1 /* nobody may touch it */); }
static inline int rt_pages_open(P p, size_t n) { return VirtualAlloc(p, n, 0x1000 /* commit */, 4 /* read and write */) != 0; }
static inline void rt_pages_end(P p, size_t n) { (void)n; VirtualFree(p, 0, 0x8000 /* all of it */); }

// ---------------------------------------------------------------- the end of the stack
#define pause() Sleep(0xFFFFFFFFu)
static inline int rt_stack_is_full(void *what) { return **(U4 **)what == 0xC00000FDu; } // `what` points to a record that begins with the number of the mistake
static inline void rt_watch_stack(long (*f)(void *)) { // once per thread: keep some room for the last words
  static int once; U4 room = 1 << 16; SetThreadStackGuarantee(&room); if (!__atomic_exchange_n(&once, 1, __ATOMIC_SEQ_CST)) AddVectoredExceptionHandler(1, f);
}

#ifdef VG_LIB
SYS void GetCurrentThreadStackLimits(size_t *lo, size_t *hi);
static inline void rt_stack_ends(void **lo, size_t *n) { size_t a, z; GetCurrentThreadStackLimits(&a, &z); *lo = (void *)a; *n = z - a; }
#endif
static inline f64 rt_clock(void) { i64 t, s; QueryPerformanceCounter(&t); QueryPerformanceFrequency(&s); return (f64)(t / s) + (f64)(t % s) / (f64)s; }

// ---------------------------------------------------------------- files. Names are UTF-8, as everywhere in Verdigris, and Windows wants UTF-16
static wchar_t rt_wide1[33000], rt_wide2[33000];
static int rt_wide(const char *f, wchar_t *w) {
  int n = MultiByteToWideChar(UTF8, 8 /* or not at all */, f, -1, w, 32000); if (!n) return 0; if (n < 240) return 1;
  static wchar_t full[33000]; U4 k = GetFullPathNameW(w, 32700, full, 0); if (!k || k >= 32700) return 0; // a long name has to be complete, and to say that it is long
  if (!wcsncmp(full, L"\\\\?\\", 4)) wcscpy(w, full); else if (full[0] == '\\' && full[1] == '\\') { wcscpy(w, L"\\\\?\\UNC"); wcscat(w, full + 1); } else { wcscpy(w, L"\\\\?\\"); wcscat(w, full); } return 1;
}
#define O_CLOEXEC (_O_NOINHERIT | _O_BINARY)
#undef stat
#undef fstat
#define stat _stat64
#define fstat _fstat64
static int rt_open(const char *f, int how, ...) { return rt_wide(f, rt_wide1) ? _wopen(rt_wide1, how, _S_IREAD | _S_IWRITE) : -1; }
#define open rt_open
static inline int rt_lstat(const char *f, struct stat *s) {
  U4 a; if (!rt_wide(f, rt_wide1) || (a = GetFileAttributesW(rt_wide1)) == 0xFFFFFFFFu) return -1;
  if (a & 0x400) { memset(s, 0, sizeof *s); return 0; } // a link, which is no ordinary file
  return _wstat64(rt_wide1, s);
}
#define lstat rt_lstat
#define access(f, how) (rt_wide(f, rt_wide1) ? _waccess(rt_wide1, how) : -1)
#define unlink(f) (rt_wide(f, rt_wide1) ? _wunlink(rt_wide1) : -1)
#define fchmod(h, mode) 0 // ReplaceFileW keeps who may do what
static inline int rt_rename(const char *from, const char *to) { // also over a file that exists. A virus scanner may hold a new file for a moment, so this doesn't give up at once
  if (!rt_wide(from, rt_wide1) || !rt_wide(to, rt_wide2)) return -1;
  for (int i = 0;; i++) { if (ReplaceFileW(rt_wide2, rt_wide1, 0, 2 /* even if not all can be kept */, 0, 0) || MoveFileExW(rt_wide1, rt_wide2, 1 /* replace */)) return 0; if (i == 20) return -1; Sleep(i); }
}
#define rename rt_rename

// ---------------------------------------------------------------- the console, and what is typed there
static inline size_t rt_read(char *b, size_t n) { // the console gives UTF-16 with "\r\n", and Ctrl+Z on a new line for the end
  static wchar_t w[8192]; U4 m, got = 0, k = 0; void *h = GetStdHandle((U4)-10); if (!GetConsoleMode(h, &m)) return fread(b, 1, n, stdin);
  do { if (!ReadConsoleW(h, w, 8192, &got, 0) || !got || w[0] == 26) return 0; for (U4 i = 0; i < got; i++) if (w[i] != '\r') w[k++] = w[i]; } while (!k);
  return (size_t)WideCharToMultiByte(UTF8, 0, w, (int)k, b, (int)n, 0, 0);
}
static unsigned rt_page; // what the console was set to before
static void rt_page_back(void) { if (rt_page) SetConsoleOutputCP(rt_page); }
#define _exit(code) (rt_page_back(), _exit(code))

// ---------------------------------------------------------------- how a program begins
extern int __wgetmainargs(int *n, wchar_t ***words, wchar_t ***environment, int patterns, int *mode);
static __attribute__((noinline, unused)) void rt_windows(int *argc, char ***argv) { // bytes stay as they are, "\n" too. The words after the command become UTF-8, and `*` stays `*`
  for (int i = 0; i < 3; i++) _setmode(i, _O_BINARY);
  wchar_t **w, **e; int n = 0, mode = 0; __wgetmainargs(&n, &w, &e, 0, &mode);
  char **a = malloc((size_t)(n + 1) * sizeof *a); if (a) { for (int i = 0; i < n; i++) { int k = WideCharToMultiByte(UTF8, 0, w[i], -1, 0, 0, 0, 0); a[i] = malloc((size_t)k + 1); if (!a[i]) { n = i; break; } WideCharToMultiByte(UTF8, 0, w[i], -1, a[i], k, 0, 0); } a[n] = 0; *argc = n; *argv = a; }
  U4 m; if (GetConsoleMode(GetStdHandle((U4)-11), &m) || GetConsoleMode(GetStdHandle((U4)-12), &m)) { unsigned page = GetConsoleOutputCP(); if (page != UTF8 && SetConsoleOutputCP(UTF8)) { rt_page = page; atexit(rt_page_back); } }
}
#ifdef _OPENMP // some builds of gcc put code into every program with a parallel loop that can load drivers for graphics cards, and expect these from a library that not all of them have. Nothing here uses it
void *dlopen(const char *f, int how) { return 0; } void *dlsym(void *h, const char *name) { return 0; } int dlclose(void *h) { return 0; } char *dlerror(void) { return 0; }
#endif
