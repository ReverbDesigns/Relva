// Calling programs from C and C++.   node tests/lib.mjs [first seed] [how many random programs]
// Part one: programs written by hand, each built three ways: as an archive for C, the same under memory detectors, and as a shared library for C++.
// Part two: random programs with made-up types. Every call is made from JavaScript and from C, and both have to give the same answers and the same errors.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFile } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { emitJs } from '../src/emit_js.js'; import { asLib } from '../src/emit_lib.js'; import { gccOptions } from '../src/emit_c.js'; import { dice } from './random/common.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), read = f => fs.readFileSync(path.join(here, f)), b64 = b => Buffer.from(b).toString('base64'), glue = read('../src/glue.js').toString(), crew = read('../src/crew.js').toString(), wasm = read('../runtime/rt.wasm'), runtime = path.join(here, '../runtime/rt.c');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-lib-')), windows = process.platform === 'win32', mac = process.platform === 'darwin', SAFE = windows ? ['-fsanitize=undefined', '-fsanitize-undefined-trap-on-error'] : ['-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-U_FORTIFY_SOURCE']; process.on('exit', () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 9 }));
const lf = s => windows ? s.replaceAll('\r\n', '\n') : s; // what C prints on Windows
const sh = (cmd, args, o = {}) => new Promise(done => { const c = execFile(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000, ...o }, (e, out, err) => done({ code: e ? e.code ?? (e.signal || 'timeout') : 0, out: lf(out), err: lf(err) })); c.stdin.on('error', () => {}); c.stdin.end(o.input ?? ''); }); // some programs end before they have read anything
const need = r => { if (r.code) throw new Error(r.err.slice(0, 3000) || `exit ${r.code}`); return r.out; };

// builds `libs`, a map from names to programs, and one host program with them
async function make(dir, libs, main, how, more = {}) {
  fs.mkdirSync(dir, { recursive: true }); const cpp = how === 'C++', memory = how === 'memory', names = [], info = {};
  for (const [name, src] of Object.entries(libs)) {
    const r = compile(src, { lib: asLib(name), leaks: memory, runtime, ...more.compile }); if (!r.ok) throw new Error(r.errors.map(e => formatError(src, e)).join('\n')); if (!r.lib || r.lib.error) throw new Error(r.lib?.error ?? 'nothing to call'); info[name] = r;
    fs.writeFileSync(path.join(dir, name + '.c'), r.c); fs.writeFileSync(path.join(dir, name + '.h'), r.header); const o = `${name}.${!cpp ? 'o' : windows ? 'dll' : 'so'}`; names.push('./' + o);
    need(await sh('gcc', [...gccOptions(memory, true), cpp ? '-shared' : '-c', '-o', o, name + '.c', ...(cpp ? ['-lm'] : []), ...(cpp && mac ? [`-Wl,-install_name,@rpath/${o}`] : [])], { cwd: dir }));
  }
  fs.writeFileSync(path.join(dir, cpp ? 'main.cpp' : 'main.c'), typeof main === 'function' ? main(info) : main);
  need(await sh(cpp ? 'g++' : 'gcc', [cpp ? '-std=c++20' : '-std=c11', '-D_GNU_SOURCE', '-g', '-O1', ...(more.quiet ? ['-w'] : ['-Wall', '-Wextra', '-Werror', '-Wno-unused-function', '-Wno-misleading-indentation']), ...(memory ? SAFE : []), '-o', 'main', cpp ? 'main.cpp' : 'main.c', ...names, '-lm', '-lpthread', ...(windows ? [] : ['-ldl']), ...(cpp && !windows ? [`-Wl,-rpath,${mac ? '@loader_path' : '$ORIGIN'}`] : [])], { cwd: dir }));
  return sh('./main', [], { cwd: dir, input: more.input, ...(mac ? { env: { ...process.env, ASAN_OPTIONS: 'abort_on_error=0' } } : {}) }); // on a Mac, the detectors would end it with a signal
}
const START = `#include <stdio.h>
#include <string.h>
static int errors; static void line(const char *s, void *u) { (void)u; printf("| %s\\n", s); } static void oops(const char *s, void *u) { (void)u; errors++; printf("error: %s\\n", s); }
`;
// the memory in use, in KB. Not the peak: that starts with the one of the program that started this one
const USED = `#ifdef _WIN32
#include <windows.h>
#include <psapi.h>
static long used(void) { PROCESS_MEMORY_COUNTERS_EX m; m.cb = sizeof m; if (!K32GetProcessMemoryInfo(GetCurrentProcess(), (PROCESS_MEMORY_COUNTERS *)&m, sizeof m)) puts("no counters"); return (long)(m.PrivateUsage / 1024); }
#elif defined(__APPLE__)
#include <mach/mach.h>
static long used(void) { task_vm_info_data_t m; mach_msg_type_number_t n = TASK_VM_INFO_COUNT; if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&m, &n)) puts("no task info"); return (long)(m.phys_footprint / 1024); }
#else
static long used(void) { long all = 0, here = 0; FILE *f = fopen("/proc/self/statm", "r"); if (!f || fscanf(f, "%ld %ld", &all, &here) != 2) puts("no statm"); if (f) fclose(f); return here * 4; }
#endif`;
let n = 0, bad = 0; const WAYS = ['C', 'memory', 'C++'];
async function test(name, libs, main, want, more = {}) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return; // for looking at one of them
  for (const how of more.ways ?? WAYS) {
    n++; try {
      const r = await make(path.join(root, `t${n}`), libs, START + Object.keys(libs).map(l => `#include "${l}.h"\nstatic ${l}_world *${l}_w; static int ${l}_begin(const ${l}_world_options *o) { ${l}_world_end(${l}_w); ${l}_w = NULL; ${l}_w = ${l}_world_start(o); return ${l}_w != NULL; }\n`).join('') + main, how, more), end = more.end ?? 0, got = r.out + (more.err ? r.err : ''); fs.rmSync(path.join(root, `t${n}`), { recursive: true });
      if (more.says && !more.says.test(r.err)) throw new Error(`nothing about ${more.says}\n${r.err.slice(0, 1500)}`); if (r.code !== end) throw new Error(`exit ${r.code} instead of ${end}\n${r.out.slice(-600)}\n${r.err.slice(0, 2500)}`); if (got.trim() !== want.trim()) { const a = got.trim().split('\n'), b = want.trim().split('\n'), k = b.findIndex((x, i) => x !== a[i]); throw new Error(`line ${k + 1}\n  wanted ${b[k]}\n  got    ${a[k]}`); }
    } catch (e) { bad++; console.log(`FAIL ${name} [${how}]\n${e.message}\n`); }
  }
}
const GAME = `pub table Player { name: text, x: float, y: float, best: Player?, shots: back Shot.by }
pub table Shot { by: Player, n: int }
struct Spot { x: float, y: float }
enum Shape { Dot, Circle(r: float), Named(name: text, at: Spot) }
enum Color { Red, Green }
pub fn arrive(name: text, x: float, y: float) -> Player = new Player(name, x, y, none)
pub fn leave(p: Player) { delete p; commit }
pub fn shoot(p: Player, n: int) -> Shot = new Shot(p, n)
pub fn spots() -> [Spot] = [Spot(p.x, p.y) for p in Player]
pub fn players() -> [Player] = [p for p in Player]
pub fn middle(xs: [Spot]) -> Spot? { if len(xs) == 0 { return none }; return Spot(sum(s.x for s in xs) / float(len(xs)), sum(s.y for s in xs) / float(len(xs))) }
pub fn grow(s: Shape, by: float) -> Shape { return match s { Circle(r) => Shape.Circle(r * by), Named(n, at) => Shape.Named(n + "!", at), Dot => Shape.Dot } }
pub fn paint(c: Color) -> Color = if c == Color.Red { Color.Green } else { Color.Red }
pub fn names(xs: [text], more: text?) -> [text] = xs + [more ?? "nobody"]
pub fn friend(p: Player, q: Player?) { p.best = q }
`;
await test('a commit that is only tried', { game: `pub table Team { name: text, players: back Player.team }
pub table Player { name: text, team: Team, best: Player? }
pub fn team(name: text) -> Team = new Team(name)
pub fn join(name: text, team: Team) -> Player = new Player(name, team, first(Player))
pub fn close(t: Team) { delete t; commit }
pub fn left() -> int = len(Team) * 100 + len(Player) * 10 + count(p for p in Player where p.best != none)
pub fn left_if_closed(t: Team) -> int = attempt { close(t); reject left() }
pub fn stays(t: Team) -> [Player] = attempt { close(t); reject [p for p in Player] }` }, `int main(void) {
  game_world_options o = { line, oops, 0, 0 }; game_begin(&o); game_Team *red = game_team(game_w, "red"), *blue = game_team(game_w, "blue"); game_Player *ada = game_join(game_w, "Ada", red), *bob = game_join(game_w, "Bob", blue), *cy = game_join(game_w, "Cy", red);
  for (int i = 0; i < 3; i++) { game_Player_list l = game_stays(game_w, red), m = game_stays(game_w, blue); printf("%d %d %d %d%d%d %d%d%d%d%d %s\\n", (int)game_left(game_w), (int)game_left_if_closed(game_w, red), (int)game_left_if_closed(game_w, blue), (int)l.count, l.items[0] == bob, m.items[1] == cy,
    game_Team_gone(red), game_Team_gone(blue), game_Player_gone(ada), game_Player_gone(bob), game_Player_gone(cy), game_Player_name(ada)); }
  game_close(game_w, red); printf("%d %d%d%d%d%d %s %d %d\\n", (int)game_left(game_w), game_Team_gone(red), game_Team_gone(blue), game_Player_gone(ada), game_Player_gone(bob), game_Player_gone(cy), game_Player_name(bob), game_Player_best(bob) == NULL, errors); game_world_end(game_w); return 0; }`,
`232 110 121 111 00000 Ada
232 110 121 111 00000 Ada
232 110 121 111 00000 Ada
110 10101 Bob 1 0`);
await test('values, rows and what is gone', { game: GAME }, `int main(void) {
  game_world_options o = { line, oops, 0, 0 }; printf("%d ", game_world_running(game_w)); printf("%d\\n", game_begin(&o)); printf("%d\\n", game_world_running(game_w));
  game_Player *ada = game_arrive(game_w, "Ada", 200, 300), *bob = game_arrive(game_w, "Bob", 1.5, 2); printf("%s %g %g\\n", game_Player_name(ada), game_Player_x(ada), game_Player_y(ada));
  game_Shot *a = game_shoot(game_w, ada, 1), *b = game_shoot(game_w, bob, 2), *c = game_shoot(game_w, bob, 3); printf("%d %d\\n", game_Shot_by(c) == bob, (int)game_Shot_n(c));
  game_Player_list ps = game_players(game_w); printf("%zu %d %d\\n", ps.count, ps.items[0] == ada, ps.items[1] == bob); game_friend(game_w, bob, ada); printf("%d\\n", game_Player_best(bob) == ada);
  game_Shot_list s = game_Player_shots(bob); printf("%zu %d %d\\n", s.count, s.items[0] == b, s.items[1] == c);
  game_leave(game_w, ada); printf("%d %d %d %s %d %d\\n", game_Player_gone(ada), game_Player_gone(bob), game_Shot_gone(a), game_Player_name(bob), game_Player_best(bob) == NULL, (int)game_Shot_n(b));
  ps = game_players(game_w); printf("%zu %d\\n", ps.count, ps.items[0] == bob); game_friend(game_w, bob, bob); game_friend(game_w, bob, ada); printf("%d\\n", game_Player_best(bob) == NULL); // a row that is gone counts as none
  game_Player *eve = game_arrive(game_w, "Eve", 0, 0); printf("%d %d %d\\n", eve == ada, game_Player_gone(ada), game_Player_gone(eve)); // the place of a row that is gone serves again, but the old pointer doesn't fit it
  game_Spot xs[] = { { 1, 2 }, { 3, 6 } }; game_Spot_list l = { xs, 2 }, none = { NULL, 0 }; game_maybe_Spot m = game_middle(game_w, l); printf("%d %g %g %d\\n", m.has, m.value.x, m.value.y, game_middle(game_w, none).has); printf("%zu %g\\n", game_spots(game_w).count, game_spots(game_w).items[0].x);
  game_Shape q; memset(&q, 0, sizeof q); q.kind = game_Shape_Circle; q.Circle.r = 2; q = game_grow(game_w, q, 3); printf("%d %g\\n", q.kind == game_Shape_Circle, q.Circle.r); q.kind = game_Shape_Named; q.Named.name = "h\\xc3\\xa9"; q.Named.at.x = 1; q.Named.at.y = 2; q = game_grow(game_w, q, 3); printf("%s %g\\n", q.Named.name, q.Named.at.y);
  printf("%d\\n", game_paint(game_w, game_Color_Red) == game_Color_Green); const char *t[] = { "a", "" }; game_text_list w = { t, 2 }; w = game_names(game_w, w, NULL); printf("%zu %s|%s|%s\\n", w.count, w.items[0], w.items[1], w.items[2]);
  game_world_end(game_w); printf("%d %d %d errors\\n", game_world_running(game_w), game_Player_gone(bob), errors); return 0; }`, `0 1
1
Ada 200 300
1 3
2 1 1
1
2 1 1
1 0 1 Bob 1 2
1 1
1
0 1 0
1 2 4 0
2 1.5
1 6
hé! 2
1
3 a||nobody
0 1 0 errors`);

