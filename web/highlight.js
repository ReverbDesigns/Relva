// Colours Relva code. Used by the page while you type and by the build for the fixed snippets.
const WORDS = 'use|from|as|pub|table|struct|enum|fn|pure|lasting|let|var|const|new|delete|commit|for|in|where|order|by|desc|par|while|if|else|match|return|break|continue|attempt|reject|back|key|mut|clear|and|or|not|none|some|true|false';
export const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
function textEnd(s, i) { // a text can hold {expressions} that hold texts: `d` is odd in a text, and even in an expression
  for (let d = 1; ++i < s.length;) {
    const c = s[i];
    if (c === '\n') return i + 1;
    if (d % 2) { if (c === '\\') i++; else if (c === '{') d++; else if (c === '"' && !--d) return i + 1; } else if (c === '}') d--; else if (c === '"') d++;
  }
  return i;
}
export function highlight(s) {
  const rx = new RegExp(`(//.*)|(")|('(?:\\\\.|[^'\\\\])')|\\b(${WORDS})\\b|\\b([A-Z]\\w*)|\\b(0x[\\da-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:e-?\\d+)?)`, 'g');
  let out = '', at = 0, m;
  while ((m = rx.exec(s))) {
    const end = m[2] ? textEnd(s, m.index) : rx.lastIndex, kind = m[1] ? 'c' : m[2] || m[3] ? 's' : m[4] ? 'k' : m[5] ? 't' : 'n';
    out += esc(s.slice(at, m.index)) + `<span class=${kind}>${esc(s.slice(m.index, end))}</span>`; at = rx.lastIndex = end;
  }
  return out + esc(s.slice(at));
}
