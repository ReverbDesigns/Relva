#!/usr/bin/env node
// relva: the Relva command line.   relva run|build|check|effects|c file.rv
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync, execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { check, compile, formatError, describeEffects, effectText } from '../src/relva.js'; import { gccOptions } from '../src/emit_c.js'; import { emitJs } from '../src/emit_js.js'; import { asLib, libName } from '../src/emit_lib.js'; import { fileLoader } from '../src/disk.js'; import { runWasm } from '../src/run.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), rtc = path.join(root, 'runtime/rt.c');
let args = process.argv.slice(2); const dd = args.indexOf('--'), given = dd < 0 ? [] : args.splice(dd).slice(1), at = args.indexOf('-o'), out0 = at < 0 ? null : args.splice(at, 2)[1];
const flags = args.filter(a => a.startsWith('--')), [cmd, file, ...more] = args.filter(a => !a.startsWith('--')), flag = f => flags.includes(f);
const odd = flags.find(f => !['--wasm', '--checked', '--paranoid', '--js', '--lib'].includes(f)); if (odd) { console.error(`I don't know the option ${odd}`); process.exit(2); }
const HELP = `Relva 0.07

  relva run file.rv            compile to native code and run it
  relva run file.rv -- a b     give the program some words: \`args()\` is ["a", "b"]
  relva run file.rv --wasm     run it as WebAssembly instead
  relva build file.rv -o out   make a native program
  relva build file.rv --js     make file.js, so that a page or Node can call its \`pub fn\`s
  relva build file.rv --lib    make libfile.a and file.h, so that C and C++ can call its \`pub fn\`s
  relva check file.rv          look for mistakes only
  relva effects file.rv        show what every function reads and changes, and what deletions take along
  relva c file.rv              print the generated C

  --checked   stop when a whole number overflows (off by default, like Rust's release mode)
  --paranoid  native build with every memory detector on, and a leak check at exit`;
