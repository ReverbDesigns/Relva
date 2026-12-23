// Puts the music box on the audio thread and back. If the browser won't have it there, it plays from the page instead.
import { Synth, slim } from './synth.js';

export class Sound {
  // `load` gives the audio thread its code
  constructor({ runtime, module, load }) { this.runtime = runtime; this.module = module; this.load = load; this.on = false; }
  async start(build, saved, { look, stop }) {
    this.hear = { look, stop }; this.on = true; const ctx = this.ctx = new (globalThis.AudioContext || globalThis.webkitAudioContext)({ sampleRate: 48000, latencyHint: 'interactive' }), out = this.out = ctx.createGain(); out.gain.value = 0; out.connect(ctx.destination); const awake = ctx.resume();
    try {
      await this.load(ctx.audioWorklet); const node = this.node = new AudioWorkletNode(ctx, 'box', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { runtime: this.runtime, build: slim(build), saved } });
      node.port.onmessage = ({ data: m }) => { if (m.look) this.hear.look(m.look); if (m.stop) this.hear.stop(m); if ('saved' in m) this.back?.(m.saved); }; this.tell = m => node.port.postMessage(m); node.onprocessorerror = () => this.hear.stop({ stop: 'the audio thread gave up' }); node.connect(out); this.where = 'thread';
    } catch (e) {
      const s = this.inner = new Synth(this.module, build, 48000, saved), node = this.node = ctx.createScriptProcessor(1024, 0, 2); let off = false; this.where = 'page';
      node.onaudioprocess = ({ outputBuffer: b }) => { const l = b.getChannelData(0), r = b.getChannelData(1); if (off) { l.fill(0); r.fill(0); return; } try { for (let i = 0; i < l.length; i += 128) s.block(l.subarray(i, i + 128), r.subarray(i, i + 128)); this.hear.look(s.look()); } catch (e) { off = true; this.hear.stop({ stop: e.message, line: e.line }); } };
      this.tell = m => { try { if (m.ask) s.ask(...m.ask); if (m.play !== undefined) s.play(m.play); if (m.build) { s.load(m.build, m.fresh); off = false; } if (m.save) { this.back?.(off ? null : s.save()); off = true; } } catch (e) { off = true; this.hear.stop({ stop: e.message, line: e.line }); } }; node.connect(out);
    }
    await awake; this.fade(1);
  }
  fade(v, time = .12) { this.out?.gain.setTargetAtTime(v * .95, this.ctx.currentTime, time); }
  // seconds between working out a sound and hearing it
  late() { return this.ctx ? Math.min(.25, this.ctx.outputLatency || this.ctx.baseLatency || 0) : 0; }
  // out of sight, out of hearing
  quiet(yes) { if (!this.ctx) return; clearTimeout(this.rest); if (yes) { this.fade(0, .15); this.rest = setTimeout(() => this.ctx?.suspend(), 900); } else { this.ctx.resume(); this.fade(1); } }
  // brings the program back, with everything that has changed meanwhile
  async end() { clearTimeout(this.rest); await this.ctx.resume(); this.fade(0, .04); await new Promise(r => setTimeout(r, 160)); const saved = await new Promise(r => { this.back = r; this.tell({ save: true }); setTimeout(() => r(null), 600); }); this.on = false; this.node.disconnect(); await this.ctx.close(); this.ctx = this.out = this.node = null; return saved; }
}
