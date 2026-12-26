// Programs that were made before. `relva run` asks here first, because gcc takes much longer than most programs run.
// Only the command line uses this file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const MOST = 50, // so many programs stay, the ones used last. Each has about 100 KB
  windows = process.platform === 'win32';

// A folder that only this user writes to: whoever can put a program there decides what runs. So it's never the folder for
// temporary files. RELVA_CACHE names another one, and if it's empty, nothing is kept.
export function folder(env = process.env, home = os.homedir()) {
  if (env.RELVA_CACHE !== undefined) return env.RELVA_CACHE ? path.resolve(env.RELVA_CACHE) : null;
  if (windows) return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'relva') : null;
  if (!home || !path.isAbsolute(home)) return null;
  if (process.platform === 'darwin') return path.join(home, 'Library/Caches/relva');
  return path.join(path.isAbsolute(env.XDG_CACHE_HOME ?? '') ? env.XDG_CACHE_HOME : path.join(home, '.cache'), 'relva');
}

// Could anybody else have put this here, or change it? Then it isn't used. Windows has no such numbers, and the folder
// there is in a place that belongs to the user
function own(s) {
  return windows || (s.uid === process.getuid() && !(s.mode & 0o022));
}

// The file that `gcc` means here, and when it was made: a newer gcc makes everything anew. On a Mac, and where somebody
// wrote a script of that name, this file only starts the real one. Then it has to say itself which version that is
function gcc(env) {
  for (const d of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    const f = path.join(d || '.', windows ? 'gcc.exe' : 'gcc'),
      s = fs.statSync(f, { throwIfNoEntry: false });
    if (s?.isFile())
      return [fs.realpathSync(f), s.size, s.mtimeMs, process.platform === 'darwin' || script(f) ? version(f, env) : ''];
  }
  return null;
}

function script(f) {
  const at = fs.openSync(f, 'r'),
    two = Buffer.alloc(2);
  try {
    fs.readSync(at, two, 0, 2, 0);
  } finally {
    fs.closeSync(at);
  }
  return two.toString('latin1') === '#!';
}
function version(f, env) {
  const x = spawnSync(f, ['--version'], { encoding: 'utf8', env });
  if (x.status !== 0) throw Error('this gcc has no version');
  return x.stdout + x.stderr;
}

// `-march=native` makes a program for this processor alone, and a home folder may be shared by several computers
function processor() {
  try {
    const all = fs.readFileSync('/proc/cpuinfo', 'utf8');
    return [os.cpus()[0]?.model, all.match(/^(?:flags|Features)\s*:.*$/m)?.[0]];
  } catch {
    return [os.cpus()[0]?.model];
  }
}

// `c` is the program in C, `options` is what gcc is told, and `runtime` is the folder whose files the program includes.
// The name of a kept program is made from all that it depends on, so a change of anything gives another name.
export function kept(c, options, runtime, env = process.env) {
  const none = { find: () => null, keep() {} };
  let dir, name;
  try {
    const tool = gcc(env);
    dir = folder(env);
    if (!dir || !tool) return none;
    const h = crypto.createHash('sha256'),
      add = x => h.update(`${x.length}:`).update(x); // with its length, so that nothing can move from one part to the next
    for (const f of fs.readdirSync(runtime).sort())
      if (/\.[ch]$/.test(f)) {
        add(f);
        add(fs.readFileSync(path.join(runtime, f)));
      }
    add(JSON.stringify([process.platform, process.arch, processor(), tool, options]));
    add(c);
    name = path.join(dir, h.digest('hex').slice(0, 40) + (windows ? '.exe' : ''));
  } catch {
    return none;
  }
  return {
    // where the program is, or null
    find() {
      try {
        const s = fs.lstatSync(name, { throwIfNoEntry: false }); // a link to another place is no program of ours
        if (!s?.isFile() || !own(s) || !own(fs.statSync(dir))) return null;
      } catch {
        return null;
      }
      try {
        const now = new Date();
        fs.utimesSync(name, now, now);
      } catch {} // on a disk that can only be read, it starts all the same
      return name;
    },
    // If it can't be kept, that is no mistake: then the next run makes it again
    keep(made) {
      const half = `${name}.${process.pid}.new`;
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (!own(fs.statSync(dir))) return;
        const f = fs.openSync(half, 'wx', 0o700);
        try {
          fs.writeFileSync(f, fs.readFileSync(made)); // all of it, or an error, as on a full disk
          fs.fsyncSync(f); // or a power cut could leave an empty file with the right name, which would run and do nothing
        } finally {
          fs.closeSync(f);
        }
        fs.renameSync(half, name); // in one step, so that nobody finds half a program
        tidy(dir);
      } catch {
        try {
          fs.rmSync(half, { force: true });
        } catch {} // there was no folder to put it in
      }
    },
  };
}

function tidy(dir) {
  const all = fs
    .readdirSync(dir)
    .filter(f => /^[0-9a-f]{40}(\.exe)?(\.\d+\.new)?$/.test(f))
    .map(f => ({ f: path.join(dir, f), at: fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.mtimeMs ?? 0 }))
    .sort((a, b) => b.at - a.at);
  for (const { f } of all.slice(MOST)) {
    try {
      fs.rmSync(f, { force: true });
    } catch {} // Windows doesn't remove a program that is running
  }
}
