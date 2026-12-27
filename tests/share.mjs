// Programs that travel in a link: there and back, damaged on the way, and far too large.   node tests/share.mjs [seed] [how many damaged ones]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { isLink, pack, unpack, LONGEST, LARGEST } from '../web/share.js';
import { dice } from './random/common.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8'),
  seed = +(process.argv[2] || 1), many = +(process.argv[3] || 20000), troubles = new Set();
const { R, pick } = dice(seed, 2654435761);

// Without `name`, or with one that doesn't know our format, as in browsers of 2022
async function without(name, how, f) {
  const real = globalThis[name];
  if (how === 'missing') delete globalThis[name];
  else globalThis[name] = class { constructor(format) { throw new TypeError(`${format}?`); } };
  try { return await f(); } finally { globalThis[name] = real; }
}
const plainly = text => without('CompressionStream', 'missing', () => pack(text));
async function refused(hash, why, what) {
  const { text, trouble } = await unpack(hash);
  assert.equal(text, undefined, `${what} was opened`); assert.match(trouble, why, what); troubles.add(trouble);
}
// A link as somebody could make it by hand, with any bytes in it and a check that is right
const fnv = bytes => { let h = 0x811c9dc5n; for (const b of bytes) h = ((h ^ BigInt(b)) * 0x01000193n) & 0xffffffffn; return h.toString(36); };
const made = (kind, bytes, sum = fnv(bytes)) => `#code=${kind}.${(kind === 1 ? zlib.deflateRawSync(Buffer.from(bytes), { level: 9 }) : Buffer.from(bytes)).toString('base64url')}.${sum}`;

// ---- there and back
let trips = 0, longest = 0;
async function trip(text, fits = true) {
  for (const [kind, hash] of [[1, await pack(text)], [2, await plainly(text)]]) {
    if (hash === null) { assert.ok(!fits || kind === 2, `too long: ${text.slice(0, 40)}`); continue; }
    assert.match(hash, new RegExp(`^#code=${kind}\\.[\\w-]*\\.[\\da-z]+$`)); assert.ok(isLink(hash)); assert.ok(hash.length <= LONGEST);
    assert.deepEqual(await unpack(hash), { text }); trips++;
  }
}
const examples = fs.readdirSync(path.join(root, 'examples'), { recursive: true }).map(String).filter(f => f.endsWith('.rv')).sort();
for (const f of examples) { const text = read(path.join('examples', f)); await trip(text); longest = Math.max(longest, (await pack(text)).length); }
for (const f of fs.readdirSync(path.join(root, 'tests')).filter(f => /^\d\d-.*\.txt$/.test(f))) for (const program of read(`tests/${f}`).split(/^=== .*\n/m)) await trip(program, false);
for (const text of ['', ' ', '\n', '\r\n', 'a\r\nb\rc\n', '\0', '\ufeffa', 'print("\u{1f41f} \u202e")', '</script><!--', '#code=1.AwA.ztntfp']) await trip(text);
for (let c = 0; c < 0x110000; c += 1500) await trip(Array.from({ length: Math.min(1500, 0x110000 - c) }, (_, i) => c + i).filter(c => c < 0xd800 || c > 0xdfff).map(c => String.fromCodePoint(c)).join(''));
assert.deepEqual(await unpack(await pack('a\ud800b')), { text: 'a\ufffdb' }, 'half a character');

// ---- links from before. These two have to work for as long as there is this page, so never change them
for (const old of ['#code=1.KyjKzCvRUPJIzcnJV9LkAgA.nt3ty7', '#code=2.cHJpbnQoIkhlbGxvIikK.nt3ty7']) assert.deepEqual(await unpack(old), { text: 'print("Hello")\n' });

for (const make of [pack, plainly]) { const hash = await make('a'); for (const behind of ['.', ')', '>', '",']) assert.deepEqual(await unpack(hash + behind), { text: 'a' }, `${behind} behind a link`); await refused(hash + '&from=chat', /damaged/, 'more behind a link'); }

