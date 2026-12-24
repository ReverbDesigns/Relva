// One clock for every picture on the page. Only what can be seen moves, and a program that stops takes nothing else down with it.
import { build, Program, Stop, stats } from './live.js';

export const num = n => Math.round(n).toLocaleString('en-US'), ms = n => n < 10 ? n.toFixed(1) : num(n), still = matchMedia('(prefers-reduced-motion: reduce)');
export const why = e => e instanceof Stop ? `It stopped: ${e.message}${e.line ? ` (line ${e.line})` : ''}.` : /^no (column|table)/.test(e.message) ? `It compiles, but the picture is drawn from a ${e.message.split(' ')[1]} that is gone: ${e.message.split(' ')[2].replace(/;$/, '')}.` : `The page could not draw this: ${e.message}`;
export const refused = b => ({ ok: false, text: b.text[0], line: b.errors[0].line ?? +(/line (\d+)/.exec(b.text[0]) || [])[1] });
export const scenes = [];

export class Scene {
  constructor(canvas, name) {
    this.canvas = canvas; this.name = name; this.seen = false; this.broken = false; this.t = 0; this.left = 0; this.fine = 1; this.playing = !still.matches; scenes.push(this);
    new IntersectionObserver(es => { this.seen = es.at(-1).isIntersecting; this.saw?.(this.seen); }, { rootMargin: '80px' }).observe(canvas);
    const size = () => { const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return; this.px = Math.max(.6, Math.min(2, devicePixelRatio || 1) * this.fine); this.w = r.width; this.h = r.height; canvas.width = Math.round(r.width * this.px); canvas.height = Math.round(r.height * this.px); this.run(() => this.resize?.()); this.dirty = true; }; new ResizeObserver(size).observe(canvas); this.size = size; size();
  }
  // draws with fewer pixels; gives back a way to undo that, or nothing if it can't get any lighter
  lighter() { const was = this.fine; if (was < .45) return null; this.fine = was * .75; this.size(); return () => { this.fine = was; this.size(); }; }
  at(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  run(f) { if (!this.broken) try { f(); } catch (e) { this.halt(e); } }
  halt(e) { this.broken = true; this.left = 0; if (!(e instanceof Stop)) console.warn(this.name, e.message); this.code?.fail(why(e), e.line); }
  move(dt) { if (this.playing) { this.left += dt * 60; for (let n = 0; this.left >= 1 && n < 3 && !this.broken; n++) { this.left -= 1; this.t += 1 / 60; this.run(() => this.step()); } if (this.left > 3) this.left = 0; } this.run(() => this.draw()); this.dirty = false; }

  // starts the program of this scene. `options` says what stands in for the runtime's drawing, files and so on
  begin(rt, src, file, options = {}) { this.rt = rt; this.first = src; this.file = file; this.options = options; this.restart(build(src, { name: file })); }
  restart(b) { this.prog = new Program(this.rt, b, this.options).main(); this.begun?.(); this.resize?.(); }
  // compiles a changed program and puts it in the place of the running one
  swap(text) {
    const b = build(text, { name: this.file, leash: text !== this.first }); if (!b.ok) return refused(b); let kept, rows = 0;
    try { const stood = this.broken; kept = !stood && this.prog.load(b); this.broken = false; b.stood = stood; if (kept) rows = [...new Set(b.stores.map(s => s.table))].reduce((n, t) => n + this.prog.len(t), 0); else this.restart(b); } catch (e) { this.broken = true; return { ok: false, text: why(e), line: e.line, note: 'Change it and it starts again.' }; }
    this.dirty = true; return { ok: true, note: made(b, kept, rows) };
  }
}
export const made = (b, kept, rows) => `Compiled in ${ms(b.ms)} ms to ${num(b.size)} bytes. ${kept ? rows ? `All ${num(rows)} rows stayed where they were.` : 'It went on where it was.' : b.stood ? 'It started again.' : 'Its tables or its first lines changed, so it started again.'}`;

// If frames come late, what is on the screen gets lighter, step by step. If that doesn't help, the screen itself is slow (a phone saving power), and it goes back.
let before = 0, late = 16, frames = 0, tried = null, enough = false;
function watch(gap) {
  if (gap > 2500 || enough) return; late += (Math.min(gap, 600) - late) * (frames < 8 ? .3 : .06); if (++frames < (late > 120 ? 5 : 50)) return;
  if (tried) { if (late > tried.late * .92 && late < 45) { tried.undo.forEach(u => u()); enough = true; } tried = null; frames = 0; }
  else if (late > 25) { const undo = scenes.filter(s => s.seen && s.playing && s.lighter).map(s => s.lighter()).filter(Boolean); if (undo.length) tried = { late, undo }; frames = 0; }
}
document.addEventListener('visibilitychange', () => { before = 0; });
export function loop(now) { if (before) watch(now - before); const dt = Math.min(.05, before ? (now - before) / 1000 : 0); before = now; for (const s of scenes) if (s.seen || s.dirty || s.always) s.move(dt); requestAnimationFrame(loop); }
export { build, stats };
