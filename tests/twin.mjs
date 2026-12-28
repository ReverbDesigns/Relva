// What `lib.mjs` and `ways.mjs` share: building a library with its C program, and `twin`, which makes the same calls from JavaScript and from C and compares every answer.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFile } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/relva.js'; import { emitJs } from '../src/emit_js.js'; import { asLib } from '../src/emit_lib.js'; import { gccOptions } from '../src/emit_c.js';
const here = path.dirname(fileURLToPath(import.meta.url)), read = f => fs.readFileSync(path.join(here, f)), b64 = b => Buffer.from(b).toString('base64'), glue = read('../src/glue.js').toString(), crew = read('../src/crew.js').toString(), wasm = read('../runtime/rt.wasm'), runtime = path.join(here, '../runtime/rt.c');
export const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-lib-')), windows = process.platform === 'win32', mac = process.platform === 'darwin', SAFE = windows ? ['-fsanitize=undefined', '-fsanitize-undefined-trap-on-error'] : ['-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-U_FORTIFY_SOURCE']; process.on('exit', () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 9 }));
export const lf = s => windows ? s.replaceAll('\r\n', '\n') : s; // what C prints on Windows
export const sh = (cmd, args, o = {}) => new Promise(done => { const c = execFile(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000, ...o }, (e, out, err) => done({ code: e ? e.code ?? (e.signal || 'timeout') : 0, out: lf(out), err: lf(err) })); c.stdin.on('error', () => {}); c.stdin.end(o.input ?? ''); }); // some programs end before they have read anything
export const need = r => { if (r.code) throw new Error(r.err.slice(0, 3000) || `exit ${r.code}`); return r.out; };

// builds `libs`, a map from names to programs, and one host program with them. `fast`: under memory detectors gcc doesn't optimize, which takes a fifth of the time
export async function make(dir, libs, main, how, more = {}) {
  fs.mkdirSync(dir, { recursive: true }); const cpp = how === 'C++', memory = how === 'memory', names = [], info = {};
  for (const [name, src] of Object.entries(libs)) {
    const r = compile(src, { lib: asLib(name), leaks: memory, runtime, ...more.compile }); if (!r.ok) throw new Error(r.errors.map(e => formatError(src, e)).join('\n')); if (!r.lib || r.lib.error) throw new Error(r.lib?.error ?? 'nothing to call'); info[name] = r;
    fs.writeFileSync(path.join(dir, name + '.c'), r.c); fs.writeFileSync(path.join(dir, name + '.h'), r.header); const o = `${name}.${!cpp ? 'o' : windows ? 'dll' : 'so'}`; names.push('./' + o);
    need(await sh('gcc', [...gccOptions(memory, true), ...(memory && more.fast ? ['-O0'] : []), cpp ? '-shared' : '-c', '-o', o, name + '.c', ...(cpp ? ['-lm'] : []), ...(cpp && mac ? [`-Wl,-install_name,@rpath/${o}`] : [])], { cwd: dir }));
  }
  fs.writeFileSync(path.join(dir, cpp ? 'main.cpp' : 'main.c'), typeof main === 'function' ? main(info) : main);
  need(await sh(cpp ? 'g++' : 'gcc', [cpp ? '-std=c++20' : '-std=c11', '-D_GNU_SOURCE', '-g', '-O1', ...(more.quiet ? ['-w'] : ['-Wall', '-Wextra', '-Werror', '-Wno-unused-function', '-Wno-misleading-indentation']), ...(memory ? SAFE : []), '-o', 'main', cpp ? 'main.cpp' : 'main.c', ...names, '-lm', '-lpthread', ...(windows ? [] : ['-ldl']), ...(cpp && !windows ? [`-Wl,-rpath,${mac ? '@loader_path' : '$ORIGIN'}`] : [])], { cwd: dir }));
  return sh('./main', [], { cwd: dir, input: more.input, ...(mac ? { env: { ...process.env, ASAN_OPTIONS: 'abort_on_error=0' } } : {}) }); // on a Mac, the detectors would end it with a signal
}