// ---- damaged ones. Whatever happens to a link, it is refused, or it still shows the very same program
const DAMAGED = /damaged/, letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.=#%+/ <"\u00e9', good = [];
for (const text of ['', 'print("Hello")\n', read('examples/hello.rv'), read('examples/koi.rv'), 'ab'.repeat(3000)]) for (const hash of [await pack(text), await plainly(text)]) if (hash) good.push([text, hash]);
let same = 0;
async function hurt(hash, text) {
  const got = await unpack(hash), whole = good.find(g => g[1] === hash); // the end of another link can be all of it
  if (got.trouble) { assert.equal(got.text, undefined); troubles.add(got.trouble); } else { assert.ok(got.text === (whole ? whole[0] : text), `a damaged link shows another program: ${hash.slice(0, 200)}`); same++; }
}
for (const [text, hash] of good) for (let i = 0; i < hash.length; i += hash.length > 300 ? 7 : 1) { await refused(hash.slice(0, i), DAMAGED, `cut off after ${i}`); if (i > 6) await refused(hash.slice(0, 6) + hash.slice(i + 1), DAMAGED, 'the beginning is missing'); }
for (let n = 0; n < many; n++) {
  const [text, hash] = pick(good), at = R(hash.length), to = at + 1 + R(R(4) ? 3 : hash.length - at);
  await hurt([
    () => hash.slice(0, at) + pick(letters) + hash.slice(at + 1), // another sign
    () => hash.slice(0, at) + pick(letters) + hash.slice(at), // one more
    () => hash.slice(0, at) + hash.slice(to), // some are missing
    () => hash.slice(0, at) + hash.slice(at, to) + hash.slice(at), // some come twice
    () => hash.slice(0, at) + [...hash.slice(at, to)].reverse().join('') + hash.slice(to), // some are turned round
    () => hash.slice(0, at) + pick(good)[1].slice(at), // the end of another link
    () => '#code=' + Array.from({ length: R(60) }, () => pick(letters)).join(''), // anything
    () => (at % 2 ? hash.toLowerCase() : hash.toUpperCase().replace('CODE', 'code')),
  ][R(8)](), text);
}
await refused('#code=3.AwA.ztntfp', /newer version/, 'a format that is not there yet');
await refused('?' + good[0][1], DAMAGED, 'something in front of it'); await refused(made(2, [0x61, 0xff, 0x62]), DAMAGED, 'bytes that are no text'); await refused(made(1, [0xc3]), DAMAGED, 'half a letter');

// ---- too large. It has to stop early, so this counts what comes out of the unpacker
const LARGE = /too large/, full = Buffer.alloc(LARGEST, 10);
assert.deepEqual(await unpack(made(1, full)), { text: '\n'.repeat(LARGEST) }); assert.ok(await pack('\n'.repeat(LARGEST))); assert.equal(await pack('\n'.repeat(LARGEST + 1)), null);
assert.ok(await pack('é'.repeat(LARGEST / 2))); assert.equal(await pack('é'.repeat(LARGEST / 2) + 'a'), null, 'the limit is in bytes');
await refused(made(1, Buffer.alloc(LARGEST + 1, 10)), LARGE, 'one byte too many');
let out = 0, started = 0;
const Real = globalThis.DecompressionStream;
globalThis.DecompressionStream = class { constructor(format) { started++; const real = new Real(format); this.writable = real.writable; this.readable = real.readable.pipeThrough(new TransformStream({ transform(piece, to) { out += piece.length; to.enqueue(piece); } }, undefined, { highWaterMark: 0 })); } };
const bomb = made(1, Buffer.alloc(6e6), 'abc'); assert.ok(bomb.length < LONGEST);
await refused(bomb, LARGE, 'six million bytes'); assert.equal(started, 1); assert.ok(out < LARGEST + 400000, `${out} bytes came out before it stopped`);
await refused('#code=1.' + 'A'.repeat(5e6), LARGE, 'a link with five million letters'); assert.equal(started, 1, 'a link that is too long is not unpacked at all');
globalThis.DecompressionStream = Real;

// ---- no link rather than one that nobody can open
let noise = '', last = '', none = 0;
for (let n = 0; n < 200; n++) { noise += Array.from({ length: 60 }, () => String.fromCharCode(33 + R(94))).join('') + '\n'; const hash = await pack(noise); if (hash) { assert.equal(none, 0); assert.deepEqual(await unpack(hash), { text: noise }); last = hash; } else none++; }
assert.ok(none > 50 && last.length > LONGEST - 200 && last.length <= LONGEST, `the longest link has ${last.length} letters`);

// ---- old browsers
const text = read('examples/hello.rv'), packed = await pack(text), plain = await plainly(text);
assert.equal(await without('CompressionStream', 'old', () => pack(text)), plain);
for (const how of ['missing', 'old']) await without('DecompressionStream', how, async () => { await refused(packed, /browser is too old/, 'an old browser'); assert.deepEqual(await unpack(plain), { text }); });

// ---- what the visitor reads never holds a part of the link, and the page has this very code
for (const trouble of troubles) assert.match(trouble, /^[A-Z][\w ,.’]+\.$/); assert.equal(troubles.size, 4);
assert.ok(read('docs/index.html').includes(read('web/share.js').replace(/^export /gm, '')), 'docs/index.html has another version of web/share.js: node web/build.mjs');
console.log(`${trips} programs came back from a link unchanged, ${examples.length} examples among them, the longest in ${longest.toLocaleString('en-US')} characters. ${many.toLocaleString('en-US')} damaged links: ${(many - same).toLocaleString('en-US')} refused, and ${same.toLocaleString('en-US')} still show the same program`);
