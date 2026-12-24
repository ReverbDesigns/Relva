// On Windows, most programs are made with Visual C++ and not with gcc. This builds a library with gcc, and calls it from a C and a C++ program made with Visual C++.   node tests/visualc.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const finder = path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft Visual Studio/Installer/vswhere.exe'); if (process.platform !== 'win32' || !fs.existsSync(finder)) { console.log('skipped: Visual C++ was not found'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-vc-')), at = f => path.join(dir, f), sh = (c, a, o = {}) => { const r = spawnSync(c, a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, ...o }); return ((r.error?.message ?? '') + r.stdout + r.stderr).replaceAll('\r\n', '\n'); };
fs.writeFileSync(at('game.rv'), `pub table Player { name: text, x: float, friend: Player? }
pub struct Spot { x: float, y: float }
pub enum Shape { Dot, Circle(r: float), Named(name: text, at: Spot) }
pub fn join(name: text, x: float) -> Player = new Player(name, x, none)
pub fn leave(p: Player) { delete p; commit }
pub fn meet(p: Player, q: Player?) { p.friend = q }
pub fn spots() -> [Spot] = [Spot(p.x, 2.0) for p in Player]
pub fn grow(s: Shape) -> Shape = match s { Dot => Circle(1.0), Circle(r) => Named("big", Spot(r, r)), Named(n, _) => Dot }
fn deeper(n: int) -> int { if n == 0 { return 0 }; let a = [deeper(n - 1)]; return a[0] + 1 }
pub fn deep() -> int = deeper(-1)
pub fn half(n: int) -> int { print("half of", n); assert(n % 2 == 0); return n / 2 }
print("ready")
`);
const main = `#include "game.h"
#include <stdio.h>
#include <string.h>
static void line(const char *s, void *u) { printf("%s| %s\\n", (const char *)u, s); } static void wrong(const char *s, void *u) { printf("%s! %s\\n", (const char *)u, s); }
int main(void) {
  static char a[] = "a", b[] = "b"; game_world_options o; memset(&o, 0, sizeof o); o.print = line; o.error = wrong; o.user = a; game_world *w = game_world_start(&o); o.user = b; game_world *v = game_world_start(&o);
  game_Player *ada = game_join(w, "Ada", 1.5), *bob = game_join(w, "Bob", 3.0); game_meet(w, ada, bob); game_Spot_list l = game_spots(w); printf("%s %g %d %g %g\\n", game_Player_name(ada), game_Player_x(ada), (int)l.count, l.items[1].x, l.items[1].y);
  printf("%s\\n", game_Player_name(game_Player_friend(ada))); game_leave(w, bob); printf("%d %d\\n", game_Player_friend(ada) == NULL, game_Player_gone(bob)); game_meet(v, ada, NULL);
  game_Shape s; memset(&s, 0, sizeof s); s.kind = game_Shape_Dot; s = game_grow(w, s); printf("%d %g\\n", (int)s.kind, s.Circle.r); s = game_grow(w, s); printf("%d %s %g\\n", (int)s.kind, s.Named.name, s.Named.at.y);
  printf("%lld\\n", (long long)game_half(w, 8)); game_deep(v); printf("%d %d\\n", game_world_running(w), game_world_running(v)); game_half(w, 3); game_half(w, 4); game_world_end(v); game_world_end(w); return 0; }
`, want = `a| ready
b| ready
Ada 1.5 2 3 2
Bob
1 1
b! meet: \`p\` needs a Player, but got a Player of another world
1 1
2 big 1
a| half of 8
4
b! too much recursion: a function kept calling itself
1 0
a| half of 3
a! this assert is false (line 11 of game.rv)
a! half: this world stopped earlier, so it takes no more calls: this assert is false (line 11 of game.rv)
`;
let bad = 0; const built = sh('node', [path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin/relva.js'), 'build', 'game.rv', '--lib', '-o', 'game.dll']), vars = path.join(sh(finder, ['-latest', '-property', 'installationPath']).trim(), 'VC/Auxiliary/Build/vcvars64.bat');
for (const [f, more] of [['main.c', ''], ['main.cpp', '/EHsc']]) {
  fs.writeFileSync(at(f), main); fs.writeFileSync(at('make.bat'), `@call "${path.win32.normalize(vars)}" >nul\r\n@cl /nologo /W3 /WX ${more} ${f} game.lib\r\n`); fs.rmSync(at('main.exe'), { force: true }); const said = sh('cmd', ['/c', 'make.bat']), got = fs.existsSync(at('main.exe')) ? sh(at('main.exe'), []) : 'NOT BUILT\n' + built + said;
  if (got !== want) { bad++; console.log(`FAIL ${f}\n--- wanted\n${want}--- got\n${got}`); }
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 }); console.log(bad ? `${bad} of 2 programs made with Visual C++ do something else` : 'A C and a C++ program made with Visual C++ call the library, with the same answers and errors'); process.exit(bad ? 1 : 0);
