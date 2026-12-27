// The `relva` command, native and as WebAssembly: real files, what must survive, and what must fail politely.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const relva = path.join(path.dirname(fileURLToPath(import.meta.url)), '../bin/relva.js'), windows = process.platform === 'win32', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-d-')), at = f => path.join(dir, f); let n = 0, bad = 0;
const is = (what, got, want) => { n++; if (got !== want) { bad++; console.log(`FAIL ${what}\n  wanted ${JSON.stringify(want)}\n  got    ${JSON.stringify(got)}`); } };
fs.writeFileSync(at('put.rv'), 'let a = args()\nprint(if a[0] == "add" { append_file(a[1], a[2]) } else { write_file(a[1], a[2]) })\n');
fs.writeFileSync(at('get.rv'), 'let t = read_file(args()[0])\nprint(t?.len, t == read_file(args()[0]), write_file("copy", t ?? ""))\n');
fs.mkdirSync(at('lib')); fs.writeFileSync(at('lib/main.rv'), 'use f from "../up.rv"\nprint(f())\n'); fs.writeFileSync(at('up.rv'), 'use g from "lib/side.rv"\npub fn f() -> int = g()\n'); fs.writeFileSync(at('lib/side.rv'), 'use f from "../up.rv"\npub fn g() -> int = [1, 2][5]\n');
fs.writeFileSync(at('say.rv'), 'print(args())\nprint(input().len)\n');
fs.writeFileSync(at('deep.rv'), 'fn depth(n: int) -> int { if n == 0 { return 0 }; let a = [depth(n - 1)]; return a[0] + 1 }\nprint(depth(args()[0].to_int()!))\n');
{ fs.writeFileSync(at('game.txt'), 'print(1)\n'); const r = spawnSync('node', [relva, 'build', 'game.txt'], { cwd: dir, encoding: 'utf8' }); is('making a program leaves its source alone', fs.readFileSync(at('game.txt'), 'utf8'), 'print(1)\n'); is('and says what to do', r.stderr.trim().split('\n').pop().trim(), '= try: rename it to `game.rv`'); }
for (const how of [[], ['--wasm']]) {
  const run = (f, ...a) => { const r = spawnSync('node', [relva, 'run', f, ...how, '--', ...a], { cwd: dir, encoding: 'utf8' }); return (r.stdout + r.stderr).trim(); }, name = s => `${s} (${how[0] || 'native'})`;
  for (const f of fs.readdirSync(dir)) if (!/\.rv$|^lib$/.test(f)) fs.rmSync(at(f), { recursive: true, maxRetries: 9 });
  fs.writeFileSync(at('a'), 'old'); fs.chmodSync(at('a'), 0o640); is(name('write'), run('put.rv', 'set', 'a', 'new'), 'true'); is(name('written'), fs.readFileSync(at('a'), 'utf8'), 'new'); if (!windows) is(name('keeps permissions'), fs.statSync(at('a')).mode & 0o777, 0o640);
  is(name('add'), run('put.rv', 'add', 'a', 'er'), 'true'); is(name('added'), fs.readFileSync(at('a'), 'utf8'), 'newer');
  let may = true; try { fs.symlinkSync('a', at('link')); } catch (e) { may = !windows; if (may) throw e; run('put.rv', 'set', 'a', 'through'); } // Windows may ask for a right to make links
  if (may) run('put.rv', 'set', 'link', 'through'); if (may) is(name('a symbolic link stays one'), fs.lstatSync(at('link')).isSymbolicLink() + fs.readFileSync(at('a'), 'utf8'), 'truethrough');
  fs.linkSync(at('a'), at('hard')); run('put.rv', 'set', 'hard', 'both'); is(name('hard links stay together'), fs.readFileSync(at('a'), 'utf8'), 'both');
  fs.mkdirSync(at('folder')); is(name('a folder is not a file'), run('put.rv', 'set', 'folder', 'x'), 'false'); is(name('nor can it be read'), run('get.rv', 'folder'), 'none true true'); is(name('no such folder'), run('put.rv', 'set', 'no/such', 'x'), 'false');
  if (fs.existsSync('/dev/full')) { is(name('a full disk'), run('put.rv', 'set', '/dev/full', 'x'), 'false'); is(name('a full disk, adding'), run('put.rv', 'add', '/dev/full', 'x'), 'false'); }
  const all = Buffer.from(Array.from({ length: 70000 }, (_, i) => i * 7 & 255)); fs.writeFileSync(at('bytes'), all); is(name('any bytes'), run('get.rv', 'bytes'), '70000 true true'); is(name('come back exactly'), fs.readFileSync(at('copy')).equals(all), true);
  fs.writeFileSync(at('empty'), ''); is(name('an empty file is still a file'), run('get.rv', 'empty'), '0 true true');
  for (const f of ['Größe Мир 東京 🙂.txt', path.join(...Array(12).fill('a folder with a long name'), 'x')]) { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); is(name(`a file called ${f.slice(0, 40)}`), run('put.rv', 'set', f, 'here') + run('put.rv', 'set', f, 'there') + run('put.rv', 'add', f, '!') + fs.readFileSync(at(f), 'utf8') + run('get.rv', f), 'truetruetruethere!6 true true'); }
  const odd = ['Мир', '東京 🙂', 'a*', '*.rv', '"', 'a\\', 'a\\"b', ''], x = spawnSync('node', [relva, 'run', 'say.rv', ...how, '--', ...odd], { cwd: dir, encoding: 'utf8', input: 'a\r\nb\n\x1a\n' }); is(name('words and input arrive as they are, and lines end with \\n'), x.stdout + x.stderr, `[${odd.map(o => `"${o}"`).join(', ')}]\n7\n`);
  if (windows) { fs.writeFileSync(at('fixed'), 'old'); fs.chmodSync(at('fixed'), 0o444); is(name('a file that may only be read'), run('put.rv', 'set', 'fixed', 'x') + fs.readFileSync(at('fixed'), 'utf8'), 'falseold'); fs.chmodSync(at('fixed'), 0o666); }
  is(name('nothing left behind'), fs.readdirSync(dir).filter(f => f.endsWith('.tmp')).join(), '');
  is(name('200,000 calls inside each other'), run('deep.rv', '200000'), '200000'); is(name('without end'), run('deep.rv', '-1'), 'stopped: too much recursion: a function kept calling itself');
  is(name('a stop in another file'), run('lib/main.rv'), 'stopped at line 2 of lib/side.rv: index 5 is outside a list of length 2');
}
{ const check = n => { fs.writeFileSync(at('many.rv'), 'let a = b c\n'.repeat(n)); const r = spawnSync('node', [relva, 'check', 'many.rv'], { cwd: dir, encoding: 'utf8' }); return `${r.status} ${r.stderr.match(/^error: /gm).length} ${r.stderr.trim().split('\n').at(-1).trim()}`; }; // 20 mistakes at most
  is('fifty mistakes', check(50), '1 20 and 30 more mistakes'); is('twenty-one mistakes', check(21), '1 21 |           ^'); fs.rmSync(at('many.rv')); }
{ const cli = (...a) => { const r = spawnSync('node', [relva, ...a], { cwd: dir, encoding: 'utf8' }); return [r.status, r.stdout + r.stderr]; }, { version } = JSON.parse(fs.readFileSync(path.join(path.dirname(relva), '../package.json'), 'utf8')); // asking for help is no mistake
  for (const w of ['--help', '-h', 'help']) { const [code, said] = cli(w); is(`relva ${w}`, code + ' ' + /^Relva [\d.]+\n\n  relva run file\.rv /.test(said), '0 true'); }
  const [, a, b] = version.split('.'); is('relva --version', cli('--version').join(), `0,Relva 0.${a}${b}\n`); is('an option that nobody knows', cli('--halp').join(), "2,I don't know the option --halp\n"); is('a word alone', cli('run')[0], 2);
  // Node takes the nearest package.json at its word about files that end in .js
  fs.mkdirSync(at('web/deep'), { recursive: true }); fs.writeFileSync(at('web/two.rv'), 'pub fn two() -> int = 2\n');
  for (const [type, warns] of [['"commonjs"', true], ['"module"', false], [null, false]]) { fs.writeFileSync(at('web/package.json'), type ? `{ "type": ${type} }` : '{}'); is(`a module where package.json says ${type}`, /Node won't load it as it is/.test(cli('build', 'web/two.rv', '--js', '-o', 'web/deep/two.js')[1]), warns); }
  fs.writeFileSync(at('web/package.json'), '{ "type": "commonjs" }'); is('and as .mjs', /Node won't/.test(cli('build', 'web/two.rv', '--js', '-o', 'web/deep/two.mjs')[1]), false);
  const load = f => spawnSync('node', ['-e', `import('./web/deep/${f}').then(m => m.start()).then(w => console.log(w.two()), () => console.log('no'))`], { cwd: dir, encoding: 'utf8' }).stdout.trim(); is('Node loads the .mjs', load('two.mjs'), '2'); is("and not the .js, so the warning is true", load('two.js'), 'no'); }
const far = at('東京 Ж'), o = { cwd: far, encoding: 'utf8', env: { ...process.env, TMPDIR: far, TEMP: far, TMP: far } }, there = (...a) => { const r = spawnSync('node', [relva, ...a], o); return r.stdout + r.stderr; }; // gcc for Windows can't write into every folder
fs.mkdirSync(far); fs.writeFileSync(path.join(far, 'ö.rv'), 'print("here")\n'); is('run in a folder with a name in other letters', there('run', 'ö.rv'), 'here\n'); is('build there', there('build', 'ö.rv') + spawnSync(path.join(far, 'ö'), o).stdout, 'here\n'); is('nothing else left there', fs.readdirSync(far).sort().join(), windows ? 'ö.exe,ö.rv' : 'ö,ö.rv');
fs.rmSync(dir, { recursive: true, maxRetries: 9 }); console.log(`${n - bad} of ${n} disk checks pass`); process.exit(bad ? 1 : 0);