await test('what C passes is checked, and the world goes on', { game: GAME }, `int main(void) {
  game_arrive(game_w, "x", 1, 2); // before the start there is nobody to tell
  return 0; }`, 'arrive: needs a world, but got NULL. game_world_start gives you one', { end: windows ? 0xC0000409 : 'SIGABRT', err: true });
await test('the same with somebody to tell', { game: GAME }, `int main(void) {
  game_world_options o = { line, oops, 0, 0 }; game_begin(&o); game_Player *ada = game_arrive(game_w, "Ada", 200, 300), *bob = game_arrive(game_w, "Bob", 1, 2); game_leave(game_w, ada);
  printf("%d\\n", game_shoot(game_w, ada, 1) == NULL); game_shoot(game_w, NULL, 1); printf("%g\\n", game_Player_x(ada)); printf("%d\\n", game_Player_name(NULL) == NULL); printf("%d\\n", game_arrive(game_w, NULL, 1, 2) == NULL); game_friend(game_w, ada, bob);
  game_Shape q; memset(&q, 0, sizeof q); q.kind = (game_Shape_kind)7; game_grow(game_w, q, 1); q.kind = game_Shape_Named; printf("%d\\n", game_grow(game_w, q, 1).kind); game_paint(game_w, (game_Color)-1);
  const char *t[] = { "a", NULL, "b" }; game_text_list w = { t, 3 }, none = { NULL, 3 }; printf("%zu\\n", game_names(game_w, w, "x").count); game_names(game_w, none, "x"); w.count = (size_t)1 << 40; game_names(game_w, w, "x");
  printf("%zu %d\\n", game_players(game_w).count, game_world_running(game_w)); game_world_end(game_w); printf("%d errors\\n", errors); return 0; }`, `error: shoot: \`p\`: this Player is gone
1
error: shoot: \`p\` needs a Player, but got NULL
error: Player_x: this Player is gone. Ask game_Player_gone first
0
error: Player_name: needs a Player, but got NULL
1
error: arrive: \`name\` needs a text, but got NULL
1
error: friend: \`p\`: this Player is gone
error: grow: \`s\`.kind needs one of game_Shape_Dot, game_Shape_Circle, game_Shape_Named, but got 7
error: grow: \`s\`.Named.name needs a text, but got NULL
0
error: paint: \`c\` needs one of game_Color_Red, game_Color_Green, but got -1
error: names: \`xs\`[1] needs a text, but got NULL
0
error: names: \`xs\` says it has items, but \`items\` is NULL
error: names: \`xs\` has too many items
1 1
12 errors`);

