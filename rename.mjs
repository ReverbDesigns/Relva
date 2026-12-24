// Verdigris is called Relva now. This gives a whole checkout the new name:   node rename.mjs
//
// It exists because several branches had unmerged work when the name changed. Each of them can run it and end up with the same result:
//   1. commit your work, and merge the last commit before the rename (it is the parent of the commit that added this file)
//   2. run this file, run the tests, and commit
//   3. git merge -s ours <the commit that added this file>     its changes are the ones you have just made yourself
// Running it twice changes nothing more. It can go once every branch is merged.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const MADE = ['rename.mjs', 'src/runtime.js', 'docs/index.html']; // this file, and two that a program writes
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 }), files = git('ls-files', '-z').split('\0').filter(f => f && !MADE.includes(f) && fs.existsSync(f));

// What keeps the old name: the addresses, until the repository itself is renamed, what the playground saved in somebody's browser, and what says that there was an old name
const KEEP = /ReverbDesigns\/verdigris-lang|reverbdesigns\.github\.io\/verdigris-lang|cd verdigris-lang|'verdigris-1'|called Verdigris|command `vg`|files ended in `\.vg`/g;
// Sentences that need more than a new word
const SAID = [
  ['"name": "verdigris-lang"', '"name": "relva"'],
  ['The name is the green layer that forms on copper and protects it. Rust eats iron.', 'Up to version 0.07 the language was called Verdigris.'],
  ['The name is the green layer that forms on copper and protects it. Rust, by contrast, eats the iron.', 'Up to version 0.07 the language was called Verdigris.'],
  ["const KEEP = 'verdigris-1'", "const KEEP = 'relva-1'"],
  ["JSON.parse(localStorage.getItem(KEEP) || '{}')", "JSON.parse(localStorage.getItem(KEEP) || localStorage.getItem('verdigris-1') || '{}')"],
];
const WORDS = [[/verdigris/g, 'relva'], [/Verdigris/g, 'Relva'], [/VERDIGRIS/g, 'RELVA'],
  [/(?<![A-Za-z0-9])vg_/g, 'relva_'], [/(?:(?<=-D)|(?<![A-Za-z0-9]))VG_/g, 'RELVA_'], // names in the C code, also as an option: -DVG_ASAN
  [/(?<![A-Za-z0-9])Vg(?=[A-Z])/g, 'Relva'], // and of types
  [/'vg([a-z]+)-/g, "'relva-$1-"], // temporary folders
  [/(?<=\.)vg(?![A-Za-z0-9_])/g, 'rv'], // the end of a file name
  [/(?<![A-Za-z0-9_$])vg(?![A-Za-z0-9_])/g, 'relva']]; // the command
const words = s => WORDS.reduce((t, [a, b]) => t.replace(a, b), s);

let texts = 0, moved = 0;
for (const f of files) {
  const raw = fs.readFileSync(f); if (raw.includes(0)) continue; // a picture, or the runtime
  let s = raw.toString('utf8'); const was = s; for (const [a, b] of SAID) s = s.replaceAll(a, b);
  let out = '', at = 0; for (const m of s.matchAll(KEEP)) { out += words(s.slice(at, m.index)) + m[0]; at = m.index + m[0].length; } out += words(s.slice(at));
  if (out !== was) { fs.writeFileSync(f, out); texts++; }
}
for (const f of files) { const to = path.join(path.dirname(f), words(path.basename(f))); if (to !== path.normalize(f)) { git('mv', f, to); moved++; } }
console.log(`${texts} files have the new name in them, and ${moved} have a new name themselves. Now: node web/pictures.mjs && node web/build.mjs, and then the tests`);
