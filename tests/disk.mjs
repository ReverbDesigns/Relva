// The `vg` command, native and as WebAssembly: real files, what must survive, and what must fail politely.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const vg = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin/vg.js'), windows = process.platform === 'win32', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgd-')), at = f => path.join(dir, f); let n = 0, bad = 0;
const is = (what, got, want) => { n++; if (got !== want) { bad++; console.log(`FAIL ${what}\n  wanted ${JSON.stringify(want)}\n  got    ${JSON.stringify(got)}`); } };
fs.writeFileSync(at('put.vg'), 'let a = args()\nprint(if a[0] == "add" { append_file(a[1], a[2]) } else { write_file(a[1], a[2]) })\n');
fs.writeFileSync(at('get.vg'), 'let t = read_file(args()[0])\nprint(t?.len, t == read_file(args()[0]), write_file("copy", t ?? ""))\n');
fs.mkdirSync(at('lib')); fs.writeFileSync(at('lib/main.vg'), 'use f from "../up.vg"\nprint(f())\n'); fs.writeFileSync(at('up.vg'), 'use g from "lib/side.vg"\npub fn f() -> int = g()\n'); fs.writeFileSync(at('lib/side.vg'), 'use f from "../up.vg"\npub fn g() -> int = [1, 2][5]\n');
fs.writeFileSync(at('say.vg'), 'print(args())\nprint(input().len)\n');
fs.writeFileSync(at('deep.vg'), 'fn depth(n: int) -> int { if n == 0 { return 0 }; let a = [depth(n - 1)]; return a[0] + 1 }\nprint(depth(args()[0].to_int()!))\n');
for (const how of [[], ['--wasm']]) {
  const run = (f, ...a) => { const r = spawnSync('node', [vg, 'run', f, ...how, '--', ...a], { cwd: dir, encoding: 'utf8' }); return (r.stdout + r.stderr).trim(); }, name = s => `${s} (${how[0] || 'native'})`;
  for (const f of fs.readdirSync(dir)) if (!/\.vg$|^lib$/.test(f)) fs.rmSync(at(f), { recursive: true });
  fs.writeFileSync(at('a'), 'old'); fs.chmodSync(at('a'), 0o640); is(name('write'), run('put.vg', 'set', 'a', 'new'), 'true'); is(name('written'), fs.readFileSync(at('a'), 'utf8'), 'new'); if (!windows) is(name('keeps permissions'), fs.statSync(at('a')).mode & 0o777, 0o640);
  is(name('add'), run('put.vg', 'add', 'a', 'er'), 'true'); is(name('added'), fs.readFileSync(at('a'), 'utf8'), 'newer');
  let may = true; try { fs.symlinkSync('a', at('link')); } catch (e) { may = !windows; if (may) throw e; run('put.vg', 'set', 'a', 'through'); } // Windows may ask for a right to make links
  if (may) run('put.vg', 'set', 'link', 'through'); if (may) is(name('a symbolic link stays one'), fs.lstatSync(at('link')).isSymbolicLink() + fs.readFileSync(at('a'), 'utf8'), 'truethrough');
  fs.linkSync(at('a'), at('hard')); run('put.vg', 'set', 'hard', 'both'); is(name('hard links stay together'), fs.readFileSync(at('a'), 'utf8'), 'both');
  fs.mkdirSync(at('folder')); is(name('a folder is not a file'), run('put.vg', 'set', 'folder', 'x'), 'false'); is(name('nor can it be read'), run('get.vg', 'folder'), 'none true true'); is(name('no such folder'), run('put.vg', 'set', 'no/such', 'x'), 'false');
  if (fs.existsSync('/dev/full')) { is(name('a full disk'), run('put.vg', 'set', '/dev/full', 'x'), 'false'); is(name('a full disk, adding'), run('put.vg', 'add', '/dev/full', 'x'), 'false'); }
  const all = Buffer.from(Array.from({ length: 70000 }, (_, i) => i * 7 & 255)); fs.writeFileSync(at('bytes'), all); is(name('any bytes'), run('get.vg', 'bytes'), '70000 true true'); is(name('come back exactly'), fs.readFileSync(at('copy')).equals(all), true);
  fs.writeFileSync(at('empty'), ''); is(name('an empty file is still a file'), run('get.vg', 'empty'), '0 true true');
  for (const f of ['Größe Мир 東京 🙂.txt', path.join(...Array(12).fill('a folder with a long name'), 'x')]) { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); is(name(`a file called ${f.slice(0, 40)}`), run('put.vg', 'set', f, 'here') + run('put.vg', 'set', f, 'there') + run('put.vg', 'add', f, '!') + fs.readFileSync(at(f), 'utf8') + run('get.vg', f), 'truetruetruethere!6 true true'); }
  const odd = ['Мир', '東京 🙂', 'a*', '*.vg', '"', 'a\\', 'a\\"b', ''], x = spawnSync('node', [vg, 'run', 'say.vg', ...how, '--', ...odd], { cwd: dir, encoding: 'utf8', input: 'a\r\nb\n\x1a\n' }); is(name('words and input arrive as they are, and lines end with \\n'), x.stdout + x.stderr, `[${odd.map(o => `"${o}"`).join(', ')}]\n7\n`);
  if (windows) { fs.writeFileSync(at('fixed'), 'old'); fs.chmodSync(at('fixed'), 0o444); is(name('a file that may only be read'), run('put.vg', 'set', 'fixed', 'x') + fs.readFileSync(at('fixed'), 'utf8'), 'falseold'); fs.chmodSync(at('fixed'), 0o666); }
  is(name('nothing left behind'), fs.readdirSync(dir).filter(f => f.endsWith('.tmp')).join(), '');
  is(name('200,000 calls inside each other'), run('deep.vg', '200000'), '200000'); is(name('without end'), run('deep.vg', '-1'), 'stopped: too much recursion: a function kept calling itself');
  is(name('a stop in another file'), run('lib/main.vg'), 'stopped at line 2 of lib/side.vg: index 5 is outside a list of length 2');
}
const far = at('東京 Ж'), o = { cwd: far, encoding: 'utf8', env: { ...process.env, TMPDIR: far, TEMP: far, TMP: far } }, there = (...a) => { const r = spawnSync('node', [vg, ...a], o); return r.stdout + r.stderr; }; // gcc for Windows can't write into every folder
fs.mkdirSync(far); fs.writeFileSync(path.join(far, 'ö.vg'), 'print("here")\n'); is('run in a folder with a name in other letters', there('run', 'ö.vg'), 'here\n'); is('build there', there('build', 'ö.vg') + spawnSync(path.join(far, 'ö'), o).stdout, 'here\n'); is('nothing else left there', fs.readdirSync(far).sort().join(), windows ? 'ö.exe,ö.vg' : 'ö,ö.vg');
fs.rmSync(dir, { recursive: true, maxRetries: 9 }); console.log(`${n - bad} of ${n} disk checks pass`); process.exit(bad ? 1 : 0);
