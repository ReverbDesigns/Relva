// `relva run` keeps the programs it made. The same program starts without gcc, and any change makes it anew.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { folder, kept } from '../src/kept.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
  windows = process.platform === 'win32',
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-k-')),
  at = f => path.join(dir, f),
  store = at('store');
if (spawnSync('gcc', ['--version']).error) {
  console.log('no gcc here, so there are no programs to keep');
  process.exit(0);
}
let n = 0,
  bad = 0;
function test(name, f) {
  n++;
  try {
    f();
  } catch (e) {
    bad++;
    console.log(`FAIL ${name}\n${e.stack}\n`);
  }
}
const env = more => ({ ...process.env, RELVA_CACHE: store, ...more }),
  relva = (args, more, home = root) =>
    spawnSync(process.execPath, [path.join(home, 'bin/relva.js'), ...args], { encoding: 'utf8', env: env(more), cwd: dir }),
  says = (args, more, home) => {
    const r = relva(args, more, home);
    assert.equal(r.stderr, '');
    return r.stdout.trim();
  },
  held = () => (fs.existsSync(store) ? fs.readdirSync(store).sort() : []),
  fresh = () => fs.rmSync(store, { recursive: true, force: true, maxRetries: 9 }),
  // how many programs `f` added to the store
  added = f => {
    const before = held();
    f();
    return held().filter(x => !before.includes(x)).length;
  };
fs.writeFileSync(at('one.rv'), 'print("one")\n');
fs.writeFileSync(at('two.rv'), 'print("two")\n');
fs.writeFileSync(at('words.rv'), 'for w in args() { print(w) }\nif len(args()) > 2 { fail("too many") }\n');

