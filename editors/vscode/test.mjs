// Colours every program in the repository as VS Code does, and compares that with what the compiler reads there: a keyword has to look like a keyword, a text like a text, and nothing else like a comment.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url'; import { lex, RelvaError } from '../../src/syntax.js'; import { BUILTINS } from '../../src/check.js';
const need = createRequire(import.meta.url), { Registry, parseRawGrammar, INITIAL } = need('vscode-textmate'), onig = need('vscode-oniguruma'), here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '../..'), at = path.join(here, 'syntaxes/relva.tmLanguage.json');
await onig.loadWASM(fs.readFileSync(need.resolve('vscode-oniguruma/release/onig.wasm')).buffer);
const grammar = await new Registry({ onigLib: Promise.resolve({ createOnigScanner: p => new onig.OnigScanner(p), createOnigString: s => new onig.OnigString(s) }), loadGrammar: async () => parseRawGrammar(fs.readFileSync(at, 'utf8'), at) }).loadGrammar('source.relva');
export function colours(src) { // for each letter: what VS Code would call it
  const out = []; let state = INITIAL; for (const line of src.split('\n')) { const r = grammar.tokenizeLine(line, state); state = r.ruleStack; for (const t of r.tokens) for (let i = t.startIndex; i < Math.min(t.endIndex, line.length); i++) out.push(t.scopes); out.push([]); } return out;
}
const has = (s, re) => s.some(x => re.test(x)), KEY = /^(keyword|storage|constant\.language)/, programs = [], walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) if (f.isDirectory()) walk(path.join(d, f.name)); else if (f.name.endsWith('.rv')) programs.push([f.name, fs.readFileSync(path.join(d, f.name), 'utf8')]); };
walk(path.join(root, 'examples')); walk(path.join(root, 'bench')); for (const f of fs.readdirSync(path.join(root, 'tests')).filter(f => f.endsWith('.txt'))) for (const c of fs.readFileSync(path.join(root, 'tests', f), 'utf8').split(/^=== /m).slice(1)) programs.push([c.split('\n')[0], c.slice(c.indexOf('\n') + 1)]);
let n = 0, bad = 0, skipped = 0; const say = (name, src, t, s, what) => { if (++bad <= 20) console.log(`${name}: \`${src.slice(t.pos, t.end)}\` in \`${src.slice(src.lastIndexOf('\n', t.pos - 1) + 1, src.indexOf('\n', t.pos) + 1 || undefined).trim()}\` should look like ${what}, but is ${s.join(' ') || 'nothing'}`); };
for (const [name, src] of programs) {
  let ts; try { ts = lex(src); } catch (e) { if (!(e instanceof RelvaError)) throw e; skipped++; continue; } const c = colours(src), top = c.map(s => s.filter(x => !/^meta|^source/.test(x)));
  ts.forEach((t, i) => {
    if (t.k === 'eof' || t.end === t.pos) return; n++; const s = top[t.pos], word = src.slice(t.pos, t.end);
    if (t.k === 'str') { if (!has(s, /^string/) || !has(top[t.end - 1], /^string/) || (src[t.end] && src[t.end] !== '"' && has(top[t.end] || [], /^string/))) say(name, src, t, s, 'a text'); }
    else if (has(s, /^comment/) || (has(s, /^string/) && word[0] !== "'")) say(name, src, t, s, 'code');
    else if (word[0] === "'") { if (!has(s, /^string/)) say(name, src, t, s, 'a letter'); }
    else if (t.k === 'int' || t.k === 'float') { if (!has(s, /^constant\.numeric/) || !has(top[t.end - 1], /^constant\.numeric/)) say(name, src, t, s, 'a number'); }
    else if (/^[a-z]/.test(t.k) && t.k !== 'id') { if (!has(s, KEY)) say(name, src, t, s, 'a keyword'); }
    else if (t.k === 'id' && /^[A-Z]/.test(word)) { if (!has(s, /^entity\.name\.type/)) say(name, src, t, s, 'a type'); }
    else if (t.k === 'id') { // words such as `key` and `where` are keywords in some places only: fields and variables may be called that
      const prev = ts[i - 1]?.k, next = ts[i + 1]?.k; if ((prev === '.' || prev === 'let' || prev === 'var' || prev === 'const' || prev === 'fn' || next === ':' || next === '=') && word !== 'key' && has(s, KEY)) say(name, src, t, s, 'a name');
      if ((prev === ':' || prev === '->') && /^(int|float|bool|text|byte|i32|f32)$/.test(word) && next !== ')' && next !== '.' && !has(s, /^support\.type/)) say(name, src, t, s, 'a type');
      if (prev === 'fn' && !has(s, /^entity\.name\.function/)) say(name, src, t, s, 'the name of a function');
    }
  });
}
// words that only mean something in their place
for (const [src, words] of [['table T { id: int key, n: text = "" }', ['key']], ['table A { bs: back B.a }', ['back']], ['pub pure fn f() -> int = 1', ['pub', 'pure']], ['use a as b, C from "x.rv"', ['use', 'as', 'from']], ['for x in T where x.n > 1 order by x.n desc { }', ['where', 'order', 'by', 'desc']], ['clear T', ['clear']], ['print([x.n for x in T where let y = x.next order by x.n desc])', ['where', 'order', 'by', 'desc']]])
  for (const w of words) { n++; const p = src.search(new RegExp(`\\b${w}\\b`)), s = colours(src)[p]; if (!has(s, KEY)) say('special words', src, { pos: p, end: p + w.length }, s, 'a keyword'); }
for (const src of ['let key = 1', 'print(order, by, desc)', 'x.back = y.where', 'let from = 2; use_it(as_is)', 'let pub_ = pure']) { n++; const c = colours(src), i = c.findIndex((s, i) => has(s, KEY) && !/\b(let|=)/.test(src.slice(src.lastIndexOf(' ', i) + 1, i + 3)) && /\w/.test(src[i])); if (i >= 0) say('names', src, { pos: i, end: i + 1 }, c[i], 'a name'); }
{ const src = 'let s = "a {f("b") + g({1}):>5.1} c \\{ d" // e', c = colours(src), is = (w, re) => { n++; const p = src.indexOf(w); if (!has(c[p], re)) say('a text with code in it', src, { pos: p, end: p + 1 }, c[p], String(re)); }; is('f(', /^entity\.name\.function/); is('"b', /^string/); is(':>5', /placeholder/); is('c \\', /^string/); is('\\{', /escape/); is('// e', /^comment/); }
{ const have = new Set(/\(\?:(print\|[^)]*)\)/.exec(fs.readFileSync(at, 'utf8'))[1].split('|')), want = new Set([...BUILTINS].filter(w => !/^(int|i32|byte|float|f32|bool|text)$/.test(w))); n++; const odd = [...have].filter(w => !want.has(w)), gone = [...want].filter(w => !have.has(w)); if (odd.length || gone.length) { bad++; console.log(`built-in functions in the colours but not in Relva: ${odd.join(' ') || '-'}. The other way round: ${gone.join(' ') || '-'}`); } }
console.log(bad ? `${bad} of ${n} words have the wrong colour` : `${n} words in ${programs.length - skipped} programs have the right colour`); process.exit(bad ? 1 : 0);