const STOPS = `pub table Row { n: int }
pub fn add(n: int) -> Row = new Row(n)
pub fn half(n: int) -> int { print("half of {n}"); assert(n % 2 == 0); return n / 2 }
pub fn pick(xs: [text], i: int) -> text = xs[i]
pub fn build(n: int) -> [text] { let xs = [text(i) for i in 0..n]; if n > 5 { fail("no more than {xs.len - 1}, please") }; return xs }
pub fn deep(n: int) -> int { if n == 0 { return 1 }; let a = [deep(n - 1)]; return a[0] + 1 }
pub fn zero() -> text = "a\\0b"
print("ready")
`;
await test('a stop ends the world but not the program, and the next world starts afresh', { it: STOPS }, `int main(void) {
  it_world_options o = { line, oops, 0, 0 }; it_begin(&o); it_Row *r = it_add(it_w, 5); printf("%d\\n", (int)it_half(it_w, 10)); { int h = (int)it_half(it_w, 3); printf("%d %d\\n", h, it_world_running(it_w)); } printf("%d %d\\n", (int)it_Row_n(r), it_Row_gone(r)); it_half(it_w, 4);
  it_begin(&o); it_Row *s = it_add(it_w, 6); printf("%d %d %d\\n", it_Row_gone(r), it_Row_gone(s), (int)it_Row_n(s)); it_Row_n(r);
  const char *t[] = { "a", "b" }; it_text_list xs = { t, 2 }; printf("%s\\n", it_pick(it_w, xs, 1)); printf("%d\\n", it_pick(it_w, xs, 2) == NULL); it_begin(&o); printf("%zu\\n", it_build(it_w, 3).count); printf("%zu\\n", it_build(it_w, 9).count);
  for (int i = 0; i < 3; i++) { it_begin(&o); printf("%d\\n", (int)it_deep(it_w, 100)); printf("%d\\n", (int)it_deep(it_w, 100000000)); } it_world_end(it_w); printf("%d errors\\n", errors); return 0; }`, `| ready
| half of 10
5
| half of 3
error: this assert is false (line 3 of main.rv)
0 0
error: Row_n: this world stopped earlier, so it takes no more calls: this assert is false (line 3 of main.rv)
0 1
error: half: this world stopped earlier, so it takes no more calls: this assert is false (line 3 of main.rv)
| ready
1 0 6
error: Row_n: this Row is gone. Ask it_Row_gone first
b
error: index 2 is outside a list of length 2 (line 4 of main.rv)
1
| ready
3
error: no more than 8, please (line 5 of main.rv)
0
${`| ready
101
error: too much recursion: a function kept calling itself
0
`.repeat(3)}9 errors`);
await test('handlers may call the program again, and start or end the world', { it: STOPS }, `static int left = 3; static it_world_options o; static void again(const char *s, void *u) { (void)u; printf("| %s\\n", s); if (left && !strncmp(s, "half", 4)) { int v = (int)it_half(it_w, left-- * 2); printf("inside %d\\n", v); } }
static void restart(const char *s, void *u) { oops(s, u); if (errors < 3) printf("restarted %d\\n", it_begin(&o)); } static void stop(const char *s, void *u) { (void)u; printf("| %s\\n", s); it_world_end(it_w); }
int main(void) { o.print = again; o.error = restart; it_begin(&o); printf("%d\\n", (int)it_half(it_w, 20)); printf("%d\\n", (int)it_half(it_w, 1)); printf("%d\\n", it_world_running(it_w)); printf("%d\\n", (int)it_half(it_w, 1)); printf("%d\\n", (int)it_half(it_w, 2)); printf("%d\\n", (int)it_half(it_w, 1)); printf("%d\\n", it_world_running(it_w));
  o.print = stop; o.error = oops; it_begin(&o); printf("%d\\n", it_world_running(it_w)); printf("%d\\n", (int)it_half(it_w, 6)); printf("%d\\n", it_world_running(it_w)); o.print = 0; it_begin(&o); o.print = stop; printf("%d\\n", it_world_running(it_w)); it_world_end(it_w); it_world_end(it_w); return 0; }`, `| ready
| half of 20
inside 3
| half of 6
inside 2
| half of 4
inside 1
| half of 2
10
| half of 1
error: this assert is false (line 3 of main.rv)
| ready
restarted 1
0
1
| half of 1
error: this assert is false (line 3 of main.rv)
| ready
restarted 1
0
| half of 2
1
| half of 1
error: this assert is false (line 3 of main.rv)
0
0
| ready
1
| half of 6
3
0
ready
1`); // what a call from a handler prints waits until the handler is done
await test('a pointer from an earlier world never fits a row of a later one', { game: GAME }, `int main(void) {
  game_world_options o = { line, oops, 0, 0 }; game_Player *old[6]; game_Shot *shot = NULL; for (int w = 0; w < 6; w++) { game_begin(&o); for (int k = 0; k <= w; k++) { game_Player *p = game_arrive(game_w, "p", k, w); shot = game_shoot(game_w, p, w); for (int j = 0; j < w; j++) if (p == old[j] || !game_Player_gone(old[j])) printf("%d fits %d\\n", j, w); if (k == w) old[w] = p; if (k % 2) game_leave(game_w, p); } }
  game_shoot(game_w, old[2], 1); printf("%d\\n", (int)game_Player_x(old[4])); printf("%d\\n", (int)game_Shot_n(shot)); game_world_end(game_w); printf("%d errors\\n", errors); return 0; }`, `error: shoot: \`p\`: this Player is gone
error: Player_x: this Player is gone. Ask game_Player_gone first
0
error: Shot_n: this Shot is gone. Ask game_Shot_gone first
0
3 errors`);
await test('several worlds of one library, each with its own rows, errors, numbers and texts', { game: GAME, it: STOPS }, `static void said(const char *s, void *u) { printf("%s| %s\\n", (const char *)u, s); } static void wrong(const char *s, void *u) { printf("%s! %s\\n", (const char *)u, s); }
static char a_[] = "a", b_[] = "b", c_[] = "c", left[] = "left", right[] = "right";
int main(void) { it_world_options o[3] = { { said, wrong, a_, 0 }, { said, wrong, b_, 5 }, { said, wrong, c_, 5 } }; it_world *w[3]; it_Row *r[3]; for (int k = 0; k < 3; k++) { w[k] = it_world_start(&o[k]); r[k] = it_add(w[k], k); }
  printf("%d %d\\n", w[0] != w[1], r[0] != r[1]); it_half(w[1], 3); printf("%d%d%d %d%d%d\\n", it_world_running(w[0]), it_world_running(w[1]), it_world_running(w[2]), it_Row_gone(r[0]), it_Row_gone(r[1]), it_Row_gone(r[2])); it_half(w[1], 4); it_Row_n(r[1]); it_half(w[2], 4);
  it_Row_n(NULL); it_half(NULL, 2); it_world_end(w[1]); it_half(w[1], 2); it_Row_n(r[1]); printf("%d%d\\n", (int)it_Row_n(r[0]), (int)it_Row_n(r[2])); it_world *old = w[1]; w[1] = it_world_start(&o[1]); it_Row *n = it_add(w[1], 9); printf("%d %d %d\\n", old != w[1], n != r[1], it_world_running(old)); it_world_end(old); it_world_tidy(old); printf("%d\\n", it_world_running(w[1]));
  game_world_options g[2] = { { said, wrong, left, 0 }, { said, wrong, right, 0 } }; game_world *p = game_world_start(&g[0]), *q = game_world_start(&g[1]); game_Player *ada = game_arrive(p, "Ada", 1, 2), *bob = game_arrive(q, "Bob", 3, 4); game_shoot(p, bob, 1); game_friend(q, bob, ada); game_Player_name(bob); const char *s = game_Player_name(ada); game_world_tidy(q); printf("%s %d %d\\n", s, game_Player_gone(ada), game_Player_gone(bob));
  game_leave(q, bob); game_friend(p, ada, bob); game_shoot(p, bob, 1); game_world_end(q); game_friend(p, ada, bob); printf("%d %s\\n", game_Player_best(ada) == NULL, s); game_world_end(p); for (int k = 0; k < 3; k++) it_world_end(w[k]); return 0; }`, `a| ready
b| ready
c| ready
1 1
b| half of 3
b! this assert is false (line 3 of main.rv)
101 010
b! half: this world stopped earlier, so it takes no more calls: this assert is false (line 3 of main.rv)
b! Row_n: this world stopped earlier, so it takes no more calls: this assert is false (line 3 of main.rv)
c| half of 4
c! Row_n: needs a Row, but got NULL
c! half: needs a world, but got NULL. it_world_start gives you one
a! half: this world has ended
a! Row_n: this Row is gone. Ask it_Row_gone first
02
b| ready
1 1 0
1
left! shoot: \`p\` needs a Player, but got a Player of another world
right! friend: \`q\` needs a Player, but got a Player of another world
Ada 0 0
left! shoot: \`p\`: this Player is gone
1 Ada`);
await test('thousands of worlds at once, and never more than there is room for', { it: STOPS }, `static it_world *w[5000]; static it_Row *r[5000]; static void quiet(const char *s, void *u) { (void)s; (void)u; }
int main(void) { it_world_options o = { quiet, oops, 0, 0 }; int n = 0; while (n < 5000 && (w[n] = it_world_start(&o))) n++; printf("%d\\n", n); long s = 0; for (int round = 0; round < 3; round++) for (int k = 0; k < n; k++) { if (!round) r[k] = it_add(w[k], k); s += it_half(w[k], 2 * k) - it_Row_n(r[k]); } printf("%ld\\n", s);
  for (int k = 0; k < n; k += 2) it_world_end(w[k]); int gone = 0; for (int k = 0; k < n; k++) gone += it_Row_gone(r[k]) != (k % 2 == 0); it_world *again = it_world_start(&o); printf("%d %d\\n", gone, again != NULL); for (int k = 0; k < n; k++) if (it_world_running(w[k]) != (k % 2 == 1)) puts("wrong"); it_world_end(again); for (int k = 0; k < n; k++) it_world_end(w[k]); return 0; }`, `error: world_start: there is no room for more than 4095 worlds at a time
4095
0
0 1`, { ways: ['C'] });
await test('1,500 worlds of a program with 20 columns', { it: `pub table Row { ${Array.from({ length: 20 }, (_, i) => `a${i}: int`).join(', ')} }\npub fn add(n: int) -> Row = new Row(${Array.from({ length: 20 }, (_, i) => `n + ${i}`).join(', ')})` }, `static it_world *w[1500]; static it_Row *r[1500];
int main(void) { it_world_options o = { line, oops, 0, 0 }; long s = 0; for (int k = 0; k < 1500; k++) { if (!(w[k] = it_world_start(&o)) || !(r[k] = it_add(w[k], k))) { printf("only %d\\n", k); return 1; } } for (int k = 0; k < 1500; k++) s += it_Row_a0(r[k]) + it_Row_a19(r[k]); printf("%ld\\n", s); for (int k = 0; k < 1500; k++) it_world_end(w[k]); return 0; }`, `${1499 * 1500 + 19 * 1500}`, { ways: ['C'] });
await test('a program that stops right at the start gives no world and leaves nothing behind', { dud: `pub table Row { n: int }
pub fn add(n: int) -> Row = new Row(n)
for i in 0..100 { new Row(i) }
print("so far")
assert(len(Row) < 100)
`, it: STOPS }, `static int told; static void count(const char *s, void *u) { told += !strncmp(s, "this assert", 11); if (told <= 2) oops(s, u); } static void once(const char *s, void *u) { if (told < 2) line(s, u); }
int main(void) { it_begin(NULL); it_Row *r = it_add(it_w, 4); dud_world_options o = { once, count, 0, 0 }; int none = 0; for (int i = 0; i < 6000; i++) none += dud_world_start(&o) == NULL; printf("%d %d\\n", none, told); printf("%d\\n", (int)it_Row_n(r)); it_world_end(it_w); return dud_w != NULL; }`, `ready
| so far
error: this assert is false (line 5 of main.rv)
| so far
error: this assert is false (line 5 of main.rv)
6000 6000
4`, { ways: ['C'] });
await test('a C++ handler may throw', { it: STOPS }, `#include <stdexcept>
#include <string>
static void raise(const char *s, void *) { throw std::runtime_error(s); } static void loud(const char *s, void *) { if (!strcmp(s, "half of 8")) throw std::string(s); printf("| %s\\n", s); }
int main() { it_world_options o{}; o.print = loud; o.error = raise; it_begin(&o); it_Row *r = it_add(it_w, 1); (void)r;
  for (int i = 0; i < 3; i++) { try { it_half(it_w, 3); puts("not here"); } catch (const std::exception &e) { printf("caught %s\\n", e.what()); } printf("%d\\n", it_world_running(it_w)); it_begin(&o); }
  try { it_Row_n(NULL); puts("not here"); } catch (const std::exception &e) { printf("caught %s\\n", e.what()); } try { it_half(it_w, 8); puts("not here"); } catch (const std::string &e) { printf("caught %s\\n", e.c_str()); }
  printf("%d\\n", (int)it_half(it_w, 4)); it_world_end(it_w); }`, `| ready
${`| half of 3
caught this assert is false (line 3 of main.rv)
0
| ready
`.repeat(3)}caught Row_n: needs a Row, but got NULL
caught half of 8
| half of 4
2`, { ways: ['C++'] });
await test('threads, one after the other, also with a small stack', { it: STOPS }, `#include <pthread.h>
#include <limits.h>
static it_world_options o; static void *work(void *x) { it_begin(&o); long r = it_deep(it_w, 50); it_deep(it_w, 100000000); *(long *)x = r; it_begin(&o); return NULL; }
int main(void) { o.error = oops; o.print = line; size_t sizes[] = { 256 << 10, 1 << 20, 8 << 20, 0 }; for (int i = 0; i < 4; i++) { pthread_attr_t a; pthread_t t; long got = 0; pthread_attr_init(&a); if (sizes[i]) pthread_attr_setstacksize(&a, sizes[i]); pthread_create(&t, &a, work, &got); pthread_join(t, NULL); pthread_attr_destroy(&a); printf("%ld %d\\n", got, (int)it_deep(it_w, 200)); }
  it_world_end(it_w); return 0; }`, `| ready
error: too much recursion: a function kept calling itself
| ready
51 201
`.repeat(4));
await test('two libraries and two worlds of the same program in one', { red: GAME, blue: GAME, it: STOPS }, `int main(void) {
  red_begin(NULL); blue_begin(NULL); it_begin(NULL); red_Player *a = red_arrive(red_w, "A", 1, 2); blue_Player *b = blue_arrive(blue_w, "B", 3, 4), *c = blue_arrive(blue_w, "C", 5, 6); blue_leave(blue_w, b); printf("%zu %zu %s %s\\n", red_players(red_w).count, blue_players(blue_w).count, red_Player_name(a), blue_Player_name(c));
  red_world_end(red_w); printf("%d %d %d\\n", red_Player_gone(a), blue_Player_gone(c), (int)it_half(it_w, 4)); blue_world_end(blue_w); it_world_end(it_w); return 0; }`, `ready
1 1 A C
half of 4
1 0 2`);
await test('thousands of worlds and frames take no more memory than a few', { game: GAME, it: STOPS }, `${USED}
int main(void) { game_world_options o = { line, oops, 0, 0 }; it_world_options q = { 0 }; long early = 0; char big[5000]; memset(big, 'x', 4999); big[4999] = 0; int rounds = ROUNDS; // each world leaves something behind in every corner
  for (int i = 0; i < rounds; i++) { game_begin(&o); game_Player *p = NULL; for (int k = 0; k < 40; k++) { p = game_arrive(game_w, big, k, i); game_shoot(game_w, p, k); } for (int k = 0; k < 40; k++) { game_Player_list l = game_players(game_w); for (size_t j = 0; j < l.count; j++) if (game_Player_name(l.items[j])[0] != 'x') puts("wrong"); if (k % 8 == 0) game_leave(game_w, p = l.items[l.count - 1]); game_world_tidy(game_w); }
    if (!game_Player_gone(p)) puts("still here");
    if (i % 20 == 0) { q.error = oops; q.print = NULL; it_begin(&q); it_build(it_w, 9); } if (i == rounds / 10) early = used(); }
  game_world_end(game_w); it_world_end(it_w); printf("%d\\n", used() < early + 2000); printf("%d errors\\n", errors); return 0; }`.replace('ROUNDS', '400'), `${'ready\nerror: no more than 8, please (line 5 of main.rv)\n'.repeat(20)}1\n20 errors`, { ways: ['C'] });
