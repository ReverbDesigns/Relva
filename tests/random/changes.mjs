// Changes a few words, numbers and signs of a program, mostly for others of the same kind. So what comes out still looks like a program, and gets past the parser.
import { lex } from '../../src/syntax.js';

const TYPES = ['int', 'i32', 'byte', 'float', 'f32', 'bool', 'text'];
const KNOWN = 'print len sum count min max any all first argmin argmax sqrt floor abs clamp round pow rand_int fail assert doomed cascade contains split join trim find push pop insert remove sort reverse last to_int replace lines clock'.split(' ');
const NUMBERS = ['0', '1', '2', '3', '7', '8', '63', '64', '65', '255', '256', '1000', '100_000', '2_147_483_647', '2_147_483_648', '9_223_372_036_854_775_807', '-1', '1.5', '0x7f'];
const DECIMALS = ['0.0', '1.0', '0.5', '-2.5', '1e300', '1e-300', '3'];
// Signs and keywords that can stand in for each other
const GROUPS = [
  '+ - * / % & | ^ << >>', '== != < <= > >=', '= += -= *= /= %= |= &= ^= <<= >>=', '.. ..=', 'and or', 'let var', 'true false none', 'break continue return commit reject', 'table struct', 'for while if',
  'attempt for', '? !', '. ?.', '( [', ') ]', '-> =>', '?? or', ', ;',
].map(g => g.split(' '));

// All words of a program, with those inside `{}` in a text
export function words(src) {
  const out = [];
  const walk = (s, base, inside) => {
    for (const t of lex(s, base)) {
      if (t.k === 'eof') continue;
      out.push({ ...t, inside });
      if (t.k === 'str') for (const p of t.parts) if (typeof p !== 'string') walk(p.src, p.base, true);
    }
  };
  walk(src, 0, false);
  return out;
}

const slip = (w, R) => { // a letter is missing, comes twice, or has changed places with the next one
  if (w.length < 2) return w + w;
  const i = R(w.length - 1);
  return [w.slice(0, i) + w.slice(i + 1), w.slice(0, i + 1) + w.slice(i), w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)][R(3)];
};

// `n` changes. Each is { pos, from, to, kind }. Null if the text has no words, or can't even be cut into words
export function change(src, R, n, { rough = 12, lines = 6 } = {}) {
  let ts;
  try { ts = words(src); } catch { return null; }
  if (ts.length < 3) return null;
  const pick = a => a[R(a.length)], small = t => t.k === 'id' && /^[a-z_]/.test(t.v);
  const text = t => src.slice(t.pos, t.end);
  // what a name is used for shows in the words around it
  const role = i => { const t = ts[i], a = ts[i - 1]?.k, b = ts[i + 1]?.k; return !small(t) ? 'Type' : TYPES.includes(t.v) && a !== '.' ? 'base' : (a === '.' || a === '?.' ? 'field' : a === 'let' || a === 'var' || a === 'fn' || a === 'for' ? 'new' : 'name') + (b === '(' ? '()' : b === ':' ? ':' : ''); };
  const by = new Map();
  ts.forEach((t, i) => { if (t.k === 'id') { const r = role(i); if (!by.has(r)) by.set(r, []); by.get(r).push(t.v); } });
  const ids = ts.filter(small).map(t => t.v), caps = by.get('Type') || [], texts = ts.filter(t => t.k === 'str' && !t.inside).map(text), nums = ts.filter(t => t.k === 'int').map(text);
  const done = [], used = new Set(), values = ts.map((t, i) => i).filter(i => !['id', 'str', '(', ')', '{', '}', '[', ']', ',', ':'].includes(ts[i].k));
  if (R(100) < lines) return line(src, R, ts);
  const calm = R(3) === 0 && values.length; // only numbers and signs: such a program is often still right
  for (let tries = 0; done.length < n && tries < 60; tries++) {
    const i = calm ? pick(values) : R(ts.length), t = ts[i], was = text(t); let to = null, kind = null;
    if (used.has(i)) continue;
    if (!calm && R(100) < rough) { // anything at all
      kind = 'rough';
      to = [() => '', () => `${was} ${was}`, () => text(pick(ts)), () => pick(['(', ')', '{', '}', '[', ']', ',', ':', ';', '"', '\\', '@', '\'', '?', '!', '\n', '0', '_'])][R(4)]();
    } else if (t.k === 'id') {
      const r = role(i), d = R(100);
      if (d < 12) { kind = 'slip'; to = slip(t.v, R); }
      else if (r === 'Type') { kind = 'type'; to = R(4) ? pick(caps) : pick(TYPES); }
      else if (r === 'base') { kind = 'type'; to = R(4) || !caps.length ? pick(TYPES) : pick(caps); }
      else { kind = 'name'; to = d < 75 ? pick(by.get(r)) : d < 88 ? pick(ids) : pick(KNOWN); }
    } else if (t.k === 'int' || t.k === 'float') { kind = 'number'; to = R(3) ? pick(t.k === 'int' ? NUMBERS : DECIMALS) : nums.length ? pick(nums) : '1'; }
    else if (t.k === 'str') { if (t.inside) continue; kind = 'text'; to = R(4) ? pick(texts) : pick(['""', '"a"', '"é"', '1', '"{1}"']); }
    else {
      const g = GROUPS.filter(g => g.includes(t.k)); kind = 'sign';
      if ('( ) [ ] , for'.includes(t.k) && R(4)) continue; // those hardly ever leave a program behind
      if (g.length) to = pick(pick(g)); else if (['mut', 'par', 'not', 'pub', 'key', 'else'].includes(t.k)) to = ''; else continue;
      if (t.k === '?' && R(2)) to = '';
    }
    if (to === was || to === null) continue;
    used.add(i); done.push({ at: i, pos: t.pos, end: t.end, from: was, to, kind });
  }
  if (!done.length) return null;
  let out = src;
  for (const c of [...done].sort((a, b) => b.pos - a.pos)) out = out.slice(0, c.pos) + c.to + out.slice(c.end);
  return { src: out, changes: done };
}

// A line is missing, comes twice, or stands somewhere else, or somebody has only typed this far
function line(src, R, ts) {
  const ls = src.split('\n'), i = R(ls.length), j = R(ls.length), l = ls[i], how = R(4), starts = ls.reduce((a, x) => [...a, a.at(-1) + x.length + 1], [0]);
  const made = (kind, out) => ({ src: out, changes: [{ pos: starts[i], from: l, to: kind, kind }] });
  if (how === 0) return made('missing line', ls.toSpliced(i, 1).join('\n'));
  if (how === 1) return made('line twice', ls.toSpliced(i, 0, l).join('\n'));
  if (how === 2) return made('moved line', ls.toSpliced(i, 1).toSpliced(j, 0, l).join('\n'));
  const t = ts[R(ts.length)], end = R(2) ? t.end : t.pos + R(t.end - t.pos + 1);
  return { src: src.slice(0, end), changes: [{ pos: end, from: '', to: 'the end', kind: 'unfinished' }] };
}
