// Verdigris: runs a program as WebAssembly in Node, with real files. The playground doesn't use this.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { isatty, WriteStream } from 'node:tty'; import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { instantiate, Stop } from './host.js'; import { diskFiles } from './disk.js';

// Output goes straight to the file behind stdout, because on a thread `process.stdout` waits until the program is over. Nobody reading it any more is no mistake.
// The console of Windows would take those bytes for letters of another alphabet, so there Node has to write.
const screens = {};
function say(text, to = 1) {
  if (process.platform === 'win32' && isatty(to)) return void (screens[to] ??= new WriteStream(to)).write(text);
  for (let b = Buffer.from(text); b.length;) try { b = b.subarray(fs.writeSync(to, b)); } catch (e) { if (e.code === 'EPIPE') process.exit(0); if (e.code !== 'EAGAIN') throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }
}
// `files` are the names of the source files, for messages. Returns the exit code.
function run({ bytes, data, files, args, piped }) {
  const rt = new WebAssembly.Module(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../runtime/rt.wasm'))), o = [], flush = () => say(o.splice(0).join(''));
  const input = () => { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } }, p = instantiate(rt, bytes, data, { args, files: diskFiles, write: s => { if (o.push(s) > 64) flush(); }, input: piped ? input() : '' });
  try { p.main(); if (p.frame) for (let i = 0; i < 60; i++) p.frame(i / 60); flush(); const left = p.fini ? p.fini() : 0; if (left) say(`LEAK: ${left} blocks still held\n`, 2); return left ? 99 : 0; }
  catch (e) { flush(); if (!(e instanceof Stop)) throw e; say(`stopped${e.line ? ' at line ' + e.line : ''}${e.file ? ' of ' + files[e.file] : ''}: ${e.message}\n`, 2); return 101; }
}
// A thread can have a large stack, with room for millions of calls inside each other instead of some thousands. Only a program with recursion waits for one to start.
export function runWasm(r, args) {
  const job = { bytes: r.bytes, data: r.data, files: r.files.map(f => f.name), args, piped: !process.stdin.isTTY };
  if (!r.recursive) process.exitCode = run(job); else new Worker(new URL(import.meta.url), { workerData: { verdigris: job }, resourceLimits: { stackSizeMb: 256 } }).on('exit', c => { process.exitCode = c; });
}
if (!isMainThread && workerData?.verdigris) process.exitCode = run(workerData.verdigris);