if (!windows) await test('a text used after tidying up is found by the memory detectors', { game: GAME }, `int main(void) {
  game_world_options o = { line, oops, 0, 0 }; game_begin(&o); const char *s = game_Player_name(game_arrive(game_w, "Ada", 1, 2)); printf("%s\\n", s); fflush(stdout); game_world_tidy(game_w); printf("%s\\n", s); return 0; }`, 'Ada', { ways: ['memory'], end: 1, says: /heap-use-after-free/ });
await test('rows that come and go take the same few places', { game: GAME }, `${USED}
int main(void) { game_world_options o = { line, oops, 0, 0 }; game_begin(&o); game_Player *stays = game_arrive(game_w, "stays", 7, 0); long early = 0; for (int i = 0; i < 300000; i++) { game_leave(game_w, game_arrive(game_w, "goes", i, 0)); if (i == 1000) early = used(); }
  printf("%d %g %zu\\n", used() < early + 1000, game_Player_x(stays), game_players(game_w).count); game_world_end(game_w); return errors; }`, '1 7 1', { ways: ['C'] });
const EDGES = `pub fn next(n: int) -> int = n + 1
pub fn same(n: int) -> int = n
pub fn mix(a: byte, b: i32, c: f32, d: bool, e: float, f: int) -> float = float(a) + float(b) + c.float() + (if d { 1.0 } else { 0.0 }) + e + float(f)
pub fn zero() -> text = "a\\0b"
pub fn zeros() -> [text] = ["fine", "a\\0b"]
pub fn bytes(xs: [byte]) -> [byte] = [x for x in xs]
pub fn flags(xs: [bool]) -> [bool] = [not x for x in xs]
pub fn say(s: text) { print(s) }
pub fn typed() -> int = input().len
pub fn words() -> int = args().len
pub fn draws() -> float = rand()
pub fn nothing() {}
struct Tree { n: int, kids: [Tree] }
pub fn weigh(t: Tree) -> int = 1 + sum(weigh(k) for k in t.kids)
pub fn tower(n: int) -> Tree = if n == 0 { Tree(0, []) } else { Tree(n, [tower(n - 1), Tree(-1, [])]) }
pub fn maybe(n: int) -> int? = if n > 0 { n } else { none }
pub fn double(n: int?) -> int? { if let x = n { return x * 2 }; return none }
struct Tag { name: text, of: Word }
pub fn label(t: Tag?) -> text = if let x = t { x.name } else { "no tag" }
pub fn labels(ts: [Tag?]) -> int = count(t for t in ts where t != none)
struct Odd { short: byte, class: float, static: byte, errno: text }
enum Word { NULL, New(register: int, union: text) }
pub fn odd(o: Odd) -> Odd = Odd(o.static, o.class * 2.0, o.short, o.errno + "!")
pub fn word(w: Word) -> Word = match w {
  NULL => Word.New(5, "")
  New(i, u) => if i > 1 { Word.New(i - 1, u) } else { Word.NULL }
}
pub fn many(default: int, auto: int) -> int = default * 10 + auto
`;
await test('extreme numbers, bytes, trees and names that C has taken', { edge: EDGES }, `#include <math.h>
int main(void) { edge_world_options o = { line, oops, 0, 7 }; edge_begin(&o); printf("%lld %lld\\n", (long long)edge_next(edge_w, INT64_MAX - 1), (long long)edge_same(edge_w, INT64_MIN)); printf("%.17g\\n", edge_mix(edge_w, 255, INT32_MIN, 0.5f, true, 1e-3, -(1LL << 53)));
  printf("[%s]\\n", edge_zero(edge_w)); printf("%zu\\n", edge_zeros(edge_w).count); uint8_t b[] = { 0, 255, 7 }; edge_byte_list bl = { b, 3 }; bl = edge_bytes(edge_w, bl); printf("%d %d %d\\n", bl.items[0], bl.items[1], bl.items[2]); bool f[] = { true, false }; edge_bool_list fl = { f, 2 }; fl = edge_flags(edge_w, fl); printf("%d %d\\n", fl.items[0], fl.items[1]);
  edge_say(edge_w, "one\\ntwo"); edge_say(edge_w, ""); printf("%d %d\\n", (int)edge_typed(edge_w), (int)edge_words(edge_w)); double x = edge_draws(edge_w); edge_begin(&o); printf("%d\\n", x == edge_draws(edge_w)); o.seed = 8; edge_begin(&o); printf("%d\\n", x == edge_draws(edge_w)); edge_nothing(edge_w);
  edge_Tree t = edge_tower(edge_w, 4); printf("%d %d %d\\n", (int)edge_weigh(edge_w, t), (int)t.kids.items[0].n, (int)t.kids.items[0].kids.items[1].n); edge_maybe_int m = edge_maybe(edge_w, 3); m = edge_double(edge_w, m); printf("%d %d %d\\n", m.has, (int)m.value, edge_maybe(edge_w, -1).has);
  edge_Odd z = { 1, 2.5, 3, "end" }; z = edge_odd(edge_w, z); printf("%d %g %d %s\\n", z.short_, z.class_, z.static_, z.errno_); edge_Word w; memset(&w, 0, sizeof w); w.kind = edge_Word_New; w.New.register_ = 2; w.New.union_ = "u"; w = edge_word(edge_w, w); printf("%d %d %s\\n", w.kind == edge_Word_New, (int)w.New.register_, w.New.union_); w = edge_word(edge_w, w); printf("%d\\n", w.kind == edge_Word_NULL);
  edge_maybe_Tag g[2]; memset(g, 0, sizeof g); g[0].value.of.kind = (edge_Word_kind)9; g[1].has = true; g[1].value.name = "tag"; edge_maybe_Tag_list gs = { g, 2 }; printf("%s %s %d\\n", edge_label(edge_w, g[0]), edge_label(edge_w, g[1]), (int)edge_labels(edge_w, gs)); g[1].value.name = NULL; edge_labels(edge_w, gs); g[1].has = false; g[0].has = true; g[0].value.name = "x"; edge_labels(edge_w, gs);
  printf("%d\\n", (int)edge_many(edge_w, 4, 2)); edge_world_end(edge_w); printf("%d errors\\n", errors); return 0; }`, `9223372036854775807 -9223372036854775808
-9007201402224384
error: zero: the answer has a text with a zero byte in it, and for C the text would end there. Return the bytes as \`[byte]\` instead
[(null)]
error: zeros: the answer has a text with a zero byte in it, and for C the text would end there. Return the bytes as \`[byte]\` instead
0
0 255 7
0 1
| one
| two
| 
5 0
1
0
9 3 -1
1 6 0
3 5 1 end!
1 1 u
1
no tag tag 1
error: labels: \`ts\`[1].name needs a text, but got NULL
error: labels: \`ts\`[0].of.kind needs one of edge_Word_NULL, edge_Word_New, but got 9
42
4 errors`, { input: 'typed', compile: {} });
await test('a million values go in and out', { big: `struct Spot { x: float, y: float }
pub table P { n: int, next: P? }
pub fn turn(xs: [Spot]) -> [Spot] = [Spot(s.y, s.x) for s in xs]
pub fn sizes(xs: [text]) -> int = sum(x.len for x in xs)
pub fn make(n: int) { for i in 0..n { new P(i, first(P)) } }
pub fn rows() -> [P] = [p for p in P]
pub fn drop_odd() { for p in P where p.n % 2 == 1 { delete p }; commit }
pub fn long_text(n: int) -> text = "é".repeat(n)
` }, `#include <stdlib.h>
int main(void) { big_world_options o = { line, oops, 0, 0 }; big_begin(&o); size_t n = 1000000; big_Spot *xs = (big_Spot *)malloc(n * sizeof *xs); const char **ts = (const char **)malloc(n * sizeof *ts); for (size_t i = 0; i < n; i++) { xs[i].x = (double)i; xs[i].y = -(double)i; ts[i] = i % 2 ? "odd" : "even"; }
  big_Spot_list l = { xs, n }; l = big_turn(big_w, l); printf("%zu %g %g\\n", l.count, l.items[999999].x, l.items[999999].y); big_text_list t = { ts, n }; printf("%d\\n", (int)big_sizes(big_w, t)); free(xs); free(ts); big_world_tidy(big_w);
  big_make(big_w, 200000); big_P_list a = big_rows(big_w); long long s = 0; for (size_t i = 0; i < a.count; i++) s += big_P_n(a.items[i]); printf("%zu %lld\\n", a.count, s); big_drop_odd(big_w); int wrong = 0; for (size_t i = 0; i < a.count; i++) wrong += big_P_gone(a.items[i]) != (i % 2 == 1) || (i % 2 == 0 && big_P_n(a.items[i]) != (int64_t)i); printf("%d\\n", wrong);
  big_P_list c = big_rows(big_w); for (size_t i = 0; i < c.count; i++) wrong += c.items[i] != a.items[2 * i]; printf("%zu %d\\n", c.count, wrong); printf("%zu\\n", strlen(big_long_text(big_w, 3000000))); big_world_end(big_w); return errors; }`.replace('int main', 'int main'), `1000000 -999999 999999
3500000
200000 19999900000
0
100000 0
6000000`, { ways: ['C', 'C++'] }); // under the detectors every new row moves its table

