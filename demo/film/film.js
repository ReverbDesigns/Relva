// The 16-second film. Every picture is drawn from a running program, one frame at a time; nothing is painted in afterwards.
// The upper part is the picture. What there is to read stands below it, on a plain band.
import { build, Program } from '../src/vg.js';
import { capped } from '../src/program.js';
import { Gone } from '../src/gone.js';
import { Maybe } from '../src/maybe.js';
import { Duel } from '../src/duel.js';
import { grow, mistake, random, paint, frame as view, same } from '../src/garden.js';
import { Box } from '../src/box.js';
import { Glass } from '../src/glass.js';
import { highlight } from '../../web/highlight.js';
import { Score, LINE, CHANGE_AT } from './score.js';

export const W = 1920, H = 1080, FPS = 60, BAND = 240, P = H - BAND; // the picture is P high
const INK = '#14110e', OXIDE = '#1b1311', CHALK = '#eaf2ed', COLOUR = { '': '#f3e9e2', c: '#b3a59c', k: '#f0a67c', t: '#f7dcc9', n: '#8fdcc4', s: '#e8cf8e' };
const get = async f => (await fetch(f)).text(), canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) }), ease = k => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); };

// ---- words
const bits = t => { const d = document.createElement('div'); d.innerHTML = highlight(t); return [...d.childNodes].map(n => [n.textContent, COLOUR[n.className || ''] || COLOUR['']]); };
function code(x, lines, left, top, size = 31, lit = {}) { x.font = `${size}px Commit`; x.textBaseline = 'alphabetic'; const step = Math.round(size * 1.42); lines.forEach((l, i) => { const y = top + i * step, wide = x.measureText(l.trimStart()).width, from = left + x.measureText(l.slice(0, l.length - l.trimStart().length)).width; if (lit[i]) { x.globalAlpha = lit[i]; x.fillStyle = '#8a3a22'; x.fillRect(from - 12, y - size * .98, wide + 24, size * 1.36); x.globalAlpha = 1; } let X = left; for (const [t, c] of bits(l)) { x.fillStyle = c; x.fillText(t, X, y); X += x.measureText(t).width; } }); }
function band(x, title, side) { x.fillStyle = OXIDE; x.fillRect(0, P, W, BAND); x.fillStyle = CHALK; x.font = '700 60px Atkinson'; x.textBaseline = 'alphabetic'; x.letterSpacing = '-0.8px'; const y0 = P + BAND / 2 - (title.length - 1) * 35 + 20; title.forEach((t, i) => x.fillText(t, 72, y0 + i * 70)); x.letterSpacing = '0px'; side?.(x); }
const block = (lines, size = 31) => P + BAND / 2 - (lines.length - 1) * Math.round(size * 1.42) / 2 + size * .33;

