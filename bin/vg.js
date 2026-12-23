#!/usr/bin/env node
// vg: the Verdigris command line.   vg run|build|check|effects|c file.vg
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync, execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { check, compile, formatError, describeEffects, effectText } from '../src/verdigris.js'; import { gccOptions } from '../src/emit_c.js'; import { emitJs } from '../src/emit_js.js'; import { instantiate, Stop } from '../src/host.js'; import { diskFiles, fileLoader } from '../src/disk.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), rtc = path.join(root, 'runtime/rt.c');
let args = process.argv.slice(2); const dd = args.indexOf('--'), given = dd < 0 ? [] : args.splice(dd).slice(1), at = args.indexOf('-o'), out0 = at < 0 ? null : args.splice(at, 2)[1];
const flags = args.filter(a => a.startsWith('--')), [cmd, file, ...more] = args.filter(a => !a.startsWith('--')), flag = f => flags.includes(f);
const odd = flags.find(f => !['--wasm', '--checked', '--paranoid', '--js'].includes(f)); if (odd) { console.error(`I don't know the option ${odd}`); process.exit(2); }
const HELP = `Verdigris 0.3

  vg run file.vg            compile to native code and run it
  vg run file.vg -- a b     give the program some words: \`args()\` is ["a", "b"]
  vg run file.vg --wasm     run it as WebAssembly instead
  vg build file.vg -o out   make a native program
  vg build file.vg --js     make file.js, so that a page or Node can call its \`pub fn\`s
  vg check file.vg          look for mistakes only
  vg effects file.vg        show what every function reads and changes, and what deletions take along
  vg c file.vg              print the generated C

  --checked   stop when a whole number overflows (off by default, like Rust's release mode)
  --paranoid  native build with every memory detector on, and a leak check at exit`;
if (!cmd || !file) { console.log(HELP); process.exit(cmd ? 2 : 0); }
if (more.length) { console.error(`I don't know what to do with \`${more[0]}\`. Words for the program itself go after \`--\``); process.exit(2); }
if (!fs.existsSync(file)) { console.error(`there is no file ${file}`); process.exit(2); }
const src = fs.readFileSync(file, 'utf8'), from = { name: file, load: fileLoader(file) }, bail = es => { for (const e of es) console.error(formatError(src, e, file) + '\n'); process.exit(1); };
export function build(c, out, paranoid) {
  const tmp = path.join(os.tmpdir(), `vg-${process.pid}.c`); fs.writeFileSync(tmp, c);
  const r = spawnSync('gcc', [...gccOptions(paranoid), '-o', out, tmp, '-lm'], { encoding: 'utf8' }); fs.unlinkSync(tmp);
  if (r.error?.code === 'ENOENT') return false; if (r.status) { console.error(r.stderr); process.exit(3); } return true;
}
const noGcc = 'gcc was not found, and making a native program needs it';
if (cmd === 'check') { const r = check(src, from); if (!r.ok) bail(r.errors); console.log('no mistakes found'); }
else if (cmd === 'effects') { const r = check(src, from); if (!r.ok) bail(r.errors); for (const e of describeEffects(r.ck)) console.log(effectText(e)); }
else if (cmd === 'run' && flag('--wasm')) runWasm();
else if (cmd === 'build' && flag('--js')) buildJs();
else if (cmd === 'run' || cmd === 'build' || cmd === 'c') {
  const r = compile(src, { ...from, target: 'c', checked: flag('--checked'), leaks: flag('--paranoid'), runtime: rtc }); if (!r.ok) bail(r.errors);
  if (cmd === 'c') console.log(r.c);
  else { const out = cmd === 'build' ? path.resolve(out0 || path.basename(file, '.vg')) : path.join(os.tmpdir(), `vg-${process.pid}`); if (!build(r.c, out, flag('--paranoid'))) { if (cmd === 'build') { console.error(noGcc); process.exit(3); } console.error('(' + noGcc + ', so this runs as WebAssembly)'); runWasm(); } else if (cmd === 'run') { const x = spawnSync(out, given, { stdio: 'inherit' }); fs.unlinkSync(out); process.exitCode = x.status ?? 139; if (x.signal) console.error(`stopped by ${x.signal}`); } }
} else { console.log(HELP); process.exitCode = 2; }
function buildJs() {
  const r = compile(src, { ...from, js: true, checked: flag('--checked') }); if (!r.ok) bail(r.errors); const name = path.basename(file), read = f => fs.readFileSync(path.join(root, f)), stop = (m, h) => { console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`); process.exit(1); };
  if (!r.prog.js) stop('JavaScript can call none of the functions marked `pub`', `${r.ck.leftOut.map(([n, why]) => `\`${n}\`: ${why}`).join('; ')}`);
  const x = emitJs({ js: r.prog.js, bytes: r.bytes, data: r.data, files: r.files.map(f => f.name.split('/').pop()), leftOut: r.ck.leftOut }, { name, glue: read('src/glue.js').toString(), runtime: read('runtime/rt.wasm'), base64: b => Buffer.from(b).toString('base64') }); if (x.error) stop(x.error, x.hint);
  const out = path.resolve(out0 || name.replace(/\.vg$/, '.js')); if (!/\.m?js$/.test(out)) stop('the file that JavaScript loads has to end in `.js` or `.mjs`'); fs.writeFileSync(out, x.text); fs.writeFileSync(out.replace(/\.(m?)js$/, '.d.$1ts'), x.dts);
  console.log(`${path.relative('.', out)}, ${(x.text.length / 1024).toFixed(0)} KB. JavaScript can call ${r.prog.js.doors.map(d => d.name).join(', ')}${r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join('')}`);
}
function runWasm() {
  const r = compile(src, { ...from, checked: flag('--checked'), leaks: flag('--paranoid') }); if (!r.ok) bail(r.errors);
  const rt = new WebAssembly.Module(fs.readFileSync(path.join(root, 'runtime/rt.wasm'))), o = [];
  const p = instantiate(rt, r.bytes, r.data, { args: given, files: diskFiles, write: s => { o.push(s); if (o.length > 64) process.stdout.write(o.splice(0).join('')); }, input: process.stdin.isTTY ? '' : (() => { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } })() });
  try { p.main(); if (p.frame) for (let i = 0; i < 60; i++) p.frame(i / 60); process.stdout.write(o.join('')); if (p.fini) { const n = p.fini(); if (n) { console.error(`LEAK: ${n} blocks still held`); process.exitCode = 99; } } }
  catch (e) { process.stdout.write(o.join('')); if (!(e instanceof Stop)) throw e; console.error(`stopped${e.line ? ' at line ' + e.line : ''}${e.file ? ' of ' + r.files[e.file].name : ''}: ${e.message}`); process.exitCode = 101; }
}