let twins = 0;
// ---- the same calls from JavaScript and from C. `call` makes each one in JavaScript straight away and writes it down for C
const hex = x => { if (x !== x) return 'nan'; const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, x); return b.getBigUint64(0).toString(16); };
export async function twin(src, script, more = {}) {
  const js = compile(src, { ...more.compile, js: true }), own = compile(src, { ...more.compile, lib: asLib('it'), runtime }); for (const r of [js, own]) if (!r.ok) throw new Error(r.errors.map(e => formatError(src, e)).join('\n'));
  const { start } = await import('data:text/javascript;base64,' + b64(emitJs({ js: js.prog.js, bytes: js.bytes, data: js.data, files: js.files.map(f => f.name), leftOut: js.ck.leftOut, trials: js.trials }, { name: 'it.rv', glue, crew, runtime: wasm, base64: b64 }).text));
  const { types, rows, doors } = own.prog.js, { type, names, field } = own.lib, want = [], c = [], held = [], worlds = []; let at = 0, values = 0; // `at`: which of the worlds gets the calls
  const str = v => `"${[...new TextEncoder().encode(v)].map(b => b > 34 && b < 127 && b !== 92 && b !== 63 || b === 32 ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0')).join('')}"`, plain = t => t[2].every(v => !v[1].length);
  // how both sides write a value down. Floats by their bits, and a row as its number among all rows that ever came out
  const show = (i, v) => { const t = types[i]; values++; switch (t[0]) { case 'float': case 'f32': return hex(v); case 'text': return str(v); case 'row': { let k = held.findIndex(h => h.row === v); if (k < 0) k = held.push({ row: v, t: t[1], w: at }) - 1; return '#' + k; } case 'opt': return v === null ? 'none' : show(t[1], v); case 'list': return `[${v.map(x => show(t[1], x)).join(' ')}]`;
    case 'struct': return `{${t[2].map(([n, u]) => show(u, v[n])).join(' ')}}`; case 'enum': return plain(t) ? v : `${v.kind}{${t[2].find(x => x[0] === v.kind)[1].map(([n, u]) => show(u, v[n])).join(' ')}}`; default: return String(v); } };
  const shows = types.map((t, i) => { const x = f => `show${f}`, T = type(i), head = `static void show${i}(${T} v)`; return [head + ';', head + ' { ' + ({ int: 'printf("%lld", (long long)v);', i32: 'printf("%d", v);', byte: 'printf("%d", v);', bool: 'printf(v ? "true" : "false");', float: 'bits(v);', f32: 'bits(v);', text: 'chars(v);' }[t[0]] ?? { row: () => `held(v, ${t[1]});`, list: () => `printf("["); for (size_t k = 0; k < v.count; k++) { if (k) printf(" "); ${x(t[1])}(v.items[k]); } printf("]");`,
    opt: () => `if (!${T.endsWith('*') ? 'v' : 'v.has'}) printf("none"); else ${x(t[1])}(${T.endsWith('*') ? 'v' : 'v.value'});`, struct: () => `printf("{"); ${t[2].map(([n, u]) => `${x(u)}(v.${field(n)});`).join(' printf(" "); ')} printf("}");`,
    enum: () => plain(t) ? t[2].map(([n], k) => `if (v == ${names.get(`${i}.${k}`)}) printf("${n}");`).join(' ') : `${t[2].map(([n, fs], k) => `if (v.kind == ${names.get(`${i}.${k}`)}) { printf("${n}{"); ${fs.map(([f, u]) => `${x(u)}(v.${n}.${field(f)});`).join(' printf(" "); ')} }`).join(' ')} printf("}");` }[t[0]]()) + ' }']; });
  const lit = (i, v) => { const t = types[i], T = type(i); values++; switch (t[0]) { case 'int': return BigInt(v) === -(2n ** 63n) ? 'INT64_MIN' : `INT64_C(${v})`; case 'float': return v !== v ? 'NAN' : `num(0x${hex(v)}ull)`; case 'f32': return `(float)num(0x${hex(v)}ull)`; case 'text': return str(v); case 'row': return `(${T})h[${held.findIndex(h => h.row === v)}]`;
    case 'list': return v.length ? `(${T}){ (${type(t[1])}[]){ ${v.map(x => lit(t[1], x)).join(', ')} }, ${v.length} }` : `(${T}){ 0 }`; case 'opt': return v === null ? T.endsWith('*') ? 'NULL' : `(${T}){ 0 }` : T.endsWith('*') ? lit(t[1], v) : `(${T}){ true, ${lit(t[1], v)} }`; case 'struct': return `(${T}){ ${t[2].map(([n, u]) => lit(u, v[n])).join(', ')} }`;
    case 'enum': { const k = t[2].findIndex(x => x[0] === (plain(t) ? v : v.kind)); return plain(t) ? names.get(`${i}.${k}`) : `(${T}){ .kind = ${names.get(`${i}.${k}`)}${t[2][k][1].length ? `, .${v.kind} = { ${t[2][k][1].map(([n, u]) => lit(u, v[n])).join(', ')} }` : ''} }`; } default: return String(v); } };
  const alike = m => m.replace(/\.V\d+_\d+(?=\.)/g, '').replace(/ Ask it_\w+ first| Look at `.gone` first/g, '').replace(/\b(short|class|errno|union)_\b/g, '$1').replace(/, so it has no `(\w+)` any more/, ''); // C names the case of an enum too, and a few names get a `_`
  const far = (i, e) => i !== null && e.name === 'RangeError' && / is too large for a JavaScript number$/.test(e.message) && api.known !== undefined ? show(i, api.known) : null; // C has room for such a number, so it gives an answer. `known`: what it has to be
  const attempt = (f, i, code, name) => { const at = c.length; c.push(''); let v; try { v = f(); } catch (e) { const n = far(i, e); want.push(n ? '= ' + n : 'error ' + alike(e.message).replace(/^this (\w+) is gone/, `$1_${name}: this $1 is gone`)); c[at] = n ? `{ ${type(i)} v = ${code}; if (!failed) { printf("= "); show${i}(v); puts(""); } failed = 0; }` : `(void)${code};`; return e; } if (i === null) c[at] = `${code};`; else { want.push('= ' + show(i, v)); c[at] = `{ ${type(i)} v = ${code}; if (!failed) { printf("= "); show${i}(v); puts(""); } failed = 0; }`; } return v; };
  const api = { types, doors, rows, held, want, known: undefined, begin: async (k = 0) => { at = k; worlds[k] = await start({ print: l => want.push(`${k}| ` + l) }); held.forEach(h => { if (h.w === k) h.over = true; }); c.push(`it_world_end(w[${k}]); w[${k}] = it_world_start(&o[${k}]);`); },
    use(k) { at = k; }, mine: () => held.filter(h => h.w === at && !h.over), others: () => held.filter(h => h.w !== at && !h.over && !h.row.gone),
    call(name, ...args) { const d = doors.find(d => d.name === name), given = args.map((a, k) => lit(d.params[k][1], a)); return attempt(() => worlds[at][name](...args), d.ret, `it_${name}(${[`w[${at}]`, ...given].join(', ')})`, name); },
    look(k, f) { const h = held[k], t = rows[h.t], [n, , u] = t.fields.find(x => x[0] === f); return attempt(() => h.row[f], u, `it_${t.name}_${n}((it_${t.name} *)h[${k}])`, n); },
    gone() { want.push('gone ' + held.map(h => +(h.over || h.row.gone)).join('')); c.push('gone();'); } };
  await script(api); const main = `#include <stdio.h>
#include <string.h>
#include <math.h>
#include "it.h"
static void *h[100000]; static unsigned char of[100000]; static int nh, failed; static void line(const char *s, void *user) { printf("%s| %s\\n", (char *)user, s); } static void oops(const char *s, void *user) { (void)user; printf("error %s\\n", s); failed = 1; }
static double num(unsigned long long u) { double x; memcpy(&x, &u, 8); return x; } static void bits(double x) { unsigned long long u; memcpy(&u, &x, 8); if (x != x) printf("nan"); else printf("%llx", u); }
static void chars(const char *s) { putchar('"'); for (; *s; s++) { unsigned char b = (unsigned char)*s; if ((b > 34 && b < 127 && b != 92 && b != 63) || b == 32) putchar(b); else printf("\\\\%03o", b); } putchar('"'); }
static void held(void *p, int t) { int k = nh - 1; while (k >= 0 && (h[k] != p || of[k] != t)) k--; if (k < 0) { h[k = nh++] = p; of[k] = (unsigned char)t; } printf("#%d", k); }
static void gone(void) { printf("gone "); for (int k = 0; k < nh; k++) switch (of[k]) { ${rows.map((t, j) => `case ${j}: putchar('0' + it_${t.name}_gone((it_${t.name} *)h[k])); break;`).join(' ')} } puts(""); }
${shows.map(x => x[0]).join('\n')}\n${shows.map(x => x[1]).join('\n')}
static it_world *w[3]; static const it_world_options o[3] = { { line, oops, "0", 0 }, { line, oops, "1", 0 }, { line, oops, "2", 0 } };
${Array.from({ length: Math.ceil(c.length / 200) }, (_, k) => `static void part${k}(void) {\n  ${c.slice(k * 200, k * 200 + 200).map(x => /failed = 0/.test(x) || /^it_world/.test(x) ? x : x + ' failed = 0;').join('\n  ')}\n}`).join('\n')}
int main(void) { ${Array.from({ length: Math.ceil(c.length / 200) }, (_, k) => `part${k}(); `).join('')}for (int k = 0; k < 3; k++) it_world_end(w[k]); return 0; }
`;
  for (const how of more.ways ?? ['C', 'memory']) {
    const dir = path.join(root, `twin${++twins}`), r = await make(dir, { it: src }, main, how, { quiet: true, fast: more.fast, compile: more.compile }), got = alike(r.out).trimEnd().split('\n'), k = want.findIndex((x, i) => x !== got[i]);
    if (r.code || k >= 0 || got.length !== want.length) { if (more.save) fs.cpSync(dir, more.save, { recursive: true }); throw new Error(`[${how}] exit ${r.code}\n${r.err.slice(0, 2500)}\nline ${k + 1} of ${want.length}\n  JavaScript ${want[k]?.slice(0, 1500)}\n  C          ${got[k]?.slice(0, 1500)}`); } fs.rmSync(dir, { recursive: true, maxRetries: 9 });
  }
  return { lines: want.length, values };
}