// ---- the command itself: names, and what it says when something can't be done
if (!process.env.ONLY) {
  const dir = path.join(root, 'cli'), at = f => path.join(dir, f); fs.mkdirSync(dir); for (const [f, src] of Object.entries({ 'my-game.rv': GAME, 'b.rv': 'pub fn set(n: int) -> int = n', 'world.rv': 'pub fn world_start() {}', 'none.rv': 'fn f() {}', 'out.rv': 'pub fn up(mut n: int) { n += 1 }\npub fn dots() { draw_clear(0) }\npub fn then() -> int = 1', 'up.rv': 'pub fn up(mut n: int) { n += 1 }' })) fs.writeFileSync(at(f), src + '\n');
  const says = async (args, want, ...files) => { n++; const r = await sh('node', [path.join(here, '../bin/relva.js'), ...args.split(' ')], { cwd: dir }), missing = files.filter(f => !fs.existsSync(at(f))); if (want.test(r.out + r.err) && !missing.length && !/JavaScript/.test(r.out + r.err)) return; bad++; console.log(`FAIL relva ${args}\n  wanted ${want} ${missing}\n  got    ${r.out + r.err}`); };
  await says('build my-game.rv --lib', /^libmy_game\.a, \d+ KB, and my_game\.h\. C and C\+\+ can call arrive, leave, .*\nfor example: gcc main\.c libmy_game\.a -lm\n$/, 'libmy_game.a', 'my_game.h'); await says('build b.rv --lib', /can't be called `b`.*\n.*-o libgame\.a/); const so = windows ? 'dll' : 'so'; await says(`build b.rv --lib -o libgame.${so}`, new RegExp(`^libgame\\.${so}, .* game\\.h\\..* call set\n`), `libgame.${so}`, 'game.h');
  await says('build b.rv --lib -o game', /has to end in `\.a`/); await says('build b.rv --lib -o no/libgame.a', /there is no folder `no`/); await says('build world.rv --lib', /`world_start` and a name that every library has would both be called `world_world_start`/); await says('build none.rv --lib', /so C would have nothing to call/);
  await says('build out.rv --lib', /can call then\nleft out: `up`, because it changes `n` for its caller, and that ends at the border.*\nleft out: `dots`, because it draws, and C has no screen/, 'libout.a'); await says('build up.rv --lib', /C can call none of the functions marked `pub`\nleft out: `up`/); await says('run up.rv --lib', /`--lib` goes with `build`/);
}

// ---- the same calls from JavaScript and from C. `call` makes each one in JavaScript straight away and writes it down for C
const hex = x => { if (x !== x) return 'nan'; const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, x); return b.getBigUint64(0).toString(16); };
async function twin(src, script, more = {}) {
  const js = compile(src, { js: true }), own = compile(src, { lib: asLib('it'), runtime }); for (const r of [js, own]) if (!r.ok) throw new Error(r.errors.map(e => formatError(src, e)).join('\n'));
  const { start } = await import('data:text/javascript;base64,' + b64(emitJs({ js: js.prog.js, bytes: js.bytes, data: js.data, files: js.files.map(f => f.name), leftOut: js.ck.leftOut, trials: js.trials }, { name: 'it.rv', glue, crew, runtime: wasm, base64: b64 }).text));
  const { types, rows, doors } = own.prog.js, { type, names, field } = own.lib, want = [], c = [], held = [], worlds = []; let at = 0, values = 0; // `at`: which of the worlds gets the calls
  const str = v => `"${[...new TextEncoder().encode(v)].map(b => b > 34 && b < 127 && b !== 92 && b !== 63 || b === 32 ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0')).join('')}"`, plain = t => t[2].every(v => !v[1].length);
  // how both sides write a value down. Floats by their bits, and a row as its number among all rows that ever came out
  const show = (i, v) => { const t = types[i]; values++; switch (t[0]) { case 'float': case 'f32': return hex(v); case 'text': return str(v); case 'row': { let k = held.findIndex(h => h.row === v); if (k < 0) k = held.push({ row: v, t: t[1], w: at }) - 1; return '#' + k; } case 'opt': return v === null ? 'none' : show(t[1], v); case 'list': return `[${v.map(x => show(t[1], x)).join(' ')}]`;
    case 'struct': return `{${t[2].map(([n, u]) => show(u, v[n])).join(' ')}}`; case 'enum': return plain(t) ? v : `${v.kind}{${t[2].find(x => x[0] === v.kind)[1].map(([n, u]) => show(u, v[n])).join(' ')}}`; default: return String(v); } };
  const shows = types.map((t, i) => { const x = f => `show${f}`, T = type(i), head = `static void show${i}(${T} v)`; return [head + ';', head + ' { ' + ({ int: 'printf("%lld", (long long)v);', i32: 'printf("%d", v);', byte: 'printf("%d", v);', bool: 'printf(v ? "true" : "false");', float: 'bits(v);', f32: 'bits(v);', text: 'chars(v);' }[t[0]] ?? { row: () => `held(v, ${t[1]});`, list: () => `printf("["); for (size_t k = 0; k < v.count; k++) { if (k) printf(" "); ${x(t[1])}(v.items[k]); } printf("]");`,
    opt: () => `if (!${T.endsWith('*') ? 'v' : 'v.has'}) printf("none"); else ${x(t[1])}(${T.endsWith('*') ? 'v' : 'v.value'});`, struct: () => `printf("{"); ${t[2].map(([n, u]) => `${x(u)}(v.${field(n)});`).join(' printf(" "); ')} printf("}");`,
    enum: () => plain(t) ? t[2].map(([n], k) => `if (v == ${names.get(`${i}.${k}`)}) printf("${n}");`).join(' ') : `${t[2].map(([n, fs], k) => `if (v.kind == ${names.get(`${i}.${k}`)}) { printf("${n}{"); ${fs.map(([f, u]) => `${x(u)}(v.${n}.${field(f)});`).join(' printf(" "); ')} }`).join(' ')} printf("}");` }[t[0]]()) + ' }']; });
  const lit = (i, v) => { const t = types[i], T = type(i); values++; switch (t[0]) { case 'int': return `INT64_C(${v})`; case 'float': return v !== v ? 'NAN' : `num(0x${hex(v)}ull)`; case 'f32': return `(float)num(0x${hex(v)}ull)`; case 'text': return str(v); case 'row': return `(${T})h[${held.findIndex(h => h.row === v)}]`;
    case 'list': return v.length ? `(${T}){ (${type(t[1])}[]){ ${v.map(x => lit(t[1], x)).join(', ')} }, ${v.length} }` : `(${T}){ 0 }`; case 'opt': return v === null ? T.endsWith('*') ? 'NULL' : `(${T}){ 0 }` : T.endsWith('*') ? lit(t[1], v) : `(${T}){ true, ${lit(t[1], v)} }`; case 'struct': return `(${T}){ ${t[2].map(([n, u]) => lit(u, v[n])).join(', ')} }`;
    case 'enum': { const k = t[2].findIndex(x => x[0] === (plain(t) ? v : v.kind)); return plain(t) ? names.get(`${i}.${k}`) : `(${T}){ .kind = ${names.get(`${i}.${k}`)}${t[2][k][1].length ? `, .${v.kind} = { ${t[2][k][1].map(([n, u]) => lit(u, v[n])).join(', ')} }` : ''} }`; } default: return String(v); } };
  const alike = m => m.replace(/\.V\d+_\d+(?=\.)/g, '').replace(/ Ask it_\w+ first| Look at `.gone` first/g, '').replace(/\b(short|class|errno|union)_\b/g, '$1').replace(/, so it has no `(\w+)` any more/, ''); // C names the case of an enum too, and a few names get a `_`
  const attempt = (f, i, code, name) => { const at = c.length; c.push(''); let v; try { v = f(); } catch (e) { want.push('error ' + alike(e.message).replace(/^this (\w+) is gone/, `$1_${name}: this $1 is gone`)); c[at] = `(void)${code};`; return e; } if (i === null) c[at] = `${code};`; else { want.push('= ' + show(i, v)); c[at] = `{ ${type(i)} v = ${code}; if (!failed) { printf("= "); show${i}(v); puts(""); } failed = 0; }`; } return v; };
  const api = { types, doors, rows, held, begin: async (k = 0) => { at = k; worlds[k] = await start({ print: l => want.push(`${k}| ` + l) }); held.forEach(h => { if (h.w === k) h.over = true; }); c.push(`it_world_end(w[${k}]); w[${k}] = it_world_start(&o[${k}]);`); },
    use(k) { at = k; }, mine: () => held.filter(h => h.w === at && !h.over), others: () => held.filter(h => h.w !== at && !h.over && !h.row.gone),
    call(name, ...args) { const d = doors.find(d => d.name === name), given = args.map((a, k) => lit(d.params[k][1], a)); return attempt(() => worlds[at][name](...args), d.ret, `it_${name}(${[`w[${at}]`, ...given].join(', ')})`, name); },
    look(k, f) { const h = held[k], t = rows[h.t], [n, , u] = t.fields.find(x => x[0] === f); return attempt(() => h.row[f], u, `it_${t.name}_${n}((it_${t.name} *)h[${k}])`, n); },
    gone() { want.push('gone ' + held.map(h => +(h.over || h.row.gone)).join('')); c.push('gone();'); } };
  await script(api); const main = `#include <stdio.h>
#include <string.h>
#include <math.h>
#include "it.h"
static void *h[100000]; static unsigned char of[100000]; static int nh, failed; static void line(const char *s, void *user) { printf("%s| %s\\n", (char *)user, s); } static void oops(const char *s, void *user) { (void)user; printf("error %s\\n", s); failed = 1; }
static double num(unsigned long long u) { double x; memcpy(&x, &u, 8); return x; } static void bits(double x) { unsigned long long u; memcpy(&u, &x, 8); if (x != x) printf("nan"); else printf("%llx", u); }
static void chars(const char *s) { putchar('"'); for (; *s; s++) { unsigned char b = (unsigned char)*s; if ((b > 34 && b < 127 && b != 92 && b != 63) || b == 32) putchar(b); else printf("\\\\%03o", b); } putchar('"'); }
static void held(void *p, int t) { int k = nh - 1; while (k >= 0 && (h[k] != p || of[k] != t)) k--; if (k < 0) { h[k = nh++] = p; of[k] = (unsigned char)t; } printf("#%d", k); }
static void gone(void) { printf("gone "); for (int k = 0; k < nh; k++) switch (of[k]) { ${rows.map((t, j) => `case ${j}: putchar('0' + it_${t.name}_gone((it_${t.name} *)h[k])); break;`).join(' ')} } puts(""); }
${shows.map(x => x[0]).join('\n')}\n${shows.map(x => x[1]).join('\n')}
static it_world *w[3]; static const it_world_options o[3] = { { line, oops, "0", 0 }, { line, oops, "1", 0 }, { line, oops, "2", 0 } };
${Array.from({ length: Math.ceil(c.length / 200) }, (_, k) => `static void part${k}(void) {\n  ${c.slice(k * 200, k * 200 + 200).map(x => /failed = 0/.test(x) || /^it_world/.test(x) ? x : x + ' failed = 0;').join('\n  ')}\n}`).join('\n')}
int main(void) { ${Array.from({ length: Math.ceil(c.length / 200) }, (_, k) => `part${k}(); `).join('')}for (int k = 0; k < 3; k++) it_world_end(w[k]); return 0; }
`;
  for (const how of more.ways ?? ['C', 'memory']) {
    const dir = path.join(root, `twin${++twins}`), r = await make(dir, { it: src }, main, how, { quiet: true }), got = alike(r.out).trimEnd().split('\n'), k = want.findIndex((x, i) => x !== got[i]);
    if (r.code || k >= 0 || got.length !== want.length) { if (more.save) fs.cpSync(dir, more.save, { recursive: true }); throw new Error(`[${how}] exit ${r.code}\n${r.err.slice(0, 2500)}\nline ${k + 1} of ${want.length}\n  JavaScript ${want[k]?.slice(0, 1500)}\n  C          ${got[k]?.slice(0, 1500)}`); } fs.rmSync(dir, { recursive: true, maxRetries: 9 });
  }
  return { lines: want.length, values };
}
let twins = 0, answers = 0, values = 0; const same = async (name, f) => { if (process.env.ONLY && !name.includes(process.env.ONLY)) return; n++; try { const r = await f(); answers += r.lines; values += r.values; } catch (e) { bad++; console.log(`FAIL ${name}\n${e.stack.slice(0, 6000)}\n`); } };

