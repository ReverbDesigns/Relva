// Runs the music box, 128 samples at a time, wherever it is put: on the browser's audio thread, on the page, or in Node.
import { Program } from './program.js';

const MOST = 1.2e6; // steps an edited program may take for 128 samples; with more it could not keep up anyway
export const STRIKE = 2, PUNCH = 1, SAW = 3, CHANGE = 4; // what the page can ask for
// the part of a compiled program that can be sent to another thread
export const slim = b => ({ bytes: b.bytes, data: b.data, stores: b.stores, globals: b.globals, shape: b.shape, begins: b.begins, size: b.size });

export class Synth {
  constructor(rtModule, build, rate, saved = null) { this.rt = rtModule; this.rate = rate; this.asks = []; this.playing = true; if (saved) { this.p = new Program(rtModule, build, { clock: () => 0, saved: saved.state }); this.p.most = MOST; } else this.begin(build); if (saved) this.play(saved.playing); }
  begin(build) { this.p = new Program(this.rt, build, { clock: () => 0 }).main(); this.p.most = MOST; this.set('rate', this.rate); this.set('play', this.playing ? 1 : 0); }
  save() { return { state: this.p.save(), playing: this.playing }; }
  set(name, v) { this.p.set('Player.' + name, v); }
  // new code takes over the rows, so the tune goes on; if the tables look different it starts again
  load(build, fresh = false) { const kept = !fresh && !this.p.broken && this.p.load(build); if (!kept) this.begin(build); return kept; }
  play(on) { this.playing = on; this.set('play', on ? 1 : 0); }
  ask(what, bar = 0, at = 0) { this.asks.push([what, bar, at]); }
  sizes() { return ['Bar', 'Hole', 'Ring'].map(t => this.p.len(t)); }
  block(left, right) {
    const a = this.asks.shift(), before = a && this.sizes(); if (a) { this.set('ask', a[0]); this.set('bar', a[1]); this.set('at', a[2]); }
    this.p.frame(0); const l = this.p.col('Sound.left'), r = this.p.col('Sound.right'), n = Math.min(left.length, this.p.len('Sound')); for (let i = 0; i < n; i++) { left[i] = Math.max(-1, Math.min(1, l.v[l.at + i * l.step] || 0)); right[i] = Math.max(-1, Math.min(1, r.v[r.at + i * r.step] || 0)); }
    if (a) this.did = { what: a[0], bar: a[1], before, after: this.sizes(), rings: Number(this.p.get('Player.rings')) };
  }
  // what the picture needs: which rods there are and how high they sound, how much each overtone of each rod rings, and where the holes are
  look() {
    const p = this.p, n = p.len('Bar'), id = p.col('Bar.id'), at = (c, i) => c.v[c.at + i * c.step], ids = Array.from({ length: n }, (_, i) => Number(at(id, i))), ring = new Float32Array(48), rings = p.len('Ring'), holes = [], pitch = new Float32Array(12);
    if (n) { const c = p.col('Bar.pitch'); ids.forEach((id, i) => { pitch[id] = at(c, i); }); }
    if (rings) { const b = p.col('Ring.bar'), t = p.col('Ring.tone'), x = p.col('Ring.x'), y = p.col('Ring.y'); for (let i = 0; i < rings; i++) { const k = Number(at(t, i)); if (k < 4) ring[ids[at(b, i)] * 4 + k] += Math.hypot(at(x, i), at(y, i)); } }
    const h = p.len('Hole'); if (h) { const b = p.col('Hole.bar'), s = p.col('Hole.step'); for (let i = 0; i < h; i++) holes.push(ids[at(b, i)] * 32 + (Number(at(s, i)) & 31)); }
    const did = this.did; this.did = null; return { beat: Number(p.get('Player.beat')), play: this.playing, bars: ids, ring, rings, holes, pitch, pos: Number(p.get('Player.step')) + 1 - p.get('Player.wait') / p.get('Player.beat'), did };
  }
}
