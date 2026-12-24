// The music of the film: 16 seconds of the music box, played by the same program as on the page.
// It starts one bar into the tune, so that the last bar before the end leads home to D.
import { build } from '../src/live.js';
import { Synth, STRIKE, CHANGE } from '../src/synth.js';

export const LINE = 'for h in [h for h in Hole] { new Hole(h.bar, (h.step + 3) % 32) }', CHANGE_AT = 11.5, HOME_AT = 14, LENGTH = 16;
const STUB = /fn change\(\) \{\n\}/, HOME = [0, 2, 4, 6, 9, 11]; // D A D F# D A... the bars of the last chord, the lowest first

export class Score {
  constructor(rt, src) {
    this.first = build(src, { name: 'box.rv' }); this.next = build(src.replace(STUB, () => `fn change() {\n  ${LINE}\n}`), { name: 'box.rv' }); if (!this.next.ok) throw new Error(this.next.text[0]);
    this.s = new Synth(rt, this.first, 48000); this.s.set('step', 7); this.n = 0; const at = t => Math.round(t * 375);
    this.plan = new Map([[at(CHANGE_AT) - 1, () => { this.s.load(this.next); this.s.ask(CHANGE); }], [at(HOME_AT), () => { this.s.play(false); }], ...HOME.map((b, i) => [at(HOME_AT + i * .028), () => this.s.ask(STRIKE, b)])].reduce((m, [k, f]) => m.set(k, [...(m.get(k) || []), f]), new Map()));
  }
  // plays on until `t` seconds; `sink(left, right)` gets every 128 samples
  until(t, sink = () => {}) { for (const n = Math.round(t * 375); this.n < n; this.n++) { this.plan.get(this.n)?.forEach(f => f()); const l = new Float32Array(128), r = new Float32Array(128); this.s.block(l, r); const d = this.s.did; if (d?.what === CHANGE) this.did = d; sink(l, r); } }
}
