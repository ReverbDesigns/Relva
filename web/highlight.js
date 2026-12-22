// Colours Verdigris code. Used by the page while you type and by the build for the fixed snippets.
const WORDS = 'use|from|as|pub|table|struct|enum|fn|pure|let|var|const|new|delete|commit|for|in|where|order|by|desc|par|while|if|else|match|return|break|continue|attempt|reject|back|key|mut|clear|and|or|not|none|some|true|false';
export const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
function textEnd(s, i) { // a text can hold {expressions} that hold texts
  for (i++; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++; else if (c === '"' || c === '\n') return i + 1;
    else if (c === '{') for (i++; i < s.length && s[i] !== '}' && s[i] !== '\n'; i++) if (s[i] === '"') i = textEnd(s, i) - 1;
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
