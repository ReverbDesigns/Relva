// The compiler's whole source on one sheet, a pixel or two for each letter, and a magnifying glass to read it with.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\]){0,900}`|\b\d[\w.]*|[A-Za-z_$][\w$]*|\s+|[\s\S]/g;
const WORD = new Set('const let var function return if else for of in while do switch case default break continue new class extends export import from this null true false undefined typeof throw try catch finally static get set async await yield void delete instanceof'.split(' '));
const COLOUR = ['#e9d8cc', '#7fbfad', '#e8cf8e', '#8fdcc4', '#f0a67c'], WIDE = 108, GAP = 5; // letters in a column, and between two columns

export class Glass {
  constructor(canvas, files) {
    this.canvas = canvas; this.rows = []; this.files = files; this.size = files.reduce((n, f) => n + f.text.length, 0);
    for (const f of files) {
      const kinds = new Uint8Array(f.text.length); let p = 0; for (const [t] of f.text.matchAll(TOKEN)) { const k = /^\/[\/*]/.test(t) ? 1 : /^['"`]./s.test(t) ? 2 : /^\d/.test(t) ? 3 : WORD.has(t) ? 4 : 0; if (k) kinds.fill(k, p, p + t.length); p += t.length; }
      let at = 0; f.text.split('\n').forEach((l, n) => { for (let i = 0; i === 0 || i < l.length; i += WIDE) this.rows.push({ text: l.slice(i, i + WIDE), kinds: kinds.subarray(at + i, at + Math.min(l.length, i + WIDE)), file: f.name, line: n + 1 }); at += l.length + 1; });
    }
  }
  // the largest letters with which everything fits
  fit(w, h, px) {
    if (this.w === w && this.h === h && this.px === px) return; Object.assign(this, { w, h, px }); let cw = 4; for (; cw > .3; cw -= .01) { const cols = Math.floor((w / cw + GAP) / (WIDE + GAP)), per = Math.floor(h / (cw * 2)); if (cols * per >= this.rows.length) break; }
    this.ch = cw * 2; this.per = Math.floor(h / this.ch); this.cols = Math.ceil(this.rows.length / this.per); this.cw = Math.min(cw * 1.6, (w / (this.cols * (WIDE + GAP) - GAP))); // stretch to the full width
    const c = this.sheet = document.createElement('canvas'); c.width = Math.round(w * px); c.height = Math.round(h * px); const x = c.getContext('2d'); x.scale(px, px); x.globalAlpha = .8; const high = Math.max(.8 / px, this.ch * .62);
    this.runs((X, Y, n, k) => { x.fillStyle = COLOUR[k]; x.fillRect(X, Y + this.ch * .2, n * this.cw, high); });
  }
  runs(f) { this.rows.forEach((r, i) => { const X = Math.floor(i / this.per) * (WIDE + GAP) * this.cw, Y = i % this.per * this.ch; for (let a = 0; a < r.text.length;) { if (r.text[a] === ' ') { a++; continue; } let b = a + 1; while (b < r.text.length && r.text[b] !== ' ' && r.kinds[b] === r.kinds[a]) b++; f(X + a * this.cw, Y, b - a, r.kinds[a]); a = b; } }); }
  // which row of which column is under a point
  under(x, y) { const c = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cw / (WIDE + GAP)))), r = Math.max(0, Math.min(this.per - 1, y / this.ch)); return { c, r, j: x / this.cw - c * (WIDE + GAP), row: this.rows[Math.min(this.rows.length - 1, c * this.per + Math.floor(r))] }; }
  // reads at (tx, ty); the glass itself stays on the sheet
  draw(ctx, tx, ty, R) {
    const x = Math.max(R + 9, Math.min(this.w - R - 9, tx)), y = Math.max(R + 9, Math.min(this.h - R - 9, ty));
    const { w, h, px } = this, F = 15, LINE = 21; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w * px, h * px); ctx.drawImage(this.sheet, 0, 0); ctx.setTransform(px, 0, 0, px, 0, 0); const at = this.under(tx, ty);
    ctx.save(); ctx.shadowColor = '#000c'; ctx.shadowBlur = 34 * px; ctx.shadowOffsetY = 16 * px; ctx.fillStyle = '#120c0a'; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill(); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, R - 3, 0, 7); ctx.clip(); ctx.font = `${F}px Commit, ui-monospace, monospace`; ctx.textBaseline = 'middle'; const m = this.adv ||= ctx.measureText('0'.repeat(50)).width / 50, first = Math.floor(at.r - R / LINE) - 1, last = Math.ceil(at.r + R / LINE) + 1;
    for (let c = at.c - 1; c <= at.c + 1; c++) for (let r = Math.max(0, first); r <= Math.min(this.per - 1, last); r++) { const row = c >= 0 && this.rows[c * this.per + r]; if (!row) continue; const Y = y + (r + .5 - at.r) * LINE, X = x + ((c - at.c) * (WIDE + GAP) - at.j) * m; if (X > x + R || X + row.text.length * m < x - R) continue;
      for (let a = 0; a < row.text.length;) { let b = a + 1; while (b < row.text.length && row.kinds[b] === row.kinds[a]) b++; const X0 = X + a * m; if (X0 < x + R && X0 + (b - a) * m > x - R) { ctx.fillStyle = COLOUR[row.kinds[a]]; ctx.fillText(row.text.slice(a, b), X0, Y); } a = b; } }
    ctx.restore(); // a copper ring round it
    for (const [r, wide, a, b] of [[R + 2, 11, '#5b2612', '#8f4526'], [R + 1.5, 7, '#f2b892', '#a4522d'], [R + .5, 2, '#ffe9d6', '#d98a5f']]) { const g = ctx.createLinearGradient(x - R * .7, y - R * .7, x + R * .7, y + R * .7); g.addColorStop(0, a); g.addColorStop(.55, b); g.addColorStop(1, a); ctx.strokeStyle = g; ctx.lineWidth = wide; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); }
    return at.row;
  }
}
