// On Windows, letters reach a console in another way than a file, and typed ones arrive in another way too. This opens a real console, types into a program there, and reads the screen.   node tests/console.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
if (process.platform !== 'win32') { console.log('skipped: only Windows has such a console'); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-con-')), at = f => path.join(dir, f), relva = path.join(here, '../bin/relva.js'); let bad = 0, n = 0;
const sh = (c, ...a) => { const r = spawnSync(c, a, { cwd: dir, encoding: 'utf8' }); if (r.status) { console.log(r.error ?? r.stdout + r.stderr); process.exit(1); } return r.stdout; };
sh('gcc', '-O1', '-o', at('screen.exe'), path.join(here, 'console.c'), '-lshell32');
const is = (what, line, typed, want) => { n++; const got = sh(at('screen.exe'), line, typed).trimEnd(); if (got !== want) { bad++; console.log(`FAIL ${what}\n--- wanted\n${want}\n--- got\n${got}`); } };
// the page is what the console was set to before, and has to be again
fs.writeFileSync(at('talk.rv'), 'print("Grüße, Мир")\nlet t = input()\nprint(t.len, t, args())\nlet a = [1]\nprint(a[args().len])\n'); sh('node', relva, 'build', 'talk.rv');
is('native', `"${at('talk.exe')}" é`, 'hé Мир\nzwei\n\x1a\n', 'hé Мир\nzwei\n^Z\nGrüße, Мир\n16 hé Мир\nzwei\n ["é"]\nstopped at line 5: index 1 is outside a list of length 1\ncode 101, page 437');
fs.writeFileSync(at('say.rv'), 'print("Grüße, Мир")\nfn f(n: int) -> int = if n == 0 { 0 } else { 1 + f(n - 1) }\nprint(f(9))\nfail("ß")\n'); fs.writeFileSync(at('plain.rv'), 'print("Grüße, Мир")\nfail("ß")\n');
is('native, without input', `node "${relva}" run say.rv`, '', 'Grüße, Мир\n9\nstopped at line 4: ß\ncode 101, page 437');
is('as WebAssembly', `node "${relva}" run plain.rv --wasm`, '', 'Grüße, Мир\nstopped at line 2: ß\ncode 101, page 437');
is('as WebAssembly, on a thread', `node "${relva}" run say.rv --wasm`, '', 'Grüße, Мир\n9\nstopped at line 4: ß\ncode 101, page 437');
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 }); console.log(`${n - bad} of ${n} programs say the right letters in a console`); process.exit(bad ? 1 : 0);