await same('the drones give the same positions to the last bit', () => twin(read('../examples/drones/drones.rv').toString(), async w => {
  const { R } = dice(3, 40503); await w.begin(); const here = []; for (let k = 0; k < 120; k++) { if (R(4) === 0) here.push(w.call('arrive', R(1200), R(700) + 0.5)); if (R(9) === 0 && here.length) w.call('leave', here.splice(R(here.length), 1)[0]); w.call('tick', 1200, 700); if (k % 20 === 19) w.call('drones'); w.gone(); }
}));
await same('rows through thousands of deletions', () => twin(`pub table Player { name: text, x: int, pets: back Pet.of }
pub table Pet { of: Player, n: int, friend: Pet? }
pub fn join(name: text) -> Player { let p = new Player(name, 0); new Pet(p, 1, none); return p }
pub fn step(p: Player, by: int) { p.x += by }
pub fn leave(ps: [Player]) { for p in ps { delete p }; commit }
pub fn mark(p: Pet) { delete p }
pub fn settle() { commit }
pub fn adopt(p: Player, friend: Pet?) -> Pet = new Pet(p, p.x, friend)
pub fn players() -> [Player] = [p for p in Player]
pub fn tangle(p: Player) -> [Pet?] = [q.friend for q in p.pets]
pub fn pets() -> int = len(Pet)`, async w => {
  const { R, pick, chance } = dice(11, 2654435761); await w.begin(); const of = t => w.held.flatMap((h, k) => h.t === w.rows.findIndex(r => r.name === t) ? [h.row] : []), some = (t, gone) => { const a = of(t).filter(r => r.gone === gone); return a.length ? pick(a) : null; };
  for (let k = 0; k < 2500; k++) {
    const q = R(20), p = some('Player', chance(3)), pet = some('Pet', chance(20)); if (q < 5 || !p) w.call('join', `p${k}`); else if (q < 9) w.call('step', p, R(9)); else if (q < 11) w.call('leave', Array.from({ length: 1 + R(3) }, () => some('Player', chance(4)) ?? p)); else if (q < 14) w.call('adopt', p, pet); else if (q === 14 && pet) w.call('mark', pet); else if (q === 15) w.call('settle'); else if (q === 16) w.call('tangle', p); else if (q === 17) w.call('pets'); else { const k = R(w.held.length); w.look(k, pick(w.rows[w.held[k].t].fields)[0]); }
    if (k % 25 === 0) { w.call('players'); w.gone(); }
  }
}));

