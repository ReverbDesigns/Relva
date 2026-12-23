// The music box on the browser's audio thread: the same compiled program next to the same runtime, asked for 128 samples 375 times a second.
import { Synth } from './synth.js';

registerProcessor('box', class extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super(); this.s = new Synth(new WebAssembly.Module(o.runtime), o.build, sampleRate, o.saved); this.n = 0;
    this.port.onmessage = ({ data: m }) => { try { if (m.ask) this.s.ask(...m.ask); if (m.play !== undefined) this.s.play(m.play); if (m.build) { this.s.load(m.build, m.fresh); this.off = false; } if (m.save) { this.port.postMessage({ saved: this.off ? null : this.s.save() }); this.off = true; } } catch (e) { this.fail(e); } };
  }
  fail(e) { this.off = true; this.port.postMessage({ stop: e.message, line: e.line }); }
  process(_, [out]) {
    if (!this.off) try { this.s.block(out[0], out[1] || new Float32Array(out[0].length)); if (++this.n % 5 === 0) this.port.postMessage({ look: this.s.look() }); } catch (e) { out.forEach(c => c.fill(0)); this.fail(e); }
    return true;
  }
});
