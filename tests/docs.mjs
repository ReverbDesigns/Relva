// Runs every code block in the README and the guide, and compares what happens with what the text says happens.
//   ```rust verdigris          must run and print the block marked "text prints" after it
//   ```text effects            after that, optional: must be part of what `vg effects` says about the program
//   ```rust verdigris refused  must not compile, with the message in the block marked "text says" after it
// A block with several files starts each one with a line such as `// shapes.vg`; the first is the main file.
// `node tests/docs.mjs --show` prints what really happened, for writing new examples.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { compile, formatError, describeEffects, effectText } from '../src/verdigris.js'; import { instantiate } from '../src/host.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), rt = new WebAssembly.Module(fs.readFileSync(path.join(root, 'runtime/rt.wasm'))), show = process.argv.includes('--show'); let n = 0, bad = 0;
function happens(src, refused) {
  const ps = src.split(/^\/\/ ([\w/]+\.vg)\n/m), more = new Map(); for (let i = 3; i < ps.length; i += 2) more.set(ps[i], ps[i + 1]); if (ps.length > 1) src = ps[2];
  const c = compile(src, { load: p => more.get(p) ?? null }); if (!c.ok) return refused ? c.errors.map(e => formatError(src, e)).join('\n') : 'DID NOT COMPILE\n' + c.errors.map(e => formatError(src, e)).join('\n'); if (refused) return 'IT COMPILED';
  let out = ''; const p = instantiate(rt, c.bytes, c.data, { write: s => { out += s; } }); try { p.main(); } catch (e) { out += `STOPPED: ${e.message}`; } return out;
}
for (const f of ['README.md', 'docs/guide.md']) {
  const blocks = [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)].map(m => [m[1], m[2]]);
  blocks.forEach(([kind, src], i) => {
    if (!kind.startsWith('rust verdigris')) return; const refused = kind.endsWith('refused'), [k2, want] = blocks[i + 1] || [], got = happens(src, refused).trimEnd(); n++;
    const [k3, eff] = blocks[i + 2] || []; if (k3 === 'text effects') { n++; const all = describeEffects(compile(src).ck).map(effectText).join('\n') + '\n'; if (!all.includes(eff)) { bad++; console.log(`${f}, block ${n}: expected\n${eff}\nas a part of\n${all}\n`); } }
    if (k2 === (refused ? 'text says' : 'text prints') && want.trimEnd() === got) return; bad++; console.log(`${f}, block ${n}: expected\n${want ?? '(no block)'}\nbut got\n${got}\n`);
  });
}
console.log(`${n - bad} of ${n} code blocks in the documents do what the text says`); process.exit(bad ? 1 : 0);