await test('a loop that tries things starts threads only if the program asked for them', { it: `pub table Team { load: int = 0, jobs: back Job.team }
pub table Job { team: Team, hours: int, best: int = 0, note: int = 0 }
pub fn fill(teams: int, jobs: int) { let ts = [new Team() for i in 0..teams]; for i in 0..jobs { new Job(ts[i * 7 % teams], i * 31 % 17 + 1) } }
pub fn ask() -> int {
  var all = 0
  par for j in Job {
    j.best = attempt { var low = 1000000; for t in Team { j.team = t; t.load += j.hours; let s = sum(q.hours for q in t.jobs) + t.load; if s < low { low = s } }; reject low }
    j.note = attempt { delete j.team; reject len("{j.hours} of {[q.hours for q in Job where doomed(q)]}") }
    all += j.best
  }
  return all
}
pub fn sum_up() -> int { var h = 7; for j in Job { h = (h * 31 + j.best + j.hours + j.note) % 1000003 }; return h }
pub fn breaks(at: int, never: int) -> int {
  var all = 0; var n = 0; for j in Job { j.best = n; n += 1 }
  par for j in Job { all += attempt { var s = 0; for t in Team { j.team = t; s += len(t.jobs) }; assert(j.best != at); while j.best == never { s += 1 }; reject s } }
  return all
}` }, `#ifdef _WIN32
#include <windows.h>
static volatile LONG started, ended; static int threads(void) { return started - ended; }
static void NTAPI told(PVOID h, DWORD why, PVOID x) { (void)h; (void)x; if (why == DLL_THREAD_ATTACH) InterlockedIncrement(&started); if (why == DLL_THREAD_DETACH) InterlockedIncrement(&ended); } // Windows calls this in every thread
__attribute__((section(".CRT$XLD"), used)) PIMAGE_TLS_CALLBACK tell = told;
#elif defined(__APPLE__)
#include <pthread/introspection.h>
static int started, ended; static int threads(void) { return __atomic_load_n(&started, __ATOMIC_SEQ_CST) - __atomic_load_n(&ended, __ATOMIC_SEQ_CST); }
static pthread_introspection_hook_t others; static void told(unsigned what, pthread_t t, void *at, size_t n) { if (others) others(what, t, at, n); if (what == PTHREAD_INTROSPECTION_THREAD_START) __atomic_fetch_add(&started, 1, __ATOMIC_SEQ_CST); if (what == PTHREAD_INTROSPECTION_THREAD_TERMINATE) __atomic_fetch_add(&ended, 1, __ATOMIC_SEQ_CST); }
__attribute__((constructor)) static void listen(void) { others = pthread_introspection_hook_install(told); }
#else
#include <dlfcn.h>
#include <pthread.h>
#include <dirent.h>
static int started; // every thread that anybody starts goes through here
#ifdef __cplusplus
extern "C" int pthread_create(pthread_t *t, const pthread_attr_t *a, void *(*f)(void *), void *x) noexcept
#else
int pthread_create(pthread_t *t, const pthread_attr_t *a, void *(*f)(void *), void *x)
#endif
{ started++; int (*real)(pthread_t *, const pthread_attr_t *, void *(*)(void *), void *); *(void **)&real = dlsym(RTLD_NEXT, "pthread_create"); return real(t, a, f, x); }
static int threads(void) { int n = 0; DIR *d = opendir("/proc/self/task"); if (!d) return 1; while (readdir(d)) n++; closedir(d); return n - 2; }
#endif
#ifdef _WIN32
#define SHORT_WAIT() Sleep(10)
#else
#include <time.h>
#define SHORT_WAIT() do { struct timespec t = { 0, 10000000 }; nanosleep(&t, 0); } while (0)
#endif
static int gone(int before) { for (int i = 0; i < 500 && threads() != before; i++) SHORT_WAIT(); return threads() == before; } // Linux may list a thread for a moment after it has ended
int main(void) {
  it_world_options o = { line, oops, 0, 0 }; it_world *w[4]; long long all[4], sum[4]; int before = threads(); for (int k = 0; k < 4; k++) { w[k] = it_world_start(&o); it_fill(w[k], 40, 3000); if (k) it_world_threads(w[k], k); }
  for (int k = 0; k < 4; k++) { int was = started; all[k] = it_ask(w[k]); sum[k] = it_sum_up(w[k]); if (k < 2 && started != was) puts("a thread nobody asked for"); if (k > 1 && started - was != k) printf("%d threads instead of %d\\n", (int)(started - was), k); }
  for (int k = 1; k < 4; k++) if (all[k] != all[0] || sum[k] != sum[0]) puts("another answer");
  it_world_threads(w[3], 0); { int was = started; it_ask(w[3]); if (started != was) puts("a thread that nobody wants any more"); } it_world_threads(w[3], 3); it_world_threads(NULL, 3);
  for (int k = 0; k < 4; k++) { it_breaks(w[k], 2000, k == 3 ? 2100 : -1); printf("%d\\n", it_world_running(w[k])); it_world_threads(w[k], 2); } // where three threads are at work, a later row never ends
  printf("%s\\n", gone(before) ? "none left" : "some are still there"); return started ? 0 : 1;
}`, Array(4).fill('error: this assert is false (line 16 of main.rv)\n0').join('\n') + '\nnone left');

