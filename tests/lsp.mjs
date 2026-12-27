// Talks to `relva lsp` as an editor does, and compares what it shows with what the compiler says.   node tests/lsp.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import { spawn } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, lineCol } from '../src/relva.js'; import { spot } from '../src/lsp.js';
const here = path.dirname(fileURLToPath(import.meta.url)), bin = path.join(here, '../bin/relva.js'), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relva-lsp-'))); let n = 0, bad = 0;
const file = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return pathToFileURL(p).href; };

function editor() {
  const p = spawn(process.execPath, [bin, 'lsp', '--stdio']), shown = new Map(), logs = [], waiting = new Map(), said = []; let rest = Buffer.alloc(0), id = 0, err = ''; p.stderr.on('data', d => { err += d; });
  p.stdout.on('data', d => { rest = Buffer.concat([rest, d]); for (;;) {
    const h = rest.indexOf('\r\n\r\n'); if (h < 0) return; const len = +/Content-Length: (\d+)/.exec(rest.toString('latin1', 0, h))[1]; if (rest.length < h + 4 + len) return;
    const m = JSON.parse(rest.toString('utf8', h + 4, h + 4 + len)); rest = rest.subarray(h + 4 + len);
    if (m.id !== undefined) { waiting.get(m.id)?.(m); waiting.delete(m.id); } else if (m.method === 'window/logMessage') logs.push(m.params.message); else { shown.set(m.params.uri, m.params); said.push(m.params.uri); }
  } });
  const pack = m => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); return Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b]); }, tell = (method, params) => p.stdin.write(pack({ method, params }));
  const ask = (method, params) => new Promise((yes, no) => { const k = ++id; waiting.set(k, yes); p.stdin.write(pack({ id: k, method, params })); setTimeout(no, 20000, new Error(`no answer to ${method}. ${err}`)).unref(); }); let version = 0;
  // waits until the server has said something about this version of the file
  const until = async (uri, v) => { for (let k = 0; k < 2000; k++) { if (shown.get(uri)?.version === v) return shown.get(uri).diagnostics; await new Promise(r => setTimeout(r, 10)); } throw new Error(`nothing about ${uri}. ${err}`); };
  return { p, tell, ask, pack, shown, logs, said, until, ended: new Promise(r => p.on('close', r)),
    open(uri, text) { tell('textDocument/didOpen', { textDocument: { uri, languageId: 'relva', version: ++version, text } }); return until(uri, version); },
    type(uri, text) { tell('textDocument/didChange', { textDocument: { uri, version: ++version }, contentChanges: [{ text }] }); return until(uri, version); },
    close(uri) { tell('textDocument/didClose', { textDocument: { uri } }); }, rest: ms => new Promise(r => setTimeout(r, ms)) };
}
const test = async (name, f) => { n++; const e = editor(); try { const c = (await e.ask('initialize', { processId: process.pid, capabilities: {} })).result; assert.equal(c.capabilities.textDocumentSync.change, 1); e.tell('initialized', {}); await f(e); assert.deepEqual(e.logs, []); } catch (x) { bad++; console.log(`FAIL ${name}\n${x.stack}`); } finally { e.p.kill(); } };
const under = (text, d) => text.split('\n')[d.range.start.line].slice(d.range.start.character, d.range.end.character), first = d => d.message.split('\n')[0];

