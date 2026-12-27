// A program in a link. It travels behind the `#`, the part of an address that a browser keeps to itself.
//   #code=1.<program>.<check>   packed with deflate
//   #code=2.<program>.<check>   not packed, from a browser that can't
// The program is UTF-8 in base64url. The check tells a link that was cut off or changed from a good one. It also keeps
// `-` and `_` away from the end, because some sites don't count such a sign as part of the link.
// Links last for years, so never change what a number stands for. Take the next one, and keep reading the old ones.

// Characters behind the `#`, about 400 lines. The longest example, with 143 lines, takes 3,000
export const LONGEST = 8000;
// Bytes of a program, because a small link can hold a huge one. An editor with 40,000 empty lines still shows up soon
export const LARGEST = 40000;

export const isLink = hash => hash.startsWith('#code=');

// FNV-1a. Another byte always makes another number
const check = bytes => {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return (h >>> 0).toString(36);
};

// `CompressionStream` or `DecompressionStream`, or null in a browser that doesn't have it or doesn't know this format
const stream = name => {
  try {
    return new globalThis[name]('deflate-raw');
  } catch {
    return null;
  }
};

// The part of the address for this program, or null if that would be too long
export async function pack(text) {
  let bytes = new TextEncoder().encode(text);
  if (bytes.length > LARGEST) return null;
  const sum = check(bytes),
    packer = stream('CompressionStream');
  if (packer) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(packer)).arrayBuffer());
  const letters = btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
  const program = letters.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hash = `#code=${packer ? 1 : 2}.${program}.${sum}`;
  return hash.length > LONGEST ? null : hash;
}

// Stops as soon as too much comes out, and then it is null
async function inflate(bytes, unpacker) {
  const out = new Uint8Array(LARGEST),
    reader = new Blob([bytes]).stream().pipeThrough(unpacker).getReader();
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return out.subarray(0, size);
    if (size + value.length > LARGEST) {
      reader.cancel().catch(() => {});
      return null;
    }
    out.set(value, size);
    size += value.length;
  }
}

// `{ text }`, or `{ trouble }` in words for the visitor. Never throws, whatever the address holds
export async function unpack(hash) {
  const damaged = {
      trouble: 'This link is damaged, so its program can’t be shown. Maybe the end was cut off. Ask for it again.',
    },
    large = { trouble: 'The program in this link is too large for this page.' };
  if (hash.length > LONGEST) return large;
  // Some chats take the full stop or the bracket behind a link for a part of it
  const [, kind, program, sum] = /^#code=(\d+)\.([\w-]*)\.([\da-z]+)\W*$/.exec(hash) || [];
  if (!kind) return damaged;
  if (kind !== '1' && kind !== '2')
    return { trouble: 'This page can’t read this link. It is damaged, or a newer version of the page made it.' };
  try {
    let bytes = Uint8Array.from(atob(program.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    if (kind === '1') {
      const unpacker = stream('DecompressionStream');
      if (!unpacker) return { trouble: 'This browser is too old for this link. Open it in a newer one.' };
      bytes = await inflate(bytes, unpacker);
      if (!bytes) return large;
    }
    if (check(bytes) !== sum) return damaged;
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return damaged;
  }
}