// ---- random programs: made-up types, functions that hand values back, tables that store them, and rows that go away underneath
const bad0 = bad, from = +(process.argv[2] || 1), many = +(process.argv[3] ?? 24), hand = n;
async function random(seed) {
  const { R, pick, chance } = dice(seed, 1540483477), defs = []; let id = 0;
  const type = d => { const k = R(d > 2 ? 9 : 16); if (k < 8) return pick(['int', 'float', 'text', 'bool', 'byte', 'i32', 'f32', 'P']); if (k === 8) return 'P?'; if (k < 12) return `[${type(d + 1)}]`; if (k === 12) { let of = type(d + 1); while (of.endsWith('?')) of = of.slice(0, -1); return of + '?'; }
    const fields = n => Array.from({ length: n }, (_, i) => `${pick(['a', 'b', 'short', 'class', 'errno', 'union', 'x'])}${chance(25) && i === 0 ? '' : i}: ${type(d + 1)}`).join(', '), my = id++; if (k < 15) { defs.push(`struct S${my} { ${fields(1 + R(4))} }`); return `S${my}`; } defs.push(`enum E${my} { ${Array.from({ length: 1 + R(4) }, (_, i) => `V${my}_${i}` + (chance(60) ? `(${fields(1 + R(3))})` : '')).join(', ')} }`); return `E${my}`; };
  const ts = Array.from({ length: 4 }, () => type(0)), src = `${defs.join('\n')}
pub table P { n: int }
pub fn row(n: int) -> P = new P(n)
pub fn drop(ps: [P]) { for p in ps { delete p }; commit }
pub fn half(n: int) -> int { print("half of {n}"); assert(n % 2 == 0); return n / 2 }
pub fn trial(n: int, k: int) -> int { print("try {n}"); attempt { let p = new P(n); print("inside {len(P)}"); p.n += half(n); if n % 3 == 0 { reject }; print("a{[1, 2, 3][k]}b") } else { print("no") }; return len(P) }
pub fn ahead(n: int) -> text = attempt { for p in P { p.n = n }; let t = [text(p.n) for p in P].join(" "); reject "then {t}, now" }
pub fn dice() -> [float] = [rand() for i in 0..3]
pub fn long(k: int) -> text = "from {[1, 2, 3][k]} on"
pub fn mixed(${ts.map((t, i) => `p${i}: ${t}`).join(', ')}, n: byte) -> All = All(${ts.map((t, i) => `p${3 - i}`).join(', ')}, n)
struct All { ${[...ts].reverse().map((t, i) => `m${i}: ${t}`).join(', ')}, n: byte }
${ts.map((t, i) => `pub table T${i} { v: ${t}, n: int }
pub fn echo${i}(v: ${t}) -> ${t} = v
pub fn keep${i}(v: ${t}) -> T${i} = new T${i}(v, ${i})
pub fn kept${i}() -> [T${i}] = [x for x in T${i}]
pub fn again${i}(v: ${t}, n: int) -> [${t}] = [v for i in 0..n]`).join('\n')}
`;
  return twin(src, async w => {
    const value = i => { const t = w.types[i], u = t[1]; switch (t[0]) { case 'int': return pick([0, -1, R(1000), 2 ** 53 - 1, -(2 ** 53 - 1), 2 ** 32 + R(9), -(2 ** 31)]); case 'i32': return pick([0, 2 ** 31 - 1, -(2 ** 31), R(100)]); case 'byte': return R(256); case 'float': return pick([0.1, -0, 1e300, Infinity, NaN, R(100) / 7]); case 'f32': return pick([0.5, -2, Math.fround(0.1), Infinity]); case 'bool': return chance(50);
      case 'text': return pick(['', 'a', '\ufeffb', 'héé 🐸', 'x'.repeat(R(200)), '?\n"\\', '{b}']); case 'list': return Array.from({ length: pick([0, 1, 2, 5]) }, () => value(u)); case 'opt': return chance(30) ? null : value(u); case 'row': { const ps = w.mine().filter(h => h.t === t[1]), here = ps.filter(h => !h.row.gone), far = w.others().filter(h => h.t === t[1]); return (far.length && chance(2) ? pick(far) : here.length && !chance(2) ? pick(here) : pick(ps)).row; }
      case 'struct': return Object.fromEntries(t[2].map(([n, x]) => [n, value(x)])); case 'enum': { const [v, fs] = pick(t[2]); return t[2].every(x => !x[1].length) ? v : { kind: v, ...Object.fromEntries(fs.map(([n, x]) => [n, value(x)])) }; } } };
    const call = name => w.call(name, ...w.doors.find(d => d.name === name).params.map(p => value(p[1])));
    const fresh = async k => { await w.begin(k); for (let j = 0; j < 4; j++) w.call('row', j); };
    for (let k = 0; k < 3; k++) await fresh(k); // three worlds, and the calls jump between them
    for (let round = 0; round < 2; round++) {
      const p = w.doors.find(d => d.name === 'drop').params[0][1], own = w.types[w.types[p][1]][1];
      for (let k = 0; k < 40; k++) {
        if (chance(40)) w.use(R(3)); const i = R(4), q = R(12); if (q < 3) call('echo' + i); else if (q < 6) call('keep' + i); else if (q === 6) w.call('again' + i, value(w.doors.find(d => d.name === 'echo' + i).params[0][1]), R(4)); else if (q === 7) call('mixed'); else if (q === 8) w.call('row', k); else if (q === 9 && k > 9) w.call('drop', w.mine().filter(h => h.t === own && chance(20)).map(h => h.row)); else if (q === 10) w.call('kept' + i); else if (q === 11 && chance(60)) w.call('trial', 2 * R(20), R(3)); else w.call(...pick([['half', 2 * R(9)], ['ahead', R(9)], ['dice'], ['long', R(3)]]));
        for (let j = 0; j < w.held.length; j++) if (!w.held[j].over && chance(12)) w.look(j, pick(w.rows[w.held[j].t].fields)[0]); if (k % 8 === 0) w.gone();
      }
      const k = R(3); w.gone(); w.use(k); w.call(...pick([['half', 3], ['trial', 7, 1], ['trial', 8, 3], ['long', 5], ['dice']])); await fresh(k); w.gone(); // most of these stop one world in the middle of something. The other two go on
    }
  }, { save: process.env.SAVE });
}
const seeds = process.env.ONLY && !'random'.includes(process.env.ONLY) ? [] : Array.from({ length: many }, (_, k) => from + k), work = async () => { for (let s; (s = seeds.shift()) !== undefined;) { n++; try { const r = await random(s); answers += r.lines; values += r.values; } catch (e) { if (bad++ < 3) console.log(`FAIL seed ${s}\n${e.stack.slice(0, 5000)}\n`); } } };
await Promise.all([work(), work()]);
console.log(`${n - bad} of ${n} checks of the border to C pass, ${many} of them random programs. ${answers} answers with ${values} values are the same as in JavaScript${bad ? `; ${bad} problems` : ''}`); process.exit(bad ? 1 : 0);
