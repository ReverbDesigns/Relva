#!/usr/bin/env node
// vg: the Verdigris command line.   vg run|build|check|effects|c file.vg
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync, execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { check, compile, formatError, describeEffects, effectText } from '../src/verdigris.js'; import { gccOptions } from '../src/emit_c.js'; import { emitJs } from '../src/emit_js.js'; import { asLib, libName } from '../src/emit_lib.js'; import { fileLoader } from '../src/disk.js'; import { runWasm } from '../src/run.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), rtc = path.join(root, 'runtime/rt.c');
let args = process.argv.slice(2); const dd = args.indexOf('--'), given = dd < 0 ? [] : args.splice(dd).slice(1), at = args.indexOf('-o'), out0 = at < 0 ? null : args.splice(at, 2)[1];
const flags = args.filter(a => a.startsWith('--')), [cmd, file, ...more] = args.filter(a => !a.startsWith('--')), flag = f => flags.includes(f);
const odd = flags.find(f => !['--wasm', '--checked', '--paranoid', '--js', '--lib'].includes(f)); if (odd) { console.error(`I don't know the option ${odd}`); process.exit(2); }
const HELP = `Verdigris 0.06

  vg run file.vg            compile to native code and run it
  vg run file.vg -- a b     give the program some words: \`args()\` is ["a", "b"]
  vg run file.vg --wasm     run it as WebAssembly instead
  vg build file.vg -o out   make a native program
  vg build file.vg --js     make file.js, so that a page or Node can call its \`pub fn\`s
  vg build file.vg --lib    make libfile.a and file.h, so that C and C++ can call its \`pub fn\`s
  vg check file.vg          look for mistakes only
  vg effects file.vg        show what every function reads and changes, and what deletions take along
  vg c file.vg              print the generated C

  --checked   stop when a whole number overflows (off by default, like Rust's release mode)
  --paranoid  native build with every memory detector on, and a leak check at exit`;
