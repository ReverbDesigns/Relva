// Relva: lexer and parser.  Source text -> plain-object syntax tree.
import { constant, fieldLike, goesOn, inside, method, noBlock, noValue, FOLLOWS, HOLDERS } from './habits.js';

export class RelvaError extends Error {
  constructor(msg, pos, hint) {
    super(msg);
    this.pos = pos;
    this.hint = hint;
  }
}

// The compiler goes down into a program with functions that call themselves. How deep that can go depends on the
// browser
export const tooDeep = e => /call stack|too much recursion/i.test(e?.message);
export const nested = pos =>
  new RelvaError(
    'this is nested too deeply for the compiler',
    pos,
    'give a part of it a name with `let`, or move it into a function of its own',
  );

const KW = new Set(
  (
    'table struct enum fn let var if else match for in while break continue return new delete ' +
    'commit attempt reject par and or not none true false mut const'
  ).split(' '),
);
const OPS = [
  '..=',
  '<<=',
  '>>=',
  '->',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '<<',
  '>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '|=',
  '&=',
  '^=',
  '??',
  '?.',
  '..',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
  '=',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  ',',
  ':',
  ';',
  '.',
  '?',
  '!',
  '|',
  '&',
  '^',
  '~',
  '_',
];

// habits from other languages that can't mean anything here, what to write instead, and the sign to go on with
const HABITS = [
  [/&&/y, 'use `and`', 'and'],
  [
    /::/y,
    (line, x) =>
      /^(String|str|string)$/.test(x)
        ? 'a text is only `"..."`, with nothing around it'
        : /^(Vec|vector|HashMap|Map)$/.test(x)
          ? 'a list is `[1, 2]`, and an empty one is `var xs: [int] = []`'
          : `leave out what stands in front of it, together with the \`::\``,
  ],
  [/\|\|/y, 'use `or`', 'or'],
  [/\+\+(?=[ \t]*["\w([])/y, 'texts and lists are joined with one `+`', '+'],
  [
    /\+\+/y,
    (line, x) => (/\bfor\b/.test(line) ? 'a loop over numbers is `for i in 0..10 { ... }`' : `write \`${x} += 1\``),
  ],
  [
    /--(?=[ \t\r]*([\n;)}]|\/\/|$))/y,
    (line, x) =>
      /\bfor\b/.test(line)
        ? 'a loop that counts down is `for i in 0..10 order by i desc { ... }`'
        : `write \`${x} -= 1\``,
  ],
  [
    /:=/y,
    line =>
      /^\s*for\b/.test(line)
        ? 'a loop is `for x in xs { ... }`, or `for i, x in xs { ... }` with the index'
        : 'write `let n = 1` for something new, or `var n = 1` if it changes later. Then `n = 2` changes it',
    '=',
  ],
  [/===/y, 'write `==`', '=='],
  [/!==|<>/y, 'write `!=`', '!='],
  [/\*\*/y, 'write `pow(2.0, 3.0)`', '*'],
  [/\/\*/y, 'a comment starts with `//` and ends with the line'],
  [/#[ \t]*(include|import)\b/y, 'nothing has to be brought in for `print` and the like. Leave this line out'],
  [/#[ \t]*define\b/y, 'a fixed value is `const size = 10`'],
  [/#/y, 'a comment starts with `//`'],
];
const GLUED = /[A-Za-z_]\w*/y; // what stands right behind a number
// characters that a keyboard, a word processor or a web page puts in place of plain ones
const PLAIN = new Map([
  ...[...'“”„‟«»″'].map(c => [c, '`"`']),
  ...[...'‘’‚‛′´'].map(c => [c, '`\'`, or `"` for a text']),
  ...[...'–—−‐‑'].map(c => [c, '`-`']),
  ...[...'×∗·'].map(c => [c, '`*`']),
  ['÷', '`/`'],
  ['≤', '`<=`'],
  ['≥', '`>=`'],
  ['≠', '`!=`'],
  ['→', '`->`'],
  ['⇒', '`=>`'],
  ['…', '`..`'],
  ['；', '`;`'],
  ['，', '`,`'],
  ['：', '`:`'],
  ['（', '`(`'],
  ['）', '`)`'],
]);

// With a list for `notes`, a mistake goes in there, and the words go on as if the right thing had been written. If
// nobody can tell what that is, the mistake is marked as `vague`, and the parser doesn't say anything about this line
export function lex(src, base = 0, notes = null) {
  const toks = [],
    n = src.length;
  let i = src[0] === '\ufeff' ? 1 : 0, // some editors put this in front of a file, and nobody sees it
    nl = false;
  const fail = (m, p, h, vague) => {
    const e = new RelvaError(m, base + p, h);
    if (!notes) throw e;
    // `a && b && c` is said once
    const last = notes.at(-1);
    if (last?.message === m && last.lexed && !src.slice(last.pos - base, p).includes('\n')) {
      last.vague ||= vague;
      return;
    }
    notes.push(Object.assign(e, { lexed: true, vague }));
  };
  // It is certain what was meant by the last mistake, so what follows is just the program that somebody wanted
  const certain = () => (notes.at(-1).certain = true);
  // behind the text that begins at `p`, or at the end of the line if nothing closes it there
  const behind = (p, marks) => {
    let j = p + 1;
    while (j < n && src[j] !== '\n' && !marks.includes(src[j])) j += src[j] === '\\' ? 2 : 1;
    const found = j < n && src[j] !== '\n';
    i = Math.min(found ? j + 1 : j, n);
    return found;
  };
  const push = (t, p) => {
    t.pos = base + p;
    t.end = base + i;
    t.nl = nl;
    nl = false;
    toks.push(t);
  };
  while (i < n) {
    const c = src[i],
      p = i;
    if (c === '\n') {
      nl = true;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (/[A-Za-z_]/.test(c) && !(c === '_' && !/[A-Za-z0-9_]/.test(src[i + 1] || ' '))) {
      while (i < n && /[A-Za-z0-9_]/.test(src[i])) i++;
      const w = src.slice(p, i);
      push(KW.has(w) ? { k: w } : { k: 'id', v: w }, p);
      continue;
    }
    if (/[0-9]/.test(c)) {
      if (c === '0' && /[xb]/.test(src[i + 1] || '')) {
        i += 2;
        while (/[0-9a-fA-F_]/.test(src[i] || '')) i++;
        let v;
        try {
          v = BigInt(src.slice(p, i).replace(/_/g, ''));
        } catch {
          fail('that number is not valid', p);
          v = 0n;
        }
        if (v >> 64n) fail('this number does not fit in an `int`', p);
        push({ k: 'int', v: BigInt.asIntN(64, v) }, p);
        continue;
      }
      while (/[0-9_]/.test(src[i] || '')) i++;
      let fl = false;
      if (src[i] === '.' && /[0-9]/.test(src[i + 1] || '')) {
        fl = true;
        i++;
        while (/[0-9_]/.test(src[i] || '')) i++;
      }
      if (/[eE]/.test(src[i] || '') && /[0-9+-]/.test(src[i + 1] || '')) {
        fl = true;
        i += 2;
        while (/[0-9]/.test(src[i] || '')) i++;
        if (!/[0-9]/.test(src[i - 1])) fail('this number stops after the `e`', p, 'for example `1e6` for a million');
      }
      const s = src.slice(p, i).replace(/_/g, '');
      if (!fl && BigInt(s) > 9223372036854775807n) fail('this number does not fit in an `int`', p);
      if (fl && Number(s) === Infinity) fail('this number does not fit in a `float`', p);
      if (src[i] === '.' && /[^.\w]/.test(src[i + 1] || ' ')) {
        fail('this number stops after the `.`', p, `write \`${s}.0\``);
        certain();
        fl = true;
        i++;
      }
      GLUED.lastIndex = i;
      const w = GLUED.exec(src)?.[0];
      if (w && !KW.has(w) && !/^(where|order|desc|from)$/.test(w)) {
        fail(`\`${src.slice(p, i) + w}\` is neither a number nor a name`, p, 'a name begins with a letter', true);
        i += w.length;
      }
      push(fl ? { k: 'float', v: Number(s) } : { k: 'int', v: BigInt(s) }, p);
      continue;
    }
    if (c === '"') {
      i++;
      push({ k: 'str', parts: str() }, p);
      continue;
    }
    if (c === "'") {
      i++;
      let ch = src[i++];
      if (ch === '\\') ch = esc();
      if (ch === null || src[i] !== "'" || ch === undefined) {
        // `&'a str` from Rust
        const name = /[&<]/.test(src[p - 1] || '') && /^'\w+(?!\w*')/.exec(src.slice(p, p + 40)),
          whole = behind(p, "'");
        if (ch !== null) fail("a character looks like 'a'", p, 'a text stands between two `"`', !whole || !!name);
        if (name) i = p + name[0].length;
        else {
          push({ k: 'str', parts: [src.slice(p + 1, i - whole)] }, p);
          if (whole && ch !== null && !/\\/.test(src.slice(p, i))) certain();
        }
        continue;
      }
      i++;
      const code = ch.codePointAt(0);
      if (code > 127) fail('character literals are single bytes; use text for this one', p);
      push({ k: 'int', v: BigInt(code) }, p);
      continue;
    }
    const habit = HABITS.find(([re]) => ((re.lastIndex = i), re.test(src)));
    if (habit) {
      const [re, h, instead] = habit;
      re.lastIndex = i;
      const m = re.exec(src);
      const line = src.slice(src.lastIndexOf('\n', p) + 1, p),
        word = /(\w+)\s*$/.exec(line)?.[1] ?? 'n';
      const loop = /\bfor\b/.test(line) && /^(:=|\+\+|--)$/.test(m[0]); // `for (i = 0; i < 9; i++)` is one mistake
      if (!loop || !notes?.some(e => e.pos >= base + p - line.length))
        fail(`there is no \`${m[0]}\` in Relva`, p, typeof h === 'string' ? h : h(line, word), loop);
      i += m[0].length;
      if (instead) {
        push({ k: instead }, p);
        if (!/:=|\*/.test(m[0])) certain(); // `:=` makes a variable too, and `**` is a function here
      } else if (m[0] === '::') {
        // `Part::new(...)` goes on as `new(...)`, where `new` is only a name
        if (toks.at(-1)?.k === 'id' && toks.at(-1).end === base + p) nl ||= toks.pop().nl;
        else notes.at(-1).vague = true;
        const name = /^\w+/.exec(src.slice(i, i + 200))?.[0];
        if (name) push({ k: 'id', v: name }, ((i += name.length), p));
        if (/^\s*use\b/.test(line)) notes.at(-1).vague = true;
      } else if (m[0][0] === '#') {
        while (i < n && src[i] !== '\n') i++;
        certain();
      } else if (m[0] === '/*') {
        const end = src.indexOf('*/', i);
        nl ||= end > 0 && src.slice(i, end).includes('\n');
        i = end < 0 ? n : end + 2;
        if (end > 0) certain();
      } else if (!loop && /^[ \t\r]*(\n|;|\}|\/\/|$)/.test(src.slice(i, i + 200)) && !nl) {
        push({ k: m[0][0] + '=' }, p);
        push({ k: 'int', v: 1n }, p);
        certain();
      }
      continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (!op) {
      strange(p);
      continue;
    }
    i += op.length;
    push({ k: op }, p);
  }
  toks.push({ k: 'eof', pos: base + n, end: base + n, nl: true });
  return toks;

  function strange(p) {
    const c = String.fromCodePoint(src.codePointAt(p)),
      code = c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    if (/[\p{C}\p{Z}]/u.test(c))
      fail(
        `there is a character here that can't be seen (U+${code})`,
        p,
        'delete it, and type a space if one belongs there',
      );
    else if (c === '`') {
      const to = src.indexOf(c, p + 1),
        value = /\$\{(\w+)/.exec(src.slice(p, to < 0 ? n : to));
      fail(
        'a text stands between two `"`, not between backticks',
        p,
        value ? `a value in it needs no \`$\`: \`"{${value[1]}}"\`` : undefined,
      );
      if (to > 0)
        i = to + 1; // such a text may have several lines
      else notes.at(-1).vague = !behind(p, c);
      const text = src.slice(p + 1, i - 1);
      push({ k: 'str', parts: [text] }, p);
      if (!notes.at(-1).vague && !/[{\\]/.test(text)) certain();
      return;
    } else if (/\p{L}|\p{M}|\p{Extended_Pictographic}/u.test(c)) {
      fail(
        `a name can't have \`${c}\` in it`,
        p,
        'names are made of the letters a to z, digits and `_`. In a text, everything goes',
      );
      // the rest of the name, and what stands in front of it
      i += /^(?:[\p{L}\p{M}\p{Extended_Pictographic}\w\u200d])+/u.exec(src.slice(p, p + 200))[0].length;
      const last = toks.at(-1);
      if (last?.k === 'id' && last.end === base + p) last.end = base + i;
      else push({ k: 'id', v: 'it' }, p);
      return;
    } else {
      const quote = ['“”„‟«»″"', '‘’‚‛′´'].find(q => q.includes(c)),
        sign = !quote && PLAIN.get(c)?.slice(1, -1);
      fail(`I don't know the character \`${c}\``, p, PLAIN.has(c) ? `use ${PLAIN.get(c)}` : undefined, !quote && !sign);
      if (quote) {
        notes.at(-1).vague = !behind(p, quote);
        const text = src.slice(p + 1, i - 1);
        push({ k: 'str', parts: [text] }, p);
        if (!notes.at(-1).vague && !/[{\\]/.test(text)) certain();
        return;
      }
      if (sign) {
        i += c.length;
        push({ k: sign }, p);
        certain();
        return;
      }
    }
    i += c.length;
  }
  // `null` after a mistake
  function esc() {
    const e = src[i++];
    if (e === 'u' && src[i] === '{') {
      const m = /^\{([0-9a-fA-F]{1,6})\}/.exec(src.slice(i, i + 8)),
        v = m ? parseInt(m[1], 16) : -1;
      if (v < 0 || v > 0x10ffff || (v >= 0xd800 && v < 0xe000)) return (fail('write unicode as \\u{1F600}', i), null);
      i += m[0].length;
      return String.fromCodePoint(v);
    }
    const m = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', '"': '"', "'": "'", '{': '{', '}': '}' }[e];
    if (m === undefined) return (fail(`\\${e ?? ''} is not an escape I know`, i - 1), null);
    return m;
  }
  function str() {
    const parts = [];
    let cur = '';
    const start = i - 1,
      // after a mistake: the text ends at the next quote
      broken = (...what) => {
        fail(...what);
        return rest();
      },
      rest = () => {
        if (!behind(start, '"')) notes.at(-1).vague = true;
        return [''];
      };
    for (;;) {
      if (i >= n || src[i] === '\n') {
        fail(
          'this text is missing its closing quote',
          start,
          'end it on the same line, and write `\\n` where a new line should start',
          true,
        );
        behind(start, ''); // `{ }` may have led further
        // a text over several lines, as in Python
        const end = src.startsWith('""', start - 2) ? src.indexOf('"\""', i) : -1;
        if (end > 0) i = end + 3;
        return [''];
      }
      const c = src[i++];
      if (c === '"') {
        if (cur || !parts.length) parts.push(cur);
        return parts;
      }
      if (c === '\\') {
        const e = esc();
        if (e === null) return rest();
        cur += e;
        continue;
      }
      if (c !== '{') {
        cur += c;
        continue;
      }
      const p0 = i;
      let depth = 0,
        colon = -1;
      for (; ; i++) {
        if (i >= n || src[i] === '\n') {
          fail('this `{` in the text is never closed', p0 - 1, 'write \\{ for a plain brace', true);
          behind(start, ''); // up to the last quote, because the others may belong to a text in the `{ }`
          i = Math.max(src.lastIndexOf('"', i - 1), start) + 1;
          return [''];
        }
        const d = src[i];
        if (d === '"') {
          i++;
          while (i < n && src[i] !== '"') {
            if (src[i] === '\\') i++;
            i++;
          }
          continue;
        }
        if (d === '(' || d === '[' || d === '{') depth++;
        else if (d === ')' || d === ']') depth--;
        else if (d === '}') {
          if (!depth) break;
          depth--;
        } else if (d === ':' && !depth) colon = i;
      }
      let end = i,
        fmt = null;
      if (colon >= 0 && /^[<>]?\d*(\.\d+)?$/.test(src.slice(colon + 1, i)) && i > colon + 1) {
        const m = /^([<>]?)(\d*)(?:\.(\d+))?$/.exec(src.slice(colon + 1, i));
        fmt = {
          left: m[1] === '<',
          width: +(m[2] || 0),
          prec: m[3] === undefined ? -1 : +m[3],
          zeros: /^0\d/.test(m[2]),
        };
        end = colon;
        if (fmt.prec > 17) return broken('at most 17 decimals', colon + 1);
        if (fmt.zeros && fmt.left)
          return broken(
            'zeros behind a number would make it another number',
            colon + 1,
            'leave out the `<` or the `0`',
          );
      }
      const line = notes ? src.slice(p0, end).indexOf('\n') : -1;
      if (line >= 0) {
        // a quote is missing in here, and the parser says so when it gets there
        parts.push({ src: src.slice(p0, p0 + line), base: base + p0, fmt: null });
        i = p0 + line;
        return parts;
      }
      if (!src.slice(p0, end).trim())
        return broken(
          'this `{}` is empty',
          p0 - 1,
          'the value stands inside of it: `"{name}: {n}"`. A plain brace is `\\{`',
        );
      if (cur) parts.push(cur);
      cur = '';
      parts.push({ src: src.slice(p0, end), base: base + p0, fmt });
      i++;
    }
  }
}

const PREC = {
  or: 1,
  and: 2,
  '==': 4,
  '!=': 4,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  in: 4,
  '??': 5,
  '+': 7,
  '-': 7,
  '|': 7,
  '^': 7,
  '*': 8,
  '/': 8,
  '%': 8,
  '&': 8,
  '<<': 8,
  '>>': 8,
};
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '|=', '&=', '^=', '<<=', '>>=']);
const NAMES = { id: 'a name', int: 'a number', float: 'a number', str: 'text', eof: 'the end of the file' };
// what can't go on with an expression in brackets. If one of these begins the next line, the bracket was never closed
const BEGINS = new Set(
  '} eof table struct enum fn let var for while break continue return delete commit reject par const'.split(' '),
);
// what a value or a line can end with
const WHOLE = new Set(
  'id int float str true false none ) ] { } ? ! _ ; , break continue return commit reject'.split(' '),
);
// what goes on with the line above
const BELOW = new Set('. ?. , ) ] => -> = : | and or in mut * / % + == != <= >= < > ??'.split(' '));
const show = t => (NAMES[t.k] ? (t.k === 'id' ? `\`${t.v}\`` : NAMES[t.k]) : `\`${t.k}\``);
const upper = s => /^[A-Z]/.test(s);

// With a list for `notes`, a mistake goes in there, and the parser goes on behind it. What it returns then has holes,
// so it is only good for finding more mistakes. `outer`: the parser of the text that this is a part of
class Parser {
  constructor(src, base, notes = null, outer = null) {
    this.t = lex(src, base, notes);
    this.src = src;
    this.base = base;
    this.notes = notes;
    this.outer = outer;
    // the lines that something was said about, and those where nobody knows what was meant
    this.said = outer?.said ?? Object.assign(new Set(), { n: 0 });
    this.vague = outer?.vague ?? new Set();
    this.level = 0; // how many blocks this is in
    this.after = -1; // the word behind the last statement with a mistake
    this.shaken = false; // may a mistake have hidden a `{` or a `}`?
    this.lost = new Map(); // how far lines are indented whose `{` is missing, and how many of them there are
    this.gap = null; // a `{` that seems to have no `}` of its own
    this.i = 0;
    this.depth = 0;
    this.says = false;
  }
  get p() {
    return this.t[this.i];
  }
  at(k) {
    return this.t[this.i].k === k;
  }
  word(w) {
    const t = this.p;
    return t.k === 'id' && t.v === w;
  }
  fail(m, h, t = this.p) {
    throw new RelvaError(m, t.pos, h);
  }
  // like `fail`, but the parser knows what was meant, and goes on
  slip(m, h, t) {
    const e = new RelvaError(m, t.pos, h);
    if (!this.notes) throw e;
    this.note(e, this.i);
  }
  // ---- after a mistake
  // Does one statement, field or arm. If there is a mistake in it, goes on behind it. `arm`: it may end with a `,`
  carry(f, arm) {
    if (!this.notes) return f();
    const s = this.i,
      { depth, says, loop, end } = this;
    try {
      return f();
    } catch (e) {
      if (!(e instanceof RelvaError)) throw e;
      Object.assign(this, { depth, says, loop, end });
      this.note(e, s, arm);
      this.skip(s, arm);
      this.after = this.i;
    }
  }
  // Which line is this in? Counted from the beginning of the file, also for a part of a text
  line(pos) {
    if (this.outer) return this.outer.line(pos);
    if (!this.starts) {
      this.starts = [0];
      for (let i = -1; (i = this.src.indexOf('\n', i + 1)) >= 0;) this.starts.push(i + 1);
    }
    let a = 0,
      b = this.starts.length;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (this.starts[m] <= pos - this.base) a = m;
      else b = m;
    }
    return a;
  }
  // Keeps a mistake in the statement that begins with word `s`, unless it may only follow from an earlier one. In
  // doubt, it says one thing less: nothing about a line where nobody knows what was meant, and only one thing about
  // each line
  note(e, s, arm) {
    const { notes, said, vague } = this,
      at = this.line(e.pos);
    for (; said.n < notes.length; said.n++) {
      const x = notes[said.n];
      if (!x.lexed) said.add(this.line(x.pos));
      else if (x.vague) vague.add(this.line(x.pos));
    }
    if (notes.length) {
      if (!arm && this.stray(s, e)) {
        this.shaken = true;
        return;
      }
      // the last thing said may be the reason why a pair isn't complete
      if (e.brackets && (this.shaken || vague.size || s === this.after || notes.some(x => x.pos > e.pos))) return;
      if (said.has(at)) return;
      const to = this.line(Math.max(this.t[Math.max(this.i - 1, s)].pos, e.pos));
      if (vague.size) for (let l = this.line(this.t[s].pos); l <= to; l++) if (vague.has(l)) return;
    }
    notes.push(e);
    if (e.brackets || this.at('{') || this.at('}')) this.shaken = true;
  }
  // Does this belong to something in front of it that was refused? An arm without its `match`, a field without its
  // table, a line of a list, or the end of something in brackets
  stray(s, e) {
    const { t } = this,
      row = !!e?.row && this.i - s < 3;
    if (FOLLOWS.has(t[s].v) || t[s].k === ')' || t[s].k === ']') return true;
    if (row && this.holder !== undefined && this.column(t[s]).indent > this.holder) return true;
    if (KW.has(t[s].k) && !['none', 'true', 'false'].includes(t[s].k)) return false;
    for (let j = s, round = 0; t[j].k !== 'eof' && (j === s || !t[j].nl); j++) {
      const k = t[j].k;
      if (k === '(' || k === '[') round++;
      else if (k === ')' || k === ']') round--;
      else if (k === '=>' && !round) return true;
      else if (k === '{' || ASSIGN.has(k)) return false;
    }
    return row;
  }
  // Goes to where the next statement begins, or to the end of this block. A block on the way is read, because it can
  // hold more mistakes, and a value in `{ }` is not. It stays in the statement while a round bracket is open and the
  // lines are indented more than its first one
  skip(s, arm) {
    const { t } = this,
      from = this.column(t[s]).indent,
      kind = this.declared(s).k;
    let holds = this.holds(s);
    if (holds) this.holder = from;
    let round = 0,
      of = null; // `match` or `struct`, if the next block belongs to one
    for (let j = s, out = []; j < this.i; j++) {
      const k = t[j].k;
      if (k === 'match' || k === 'struct') of = k;
      else if (k === '{') of = null;
      if (k === '(' || k === '[') round++;
      else if ((k === ')' || k === ']') && round) round--;
      else if (k === '{') round = (out.push(round), 0);
      else if (k === '}' && out.length) round = out.pop();
    }
    for (;;) {
      const x = t[this.i],
        k = x.k;
      if (k === 'eof') return;
      if (x.nl && this.i > s && k !== '{' && !BELOW.has(k))
        if (!round || BEGINS.has(k) || this.top() || this.column(x).indent <= from) return;
      if (k === '}' && (this.i > s || !this.level)) {
        if (this.i > s) return;
      } else if ((k === ';' || (k === ',' && arm)) && !round) {
        this.i++;
        return;
      } else if (k === '{') {
        try {
          if (kind === 'table') this.fields('Table');
          else if (kind === 'struct') this.fields('Struct');
          else if (kind === 'enum') this.variants();
          else if (holds) this.members();
          else if (of === 'match') this.arms();
          else if (of === 'struct' || this.value(this.i)) this.i = this.mate(this.i);
          else this.block();
        } catch (e) {
          if (!(e instanceof RelvaError)) throw e;
          this.note(e, s);
          return;
        }
        of = null;
        holds = false;
        continue;
      }
      if (k === 'match' || k === 'struct') of = k;
      if (k === '(' || k === '[') round++;
      if ((k === ')' || k === ']') && round) round--;
      this.i++;
    }
  }
  // is this a class or the like?
  holds(s) {
    for (let j = s, t = this.t; j < s + 5 && t[j] && (j === s || !t[j].nl); j++) if (HOLDERS.has(t[j].v)) return true;
    return false;
  }
  // Does this `{` begin a value from another language, and not a block?
  value(j) {
    const [a, b, c] = [-1, 1, 2].map(n => this.t[j + n] ?? {});
    if (b.k === '}' || b.k === '{' || b.k === '..') return true;
    if (['id', 'str', 'int', 'float'].includes(b.k) && [':', ',', 'for'].includes(c.k) && !c.nl) return true;
    return ['=', '(', ',', '[', ':', 'return'].includes(a.k);
  }
  // the word behind the `}` that belongs to the `{` at `j`
  mate(j) {
    if (!this.mates) {
      const open = [];
      this.mates = new Map();
      this.t.forEach((t, i) => {
        if (t.nl && /^(fn|table|struct|enum)$/.test(t.k) && this.column(t).indent === 0) open.length = 0;
        if (t.k === '{') open.push(i);
        if (t.k === '}' && open.length) this.mates.set(open.pop(), i + 1);
      });
    }
    if (!this.mates.has(j)) this.shaken = true;
    return this.mates.get(j) ?? j + 1;
  }
  // the inside of a class or the like: functions, and lines that Relva has nothing like
  members() {
    const open = this.t[this.i++];
    while (!this.ends(open)) {
      if (this.word('pub') && this.top()) this.i++;
      if (this.at('fn')) this.carry(() => this.fn());
      else this.skip(this.i);
    }
  }
  eat(k) {
    if (this.at(k)) return this.t[this.i++];
    return null;
  }
  eatWord(w) {
    if (this.word(w)) return this.t[this.i++];
    return null;
  }
  need(k, what, h) {
    return this.eat(k) || this.missing(what || '`' + k + '`', h);
  }
  // If the line ends too early, the mistake is at its end, and not where the next one begins. `begin`: this may be the
  // beginning of something new. Then it only counts if the line before can't end like this
  missing(what, h, begin) {
    const t = this.p,
      last = this.t[this.i - 1];
    if (!t.nl || !last || (begin && WHOLE.has(last.k))) this.fail(`expected ${what} here, found ${show(t)}`, h);
    const w = this.src.slice(last.pos - this.base, last.end - this.base);
    throw new RelvaError(`expected ${what} after \`${w.length > 30 ? '…' + w.slice(-29) : w}\``, last.end, h);
  }
  // the end of what the bracket `open` began
  close(k, open, what, h) {
    if (this.eat(k)) return;
    const t = this.p,
      loop = this.loop?.pos > open.pos && this.loop.nl; // a `for` on a line of its own, and now a `{`: that was no list
    if ((t.nl && (BEGINS.has(t.k) || this.top())) || (t.k === '{' && loop)) this.unclosed(open);
    this.missing(what || '`' + k + '`', h);
  }
  // before the next value between the brackets that `open` began
  going(open) {
    if (this.p.nl && (BEGINS.has(this.p.k) || this.top())) this.unclosed(open);
  }
  unclosed(open) {
    const end = { '(': ')', '[': ']', '{': '}' }[open.k];
    this.pairs(`this \`${open.k}\` is never closed`, `put a \`${end}\` where it ends`, open, open.k === '{');
  }
  // About something that has no other half. After a mistake that may have hidden a `{` or a `}`, nobody can tell
  pairs(m, h, t = this.p, brackets = true) {
    throw Object.assign(new RelvaError(m, t.pos, h), { brackets });
  }
  // how far the line is indented that this word is in, and whether the word is the first one there
  column(t) {
    const at = t.pos - this.base,
      from = this.src.lastIndexOf('\n', at - 1) + 1,
      n = this.src.slice(from).search(/\S/);
    return { indent: n, first: from + n === at };
  }
  // does a declaration begin here?
  top() {
    return /^(fn|table|struct|enum)$/.test(this.declared(this.i).k);
  }
  // the word that says what a declaration makes, behind `pub`, `pure` and `lasting`
  declared(i) {
    if (this.t[i].v === 'pub') i++;
    const v = this.t[i]?.v,
      next = this.t[i + 1];
    return (v === 'lasting' && next?.k === 'table') || (v === 'pure' && next?.k === 'fn') ? next : this.t[i];
  }
  // Whether the block of `open` ends here. A `}` that stands further to the left than the line of its `{` was meant for
  // another one, and this one was forgotten
  // `fields`: does a field of a table, a variant or an arm of a `match` begin here?
  ends(open, fields) {
    const t = this.p;
    // After a mistake, a line that is no field shows that the `}` is missing
    if (fields && this.notes?.length && t.nl && t.k !== '}' && !fields())
      if (KW.has(t.k) || this.column(t).indent <= this.column(open).indent) return (this.shaken = true);
    if (t.k === 'eof' || (t.nl && this.top() && this.column(t).indent === 0)) this.unclosed(this.gap || open);
    if (t.k !== '}') return false;
    const c = this.column(t),
      from = this.column(open).indent;
    if (c.first && c.indent > from && this.lost.get(c.indent)) {
      this.lost.set(c.indent, this.lost.get(c.indent) - 1);
      this.i++;
      return this.ends(open, fields);
    }
    if (c.first && c.indent < from) this.gap ??= open;
    this.i++;
    return true;
  }
  name(what = 'a name') {
    const t = this.p;
    if (t.k === 'id') {
      this.i++;
      return t;
    }
    return this.missing(what, KW.has(t.k) && !t.nl ? `\`${t.k}\` is a reserved word` : undefined, true);
  }
  lower(what) {
    const t = this.name(what);
    if (upper(t.v))
      this.slip(
        `${what} should start with a lowercase letter`,
        `capitals are for tables and types: \`${t.v === t.v.toUpperCase() ? t.v.toLowerCase() : t.v[0].toLowerCase() + t.v.slice(1)}\``,
        t,
      );
    return t;
  }
  cap(what) {
    const t = this.name(what);
    if (!upper(t.v))
      this.slip(`${what} should start with a capital letter`, `\`${t.v[0].toUpperCase() + t.v.slice(1)}\``, t);
    return t;
  }
  // ---- items
  program() {
    const items = [],
      top = [];
    while (!this.at('eof')) {
      if (!this.eat(';')) this.carry(() => this.item(items, top));
    }
    return { items, top };
  }
  item(items, top) {
    if (this.word('use') && this.t[this.i + 1].k === 'id') items.push(this.use());
    else {
      const pub =
          this.word('pub') &&
          !this.t[this.i + 1].nl &&
          (['table', 'struct', 'enum', 'fn', 'const'].includes(this.t[this.i + 1].k) ||
            (this.t[this.i + 1].v === 'pure' && this.t[this.i + 2].k === 'fn') ||
            (this.t[this.i + 1].v === 'lasting' && !this.t[this.i + 2].nl))
            ? this.t[this.i++]
            : null,
        t = this.p,
        had = items.length;
      if (this.at('table')) items.push(this.record('Table'));
      else if (this.word('lasting') && this.lasts()) {
        this.i++;
        items.push({ ...this.record('Table'), lasting: true });
      } else if (this.at('struct')) items.push(this.record('Struct'));
      else if (this.at('enum')) items.push(this.enum());
      else if (this.at('fn') || (this.word('pure') && this.t[this.i + 1].k === 'fn')) items.push(this.fn());
      else if (this.at('const')) {
        this.i++;
        const n = this.lower('a constant name');
        this.need('=', undefined, constant(n.v, this.p, this.t[this.i + 1], this.t[this.i + 2]));
        items.push({ k: 'Const', name: n.v, e: this.expr(), pos: n.pos });
        this.end();
      } else top.push(this.stmt());
      if (pub) items[had].pub = true;
      if (this.p === t) this.fail(`I didn't expect ${show(t)} here`);
    }
  }
  // use Circle, area as circle_area from "shapes.rv"
  use() {
    const pos = this.p.pos,
      names = [];
    this.i++;
    do {
      const n = this.name(),
        as = this.eatWord('as') ? this.name() : n;
      if (upper(n.v) !== upper(as.v))
        this.fail(`\`${n.v}\` and \`${as.v}\` have to start the same way`, 'capitals are for tables and types', as);
      names.push({ name: n.v, as: as.v, pos: n.pos, asPos: as.pos });
    } while (this.eat(','));
    if (!this.eatWord('from'))
      this.fail(`expected \`from\` here, found ${show(this.p)}`, 'for example `use area from "shapes.rv"`');
    const f = this.need('str', 'a file name in quotes');
    if (f.parts.some(p => typeof p !== 'string')) this.fail('a file name has to be plain text', undefined, f);
    this.end();
    return { k: 'Use', names, path: f.parts.join(''), pathPos: f.pos, pos };
  }
  // Does this `lasting` belong to a table? Otherwise it is only a name, unless something else is declared behind it
  lasts() {
    const [, a, b] = [0, 1, 2].map(n => this.t[this.i + n] ?? {});
    if (a.nl) return false;
    if (a.k === 'table') return true;
    if (a.v === 'pub' && b.k === 'table') this.fail('`pub` comes before `lasting`', 'write `pub lasting table`');
    if (['struct', 'enum', 'fn'].includes(a.k) || (a.v === 'pub' && b.k !== undefined && !b.nl))
      this.fail('only a table can be `lasting`', 'it promises that no row of the table is ever deleted');
    return false;
  }
  record(kind) {
    this.i++;
    const n = this.cap(`a ${kind.toLowerCase()} name`);
    return { k: kind, name: n.v, fields: this.fields(kind, n.v), pos: n.pos };
  }
  fields(kind, type = 'Thing') {
    const open = this.opens(),
      fields = [];
    while (!this.ends(open, () => this.at('id') && this.t[this.i + 1].k === ':'))
      this.carry(() => this.field(kind, fields, type), true);
    return fields;
  }
  field(kind, fields, type) {
    const inner = method(type, kind === 'Table', this.p, this.t[this.i + 1], this.t[this.i + 2]);
    if (inner) this.fail(`a ${kind.toLowerCase()} has fields, and no functions`, inner);
    if (this.at('const'))
      this.fail('expected a field name here, found `const`', 'a field has a name and a type: `name: text`');
    const f = this.lower('a field name');
    this.need(':', undefined, `a field has a name and a type: \`${fieldLike(f.v, this.p)}\``);
    const o = { name: f.v, pos: f.pos };
    if (this.word('back') && kind === 'Table') {
      this.i++;
      const t = this.cap('a table name');
      this.need('.');
      o.back = { table: t.v, field: this.lower('a field name').v, pos: t.pos };
    } else {
      o.type = this.type();
      if (kind === 'Table' && this.eatWord('key')) o.key = true;
      if (this.eat('=')) o.def = this.expr();
    }
    fields.push(o);
    if (!this.at('}') && !this.eat(',') && !this.eat(';') && !this.p.nl)
      this.fail(`expected a new line or a comma after field \`${o.name}\``);
    while (this.eat(',') || this.eat(';'));
  }
  enum() {
    this.i++;
    const n = this.cap('an enum name');
    return { k: 'Enum', name: n.v, variants: this.variants(), pos: n.pos };
  }
  variants() {
    const open = this.opens(),
      variants = [];
    while (!this.ends(open, () => this.at('id') && upper(this.p.v))) this.carry(() => this.variant(variants), true);
    return variants;
  }
  variant(variants) {
    const v = this.cap('a variant name'),
      fields = [];
    if (this.at('(') && !this.p.nl) {
      const round = this.eat('(');
      while (!this.eat(')')) {
        if (this.p.k === 'id' && this.t[this.i + 1].k === ':') {
          const f = this.lower('a field name');
          this.i++;
          fields.push({ name: f.v, pos: f.pos, type: this.type() });
        } else fields.push({ name: String(fields.length), pos: this.p.pos, type: this.type() });
        if (!this.at(')')) this.close(',', round, '`,` or `)`');
      }
    }
    variants.push({ name: v.v, pos: v.pos, fields });
    while (this.eat(',') || this.eat(';'));
  }
  fn() {
    const pure = !!this.eatWord('pure');
    this.need('fn');
    const n = this.lower('a function name'),
      params = [];
    const open = this.need('(', undefined, `a function has round brackets, even with nothing in them: \`fn ${n.v}()\``);
    while (!this.eat(')')) {
      const mut = !!this.eat('mut'),
        p = this.lower('a parameter name');
      if (params.some(x => x.name === p.v)) this.fail(`\`${p.v}\` is listed twice`, 'give one of them another name', p);
      params.push({ name: p.v, mut, type: this.eat(':') ? this.type() : null, pos: p.pos });
      if (!this.at(')'))
        this.close(
          ',',
          open,
          '`,` or `)`',
          this.at('id')
            ? `the name comes first, and then the type: \`${this.p.v}: ${p.v}\``
            : this.at('=')
              ? 'a parameter has no value of its own: say it in every call'
              : this.at('*')
                ? `there are no pointers. A function that changes what it gets says so: \`mut ${p.v}: ${this.t[this.i + 1].v ?? 'int'}\``
                : this.at('[')
                  ? `a list of \`int\` is \`[int]\`: \`${p.v ?? 'xs'}: [int]\``
                  : undefined,
        );
    }
    const ret = this.eat('->') ? this.type() : null,
      f = { k: 'Fn', name: n.v, params, ret, pure, pos: n.pos };
    if (this.eat('=')) {
      f.expr = this.expr();
      this.end();
    } else
      f.body = this.block(
        !ret && (this.at('id') || (this.at(':') && !this.t[this.i + 1].nl))
          ? 'the type of what it gives back stands after an arrow: `-> int`'
          : undefined,
      );
    return f;
  }
  type() {
    let t;
    const p = this.p;
    if (this.eat('[')) {
      const of = this.type();
      this.need(']', undefined, 'a list of `int` is `[int]`, however long it is');
      t = { k: 'TList', of, pos: p.pos };
    } else if (this.eat('(')) {
      t = this.type();
      this.need(')');
    } else if (this.at('&') || this.at('*'))
      this.fail(
        `there are no ${this.at('&') ? 'references' : 'pointers'} in Relva`,
        `leave out the \`${this.p.k}\`. A function that changes what it gets says so: \`fn f(mut a: int)\`, called as \`f(mut x)\``,
      );
    else t = { k: 'TName', n: this.name('a type').v, pos: p.pos };
    if ((this.at('<') || (this.at('[') && this.t[this.i + 1].k === ']')) && !this.p.nl)
      this.fail(
        `expected the end of the type here, found \`${this.p.k}\``,
        'a list of `int` is `[int]`, and an `int` that may be missing is `int?`',
      );
    while (this.at('?') || this.at('??')) {
      if (this.at('??') || t.k === 'TOpt') this.fail('one `?` is enough');
      this.i++;
      t = { k: 'TOpt', of: t, pos: p.pos };
    }
    return t;
  }
  // ---- statements
  end() {
    if (!this.eat(';') && !this.p.nl && !this.at('}')) this.more();
  }
  // a closing bracket that nothing is open for
  closes(t) {
    if (t.k === '}' || t.k === ')' || t.k === ']')
      this.pairs(
        `this \`${t.k}\` closes nothing`,
        'it is one too many, or the opening one in front of it is missing',
        t,
      );
  }
  more() {
    const [before, last, t, next, then] = [-2, -1, 0, 1, 2].map(n => this.t[this.i + n]);
    this.closes(t);
    const h = goesOn(last, before, t, next, then);
    // a value or a name, and then a `,` or a `:`
    const row = !h && (t.k === ',' || t.k === ':');
    throw Object.assign(new RelvaError(`expected a new line before ${show(t)}`, t.pos, h), { row });
  }
  // the beginning of something in `{ }`
  opens(h) {
    if (!this.at('{')) {
      const { indent } = this.column(this.t[Math.max(this.i - 1, 0)]);
      this.lost.set(indent, (this.lost.get(indent) ?? 0) + 1);
      this.shaken = true;
    }
    return this.need('{', undefined, h);
  }
  block(h) {
    const open = this.opens(h || noBlock(this.p)),
      d = this.depth;
    this.depth = 0;
    this.level++;
    const ss = [];
    try {
      while (!this.ends(open)) {
        if (this.eat(';')) continue;
        ss.push(this.carry(() => this.stmt()));
      }
    } finally {
      this.level--;
    }
    this.depth = d;
    return ss;
  }
  stmt() {
    const t = this.p,
      pos = t.pos;
    switch (t.k) {
      case 'let':
      case 'var': {
        this.i++;
        if (this.at('mut')) this.fail('there is no `let mut` in Relva', 'a variable that may change begins with `var`');
        const n = this.at('_') ? (this.i++, { v: '_', pos }) : this.lower('a variable name');
        const type = this.eat(':') ? this.type() : null;
        if (!this.at('='))
          this.fail(
            `\`${n.v}\` needs a starting value`,
            this.at(',')
              ? 'give every variable a line of its own'
              : this.at('id') && !this.p.nl && !type
                ? `a type stands after a \`:\`, as in \`${n.v}: ${this.p.v} = ...\``
                : 'there are no uninitialized variables: add `= ...`',
          );
        const eq = this.t[this.i++],
          below = this.p.nl,
          init = this.expr(),
          els = this.at('else') ? (this.i++, this.block()) : null;
        if (below && !this.p.nl && !this.at(';') && !this.at('}'))
          throw new RelvaError('expected a value after `=`', eq.end); // what stands on the next line is something else
        this.end();
        return { k: 'Let', name: n.v, mut: t.k === 'var', type, init, els, pos: n.pos, below: below ? eq.end : 0 };
      }
      case 'if':
      case 'match': {
        const e = this.primary();
        if (!this.p.nl && !this.at('}') && !this.at(';') && !this.at('eof')) this.more();
        return { k: 'ExprS', e, pos };
      }
      case 'while': {
        this.i++;
        const conds = this.conds();
        return { k: 'While', conds, body: this.block(), pos };
      }
      case 'par': {
        this.i++;
        if (!this.at('for')) this.fail('`par` goes in front of `for`');
        return this.for(true, pos);
      }
      case 'for':
        return this.for(false, pos);
      case 'return': {
        this.i++;
        const e = this.p.nl || this.at('}') || this.at(';') ? null : this.expr();
        this.end();
        return { k: 'Return', e, pos };
      }
      case 'break':
      case 'continue':
      case 'commit':
        this.i++;
        this.end();
        return { k: t.k[0].toUpperCase() + t.k.slice(1), pos };
      case 'reject': {
        this.i++;
        const e = this.p.nl || ['}', ';', ',', 'eof'].includes(this.p.k) ? null : this.expr();
        if (e) this.says = true;
        this.end();
        return { k: 'Reject', e, pos };
      }
      case 'delete': {
        this.i++;
        const e = this.expr(),
          gens = this.gens();
        this.end();
        return { k: 'Delete', e, gens, pos };
      }
      case 'attempt': {
        const a = this.attempt();
        if (this.eat('else')) a.els = this.block();
        return a;
      }
      case '{':
        return { k: 'Block', body: this.block(), pos };
      case '}':
      case ')':
      case ']':
        return this.closes(t);
      case 'else':
        if (this.lost.get(this.column(t).indent)) {
          // the other half of an `if` whose block was refused
          this.i++;
          return this.at('if') ? this.primary() : this.block();
        }
        this.pairs(
          'there is no `if` in front of this `else`',
          'the block of the `if` has to end with a `}` right before it',
        );
      case 'fn':
      case 'table':
      case 'struct':
      case 'enum':
        this.pairs(`\`${t.k}\` belongs at the top level of the file`);
    }
    if (t.k === 'id' && t.v === 'clear' && this.t[this.i + 1].k === 'id' && !this.t[this.i + 1].nl) {
      this.i++;
      const n = this.cap('a table name');
      this.end();
      return { k: 'Clear', table: n.v, pos };
    }
    const e = this.expr();
    if (ASSIGN.has(this.p.k) && !this.p.nl) {
      const op = this.t[this.i++].k;
      const v = this.expr();
      this.end();
      return { k: 'Assign', place: e, op: op.slice(0, -1), e: v, pos };
    }
    this.end();
    return { k: 'ExprS', e, pos };
  }
  // `says`: does it give an answer, that is, does one of its own `reject`s carry a value?
  attempt() {
    const pos = this.need('attempt').pos,
      up = this.says;
    this.says = false;
    const body = this.block(),
      says = this.says;
    this.says = up;
    return { k: 'Attempt', body, els: null, says, pos };
  }
  for(par, pos) {
    this.need('for');
    const g = this.gen();
    return { k: 'For', par, gen: g, body: this.block(), pos };
  }
  gen() {
    const pos = this.p.pos,
      vars = [this.at('_') ? (this.i++, '_') : this.lower('a loop variable').v];
    if (this.eat(',')) {
      if (this.at('_') && vars[0] !== '_')
        this.fail(
          'expected a loop variable here, found `_`',
          `for the numbers alone, write \`for ${vars[0]} in 0..xs.len { ... }\``,
        );
      const v = this.lower('a loop variable');
      if (v.v === vars[0])
        this.fail(`\`${v.v}\` is listed twice`, 'the first name counts the rounds, the second one is the value', v);
      vars.push(v.v);
    }
    this.need('in', undefined, `a loop is \`for ${vars[0]} in ${this.at('=') ? '0..10' : 'xs'} { ... }\``);
    let src = this.expr();
    if (this.at('..') || this.at('..=')) {
      const op = this.t[this.i++].k;
      src = { k: 'Range', a: src, b: this.expr(), incl: op === '..=', pos: src.pos };
    }
    const g = { vars, src, where: null, order: [], pos };
    if (this.eatWord('where')) {
      const cs = this.conds();
      g.where = cs.length === 1 && !cs[0].name ? cs[0].e : cs;
    } // a list only if a `let` is in it
    if (this.word('by') && !this.p.nl)
      this.fail(
        '`by` needs `order` in front of it',
        `\`order by\` sorts. For the smallest, put what to compare in front, as in \`argmin(${vars[0]}.size for ${vars[0]} in ...)\``,
      );
    if (this.word('order')) {
      this.i++;
      if (!this.eatWord('by')) this.fail('expected `by` after `order`');
      do {
        const e = this.expr();
        g.order.push({ e, desc: !!this.eatWord('desc') });
      } while (this.eat(','));
    }
    return g;
  }
  gens() {
    const gs = [];
    while (this.at('for') && (!this.p.nl || this.depth)) {
      this.loop = this.p;
      this.i++;
      gs.push(this.gen());
    }
    return gs;
  }
  conds() {
    const cs = [];
    do {
      if (this.at('let')) {
        this.i++;
        const n = this.lower('a variable name');
        this.need('=');
        cs.push({ name: n.v, e: this.binary(3), pos: n.pos });
      } else {
        const e = this.expr();
        cs.push({ name: null, e, pos: e.pos });
      }
    } while (this.eat('and'));
    return cs;
  }
  // ---- expressions
  expr() {
    return this.binary(1);
  }
  binary(min) {
    let a;
    if (this.at('not')) {
      const pos = this.p.pos;
      this.i++;
      a = { k: 'Un', op: 'not', e: this.binary(4), pos };
    } else a = this.unary();
    for (;;) {
      const t = this.p,
        pr = PREC[t.k];
      if (!pr || pr < min) return a;
      if (t.nl && !this.depth && (t.k === '-' || t.k === '&')) return a;
      if (t.k === 'and' && this.t[this.i + 1].k === 'let') return a;
      this.i++;
      const b = this.binary(t.k === '??' ? pr : pr + 1);
      if (pr === 4 && a.k === 'Bin' && PREC[a.op] === 4 && !a.paren)
        this.fail('comparisons cannot be chained', 'join them with `and`', t);
      a = { k: 'Bin', op: t.k, a, b, pos: t.pos };
    }
  }
  unary() {
    const t = this.p;
    if (t.k === '-') {
      this.i++;
      const e = this.unary();
      if (e.k === 'Int') return { k: 'Int', v: -e.v, pos: t.pos };
      if (e.k === 'Float') return { k: 'Float', v: -e.v, pos: t.pos };
      return { k: 'Un', op: '-', e, pos: t.pos };
    }
    if (t.k === '~') {
      this.i++;
      return { k: 'Un', op: '~', e: this.unary(), pos: t.pos };
    }
    if (t.k === '!') this.fail('use `not` to negate', undefined, t);
    if (t.k === '&')
      this.fail(
        'there are no references in Relva',
        'pass the value itself; the compiler avoids the copy. To let a function change it, use `mut`',
        t,
      );
    return this.postfix(this.primary());
  }
  postfix(e) {
    for (;;) {
      const t = this.p,
        same = !t.nl || this.depth;
      if (t.k === '.' || t.k === '?.') {
        this.i++;
        const w = !this.p.nl && this.p.k,
          whose = e.k === 'Name' ? e.n : '...';
        if (w === 'new')
          this.fail('expected a field name here, found `new`', `a row is made with \`new ${whose}(...)\``);
        if (w === 'delete')
          this.fail('expected a field name here, found `delete`', `a row is deleted with \`delete ${whose}\``);
        const n = this.name('a field name');
        e = { k: 'Field', e, n: n.v, opt: t.k === '?.', pos: n.pos };
        if (this.at('(') && !this.p.nl) e = this.call(e, n.pos);
      } else if (t.k === '(' && same && e.k === 'Name') e = this.call(e, e.pos);
      else if (t.k === '[' && same) {
        this.i++;
        this.depth++;
        const a = this.at('..') ? null : this.expr();
        if (this.eat('..')) {
          const b = this.at(']') ? null : this.expr();
          e = { k: 'Slice', e, a, b, pos: t.pos };
        } else {
          const ix = [a];
          while (this.eat(',')) ix.push(this.expr());
          e = { k: 'Index', e, i: a, more: ix.slice(1), pos: t.pos };
        }
        this.depth--;
        this.close(
          ']',
          t,
          undefined,
          this.at(':')
            ? 'write `x[0..3]` for the part from 0 up to 3, without 3'
            : e.e.k === 'Unwrap' && e.e.e.n === 'vec'
              ? 'a list stands alone: `[1, 2]`, or `[0; 10]` for ten times a 0'
              : undefined,
        );
      } else if (t.k === '!' && !t.nl) {
        this.i++;
        e = { k: 'Unwrap', e, pos: t.pos };
      } else return e;
    }
  }
  args() {
    const open = this.need('(');
    this.depth++;
    const args = [];
    while (!this.at(')')) {
      this.going(open);
      const a = { name: null, mut: !!this.eat('mut'), pos: this.p.pos };
      if (this.p.k === 'id' && this.t[this.i + 1].k === ':') {
        a.name = this.name().v;
        this.i++;
      }
      a.e = this.expr();
      if (this.at('for')) a.gens = this.gens();
      args.push(a);
      if (!this.at(')'))
        this.close(
          ',',
          open,
          '`,` or `)`',
          this.at('=') && a.e.k === 'Name'
            ? `a value gets its name with a \`:\`, as in \`${a.e.n}: ...\``
            : inside(this.t[this.i - 1], this.p),
        );
    }
    this.i++;
    this.depth--;
    return args;
  }
  call(f, pos) {
    const args = this.args();
    if (args.length === 1 && args[0].gens) {
      if (f.k !== 'Name')
        this.fail('`for` inside a call works with sum, count, min, max, any, all, first, argmin and argmax');
      return { k: 'Agg', op: f.n, body: args[0].e, gens: args[0].gens, pos };
    }
    if (args.some(a => a.gens)) this.fail('a `for` must be the only thing in the call');
    return { k: 'Call', f, args, pos };
  }
  primary() {
    const t = this.p,
      pos = t.pos;
    this.i++;
    switch (t.k) {
      case 'int':
        return { k: 'Int', v: t.v, pos };
      case 'float':
        return { k: 'Float', v: t.v, pos };
      case 'true':
      case 'false':
        return { k: 'Bool', v: t.k === 'true', pos };
      case 'none':
        return { k: 'None', pos };
      case 'id':
        return { k: 'Name', n: t.v, pos };
      case 'str':
        return {
          k: 'Str',
          pos,
          parts: t.parts.map(p => {
            if (typeof p === 'string') return p;
            const q = new Parser(p.src, p.base, this.notes, this);
            q.depth = 1;
            const e = q.carry(() => {
              const e = q.expr();
              if (!q.at('eof')) q.fail(`I didn't expect ${show(q.p)} here`);
              return e;
            });
            if (q.says) this.says = true;
            return { e, fmt: p.fmt };
          }),
        };
      case '(': {
        this.depth++;
        const e = this.expr();
        this.depth--;
        this.close(
          ')',
          t,
          undefined,
          this.at(',') ? 'several values together are a list `[1, 2]`, or a `struct`' : undefined,
        );
        return e.k === 'Bin' ? { ...e, paren: true } : e;
      }
      case '[':
        return this.list(pos);
      case 'attempt':
        this.i--;
        return this.attempt();
      case 'new': {
        const n = this.cap('a table name');
        return { k: 'New', table: n.v, args: this.at('(') ? this.args() : [], pos };
      }
      case 'if': {
        const conds = this.conds(),
          then = this.block();
        const w = this.p,
          x = this.t[this.i + 1];
        if (
          w.k === 'id' &&
          /^(elif|elsif|elseif)$/.test(w.v) &&
          !(w.nl && (x.nl || ASSIGN.has(x.k) || x.k === '.' || x.k === '('))
        )
          this.fail(`there is no \`${w.v}\` in Relva`, 'use `else if`');
        let els = null;
        if (this.eat('else')) els = this.at('if') ? [{ k: 'ExprS', e: this.primary(), pos: this.p.pos }] : this.block();
        return { k: 'If', conds, then, els, pos };
      }
      case 'match':
        return { k: 'Match', e: this.expr(), arms: this.arms(), pos };
    }
    this.i--;
    // If the line above stops too early, there is nothing wrong with this word. In a list, it belongs to the line above
    const last = t.nl && this.i && this.t[this.i - 1].k,
      early = last && !WHOLE.has(last) && !'([,:'.includes(last);
    return this.missing(
      'a value',
      early
        ? undefined
        : noValue(t, this.t[this.i + 1], this.t[this.i + 2], this.t.slice(Math.max(0, this.i - 3), this.i)),
      true,
    );
  }
  arms() {
    const open = this.opens(),
      d = this.depth,
      arms = [];
    this.depth = 0;
    while (!this.ends(open, () => this.stray(this.i))) this.carry(() => this.arm(arms), true);
    this.depth = d;
    return arms;
  }
  arm(arms) {
    const pos = this.p.pos,
      pats = [this.pat()];
    while (this.eat('|')) pats.push(this.pat());
    const guard = this.eat('if') ? this.expr() : null,
      last = this.t[this.i - 1];
    this.need(
      '=>',
      undefined,
      last.v === 'case' ? 'leave out the `case`' : 'an arm looks like this: `1 => print("one")`',
    );
    arms.push({ pats, guard, pos, body: this.at('{') ? this.block() : [this.stmtNoEnd()] });
    while (this.eat(',') || this.eat(';'));
    if (!this.at('}') && !this.p.nl && ![',', ';'].includes(this.t[this.i - 1].k)) {
      if (this.t[this.i - 1].k === '!') this.more(); // println!(...)
      this.fail('put a `,` or a new line between the arms of a `match`');
    }
  }
  stmtNoEnd() {
    const t = this.p;
    if (
      [
        'return',
        'break',
        'continue',
        'reject',
        'delete',
        'commit',
        'attempt',
        'let',
        'var',
        'for',
        'while',
        'if',
        'match',
      ].includes(t.k)
    ) {
      const save = this.end;
      this.end = () => {
        this.eat(';');
      };
      const s = this.stmt();
      this.end = save;
      return s;
    }
    const e = this.expr();
    if (ASSIGN.has(this.p.k)) {
      const op = this.t[this.i++].k;
      return { k: 'Assign', place: e, op: op.slice(0, -1), e: this.expr(), pos: t.pos };
    }
    return { k: 'ExprS', e, pos: t.pos };
  }
  list(pos) {
    const open = this.t[this.i - 1];
    this.depth++;
    if (this.eat(']')) {
      this.depth--;
      return { k: 'List', items: [], pos };
    }
    const e = this.expr();
    let r;
    if (this.at('for')) r = { k: 'Comp', body: e, gens: this.gens(), pos };
    else if (this.eat(';')) r = { k: 'Fill', e, n: this.expr(), pos };
    else {
      const items = [e];
      while (this.eat(',')) {
        if (this.at(']')) break;
        this.going(open);
        items.push(this.expr());
      }
      r = { k: 'List', items, pos };
    }
    this.depth--;
    this.close(']', open, '`,` or `]`', inside(this.t[this.i - 1], this.p));
    return r;
  }
  pat() {
    const t = this.p,
      pos = t.pos;
    if (this.eat('_')) return { k: 'PWild', pos };
    if (this.eat('none')) return { k: 'PNone', pos };
    if (this.at('int') || this.at('float') || this.at('str') || this.at('true') || this.at('false') || this.at('-')) {
      const e = this.unary();
      if (e.k === 'Str' && e.parts.some(p => typeof p !== 'string'))
        this.fail('patterns need plain text', undefined, t);
      return { k: 'PLit', e, pos };
    }
    let n = this.name('a pattern');
    if (upper(n.v) && this.at('.')) {
      this.i++;
      const v = this.cap('a variant name');
      v.en = n.v;
      n = v;
    }
    const subs = [];
    if (this.at('(') && !this.p.nl) {
      this.i++;
      while (!this.eat(')')) {
        subs.push(this.pat());
        if (!this.at(')')) this.need(',');
      }
    }
    if (n.v === 'some') {
      if (subs.length !== 1) this.fail('write `some(name)`', undefined, n);
      return { k: 'PSome', sub: subs[0], pos };
    }
    if (upper(n.v)) return { k: 'PVar', n: n.v, en: n.en, subs, pos };
    if (subs.length) this.fail(`\`${n.v}\` is not a variant`, 'variants start with a capital letter', n);
    return { k: 'PBind', n: n.v, pos };
  }
}

export function parse(src, base = 0, notes = null) {
  const p = new Parser(src, base, notes);
  try {
    return p.program();
  } catch (e) {
    throw tooDeep(e) ? nested(p.p.pos) : e;
  } finally {
    if (notes?.length)
      try {
        parse(src, base);
      } catch (e) {
        // where the parser has to stop if it can't go on. This one comes first, because the others may follow from it
        const i = notes.findIndex(x => x.pos === e.pos && x.message === e.message);
        if (i) notes.unshift(i > 0 ? notes.splice(i, 1)[0] : e);
      }
  }
}
// where a syntax tree is deepest
export function deepest(tree) {
  const todo = [[tree, 0, 0]],
    seen = new Set(); // the checker has written things into the tree that lead out of it and back
  let most = 0,
    at = 0;
  while (todo.length) {
    const [x, d, up] = todo.pop(),
      pos = typeof x.pos === 'number' ? x.pos : up;
    if (seen.has(x)) continue;
    seen.add(x);
    if (d > most) [most, at] = [d, pos];
    for (const k in x)
      if (x[k] && typeof x[k] === 'object' && k !== 'from' && k !== 'mod') todo.push([x[k], d + 1, pos]);
  }
  return at;
}

// Positions count on from one file to the next, so a single number also says which file it is in.
export const fileAt = (files, pos) => {
  let i = files.length - 1;
  while (i > 0 && files[i].base > pos) i--;
  return i;
};
// Where the lines of a text begin. The compiler asks for the line of nearly everything it makes, so it counts them only once
const begins = new Map();
function lines(src) {
  let at = begins.get(src);
  if (!at) {
    at = [0];
    for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) at.push(i + 1);
    if (begins.size > 30) begins.clear(); // an editor sends a new text with every letter
    begins.set(src, at);
  }
  return at;
}
export function lineCol(src, pos) {
  const at = lines(src);
  let a = 0,
    b = at.length; // the line is one of a..b
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (at[m] <= pos) a = m;
    else b = m;
  }
  return { line: a + 1, col: pos - at[a] + 1 };
}
export function formatError(src, e, file = '') {
  if (e.pos === undefined) return `error: ${e.message}${e.hint ? `\n   = try: ${e.hint}` : ''}`;
  const more = [e.hint && `try: ${e.hint}`, e.also && `see: ${e.also}`].filter(Boolean);
  if (e.file) {
    src = e.file.text;
    file = e.file.name;
  }
  const { line, col } = lineCol(src, e.pos),
    g = String(line);
  let text = src.split('\n')[line - 1] || '',
    at = Math.max(0, col - 1);
  if (text.length > 240) {
    // a list with a thousand numbers in one line: show what is around the place
    const from = at < 160 ? 0 : at - 80,
      to = from + 200;
    text = (from ? '... ' : '') + text.slice(from, to) + (to < text.length ? ' ...' : '');
    if (from) at -= from - 4;
  }
  return (
    `error: ${e.message}\n ${' '.repeat(g.length)}--> ${file ? file + ':' : 'line '}${line}:${col}\n ${g} | ${text}\n ${' '.repeat(g.length)} | ${' '.repeat(at)}^` +
    more.map(x => `\n ${' '.repeat(g.length)} = ${x}`).join('')
  );
}
