// Breeds one plant at a time, away from the page, so a program that runs too long can be thrown out with its worker.
import { grow, mistake, random } from './garden.js';
let rt, rnd = random(1);
onmessage = ({ data: m }) => { if (m.runtime) { rt = new WebAssembly.Module(m.runtime); rnd = random(m.seed); return; } const k = m.as ? { src: m.as } : mistake(m.src, rnd), g = grow(rt, k.src); g.lines = Float32Array.from(g.lines || []); g.dots = Float32Array.from(g.dots || []); postMessage({ ...g, tile: m.tile, turn: m.turn, from: k.from, to: k.to, was: k.was, now: k.now, moved: k.moved }, [g.lines.buffer, g.dots.buffer]); };