// ---- the shots: [from, to) in seconds. `start` sets the program up, `draw` is called for every frame in turn
const SHOTS = {
  wires: { from: 0, to: 2.75,
    start({ rt, src }) {
      this.w = 1500; this.h = this.w * P / W; this.gl = canvas(W * 2, P * 2); this.art = new Gone(this.gl); const p = this.p = new Program(rt, build(src.threads.replace('const reach = 11.0', 'const reach = 19.0'), { name: 'threads.vg' })).main(); for (const [k, v] of [['wide', this.w], ['high', this.h], ['side', 0], ['low', -210], ['rise', .5], ['dies', 1000]]) p.set('Stage.' + k, v); for (this.t = 0, this.i = 0; this.i < 1000; this.i++) p.frame(this.t += 1 / 60);
      this.lines = ['for b in Bead where away(b.at, k) < reach {', '  delete b', '}', 'commit'];
    },
    draw(x, t) {
      const p = this.p, S = [{ at: .75, len: .2, a: [.63, -.04], b: [.5, 1.05] }, { at: 1.5, len: .2, a: [.28, 1.04], b: [.38, -.05] }], on = S.find(s => t >= s.at && t < s.at + s.len);
      if (on) { const at = k => [this.w * (on.a[0] + (on.b[0] - on.a[0]) * k), this.h * (on.a[1] + (on.b[1] - on.a[1]) * k)], k = (t - on.at) / on.len, a = at(k), b = at(k + 1 / FPS / on.len); for (const [n, v] of [['from.x', a[0]], ['from.y', a[1]], ['to.x', b[0]], ['to.y', b[1]], ['down', 1]]) p.set('Blade.' + n, v); } else p.set('Blade.down', 0);
      p.frame(this.t += 1 / 60); if (this.dry) return; this.art.draw(p, { w: this.w, h: this.h, px: this.gl.width / this.w, light: [this.w * .6, this.h * .25] });
      const zoom = 1.42 - .42 * ease(t / 2.75), cw = this.gl.width / zoom, ch = this.gl.height / zoom, cx = (this.gl.width - cw) * .62, cy = (this.gl.height - ch) * .45; x.drawImage(this.gl, cx, cy, cw, ch, 0, 0, W, P);
      const glow = s => Math.max(...S.map(c => t >= c.at + s ? Math.max(0, 1 - (t - c.at - s) / .55) : 0)); band(x, ['Verdigris: delete a row, and', 'every link to it lets go.'], x => code(x, this.lines, 1010, block(this.lines), 31, { 1: glow(0), 3: glow(.12) }));
    } },

  futures: { from: 2.75, to: 5.5,
    start({ rt, src }) {
      this.z = 1.62; this.w = W / this.z; this.h = P / this.z; this.gl = canvas(W * 1.5, P * 1.5); this.art = new Maybe(this.gl); const p = this.p = new Program(rt, build(src.futures.replace('const ahead = 5', 'const ahead = 6'), { name: 'futures.vg' }), { draw: this.art.drawApi }).main(); p.set('Hand.wide', this.w); p.set('Hand.high', this.h); p.set('Swallow.home.x', this.w * .5); p.set('Swallow.home.y', this.h * .5); p.set('Swallow.at.x', this.w * .38); p.set('Swallow.at.y', this.h * .5);
      this.rnd = random(11); this.t = 0; this.wait = 0; for (let i = 0; i < 300; i++) this.step(); this.lines = ['attempt {', '  fly(s, turn, depth)', '  if lives(s, depth) { reject }', '} else { safe = true }'];
    },
    step() { const p = this.p, r = this.rnd; if (this.wait-- <= 0 && p.len('Penny') < 7) { this.wait = 26; const left = r() < .5, x = left ? 20 : this.w - 20, y = 20 + r() * (this.h - 40), dx = p.get('Swallow.at.x') - x, dy = p.get('Swallow.at.y') - y, l = Math.hypot(dx, dy) || 1, v = 2 + r() * 2.4; for (const [k, z] of [['at.x', x], ['at.y', y], ['speed.x', dx / l * v], ['speed.y', dy / l * v]]) p.set('Hand.' + k, z); p.set('Hand.thrown', 1); } this.art.begin(); p.frame(this.t); this.t += 1 / 60; },
    draw(x) { this.step(); if (this.dry) return; this.art.draw(this.p, { w: this.w, h: this.h, px: this.gl.width / this.w, t: this.t, flap: Math.max(0, Math.sin(this.t * 9)) * (Math.sin(this.t * 1.3) > -.2 ? .55 : .12) }); x.drawImage(this.gl, 0, 0, W, P); band(x, ['It tries every future,', 'then takes them back.'], x => code(x, this.lines, 1010, block(this.lines))); } },

  duel: { from: 5.5, to: 8,
    start({ rt, src }) {
      const r = random(window.duelSeed ?? 42), was = Math.random; Math.random = r; try { this.d = new Duel(rt, t => build(t, { name: 'duel.vg' }), src.duel); this.d.delay = 260; this.d.loss = .15; for (let i = 0; i < (window.duelFrom ?? 1365); i++) this.d.step(); } finally { Math.random = was; } this.r = r;
      this.board = [canvas(860 * 1.5, 645 * 1.5), canvas(860 * 1.5, 645 * 1.5)]; this.wire = canvas(W, 170); this.lines = ['attempt {', '  while g.turn < g.now { tick() }', '  show()', '  reject', '}'];
    },
    draw(x) { const was = Math.random; Math.random = this.r; this.d.step(); Math.random = was; x.fillStyle = CHALK; x.fillRect(0, 0, W, P); this.d.line(this.wire.getContext('2d'), W, 170, 330, W - 330); x.drawImage(this.wire, 0, 14); const bw = 860, bh = 645, y = P - bh - 14; for (const me of [0, 1]) { const c = this.board[me], g = c.getContext('2d'); g.setTransform(1.5, 0, 0, 1.5, 0, 0); this.d.board(g, me, bw, bh); x.drawImage(c, me ? W - 72 - bw : 72, y, bw, bh); }
      band(x, ['Two computers,', 'a bad line, one game.'], x => code(x, this.lines, 1010, block(this.lines, 28), 28)); } },

  garden: { from: 8, to: 10,
    start({ rt, src }) { // the plant as it was written in the middle, and around it copies of its program with one random mistake each
      const cols = 15, rows = 7, r = random(window.gardenSeed ?? 31), first = grow(rt, src.plant); this.S = 140; this.count = { refused: 0, ran: 0, endless: 0, stopped: 0, crashed: 0 };
      const comes = far => { let t = 0; while (t < 2 && 1 / this.zoom(t) < far) t += 1 / 240; return t; };
      this.tiles = Array.from({ length: cols * rows }, (_, i) => ({ x: i % cols - 7, y: Math.floor(i / cols) - 3 })).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)); for (const c of this.tiles) { c.tries = []; if (!c.x && !c.y) { c.g = first; c.at = -.14; } else { for (let k = 0; ; k++) { const g = grow(rt, mistake(src.plant, r).src, { most: 5000, rows: 7000 }); c.tries.push(g.state); if (g.state === 'ran' && (same(g, first) || g.lines.length < 30) && k < 4) continue; c.g = g; break; } c.at = comes(Math.max((Math.abs(c.x) - .5) / (W / 2 / this.S), (Math.abs(c.y) - .5) / (P / 2 / this.S))) + .03 + r() * .2; } if (c.g.lines) c.view = view(c.g); }
    },
    zoom(t) { return Math.exp(Math.log(5.75) * (1 - ease((t - .06) / 1.44))); },
    draw(x, t) {
      const S = this.S * this.zoom(t), X = n => W / 2 + (n - .5) * S, Y = n => P / 2 + (n - .5) * S; x.fillStyle = '#7db5a4'; x.fillRect(0, 0, W, P);
      for (const c of this.tiles) { const q = (t - c.at) / .42; if (q <= 0) continue; if (!c.seen) { c.seen = true; for (const s of c.tries) this.count[s]++; } const l = Math.round(X(c.x)), u = Math.round(Y(c.y)), w = Math.round(X(c.x + 1)) - l, h = Math.round(Y(c.y + 1)) - u; if (this.dry || l > W || u > P || l + w < 0 || u + h < 0) continue; const g = c.g, ran = g.state === 'ran';
        x.save(); x.globalAlpha = Math.min(1, q * 5); x.fillStyle = ran ? (c.x + c.y) & 1 ? '#97c9ba' : '#a3d1c3' : '#4c8f7e'; x.fillRect(l, u, w, h);
        if (!ran) { let r = (c.x + 40) * 9301 + (c.y + 9) * 49297; const n = () => (r = (r * 16807 + 11) % 2147483647) / 2147483647; x.beginPath(); x.rect(l, u, w, h); x.clip(); for (let k = 0; k < 26; k++) { x.fillStyle = n() < .5 ? '#5a9d8b' : '#43836f'; const s = S * (.02 + n() * .09); x.beginPath(); x.ellipse(l + s + n() * (S - 2 * s), u + s + n() * (S - 2 * s), s, s * (.5 + n() * .5), n() * 3, 0, 7); x.fill(); } }
        x.restore(); if (ran && g.lines.length) { const k = Math.min(1, q), part = k < 1 ? { lines: g.lines.slice(0, 5 * Math.ceil(g.lines.length / 5 * k)), dots: g.dots.slice(0, 3 * Math.floor(g.dots.length / 3 * Math.max(0, k * 1.6 - .6))) } : g; paint(x, part, X(c.x), Y(c.y), S, 1, c.view); } }
      x.strokeStyle = INK; x.lineWidth = 6; x.strokeRect(X(0) + 3, Y(0) + 3, S - 6, S - 6);
      const c = this.count; band(x, ['One random mistake in', 'every copy. No crash.'], x => { x.textBaseline = 'alphabetic'; [['Refused by the compiler', c.refused], ['Ran', c.ran + c.stopped], ['Ran too long, so they were stopped', c.endless], ['Crashed', c.crashed]].forEach(([a, b], i) => { const y = P + 58 + i * 47; x.fillStyle = COLOUR['']; x.font = '400 36px Atkinson'; x.fillText(a, 1010, y); x.font = '700 36px Atkinson'; x.textAlign = 'right'; x.fillText(b.toLocaleString('en-US'), 1720, y); x.textAlign = 'left'; }); }); } },

  box: { from: 10, to: 12.75,
    start({ rt, src }) { this.score = new Score(rt, src.box); this.gl = canvas(W * 1.5, P * 1.5); this.art = new Box(this.gl); this.z = 1.2; },
    draw(x, t, T) {
      this.score.until(T); const s = this.score.s.look(), z = this.z, pitch = Array.from({ length: 12 }, (_, r) => s.pitch[11 - r]); this.art.draw({ w: W / z, h: P / z, px: 1.5 * z, pos: s.pos, pitch, ring: s.ring, holes: s.holes, here: new Float32Array(12).fill(1), pull: new Float32Array(12), hover: null }); x.drawImage(this.gl, 0, 0, W, P);
      const typed = LINE.slice(0, Math.round(LINE.length * Math.min(1, Math.max(0, (T - 10.15) / 1.1)))), ran = T >= CHANGE_AT, d = this.score.did; band(x, ['Change the tune', 'while it plays.'], x => {
        x.fillStyle = '#fff'; x.fillRect(700, P + 56, 1148, 62); x.font = '27px Commit'; x.textBaseline = 'alphabetic'; x.fillStyle = INK; x.fillText(typed, 720, P + 97); if (!ran && Math.floor(T * 3) % 2 === 0) x.fillRect(722 + x.measureText(typed).width, P + 70, 3, 34);
        x.font = '400 34px Atkinson'; x.fillStyle = COLOUR['']; x.fillText(d ? `Compiled and running. Holes in the strip: ${d.before[1]} before, ${d.after[1]} now.` : 'One line of code, typed while the music goes on', 700, P + 178); if (ran && T < CHANGE_AT + .5) { x.globalAlpha = 1 - (T - CHANGE_AT) / .5; x.strokeStyle = '#8fdcc4'; x.lineWidth = 6; x.strokeRect(697, P + 53, 1154, 68); x.globalAlpha = 1; } }); } },

  compiler: { from: 12.75, to: 14,
    start({ compiler }) { this.c = canvas(W * 1.5, P * 1.5); this.art = new Glass(this.c, compiler); this.art.fit(W - 60, P - 40, 1.5); this.size = compiler.reduce((n, f) => n + f.text.length, 0); },
    draw(x, t) { x.fillStyle = OXIDE; x.fillRect(0, 0, W, P); const k = ease(t / 1.35); this.art.draw(this.c.getContext('2d'), 330 + k * 1050, 250 + Math.sin(k * 2.4) * 330, 250); x.drawImage(this.c, 30, 22, W, P); x.fillStyle = '#4a3a33'; x.fillRect(0, P, W, 2); band(x, ['This is the', 'whole compiler.'], x => { x.fillStyle = COLOUR['']; x.font = '400 36px Atkinson'; ['253 KB of JavaScript that needs no other package.', 'It runs in the page, without a server.'].forEach((l, i) => x.fillText(l, 1010, P + BAND / 2 - 12 + i * 52)); }); } },

  end: { from: 14, to: 16,
    start({ rt, src }) {
      this.w = 1500; this.h = this.w * H / W; this.gl = canvas(W * 1.75, H * 1.75); this.art = new Gone(this.gl); const p = this.p = new Program(rt, build(src.threads, { name: 'threads.vg' })).main(); for (const [k, v] of [['wide', this.w], ['high', this.h], ['side', 760], ['low', 440], ['rise', .62], ['dies', 700]]) p.set('Stage.' + k, v); for (this.t = 0, this.i = 0; this.i < 1700; this.i++) p.frame(this.t += 1 / 60);
    },
    draw(x) { this.p.frame(this.t += 1 / 60); if (this.dry) return; this.art.draw(this.p, { w: this.w, h: this.h, px: this.gl.width / this.w, light: [this.w * .62, this.h * .3] }); x.drawImage(this.gl, 0, 0, W, H); x.fillStyle = INK; x.textBaseline = 'alphabetic'; x.letterSpacing = '-6px'; x.font = '700 210px Atkinson'; x.fillText('Verdigris', 92, 232); x.letterSpacing = '0px'; x.font = '400 45px Atkinson'; ['A programming language in which nothing', 'can point at something that is gone.'].forEach((l, i) => x.fillText(l, 100, 322 + i * 60)); x.font = '700 38px Atkinson'; x.fillText('github.com/ReverbDesigns/verdigris-lang', 100, 466); } },
};