test('the same program starts without gcc', () => {
  fresh();
  assert.equal(says(['run', 'one.rv']), 'one');
  const [a] = held();
  says(['run', 'two.rv']);
  const b = held().find(x => x !== a);
  assert.equal(held().length, 2);
  // put the second program in the place of the first: if that one speaks now, nothing was made again
  fs.copyFileSync(path.join(store, b), path.join(store, a));
  assert.equal(says(['run', 'one.rv']), 'two');
  assert.equal(held().length, 2);
});
test('a program that is not in order is made again, not half of it run', () => {
  fresh();
  says(['run', 'one.rv']);
  const f = path.join(store, held()[0]);
  fs.rmSync(f);
  fs.mkdirSync(f);
  assert.equal(says(['run', 'one.rv']), 'one');
  if (!windows) {
    fresh();
    says(['run', 'one.rv']);
    fs.chmodSync(path.join(store, held()[0]), 0o600); // as on a disk where nothing may start
    if (process.getuid() !== undefined) assert.equal(says(['run', 'one.rv']), 'one');
  }
});
test('any change makes it anew', () => {
  fresh();
  assert.equal(added(() => says(['run', 'one.rv'])), 1);
  assert.equal(added(() => says(['run', 'one.rv'])), 0);
  fs.writeFileSync(at('one.rv'), 'print("eins")\n');
  assert.equal(added(() => assert.equal(says(['run', 'one.rv']), 'eins')), 1);
  fs.writeFileSync(at('one.rv'), 'print("one")\n');
  assert.equal(added(() => assert.equal(says(['run', 'one.rv']), 'one')), 0);
  assert.equal(added(() => says(['run', 'one.rv', '--paranoid'])), 1);
});
test('a file that the program uses counts too', () => {
  fs.writeFileSync(at('part.rv'), 'pub fn answer() -> int = 41\n');
  fs.writeFileSync(at('whole.rv'), 'use answer from "part.rv"\nprint(answer())\n');
  assert.equal(says(['run', 'whole.rv']), '41');
  fs.writeFileSync(at('part.rv'), 'pub fn answer() -> int = 42\n');
  assert.equal(says(['run', 'whole.rv']), '42');
});
test('another runtime or another gcc makes it anew', () => {
  const home = at('home');
  for (const d of ['bin', 'src', 'runtime', 'package.json']) fs.cpSync(path.join(root, d), path.join(home, d), { recursive: true });
  assert.equal(added(() => says(['run', 'one.rv'], {}, home)), 1);
  assert.equal(added(() => says(['run', 'one.rv'], {}, home)), 0);
  fs.appendFileSync(path.join(home, 'runtime/split.h'), '\n// changed\n');
  assert.equal(added(() => says(['run', 'one.rv'], {}, home)), 1);
  if (windows) return;
  const tools = at('tools'),
    real = spawnSync('sh', ['-c', 'command -v gcc'], { encoding: 'utf8' }).stdout.trim(),
    PATH = tools + path.delimiter + process.env.PATH;
  fs.mkdirSync(tools);
  fs.writeFileSync(at('version'), 'gcc 1');
  fs.writeFileSync(path.join(tools, 'gcc'), `#!/bin/sh\n[ "$1" = --version ] && exec cat "${at('version')}"\necho made >> "${at('calls')}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const calls = () => (fs.existsSync(at('calls')) ? fs.readFileSync(at('calls'), 'utf8').split('\n').length - 1 : 0);
  says(['run', 'one.rv'], { PATH }, home);
  assert.equal(calls(), 1);
  says(['run', 'one.rv'], { PATH }, home);
  assert.equal(calls(), 1);
  fs.utimesSync(path.join(tools, 'gcc'), new Date(1e12), new Date(1e12)); // another version of gcc in the same place
  says(['run', 'one.rv'], { PATH }, home);
  assert.equal(calls(), 2);
  fs.writeFileSync(at('version'), 'gcc 2'); // the script is the same, and starts another gcc
  says(['run', 'one.rv'], { PATH }, home);
  assert.equal(calls(), 3);
});
test('all of a program is kept, or nothing', () => {
  fresh();
  const made = at('made'),
    { writeSync, utimesSync } = fs;
  fs.writeFileSync(made, 'x'.repeat(100_000));
  const one = kept('a program', [], path.join(root, 'runtime'), env());
  let left = 1e9;
  fs.writeSync = (f, b, from = 0, n = b.length - from, ...more) => {
    if (!left) throw Object.assign(Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    left--;
    return writeSync(f, b, from, Math.min(n, 4096), ...more); // a system may write less than it was given
  };
  try {
    left = 3; // now the disk is full
    one.keep(made);
    assert.deepEqual(held(), []);
    left = 1e9;
    one.keep(made);
    assert.equal(fs.statSync(one.find()).size, 100_000);
    fs.utimesSync = () => {
      throw Object.assign(Error('EROFS: read-only file system'), { code: 'EROFS' });
    };
    assert.ok(one.find()); // it can't note that this one was used, but it can start it
  } finally {
    Object.assign(fs, { writeSync, utimesSync });
  }
});
if (!windows)
  test('a program that somebody else could have put there is not started', () => {
    const spoil = f => {
      fresh();
      says(['run', 'one.rv']);
      const [a] = held();
      says(['run', 'two.rv']);
      const b = held().find(x => x !== a);
      fs.copyFileSync(path.join(store, b), path.join(store, a));
      assert.equal(says(['run', 'one.rv']), 'two'); // this one is ours, so it does start
      f(path.join(store, a), path.join(store, b));
      assert.equal(says(['run', 'one.rv']), 'one');
    };
    spoil(() => fs.chmodSync(store, 0o777));
    spoil(() => fs.chmodSync(store, 0o770));
    spoil(a => fs.chmodSync(a, 0o722));
    spoil((a, b) => {
      fs.rmSync(a);
      fs.symlinkSync(b, a);
    });
    if (process.getuid() === 0) {
      spoil(() => fs.chownSync(store, 65534, 65534));
      spoil(a => fs.chownSync(a, 65534, 65534));
    }
  });
test('words, exit codes and files are the same as at first', () => {
  fresh();
  const first = relva(['run', 'words.rv', '--', 'a', 'b', 'c']),
    again = relva(['run', 'words.rv', '--', 'a', 'b', 'c']);
  assert.deepEqual([again.status, again.stdout, again.stderr], [first.status, first.stdout, first.stderr]);
  assert.ok(first.status > 0 && /too many/.test(first.stderr));
  fresh();
  const out = windows ? 'x.exe' : 'x';
  says(['build', 'two.rv', '-o', out]);
  const a = [fs.readFileSync(at(out)), fs.statSync(at(out)).mode];
  says(['build', 'two.rv', '-o', out]);
  assert.deepEqual([fs.readFileSync(at(out)), fs.statSync(at(out)).mode], a);
  assert.equal(spawnSync(at(out), { encoding: 'utf8' }).stdout.trim(), 'two');
});
test('where nothing can be kept, everything works as before', () => {
  fresh();
  assert.equal(added(() => assert.equal(says(['run', 'one.rv'], { RELVA_CACHE: '' }), 'one')), 0);
  fs.writeFileSync(at('file'), 'not a folder');
  for (let i = 0; i < 2; i++) assert.equal(says(['run', 'one.rv'], { RELVA_CACHE: at('file') }), 'one');
  assert.equal(fs.readFileSync(at('file'), 'utf8'), 'not a folder');
});
test('only the 50 that were used last stay, and nobody else’s files are touched', () => {
  fresh();
  fs.mkdirSync(store);
  const old = i => i.toString(16).padStart(40, '0');
  for (let i = 0; i < 60; i++) {
    fs.writeFileSync(path.join(store, old(i)), 'x');
    fs.utimesSync(path.join(store, old(i)), new Date(1e12 + i * 1e6), new Date(1e12 + i * 1e6));
  }
  fs.writeFileSync(path.join(store, 'notes.txt'), 'mine');
  says(['run', 'one.rv']);
  const now = held();
  assert.equal(now.length, 51);
  assert.ok(now.includes('notes.txt') && now.includes(old(59)) && now.includes(old(11)) && !now.includes(old(10)));
});
test('the folder belongs to this user', () => {
  const home = path.resolve('/home/ann');
  if (windows) {
    assert.equal(folder({ LOCALAPPDATA: 'C:\\Users\\Ann\\AppData\\Local' }), 'C:\\Users\\Ann\\AppData\\Local\\relva');
    assert.equal(folder({}), null);
  } else if (process.platform === 'darwin') assert.equal(folder({}, home), '/home/ann/Library/Caches/relva');
  else {
    assert.equal(folder({}, home), '/home/ann/.cache/relva');
    assert.equal(folder({ XDG_CACHE_HOME: '/fast' }, home), '/fast/relva');
    assert.equal(folder({ XDG_CACHE_HOME: 'here' }, home), '/home/ann/.cache/relva'); // it has to be a whole path
    fresh();
    says(['run', 'one.rv']);
    assert.equal(fs.statSync(store).mode & 0o777, 0o700);
  }
  assert.equal(folder({ RELVA_CACHE: '' }, home), null);
});
// eight at once, for the same program, into an empty store
fresh();
n++;
const all = await Promise.all(
  Array.from(
    { length: 8 },
    () =>
      new Promise(done => {
        const p = spawn(process.execPath, [path.join(root, 'bin/relva.js'), 'run', 'two.rv'], { env: env(), cwd: dir });
        let o = '';
        for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8');
        p.stdout.on('data', x => (o += x));
        p.stderr.on('data', x => (o += x));
        p.on('close', code => done(`${code} ${o.trim()}`));
      }),
  ),
);
if (all.some(x => x !== '0 two') || held().length !== 1) {
  bad++;
  console.log('FAIL eight at once', all, held());
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 });
console.log(`${n - bad} of ${n} checks of kept programs pass`);
process.exit(bad ? 1 : 0);
