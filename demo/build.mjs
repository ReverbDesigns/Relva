// Puts the demo into one file, demo/dist/index.html, that works without a server: the compiler, the runtime, the programs, the fonts and the page.
// Nothing is minified. The worker and the audio thread take their code from the same script tags as the page, so nothing is in the file twice.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8'), die = m => { console.error(m); process.exit(1); };

// each script tag, and the modules in it; a module stands after everything it imports
const SCRIPTS = {
  host: ['src/host.js'],
  compiler: ['syntax', 'types', 'check', 'layout', 'lower', 'emit_c', 'emit_wasm', 'relva'].map(m => `src/${m}.js`),
  run: ['program', 'synth'].map(m => `demo/src/${m}.js`),
  grow: ['live', 'garden'].map(m => `demo/src/${m}.js`),
  page: ['web/highlight.js', ...['gl', 'gone', 'maybe', 'duel', 'match', 'editor', 'box', 'sound', 'glass', 'scene', 'page'].map(m => `demo/src/${m}.js`)],
}, AWAY = { 'garden-worker': 'demo/src/garden-worker.js', 'box-worklet': 'demo/src/box-worklet.js' };

// modules become plain functions; each gives back the names that the others import from it
const all = [...Object.values(SCRIPTS).flat(), ...Object.values(AWAY)], name = f => path.basename(f, '.js').replace(/-/g, '_') + '$', IMPORT = /^import \{([^}]*)\} from '([^']+)';/gm, wanted = new Map();
for (const f of all) for (const [, names, from] of read(f).matchAll(IMPORT)) { const to = path.join(path.dirname(f), from); if (!all.includes(to)) die(`${f} imports ${to}, which has no place in the page`); if (all.indexOf(to) > all.indexOf(f)) die(`${to} must stand before ${f}`); if (!wanted.has(to)) wanted.set(to, new Set()); for (const n of names.split(',')) wanted.get(to).add(n.trim().split(/\s+as\s+/)[0]); }
wanted.set('demo/src/page.js', new Set(['start']));
const plain = f => { const t = read(f).replace(IMPORT, (_, names, from) => `const {${names.replace(/(\w+)\s+as\s+(\w+)/g, '$1: $2')}} = ${name(from)};`).replace(/^export \{[^}]*\};$/gm, '').replace(/^export /gm, ''); if (/^\s*(import|export)\b/m.test(t)) die(`${f}: an import or export was left over`); return t.trimEnd(); };
const wrap = f => `// ===== ${f}\nconst ${name(f)} = (() => { 'use strict';\n${plain(f)}\nreturn { ${[...(wanted.get(f) || [])].join(', ')} };\n})();\n`;

const start = `
// ===== start
(() => {
  const text = id => document.getElementById(id).textContent, code = (...ids) => URL.createObjectURL(new Blob(ids.map(id => text(id) + '\\n'), { type: 'text/javascript' }));
  const programs = Object.fromEntries([...document.querySelectorAll('script[data-program]')].map(s => [s.dataset.program, s.textContent.trim()]));
  const compiler = ['host', 'compiler'].flatMap(id => text(id).split(/^\\/\\/ ===== (?=src\\/)/m).slice(1)).map(t => ({ name: t.slice(0, t.indexOf('\\n')), text: t.slice(t.indexOf('\\n') + 1) }));
  let garden, box;
  page$.start({
    runtime: Uint8Array.from(atob(text('runtime').trim()), c => c.charCodeAt(0)).buffer, programs, compiler,
    worker: () => new Worker(garden ||= code('host', 'compiler', 'run', 'grow', 'garden-worker')),
    // some places let the audio thread load only files, not text from this page; then a copy next to the page will do, if there is one
    sound: async w => { try { await w.addModule(box ||= code('host', 'run', 'box-worklet')); } catch { await w.addModule('box-worklet.js'); } },
  }).catch(e => { console.error(e); document.getElementById('wires-live').textContent = 'The compiler could not start in this browser: ' + e.message; });
})();
`;
const b64 = f => fs.readFileSync(path.join(root, f)).toString('base64'), tag = (id, body, more = '') => { if (/<\/script|<!--/i.test(body)) die(`${id} would end its script early`); return `<script id="${id}"${more}>\n${body.trimEnd()}\n</script>`; };
const scripts = [
  tag('runtime', b64('runtime/rt.wasm'), ' type="text/plain"'),
  ...['threads', 'futures', 'duel', 'plant', 'box'].map(p => tag('program-' + p, read(`demo/programs/${p}.rv`), ` type="text/plain" data-program="${p}"`)),
  ...Object.entries(AWAY).map(([id, f]) => tag(id, plain(f), ' type="text/plain"')),
  ...Object.entries(SCRIPTS).map(([id, fs]) => tag(id, fs.map(wrap).join('\n') + (id === 'page' ? start : ''))),
].join('\n\n');

let page = read('demo/index.html').replace(/url\((fonts\/[\w-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${b64('demo/' + f)})`).replace(/^\/\*\/?FONTS\*\/\n/gm, '');
const loader = /<script type="module">[\s\S]*?<\/script>/g; if ((page.match(loader) || []).length !== 1) die('index.html should have one module script'); page = page.replace(loader, () => scripts);
fs.mkdirSync(path.join(here, 'dist'), { recursive: true }); fs.writeFileSync(path.join(here, 'dist/index.html'), page);
fs.writeFileSync(path.join(here, 'dist/box-worklet.js'), [...SCRIPTS.host, ...SCRIPTS.run].map(wrap).join('\n') + plain(AWAY['box-worklet']) + '\n');
const size = f => (fs.statSync(path.join(here, 'dist', f)).size / 1000).toFixed(0) + ' KB'; console.log(`demo/dist/index.html ${size('index.html')}, demo/dist/box-worklet.js ${size('box-worklet.js')}`);