if (!cmd || !file) { console.log(HELP); process.exit(cmd ? 2 : 0); }
if (more.length) { console.error(`I don't know what to do with \`${more[0]}\`. Words for the program itself go after \`--\``); process.exit(2); }
if (flag('--js') && cmd !== 'build') { console.error('`--js` goes with `build`: relva build ' + file + ' --js'); process.exit(2); }
if (flag('--lib') && cmd !== 'build') { console.error('`--lib` goes with `build`: relva build ' + file + ' --lib'); process.exit(2); }
if (flag('--lib') && flag('--js')) { console.error('one at a time, please: `--js` for JavaScript or `--lib` for C and C++'); process.exit(2); }
if (!fs.existsSync(file)) { console.error(`there is no file ${file}`); process.exit(2); }
if (cmd === 'build' && !file.endsWith('.rv')) { console.error(`error: a program has to end in \`.rv\`, so that what is made from it gets another name\n   = try: rename it to \`${path.basename(file).replace(/\.\w+$/, '')}.rv\``); process.exit(2); }
const src = fs.readFileSync(file, 'utf8'), from = { name: file, load: fileLoader(file) }, bail = es => { for (const e of es) console.error(formatError(src, e, file) + '\n'); process.exit(1); };
export function build(c, out, paranoid, lib) { // `lib`: '.a' or '.so'
  const tmp = path.join(os.tmpdir(), `relva-${process.pid}.c`); fs.writeFileSync(tmp, c);
  const r = spawnSync('gcc', [...gccOptions(paranoid, lib), ...(lib === '.a' ? ['-c'] : lib ? ['-shared'] : []), '-o', out, tmp, ...(lib === '.a' ? [] : ['-lm'])], { encoding: 'utf8' }); fs.unlinkSync(tmp);
  if (r.error?.code === 'ENOENT') return false; if (r.status) { console.error(r.stderr); process.exit(3); } return true;
}
const noGcc = 'gcc was not found, and making a native program needs it';
if (cmd === 'check') { const r = check(src, from); if (!r.ok) bail(r.errors); console.log('no mistakes found'); }
else if (cmd === 'effects') { const r = check(src, from); if (!r.ok) bail(r.errors); for (const e of describeEffects(r.ck)) console.log(effectText(e)); }
else if (cmd === 'run' && flag('--wasm')) asWasm();
else if (cmd === 'build' && flag('--js')) buildJs();
else if (cmd === 'build' && flag('--lib')) buildLib();
else if (cmd === 'run' || cmd === 'build' || cmd === 'c') {
  const r = compile(src, { ...from, target: 'c', checked: flag('--checked'), leaks: flag('--paranoid'), runtime: rtc }); if (!r.ok) bail(r.errors);
  if (cmd === 'c') console.log(r.c);
  else { const out = cmd === 'build' ? path.resolve(out0 || path.basename(file, '.rv')) : path.join(os.tmpdir(), `relva-${process.pid}`); if (!build(r.c, out, flag('--paranoid'))) { if (cmd === 'build') { console.error(noGcc); process.exit(3); } console.error('(' + noGcc + ', so this runs as WebAssembly)'); asWasm(); } else if (cmd === 'run') { const x = spawnSync(out, given, { stdio: 'inherit' }); fs.unlinkSync(out); process.exitCode = x.status ?? 139; if (x.signal) console.error(`stopped by ${x.signal}`); } }
} else { console.log(HELP); process.exitCode = 2; }
function buildJs() {
  const r = compile(src, { ...from, js: true, checked: flag('--checked') }); if (!r.ok) bail(r.errors); const name = path.basename(file), read = f => fs.readFileSync(path.join(root, f)), stop = (m, h) => { console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`); process.exit(1); };
  const without = r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join(''); if (!r.prog.js) stop('JavaScript can call none of the functions marked `pub`' + without);
  const x = emitJs({ js: r.prog.js, bytes: r.bytes, data: r.data, files: r.files.map(f => f.name.split('/').pop()), leftOut: r.ck.leftOut }, { name, glue: read('src/glue.js').toString(), runtime: read('runtime/rt.wasm'), base64: b => Buffer.from(b).toString('base64') }); if (x.error) stop(x.error, x.hint);
  const out = path.resolve(out0 || name.replace(/\.rv$/, '.js')); if (!/\.m?js$/.test(out)) stop('the file that JavaScript loads has to end in `.js` or `.mjs`'); fs.writeFileSync(out, x.text); fs.writeFileSync(out.replace(/\.(m?)js$/, '.d.$1ts'), x.dts);
  console.log(`${path.relative('.', out)}, ${(x.text.length / 1024).toFixed(0)} KB. JavaScript can call ${r.prog.js.doors.map(d => d.name).join(', ')}${without}`);
}
function buildLib() { // the name of the file says what kind of library it is and what all its names begin with
  const stop = (m, h) => { console.error(`error: ${m}${h ? `\n   = try: ${h}` : ''}`); process.exit(1); }, own = path.basename(file, '.rv'), out = path.resolve(out0 || `lib${libName(own)}.a`), [, base, kind] = path.basename(out).match(/^(?:lib)?(.+?)(\.a|\.so)$/) ?? stop('a library has to end in `.a`, which becomes a part of the program, or in `.so`, which stays a file of its own'), name = libName(base);
  if (!fs.existsSync(path.dirname(out))) stop(`there is no folder \`${path.dirname(out0)}\``);
  const r = compile(src, { ...from, lib: asLib(name), checked: flag('--checked'), leaks: flag('--paranoid'), runtime: rtc }); if (!r.ok) bail(r.errors);
  const without = r.ck.leftOut.map(([n, why]) => `\nleft out: \`${n}\`, because ${why}`).join(''); if (!r.lib) stop('C can call none of the functions marked `pub`' + without); if (r.lib.error) stop(r.lib.error, r.lib.hint);
  const o = kind === '.a' ? path.join(os.tmpdir(), `relva-${process.pid}.o`) : out; if (!build(r.c, o, flag('--paranoid'), kind)) stop(noGcc.replace('native program', 'library'));
  if (kind === '.a') { fs.rmSync(out, { force: true }); const x = spawnSync('ar', ['rcsD', out, o], { encoding: 'utf8' }); fs.unlinkSync(o); if (x.error || x.status) stop('`ar`, which comes with gcc, could not put the library together', x.stderr); }
  const h = path.join(path.dirname(out), name + '.h'); fs.writeFileSync(h, r.header); const near = f => path.relative('.', f), so = near(out);
  console.log(`${so}, ${(fs.statSync(out).size / 1024).toFixed(0)} KB, and ${near(h)}. C and C++ can call ${r.prog.js.doors.map(d => d.name).join(', ')}${without}\nfor example: gcc main.c ${so}${kind === '.a' ? ' -lm' : ` -Wl,-rpath,'$ORIGIN'`}${flag('--paranoid') ? ' -fsanitize=address,undefined' : ''}`);
}
function asWasm() { const r = compile(src, { ...from, checked: flag('--checked'), leaks: flag('--paranoid') }); if (!r.ok) bail(r.errors); runWasm(r, given); }