if (!cmd || !file) { console.log(HELP); process.exit(cmd ? 2 : 0); }
if (more.length) { console.error(`I don't know what to do with \`${more[0]}\`. Words for the program itself go after \`--\``); process.exit(2); }
if (flag('--js') && cmd !== 'build') { console.error('`--js` goes with `build`: vg build ' + file + ' --js'); process.exit(2); }
if (flag('--lib') && cmd !== 'build') { console.error('`--lib` goes with `build`: vg build ' + file + ' --lib'); process.exit(2); }
if (flag('--lib') && flag('--js')) { console.error('one at a time, please: `--js` for JavaScript or `--lib` for C and C++'); process.exit(2); }
if (!fs.existsSync(file)) { console.error(`there is no file ${file}`); process.exit(2); }
const src = fs.readFileSync(file, 'utf8'), from = { name: file, load: fileLoader(file) }, bail = es => { for (const e of es) console.error(formatError(src, e, file) + '\n'); process.exit(1); };
// On Windows, the assembler and the linker know only the letters of the language that Windows is set to, so a folder like C:\\Users\\Łukasz may stop them. There gcc works inside the folder for such files, with short names, and leaves its own in a folder that everybody has.
const windows = process.platform === 'win32', aside = windows && /[^ -~]/.test(os.tmpdir()) && process.env.PUBLIC;
export function build(c, out, paranoid, lib) { // `lib`: '.a' or '.so'
  const dir = os.tmpdir(), name = `vg-${process.pid}`, tmp = path.join(dir, name + '.c'), made = path.join(dir, name + '.out'), [to, from, how] = windows ? [name + '.out', name + '.c', { cwd: dir, env: { ...process.env, ...(aside ? { TMP: aside, TEMP: aside } : {}) } }] : [out, tmp, {}]; fs.writeFileSync(tmp, c);
  const r = spawnSync('gcc', [...gccOptions(paranoid, lib), ...(lib === '.a' ? ['-c'] : lib ? ['-shared'] : []), '-o', to, from, ...(lib === '.a' ? [] : ['-lm'])], { encoding: 'utf8', ...how }); fs.unlinkSync(tmp);
  if (r.error?.code === 'ENOENT') return false; if (r.status) { console.error(r.stderr); process.exit(3); }
  if (windows) { try { fs.copyFileSync(made, out); } catch { console.error(`${out} can't be written. Is it still running?`); process.exitCode = 3; } fs.rmSync(made, { force: true, maxRetries: 9 }); if (process.exitCode) process.exit(); } return true;
}
function asProgram(out) { return windows && !/\.exe$/i.test(out) ? out + '.exe' : out; } // Windows starts only files with such a name
const noGcc = 'gcc was not found, and making a native program needs it';
if (cmd === 'check') { const r = check(src, from); if (!r.ok) bail(r.errors); console.log('no mistakes found'); }
else if (cmd === 'effects') { const r = check(src, from); if (!r.ok) bail(r.errors); for (const e of describeEffects(r.ck)) console.log(effectText(e)); }
else if (cmd === 'run' && flag('--wasm')) asWasm();
else if (cmd === 'build' && flag('--js')) buildJs();
else if (cmd === 'build' && flag('--lib')) buildLib();
else if (cmd === 'run' || cmd === 'build' || cmd === 'c') {
  const r = compile(src, { ...from, target: 'c', checked: flag('--checked'), leaks: flag('--paranoid'), runtime: rtc }); if (!r.ok) bail(r.errors);
  if (cmd === 'c') console.log(r.c);
  else { const out = asProgram(cmd === 'build' ? path.resolve(out0 || path.basename(file, '.vg')) : path.join(os.tmpdir(), `vg-${process.pid}`)); if (!build(r.c, out, flag('--paranoid'))) { if (cmd === 'build') { console.error(noGcc); process.exit(3); } console.error('(' + noGcc + ', so this runs as WebAssembly)'); asWasm(); } else if (cmd === 'run') { const x = spawnSync(out, given, { stdio: 'inherit' }); fs.rmSync(out, { force: true, maxRetries: 9 }); process.exitCode = x.status ?? 139; if (x.signal) console.error(`stopped by ${x.signal}`); } }
} else { console.log(HELP); process.exitCode = 2; }
function buildJs() {
  const r = compile(src, { ...from, js: true, checked: flag('--checked') }); if (!r.ok) bail(r.errors); const name = path.basename(file), read = f => fs.readFileSync(path.join(root, f)), stop = (m, h) => { console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`); process.exit(1); };
  const without = r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join(''); if (!r.prog.js) stop('JavaScript can call none of the functions marked `pub`' + without);
  const x = emitJs({ js: r.prog.js, bytes: r.bytes, data: r.data, files: r.files.map(f => f.name.split('/').pop()), leftOut: r.ck.leftOut }, { name, glue: read('src/glue.js').toString(), runtime: read('runtime/rt.wasm'), base64: b => Buffer.from(b).toString('base64') }); if (x.error) stop(x.error, x.hint);
  const out = path.resolve(out0 || name.replace(/\.vg$/, '.js')); if (!/\.m?js$/.test(out)) stop('the file that JavaScript loads has to end in `.js` or `.mjs`'); fs.writeFileSync(out, x.text); fs.writeFileSync(out.replace(/\.(m?)js$/, '.d.$1ts'), x.dts);
  console.log(`${path.relative('.', out)}, ${(x.text.length / 1024).toFixed(0)} KB. JavaScript can call ${r.prog.js.doors.map(d => d.name).join(', ')}${without}`);
}
function buildLib() { // the name of the file says what kind of library it is and what all its names begin with
  const stop = (m, h) => { console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`); process.exit(1); }, own = path.basename(file, '.vg'), out = path.resolve(out0 || `lib${libName(own)}.a`), [, base, kind] = path.basename(out).match(/^(?:lib)?(.+?)(\.a|\.so)$/) ?? stop('a library has to end in `.a`, which becomes a part of the program, or in `.so`, which stays a file of its own'), name = libName(base);
  if (!fs.existsSync(path.dirname(out))) stop(`there is no folder \`${path.dirname(out0)}\``);
  const r = compile(src, { ...from, lib: asLib(name), checked: flag('--checked'), leaks: flag('--paranoid'), runtime: rtc }); if (!r.ok) bail(r.errors);
  const without = r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join(''); if (!r.lib) stop('C can call none of the functions marked `pub`' + without); if (r.lib.error) stop(r.lib.error, r.lib.hint);
  const o = kind === '.a' ? path.join(os.tmpdir(), `vg-${process.pid}.o`) : out; if (!build(r.c, o, flag('--paranoid'), kind)) stop(noGcc.replace('native program', 'library'));
  if (kind === '.a') { fs.rmSync(out, { force: true }); const x = spawnSync('ar', ['rcsD', out, o], { encoding: 'utf8' }); fs.unlinkSync(o); if (x.error || x.status) stop('`ar`, which comes with gcc, could not put the library together', x.stderr); }
  const h = path.join(path.dirname(out), name + '.h'); fs.writeFileSync(h, r.header); const near = f => path.relative('.', f), so = near(out);
  console.log(`${so}, ${(fs.statSync(out).size / 1024).toFixed(0)} KB, and ${near(h)}. C and C++ can call ${r.prog.js.doors.map(d => d.name).join(', ')}${without}\nfor example: gcc main.c ${so}${kind === '.a' ? ' -lm' : ` -Wl,-rpath,'$ORIGIN'`}${flag('--paranoid') ? ' -fsanitize=address,undefined' : ''}`);
}
function asWasm() { const r = compile(src, { ...from, checked: flag('--checked'), leaks: flag('--paranoid') }); if (!r.ok) bail(r.errors); runWasm(r, given); }
