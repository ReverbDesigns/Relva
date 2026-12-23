// Not yet. Two separate programs, a bad line between them, and a board for each.
import { Program, carries } from './program.js';

export const WIDE = 640, HIGH = 480;
const COPPER = { dark: '#4d1d0d', mid: '#c06a3e', lit: '#ffcfae' }, GREEN = { dark: '#0e3a31', mid: '#55a893', lit: '#d5f3e8' }, KIND = [COPPER, GREEN];

// `sides` are the computers that run here: both of them, or only mine if the other one is real (see match.js)
export class Duel {
  constructor(rt, build, src, sides = [0, 1]) {
    this.rt = rt; this.build = build; this.sides = sides; this.f = 0; this.delay = 200; this.loss = .1; this.down = false; this.sent = []; this.sums = [new Map(), new Map()]; this.agreed = 0; this.apart = 0; this.ghosts = [[], []]; this.was = [[], []]; this.events = [];
    this.seen = [0, 1].map(() => ({ lines: [], scrap: [], heads: [] })); this.start(src);
  }
  start(src, again = false) {
    const b = []; for (const me of this.sides) b[me] = this.build(src + `\nstart(${me})\n`); const one = b[this.sides[0]]; if (!one.ok) return one;
    if (this.p && !again && this.p.every((p, i) => !p.broken && carries(p.b, b[i]))) { this.p.forEach((p, i) => p.load(b[i])); return one; }
    this.sums = [new Map(), new Map()]; this.sent = []; this.agreed = this.apart = 0;
    const p = []; for (const me of this.sides) p[me] = new Program(this.rt, b[me], { write: s => this.note(me, s), files: { read: () => this.take(me), write: (n, t) => this.send(me, t) }, draw: {
      rt_draw_line: (a, c, d, e, k) => { this.seen[me].lines.push(a, c, d, e, Number(k)); }, rt_draw_dot: (x, y) => { this.seen[me].scrap.push(x, y); }, rt_draw_circle: (x, y, a, id) => { this.seen[me].heads[Number(id)] = { x, y, a }; } } }).main();
    this.p = p; return one;
  }
  // the line: every message takes a while, and some never arrive
  send(me, text) { const lost = this.down || Math.random() < this.loss, frames = this.delay * .06; this.sent.push({ me, text, from: this.f, at: this.f + Math.max(0, frames * (.92 + Math.random() * .16)), lost, falls: this.down ? 0 : .15 + Math.random() * .7 }); return true; }
  take(me) { let t = ''; for (const m of this.sent) if (m.me !== me && !m.lost && !m.done && m.at <= this.f) { t += m.text; m.done = true; } return t || null; }
  note(me, s) { for (const l of s.trim().split('\n')) { const [turn, sum] = l.split(' ').map(Number), other = this.sums[1 - me].get(turn); if (other === undefined) this.sums[me].set(turn, sum); else { this.sums[1 - me].delete(turn); if (other === sum) { this.agreed = turn; this.sum = sum; } else this.apart++; } } }
  hand(me, { aim, keys, auto }) { const p = this.p[me]; if (aim) { p.set('Hand.aim.x', aim[0]); p.set('Hand.aim.y', aim[1]); } if (keys !== undefined) p.set('Hand.keys', keys); if (auto !== undefined) p.set('Hand.auto', auto ? 1 : 0); }
  step() {
    this.f++; this.ms = 0;
    for (const me of this.sides) { const s = this.seen[me], before = { lines: s.lines, heads: s.heads.slice() }; s.lines = []; s.scrap = []; const t0 = performance.now(); this.p[me].frame(this.f / 60); this.ms += performance.now() - t0; this.compare(me, before, s); }
    this.sent = this.sent.filter(m => this.f - m.at < (m.lost ? 50 : 2));
  }
  // When news arrives that changes the guess, the old guess stays visible for a moment.
  compare(me, a, b) {
    const h = a.heads[1 - me], k = b.heads[1 - me]; if (h && k) { const d = Math.hypot(h.x - k.x, h.y - k.y); if (d > 9) { const l = []; for (let i = 0; i < a.lines.length; i += 5) if (a.lines[i + 4] === (1 - me) * 2 + 1) l.push(a.lines.slice(i, i + 4)); if (l.length) this.ghosts[me].push({ l, h, f: this.f, d }); } }
    this.ghosts[me] = this.ghosts[me].filter(g => this.f - g.f < 40);
    const size = s => [0, 1].map(id => { let n = 0; for (let i = 4; i < s.lines.length; i += 5) if (s.lines[i] >> 1 === id) n++; return n; }), n0 = size(a), n1 = size(b); this.size = n1; for (const id of [0, 1]) if (n0[id] - n1[id] > 3) this.events.push({ kind: 'cut', me, id, lost: n0[id] - n1[id], at: b.heads[1 - id] });
  }
  lead(me) { return Number(this.p[me].get('Game.now') - this.p[me].get('Game.heard')); }
  stuck() { return this.p.some(p => p.get('Game.now') - p.get('Game.turn') >= 299n); }

