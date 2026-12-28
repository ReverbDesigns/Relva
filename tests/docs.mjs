// Runs every code block in the README and the guide, and compares what happens with what the text says happens.
//   ```rust relva          must run and print the block marked "text prints" after it
//   ```text effects            after that, optional: must be part of what `relva effects` says about the program
//   ```rust relva refused  must not compile, with the message in the block marked "text says" after it
//   ```js                      after a program: JavaScript that imports it, and has to print the block marked "text prints" after it
//   ```c                       the same in C
//   ```text layout             in the same place: exactly what `relva layout` says about the program
//   ```text steps              in docs/compiler.md, after a program: what `relva steps` says about its function `fly`, and
//   ```json steps             each line is one of the steps that lower.js makes of it, as it is in memory, and
//   ```c made                  this is a part of the C that emit_c.js writes for it
// Every function that docs/compiler.md names has to exist in src/, and every file too.
// A block with several files starts each one with a line such as `// shapes.rv`; the first is the main file.
// `node tests/docs.mjs --show` prints what really happened, for writing new examples.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { BUILTINS } from '../src/check.js'; import { compile, formatError, describeEffects, effectText } from '../src/relva.js'; import { explainLayout, layoutText } from '../src/show_layout.js'; import { stepsText } from '../src/show_steps.js'; import { instantiate } from '../src/host.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), rt = new WebAssembly.Module(fs.readFileSync(path.join(root, 'runtime/rt.wasm'))), show = process.argv.includes('--show'); let n = 0, bad = 0;
function happens(src, refused) {
  const ps = src.split(/^\/\/ ([\w/]+\.rv)\n/m), more = new Map(); for (let i = 3; i < ps.length; i += 2) more.set(ps[i], ps[i + 1]); if (ps.length > 1) src = ps[2];
  const c = compile(src, { load: p => more.get(p) ?? null }); if (!c.ok) return refused ? c.errors.map(e => formatError(src, e)).join('\n') : 'DID NOT COMPILE\n' + c.errors.map(e => formatError(src, e)).join('\n'); if (refused) return 'IT COMPILED';
  let out = ''; const p = instantiate(rt, c.bytes, c.data, { write: s => { out += s; } }); try { p.main(); } catch (e) { out += `STOPPED: ${e.message}`; } return out;
}
function called(src, js, inC) { // as a reader would do it: save both, build one, run the other
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-doc-')), name = js.match(inC ? /#include "(\w+)\.h"/ : /from '\.\/(\w+)\.js'/)[1], sh = (c, a) => { const r = spawnSync(c, a, { cwd: dir, encoding: 'utf8' }); return r.stdout + r.stderr; }, run = (...a) => sh('node', a);
  try { fs.writeFileSync(path.join(dir, name + '.rv'), src); if (inC) { fs.writeFileSync(path.join(dir, 'main.c'), js); const said = run(path.join(root, 'bin/relva.js'), 'build', name + '.rv', '--lib') + sh('gcc', ['-Wall', '-Wextra', '-o', 'main.exe', 'main.c', `lib${name}.a`, '-lm']); return fs.existsSync(path.join(dir, 'main.exe')) ? sh(path.join(dir, 'main.exe'), []).replaceAll('\r\n', '\n') : said; }
    fs.writeFileSync(path.join(dir, 'page.mjs'), js); const built = run(path.join(root, 'bin/relva.js'), 'build', name + '.rv', '--js'); return fs.existsSync(path.join(dir, name + '.js')) ? run('page.mjs') : built; } finally { fs.rmSync(dir, { recursive: true, maxRetries: 9 }); }
}
for (const f of ['README.md', 'docs/guide.md', 'docs/compiler.md']) {
  const blocks = [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)].map(m => [m[1], m[2]]);
  blocks.forEach(([kind, src], i) => {
    if (!kind.startsWith('rust relva')) return; const refused = kind.endsWith('refused'), js = ['js', 'c'].includes(blocks[i + 1]?.[0]), [k2, want] = blocks[i + 1 + js] || [], got = (js ? called(src, blocks[i + 1][1], blocks[i + 1][0] === 'c') : happens(src, refused)).trimEnd(); n++;
    const [k3, eff] = blocks[i + 2] || []; if (k3 === 'text effects') { n++; const all = describeEffects(compile(src).ck).map(effectText).join('\n') + '\n'; if (!all.includes(eff)) { bad++; console.log(`${f}, block ${n}: expected\n${eff}\nas a part of\n${all}\n`); } }
    for (const [k, text] of blocks.slice(i + 1, blocks.findIndex(([k], j) => j > i && k.startsWith('rust relva')) >>> 0)) if (k === 'text layout') { n++; const r = compile(src, { target: 'c' }), says = layoutText(explainLayout(r.prog, r.files)) + '\n'; if (says !== text) { bad++; console.log(`${f}, block ${n}: expected\n${text}\nbut \`relva layout\` says\n${says}\n`); } }
    if (k2 === (refused ? 'text says' : 'text prints') && want.trimEnd() === got) return; bad++; console.log(`${f}, block ${n}: expected\n${want ?? '(no block)'}\nbut got\n${got}\n`);
  });
}
{ // the guide names everything that is built in
  const guide = fs.readFileSync(path.join(root, 'docs/guide.md'), 'utf8'), code = [...guide.matchAll(/`[^`\n]+`/g)].join(' '), gone = [...BUILTINS].filter(b => !new RegExp(`(?<!\\w)${b}(?!\\w)`).test(code)); n++;
  if (gone.length) { bad++; console.log(`docs/guide.md doesn't say what is built in: ${gone.join(', ')}`); }
}
{ // what docs/compiler.md shows of the compiler's own work
  const text = fs.readFileSync(path.join(root, 'docs/compiler.md'), 'utf8'), all = fs.readdirSync(path.join(root, 'src')).filter(f => f !== 'runtime.js').map(f => fs.readFileSync(path.join(root, 'src', f), 'utf8')).join('\n'), wrong = m => { bad++; console.log(`docs/compiler.md: ${m}`); }; let src = '';
  const steps = b => b.flatMap(s => [JSON.stringify(s, (k, v) => k === 'c' && v?.name ? v.name : typeof v === 'bigint' ? Number(v) : v), ...[s.body, s.a, s.b].filter(Array.isArray).flatMap(steps)]);
  for (const [, kind, body] of text.matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)) {
    if (kind === 'rust relva') src = body; if (kind === 'json steps') { n++; const have = new Set(compile(src, { target: 'c' }).prog.funcs.flatMap(f => steps(f.body))), gone = body.trim().split('\n').find(l => !have.has(l)); if (gone) wrong(`no such step: ${gone}`); }
    if (kind === 'text steps') { n++; const r = compile(src, { target: 'c' }), says = stepsText(r.prog, r.files, r.ck.ty, ['fly']).text + '\n'; if (says !== body) wrong(`\`relva steps\` says something else now:\n${says}`); }
    if (kind === 'c made') { n++; if (!compile(src, { target: 'c' }).c.includes(body)) wrong('emit_c.js writes something else now'); }
  }
  for (const f of new Set([...text.matchAll(/`(\w+)\(\)`/g)].map(m => m[1]))) if (!['doomed', 'cascade'].includes(f) && !new RegExp(`^ *(export )?(function )?${f}\\(.*(\\{|,)?$`, 'm').test(all)) wrong(`there is no \`${f}()\``);
  for (const f of new Set([...text.matchAll(/`((?:src|runtime|tests|bin)\/)?(\w+\.(?:js|c|mjs|txt|sh))`/g)].map(m => (m[1] ?? '') + m[2]))) if (!['', 'src', 'tests', 'runtime'].some(d => fs.existsSync(path.join(root, d, f))) && !/^\d\d-/.test(f)) wrong(`there is no \`${f}\``);
  for (const f of new Set([...text.matchAll(/`(\d\d-[\w-]+\.txt)`/g)].map(m => m[1]))) if (!fs.existsSync(path.join(root, 'tests', f))) wrong(`there is no tests/${f}`);
}
console.log(`${n - bad} of ${n} code blocks in the documents do what the text says`); process.exit(bad ? 1 : 0);
