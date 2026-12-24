// Makes relva-<version>.vsix, which VS Code installs as it is.   npm install && node build.mjs
// It has the version of the language, because the compiler is inside.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import { build } from 'esbuild';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '../..'), { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); process.chdir(here); fs.rmSync('out', { recursive: true, force: true });
const all = { bundle: true, platform: 'node', target: 'node20', minify: true, metafile: true, logLevel: 'warning' };
const made = [await build({ ...all, entryPoints: ['extension.js'], outfile: 'out/extension.cjs', format: 'cjs', external: ['vscode'] }), await build({ ...all, entryPoints: ['server.js'], outfile: 'out/server.mjs', format: 'esm' })];
// what comes from others is in there with its licence
const others = new Set(made.flatMap(m => Object.keys(m.metafile.inputs)).map(f => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1]).filter(Boolean));
fs.writeFileSync('out/licences.txt', [...others].sort().map(d => { const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')), f = fs.readdirSync(d).find(f => /^licen[cs]e/i.test(f)); if (!f) throw new Error(`${d} has no licence file`); return `${p.name} ${p.version}\n\n${fs.readFileSync(path.join(d, f), 'utf8').trim()}\n`; }).join('\n----\n\n'));
fs.copyFileSync(path.join(root, 'LICENSE'), 'LICENSE');
const out = `relva-${version}.vsix`; execFileSync(process.execPath, ['node_modules/@vscode/vsce/vsce', 'package', version, '--no-git-tag-version', '--no-update-package-json', '--no-dependencies', '-o', out], { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`${out}, ${(fs.statSync(out).size / 1024).toFixed(0)} KB. To install it: code --install-extension ${out}`);
