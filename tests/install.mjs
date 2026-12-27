// Installs Relva into an empty project, as somebody would who found it, and uses it there: run, build, and call a program from JavaScript.   node tests/install.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import { execFileSync, spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relva-install-')), windows = process.platform === 'win32';
const start = (cwd, cmd, args) => { const o = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }; return windows && /^np[mx]$/.test(cmd) ? execFileSync(cmd, args.map(a => `"${a}"`), { ...o, shell: true }) : execFileSync(cmd, args, o); }, sh = (cmd, ...args) => start(dir, cmd, args); // on Windows, npm and npx are command files, which only the shell can start
try {
  const [pack] = JSON.parse(start(root, 'npm', ['pack', '--json', '--pack-destination', dir])), files = pack.files.map(f => f.path), extra = files.filter(f => /^(tests|bench|assets|web|examples|\.github)\/|^docs\/(?!guide\.md)/.test(f));
  assert.deepEqual(extra, [], 'files that nobody needs in order to use the language'); assert.ok(pack.unpackedSize < 1.1e6, `${pack.unpackedSize} bytes are too many`);
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "somebody", "private": true }'); sh('npm', 'install', '--offline', '--no-audit', '--no-fund', './' + pack.filename);
  const [x, y, z] = pack.version.split('.'); assert.equal(sh('npx', '--offline', 'relva').split('\n')[0], `Relva ${x}.${y}${z}`, 'package.json and `relva` name different versions; npm gets the one in package.json, for good');
  fs.writeFileSync(path.join(dir, 'game.rv'), 'pub table Player { name: text }\ntable Drone { target: Player? }\npub fn join(name: text) -> Player = new Player(name)\npub fn chase(p: Player) { new Drone(p) }\npub fn leave(p: Player) { delete p; commit }\npub fn idle() -> int = count(d for d in Drone where d.target == none)\nprint("ready")\n');
  fs.writeFileSync(path.join(dir, 'main.mjs'), "import { start } from './game.mjs'; const g = await start(), ada = g.join('Ada'); g.chase(ada); g.leave(ada); console.log(ada.gone, g.idle())\n");
  assert.equal(sh('npx', '--offline', 'relva', 'run', '--wasm', 'game.rv'), 'ready\n'); sh('npx', '--offline', 'relva', 'build', 'game.rv', '--js', '-o', 'game.mjs'); assert.equal(sh(process.execPath, 'main.mjs'), 'ready\ntrue 1\n');
  if (!spawnSync('gcc', ['--version']).error) { sh('npx', '--offline', 'relva', 'build', 'game.rv', '-o', 'game'); assert.equal(sh('./game'), 'ready\n'); }
  console.log(`Installed ${files.length} files (${(pack.unpackedSize / 1024).toFixed(0)} KB) into an empty project, and ran, built and called a program there`);
} finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 }); }
