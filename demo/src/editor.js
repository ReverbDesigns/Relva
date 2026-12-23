// The source of a running program: part of it or all of it, to edit. Numbers can be dragged.
import { highlight, esc } from '../../web/highlight.js';
const NUMBER = /\d[\d_]*(?:\.\d+)?/g;

export class Editor {
  // part: the lines to show at first, as [first, last] patterns. change(src) compiles and answers { ok, text, note }
  constructor(el, { src, part, change, tries = [], label }) {
    this.el = el; this.first = src; this.change = change; this.tries = tries; const lines = src.split('\n'); this.a = part ? lines.findIndex(l => part[0].test(l)) : 0; this.b = part ? this.a + lines.slice(this.a).findIndex(l => part[1].test(l)) + 1 : lines.length; if (this.a < 0 || this.b <= this.a) throw new Error('nothing to show of ' + label); this.home = [this.a, this.b];
    el.innerHTML = `<div class="sheet"><div class="page"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="${esc(label)}"></textarea></div></div><div class="verdict" role="status"></div><div class="tools"></div>`;
    [this.pre, this.area, this.verdict, this.tools] = ['pre', 'textarea', '.verdict', '.tools'].map(q => el.querySelector(q)); this.lines = lines; this.show();
    this.area.addEventListener('input', () => this.typed()); this.drag(); this.buttons();
  }
  get src() { return this.lines.join('\n'); }
  show(mark) { const t = this.lines.slice(this.a, this.b).join('\n'); this.area.value = t; this.paint(mark); }
  paint(mark) { const t = this.area.value, bad = this.badLine; this.pre.innerHTML = highlight(t).split('\n').map((l, i) => i + this.a + 1 === bad ? `<b class="bad">${l || ' '}</b>` : l).join('\n') + '\n'; this.area.rows = t.split('\n').length; if (mark) this.mark(mark); }
  typed() { this.lines.splice(this.a, this.b - this.a, ...this.area.value.split('\n')); this.b = this.a + this.area.value.split('\n').length; this.run(); }
  set(src, note) { this.lines = src.split('\n'); if (this.whole) { this.a = 0; this.b = this.lines.length; } this.show(); this.run(note); }
  run(note) { const r = this.change(this.src); this.badLine = r.ok ? 0 : r.line; this.paint(); this.verdict.className = 'verdict' + (r.ok ? '' : ' no'); if (r.ok) this.verdict.textContent = r.note || ''; else this.verdict.innerHTML = `<pre>${esc(r.text)}</pre><span>${esc(r.note ?? 'The last version that compiled is still running.')}</span>`; this.buttons(); }
  // the running program stopped; it stays stopped until something is changed
  fail(text, line) { this.badLine = line || 0; this.paint(); this.verdict.className = 'verdict no'; this.verdict.innerHTML = `<pre>${esc(text)}</pre><span>Change it and it starts again.</span>`; this.buttons(); }
  say(text) { this.verdict.className = 'verdict'; this.verdict.textContent = text; }
  buttons() {
    const changed = this.src !== this.first, list = []; for (const t of this.tries) list.push([t.label, () => this.try(t)]); list.push([this.whole ? 'Show less' : `Show all ${this.lines.length} lines`, () => this.toggle()]); if (changed) list.push(['Undo my changes', () => { [this.a, this.b] = this.whole ? [0, this.first.split('\n').length] : this.home; this.set(this.first); }]);
    const key = list.map(l => l[0]).join('|'); if (key === this.key) return; this.key = key; this.tools.replaceChildren(...list.map(([text, go]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = go; return b; }));
  }
  try(t) { const from = this.first; [this.a, this.b] = this.whole ? [0, 0] : this.home; const next = t.edit(from); if (next === from) throw new Error('this suggestion changes nothing: ' + t.label); const more = next.split('\n').length - from.split('\n').length; if (!this.whole) this.b += more; this.set(next); }
  toggle() { const total = this.lines.length; if (!this.whole) { this.keep = [this.a, total - this.b]; this.a = 0; this.b = total; this.whole = true; } else { this.a = Math.min(this.keep[0], total - 1); this.b = Math.max(this.a + 1, total - this.keep[1]); this.whole = false; } this.el.classList.toggle('whole', this.whole); this.show(); this.buttons(); }
  // which number is under the pointer?
  under(e) { const r = this.area.getBoundingClientRect(), s = getComputedStyle(this.area), row = Math.floor((e.clientY - r.top - parseFloat(s.paddingTop)) / parseFloat(s.lineHeight)), text = this.area.value.split('\n')[row]; if (text === undefined) return null; this.cw ||= (() => { const c = document.createElement('canvas').getContext('2d'); c.font = `${s.fontSize} ${s.fontFamily}`; return c.measureText('0'.repeat(100)).width / 100; })();
    const col = (e.clientX - r.left - parseFloat(s.paddingLeft)) / this.cw, note = text.indexOf('//'); for (const m of text.matchAll(NUMBER)) if (col >= m.index - .3 && col <= m.index + m[0].length + .3 && !(note >= 0 && m.index > note) && !/[A-Za-z_]/.test(text[m.index - 1] || '')) return { row, at: m.index, text: m[0] }; return null; }
  drag() {
    const a = this.area; let d = null;
    a.addEventListener('pointermove', e => { if (!d) { a.style.cursor = this.under(e) ? 'ew-resize' : 'text'; return; } const dx = e.clientX - d.x; if (!d.on && Math.abs(dx) < 4) return; d.on = true; e.preventDefault(); const dec = (d.text.split('.')[1] || '').length, unit = Math.pow(10, -dec), v = Math.max(0, d.v + Math.round(dx / 5) * unit * (dec ? Math.max(1, Math.round(d.v / unit / 40)) : Math.max(1, Math.round(d.v / 60)))), t = v.toFixed(dec); if (t === d.now) return; const ls = a.value.split('\n'), l = ls[d.row]; ls[d.row] = l.slice(0, d.at) + t + l.slice(d.at + d.now.length); d.now = t; a.value = ls.join('\n'); this.typed(); });
    a.addEventListener('pointerdown', e => { const n = this.under(e); if (!n || e.button) return; d = { ...n, x: e.clientX, v: parseFloat(n.text.replace(/_/g, '')), now: n.text }; a.setPointerCapture(e.pointerId); });
    a.addEventListener('touchstart', e => { const t = e.touches[0]; if (this.under(t)) e.preventDefault(); }, { passive: false });
    const up = e => { if (d?.on) { const s = a.selectionStart; a.setSelectionRange(s, s); } d = null; }; a.addEventListener('pointerup', up); a.addEventListener('pointercancel', up);
  }
}