export async function film() {
  const D = '..', src = {}; for (const f of ['threads', 'futures', 'duel', 'plant', 'box']) src[f] = (await get(`${D}/vg/${f}.vg`)).trimEnd();
  for (const [name, weight, file] of [['Atkinson', 400, 'atkinson-400'], ['Atkinson', 700, 'atkinson-700'], ['Commit', 400, 'commit-400']]) { const f = new FontFace(name, `url(${D}/fonts/${file}.woff2)`, { weight }); document.fonts.add(await f.load()); }
  const compiler = []; for (const f of ['syntax', 'types', 'check', 'layout', 'lower', 'emit_c', 'emit_wasm', 'host', 'verdigris']) compiler.push({ name: `src/${f}.js`, text: await get(`${D}/../src/${f}.js`) });
  const rt = await WebAssembly.compile(capped(await (await fetch(`${D}/../runtime/rt.wasm`)).arrayBuffer())), out = canvas(W, H), x = out.getContext('2d'), ready = new Set(); x.imageSmoothingQuality = 'high';
  return { out, SHOTS, count: name => Math.round((SHOTS[name].to - SHOTS[name].from) * FPS), frame(name, n, keep = true) { const s = SHOTS[name]; s.dry = !keep; if (!ready.has(name)) { s.start({ rt, src, compiler }); ready.add(name); } const t = n / FPS; x.setTransform(1, 0, 0, 1, 0, 0); s.draw(x, t, s.from + t); return out; } };
}