  board(ctx, me, w, h) {
    const s = this.seen[me], k = Math.min(w / WIDE, h / HIGH), W = WIDE * k; ctx.save(); ctx.fillStyle = '#1b1311'; ctx.fillRect(0, 0, w, h); ctx.translate((w - W) / 2, (h - HIGH * k) / 2); ctx.scale(k, k);
    ctx.fillStyle = '#33251f'; for (let y = 20; y < HIGH; y += 40) for (let x = 20; x < WIDE; x += 40) { ctx.beginPath(); ctx.arc(x, y, 1.3, 0, 7); ctx.fill(); } // drilled holes, to see the speed by
    ctx.lineCap = ctx.lineJoin = 'round';
    for (let i = 0; i < s.scrap.length; i += 2) { const x = s.scrap[i], y = s.scrap[i + 1], a = x * 7.7 + y * 3.1; const curl = (r, w, c, dx, dy) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x + dx, y + dy, r, a, a + 4.2); ctx.stroke(); }; curl(5, 5, '#0c0807', 1, 2); curl(5, 3.4, COPPER.dark, 0, 0); curl(5, 2.4, '#d98455', -.2, -.3); curl(5, .8, COPPER.lit, -.5, -.7); }
    for (const g of this.ghosts[me]) { const a = 1 - (this.f - g.f) / 40; ctx.globalAlpha = a * .75; ctx.strokeStyle = '#e8c36b'; ctx.lineWidth = 1.6; ctx.setLineDash([3, 5]); ctx.beginPath(); for (const [x0, y0, x1, y1] of g.l) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); } ctx.stroke(); ctx.setLineDash([]); ctx.beginPath(); ctx.arc(g.h.x, g.h.y, 6, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
    const trace = (code, dx, dy, width, colour) => { ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.beginPath(); let px = NaN, py = NaN; for (let i = s.lines.length - 5; i >= 0; i -= 5) { if (s.lines[i + 4] !== code) continue; const [a, b, c, d] = [s.lines[i], s.lines[i + 1], s.lines[i + 2], s.lines[i + 3]]; if (c !== px || d !== py) ctx.moveTo(c + dx, d + dy); ctx.lineTo(a + dx, b + dy); px = a; py = b; } ctx.stroke(); };
    for (const id of [0, 1]) trace(id * 2, 2, 4, 9, '#0c0807');
    for (const id of [me, 1 - me]) { const c = KIND[id]; trace(id * 2, 0, 0, 9, c.dark); trace(id * 2, -.4, -.6, 6.6, c.mid); trace(id * 2, -1.3, -1.7, 1.8, c.lit); // solid: known on both sides
      trace(id * 2 + 1, 0, 0, 9, c.mid); trace(id * 2 + 1, 0, 0, 6.4, '#1b1311'); } // hollow: a guess
    for (const id of [0, 1]) { const t = s.heads[id]; if (!t) continue; const c = KIND[id], sure = id === me; ctx.save(); ctx.translate(t.x, t.y); ctx.rotate(t.a); const open = .34 + .16 * Math.sin(this.f * .35 + id * 2); // a pair of snips
      for (const side of [1, -1]) { ctx.save(); ctx.rotate(side * open); ctx.beginPath(); ctx.moveTo(-6, side * 1); ctx.quadraticCurveTo(4, side * 8, 19, 0); ctx.lineTo(-2, side * -1.5); ctx.closePath(); if (sure) { ctx.fillStyle = c.mid; ctx.fill(); ctx.strokeStyle = c.lit; ctx.lineWidth = 1; ctx.stroke(); } else { ctx.fillStyle = '#1b1311'; ctx.fill(); ctx.strokeStyle = c.mid; ctx.lineWidth = 1.4; ctx.stroke(); } ctx.restore(); }
      ctx.fillStyle = c.dark; ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, 7); ctx.fill(); ctx.fillStyle = c.lit; ctx.beginPath(); ctx.arc(-.4, -.5, 1.4, 0, 7); ctx.fill(); ctx.restore(); }
    ctx.restore();
  }
  // the line itself: messages are beads that run along it, and lost ones drop off
  line(ctx, w, h, x0, x1) {
    ctx.clearRect(0, 0, w, h); const sag = Math.min(h * .42, 46), y = (u, lane) => h * .2 + lane * 13 + sag * 4 * u * (1 - u), x = u => x0 + (x1 - x0) * u; ctx.lineCap = 'round';
    for (const lane of [0, 1]) { const c = KIND[lane], halves = this.down ? [[0, .47], [.53, 1]] : [[0, 1]]; for (const [a, b] of halves) for (const [width, colour, dy] of [[4.4, '#00000022', 3], [3.4, c.dark, 0], [2.2, c.mid, -.3]]) { ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.beginPath(); for (let i = 0; i <= 40; i++) { const u = a + (b - a) * i / 40, fall = this.down ? Math.pow(Math.max(0, 1 - Math.abs(u - .5) * 5), 2) * 18 : 0; ctx.lineTo(x(u), y(u, lane) + dy + fall); } ctx.stroke(); } }
    for (const m of this.sent) { const total = Math.max(1, m.at - m.from), age = this.f - m.from; let u = Math.min(1, age / total), drop = 0; if (m.lost) { if (u > m.falls) { drop = Math.pow((age - total * m.falls) * .5, 2) * .32; u = m.falls + (u - m.falls) * .25; } } else if (u >= 1) continue; if (drop > h) continue; const p = m.me === 0 ? u : 1 - u, X = x(p), Y = y(p, m.me) + drop, c = KIND[m.me]; if (m.lost && this.down && m.falls === 0) continue;
      ctx.fillStyle = c.dark; ctx.beginPath(); ctx.arc(X, Y, 5, 0, 7); ctx.fill(); ctx.fillStyle = drop ? '#e8c36b' : c.mid; ctx.beginPath(); ctx.arc(X, Y - .3, 3.9, 0, 7); ctx.fill(); ctx.fillStyle = c.lit; ctx.beginPath(); ctx.arc(X - 1.1, Y - 1.4, 1.3, 0, 7); ctx.fill(); }
  }
}