await test('mistakes come and go while somebody types', async e => {
  const u = file('a.rv', ''), src = 'let x = 1\nprint(y)\nlet z: int = "a"\n', d = await e.open(u, src); assert.deepEqual(d.map(x => [under(src, x), x.severity, x.source]), [['y', 1, 'relva'], ['"a"', 1, 'relva']]); assert.match(first(d[0]), /nothing called `y`/);
  assert.deepEqual(await e.type(u, 'let x = 1\nprint(x)\n'), []); assert.equal((await e.type(u, 'let x = 1\nprint(x')).length, 1); assert.equal((await e.type(u, 'for i in 5..1 { print(i) }'))[0].message.split('\n')[1], 'try: to count down, write `for i in 1..=5 order by i desc`');
  assert.deepEqual(await e.type(u, ''), []); assert.equal((await e.type(u, '\n\n  fn f() {\n\n\n'))[0].range.start.line, 2); // the end of the file is far away: the last thing before it shows the mistake
});
await test('letters that take more than one byte, and lines from Windows', async e => {
  const u = file('b.rv', ''), src = 'let s = "Zoë 🎏 日本"; print(oops)\r\nprint("🎏", nope)\r\n', d = await e.open(u, src); assert.deepEqual(d.map(x => under(src, x)), ['oops', 'nope']);
});
await test('a file that uses another one', async e => {
  const lib = file('shapes.rv', 'pub fn area(r: float) -> float = r * r * 3.0\n'), u = file('main.rv', ''), src = 'use area from "shapes.rv"\nprint(area(2.0))\n';
  assert.deepEqual(await e.open(u, src), []); assert.ok(!e.shown.has(lib));
  const broken = 'pub fn area(r: float) -> float = r * q\n', seen = async (uri, f) => { for (let k = 0; k < 1000 && !f(e.shown.get(uri)?.diagnostics || []); k++) await e.rest(10); return e.shown.get(uri)?.diagnostics; };
  fs.writeFileSync(path.join(dir, 'shapes.rv'), broken); e.tell('workspace/didChangeWatchedFiles', { changes: [{ uri: lib, type: 2 }] }); assert.deepEqual((await seen(lib, x => x.length)).map(d => under(broken, d)), ['q'], 'a mistake in the other file shows there'); assert.deepEqual(e.shown.get(u).diagnostics, []);
  assert.equal((await e.open(lib, broken)).length, 1, 'the same mistake is shown once, although two files lead to it');
  assert.deepEqual(await e.type(lib, 'pub fn area(r: float, k: float) -> float = r * k\n'), []); assert.equal((await seen(u, x => x.length)).length, 1, 'what the editor has not saved yet counts'); e.close(lib); assert.equal((await seen(lib, x => x.length)).length, 1, 'once it is closed, the disk counts again');
  file('shapes.rv', 'pub fn area(r: float) -> float = r\n'); e.tell('workspace/didChangeWatchedFiles', { changes: [] }); assert.deepEqual(await seen(lib, x => !x.length), []); assert.deepEqual(await e.type(u, 'use area from "gone.rv"\nprint(area(2.0))\n').then(d => d.map(first).map(m => /can't find/.test(m))), [true]);
});
await test('two files that use each other', async e => {
  const main = 'use area from "part.rv"\npub table Room { w: float }\nprint(area(new Room(2.0)))\n', part = 'use Room from "round.rv"\npub fn area(r: Room) -> float = r.w * 2.0\n', m = file('round.rv', main), u = file('part.rv', part);
  assert.deepEqual(await e.open(u, part), []); assert.ok(!e.shown.get(m)?.diagnostics.length, 'the program is the other file, so its statements are fine'); assert.deepEqual(await e.open(m, main), []); assert.deepEqual(await e.type(u, part), []); assert.deepEqual(e.shown.get(m).diagnostics, []);
  const d = await e.type(u, part.replace('r.w', 'r.v')); assert.equal(d.length, 1); assert.equal(d[0].range.start.line, 1); assert.deepEqual(e.shown.get(m).diagnostics, []);
  const other = 'use Room from "round.rv"\nprint(len(Room))\n'; await e.type(u, part); await e.open(file('other.rv', other), other); assert.match(first(e.shown.get(m).diagnostics[0]), /only the file you run/, 'a second program can\'t use the first one');
});
await test('a hint is not a mistake, and it goes when the field is there', async e => {
  const u = file('hint.rv', ''), src = 'table P { n: int }\ntable M { p: P, k: int }\nfn has(p: P) -> bool = any(m.k == 1 and m.p == p for m in M)\nprint(has(new P(1)))\n', d = await e.open(u, src);
  assert.deepEqual(d.map(x => [x.range.start.line, under(src, x), x.severity]), [[2, 'p', 4]]); assert.equal(d[0].message, 'this looks at every row of `M`\nwith a field such as `ms: back M.p` in `P`, it looks only at the rows that link there');
  assert.deepEqual(await e.type(u, src.replace('n: int }', 'n: int, ms: back M.p }')), []); assert.deepEqual((await e.type(u, src.replace('== 1', '== "a"'))).map(x => x.severity), [1], 'while there are mistakes, there are no hints');
});
await test('several mistakes that can\'t be read, and too many of them', async e => {
  const u = file('many.rv', ''), src = 'let a = 1 2\nlet b = = 1\nif a = b { print("x" "y") }\n', d = await e.open(u, src); assert.deepEqual(d.map(x => x.range.start.line), [0, 1, 2]);
  const most = await e.type(u, 'let a = b c\n'.repeat(150)); assert.equal(most.length, 100); assert.match(most[99].message, /^expected a new line before `c` \(and 50 more mistakes after this\)/); assert.doesNotMatch(most[98].message, /more mistakes/);
  assert.equal((await e.type(u, 'let a = b c\n'.repeat(101))).length, 101, 'the last one is shown, and not counted');
});
await test('a file without a name', async e => { assert.equal((await e.open('untitled:Untitled-1', 'print(1 +)')).length, 1); assert.equal((await e.type('untitled:Untitled-1', 'use a from "a.rv"\nprint(a())')).length, 1); assert.deepEqual(await e.type('untitled:Untitled-1', 'print(1)'), []); });
await test('a closed file shows nothing any more', async e => { const u = file('c.rv', ''); assert.equal((await e.open(u, 'print(x)')).length, 1); e.close(u); for (let k = 0; k < 500 && e.shown.get(u).diagnostics.length; k++) await e.rest(10); assert.deepEqual(e.shown.get(u).diagnostics, []); });
await test('many keys in a row need few checks, and the last one counts', async e => {
  const u = file('d.rv', ''), word = 'print("hello, world")'; await e.open(u, ''); const was = e.said.length; let last; for (let i = 1; i <= word.length; i++) last = e.type(u, word.slice(0, i)); last.catch(() => {}); assert.deepEqual(await last, []); assert.ok(e.said.length - was < word.length);
});
await test('messages in pieces, several at once, and unknown ones', async e => {
  const u = file('e.rv', ''), m = Buffer.concat([e.pack({ method: 'textDocument/didOpen', params: { textDocument: { uri: u, languageId: 'relva', version: 7, text: 'print("é", q)' } } }), e.pack({ method: '$/setTrace', params: { value: 'off' } }), e.pack({ method: 'textDocument/didChange', params: { textDocument: { uri: 'file:///nobody.rv', version: 1 }, contentChanges: [{ text: '' }] } })]);
  for (let i = 0; i < m.length; i += 37) { e.p.stdin.write(m.subarray(i, i + 37)); await e.rest(1); } assert.equal((await e.until(u, 7)).length, 1);
  assert.equal((await e.ask('textDocument/hover', {})).error.code, -32601); assert.equal((await e.ask('constructor', {})).error.code, -32601);
});
await test('it ends when it should', async e => {
  assert.equal((await e.ask('shutdown')).result, null); e.tell('exit'); assert.equal(await e.ended, 0); const rude = editor(); await rude.ask('initialize', {}); rude.p.stdin.end(); assert.equal(await rude.ended, 1, 'without its editor it ends too');
});

// every program in the tests, and those that have to be refused also cut off in the middle: the same mistakes and hints as the compiler gives, each with a place in the file that isn't empty
let mistakes = 0, hints = 0; fs.mkdirSync(path.join(dir, 'alone'));
await Promise.all([0, 1, 2, 3].map(part => test(`every test program, part ${part + 1} of 4`, async e => {
  const u = file(`alone/t${part}.rv`, ''); let k = 0; await e.open(u, '');
  for (const f of fs.readdirSync(here).filter(f => f.endsWith('.txt')).sort()) for (const c of fs.readFileSync(path.join(here, f), 'utf8').split(/^=== /m).slice(1)) {
    if (++k % 4 !== part || /^\/\/@ /m.test(c)) continue; const all = c.slice(c.indexOf('\n') + 1), src = all.split('\n').filter(l => !/^\/\/[>!0x$~]/.test(l)).join('\n'), refused = /^\/\/! /m.test(all);
    for (const s of refused ? [src, src.slice(0, src.length * (k * 7 % 10) / 10 | 0)] : k % 5 && !/ back | in [A-Z]\w* where /.test(src) ? [] : [src]) {
      const d = await e.type(u, s), said = check(s, { name: path.join(dir, `alone/t${part}.rv`), load: () => null }), tips = said.hints ?? [], want = [...said.errors, ...tips], line = x => x.range.start.line + 1; mistakes += said.errors.length; hints += tips.length;
      assert.deepEqual([...new Set(want.map(x => JSON.stringify([spot(s, x.pos ?? 0), x.message + (x.hint ? `\n${x.table ? '' : 'try: '}${x.hint}` : '') + (x.also ? `\n${x.also}` : '')])))], d.map(x => JSON.stringify([x.range, x.message])), c);
      for (const [i, x] of d.entries()) { assert.ok(s.trim() === '' || (x.range.start.line === x.range.end.line && under(s, x).trim()), `an empty place for ${x.message} in ${c}`); if (want[i].pos < s.trimEnd().length && /\S/.test(s[want[i].pos])) assert.ok(line(x) === lineCol(s, want[i].pos).line, c); }
    }
  }
})));
console.log(`${mistakes} mistakes in the test programs show where \`relva check\` finds them, and ${hints} hints`);
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9 }); console.log(`${n - bad} of ${n} checks of the language server pass`); process.exit(bad ? 1 : 0);
