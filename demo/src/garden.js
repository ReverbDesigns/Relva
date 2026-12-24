// Break it. Takes a small program, makes one random mistake in it, and lets the compiler decide.
import { build, Program, Stop } from './live.js';

export const random = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const TOKEN = /\/\/[^\n]*|"[^"]*"|\d+(?:\.\d+)?|[A-Za-z_]\w*|[-+*\/%<>=!]=|[-+*\/%<>=]|\S|\s+/g;
const WORDS = new Set('struct table new for in let var if else where delete commit fn return and or not true false float int none attempt reject'.split(' '));

// one mistake: gives the new text, and where in it the change is
export function mistake(src, rnd) {
  const pick = a => a[Math.floor(rnd() * a.length)], t = [...src.matchAll(TOKEN)].map(m => ({ s: m[0], at: m.index })), swap = (k, s) => ({ src: src.slice(0, k.at) + s + src.slice(k.at + k.s.length), from: k.at, to: k.at + s.length, was: k.s, now: s });
  const body = t.filter(k => !k.s.startsWith('//')), nums = body.filter(k => /^\d/.test(k.s)), names = body.filter(k => /^[A-Za-z_]/.test(k.s) && !WORDS.has(k.s)), ops = body.filter(k => /^([-+*\/%<>=!]=|[-+*\/%<>])$/.test(k.s));
  for (;;) {
    const r = rnd();
    if (r < .42) { const k = pick(nums), v = +k.s, whole = !k.s.includes('.'); let n = rnd() < .2 ? pick(nums).s : whole ? String(Math.max(0, v + pick([-3, -2, -1, 1, 2, 3, 5]))) : String(+(v * pick([-1, .3, .5, .7, .85, .97, 1.04, 1.15, 1.5, 2, 3])).toPrecision(3)); if (!whole && !n.includes('.')) n += '.0'; if (n !== k.s) return swap(k, n); continue; }
    if (r < .62) { const k = pick(names), n = pick(names).s; if (n !== k.s) return swap(k, n); continue; }
    if (r < .72) { const k = pick(ops), n = k.s.length > 1 && k.s !== '==' ? pick(['+=', '-=', '*=', '/=']) : pick(['+', '-', '*', '/', '<', '>', '==', '%']); if (n !== k.s) return swap(k, n); continue; }
    const lines = src.split('\n'), can = lines.map((l, i) => i).filter(i => lines[i].trim() && !lines[i].startsWith('//')), i = pick(can); let j = pick(can);
    const at = n => lines.slice(0, n).join('\n').length + (n ? 1 : 0);
    if (r < .82) { const was = lines[i].trim(); if (was === '}') continue; lines.splice(i, 1); return { src: lines.join('\n'), from: at(i), to: at(i), was, now: '' }; }
    if (r < .92) { if (i === j) continue; const l = lines[i]; if (l.trim() === '}') continue; lines.splice(i, 1); if (j > i) j--; lines.splice(j, 0, l); return { src: lines.join('\n'), from: at(j), to: at(j) + l.length, was: '', now: l.trim(), moved: true }; }
    const l = lines[i]; if (l.trim() === '}') continue; lines.splice(j, 0, l); return { src: lines.join('\n'), from: at(j), to: at(j) + l.length, was: '', now: l.trim() };
  }
}

// Compiles and runs one of them. A program that draws or grows without end is stopped by the page.
export function grow(rt, src, { most = 6000, rows = 9000, leash = false } = {}) {
  const t0 = performance.now(); let b; try { b = build(src, { name: 'plant.rv', leash }); } catch (e) { return { state: 'crashed', why: 'the compiler: ' + e.message, src }; }
  if (!b.ok) return { state: 'refused', why: b.text[0], src, ms: performance.now() - t0, compiled: b.ms };
  const lines = [], dots = []; let n = 0; const stroke = () => { if (++n > most) throw new Stop('enough'); };
  const draw = r => ({ rt_draw_line: (a, b, c, d, w) => { stroke(); lines.push(a, b, c, d, Number(w)); }, rt_draw_dot: (x, y, r) => { stroke(); dots.push(x, y, Number(r)); }, rt_draw_circle: stroke, rt_col_grow: (b, w, o, n) => { if (n > rows) throw new Stop('enough'); return r.rt_col_grow(b, w, o, n); } });
  let state = 'ran', why = ''; try { new Program(rt, b, { draw }).main(); } catch (e) { state = e.message === 'enough' ? n > most ? 'ran' : 'endless' : e instanceof Stop ? 'stopped' : 'crashed'; why = e.message; }
  return { state, why, src, lines, dots, bytes: b.size, ms: performance.now() - t0, compiled: b.ms };
}
// the part of a drawing that is worth looking at, as a middle and a scale
export function frame(g, closest = 2.4) {
  const xs = [], ys = []; for (let i = 0; i < g.lines.length; i += 5) { xs.push(g.lines[i], g.lines[i + 2]); ys.push(g.lines[i + 1], g.lines[i + 3]); } for (let i = 0; i < g.dots.length; i += 3) { xs.push(g.dots[i]); ys.push(g.dots[i + 1]); }
  const ok = a => a.filter(v => Math.abs(v) < 1e4).sort((a, b) => a - b), a = ok(xs), b = ok(ys); if (!a.length || !b.length) return null; const cut = v => [v[Math.floor(v.length * .005)], v[Math.ceil(v.length * .995) - 1]], [x0, x1] = cut(a), [y0, y1] = cut(b), wide = Math.max(x1 - x0, y1 - y0, 1e-3);
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min(closest, 1.72 / wide) };
}
export const same = (a, b) => a.lines && b.lines && a.lines.length === b.lines.length && a.dots.length === b.dots.length && a.lines.every((v, i) => Object.is(v, b.lines[i])) && a.dots.every((v, i) => Object.is(v, b.dots[i]));

// Copper wire on a patina ground: each stroke is laid down as shade, metal and light.
export function paint(ctx, g, x, y, size, px = 1, f = frame(g)) {
  if (!f) return; const s = size * .47 * f.k, sx = v => x + size * .5 + (v - f.x) * s, sy = v => y + size * .5 - (v - f.y) * s, fat = Math.sqrt(f.k); ctx.save(); ctx.beginPath(); ctx.rect(x, y, size, size); ctx.clip(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const groups = new Map(); for (let i = 0; i < g.lines.length; i += 5) { const w = Math.min(90, Math.abs(g.lines[i + 4])), k = Math.max(1, Math.round(w / 4)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
  const wide = k => Math.max(.55 / px, (k * 4 / 1000 * size * .2 + size * .003) * fat), trace = (ids, dx, dy) => { ctx.beginPath(); let px_ = NaN, py_ = NaN; for (const i of ids) { const a = sx(g.lines[i]) + dx, b = sy(g.lines[i + 1]) + dy, c = sx(g.lines[i + 2]) + dx, d = sy(g.lines[i + 3]) + dy; if (!(Math.abs(a) < 1e5 && Math.abs(b) < 1e5 && Math.abs(c) < 1e5 && Math.abs(d) < 1e5)) continue; if (a !== px_ || b !== py_) ctx.moveTo(a, b); ctx.lineTo(c, d); px_ = c; py_ = d; } ctx.stroke(); };
  const order = [...groups.keys()].sort((a, b) => a - b), u = size / 200, dots = (r0, dx, dy) => { ctx.beginPath(); for (let i = 0; i < g.dots.length; i += 3) { const a = sx(g.dots[i]) + dx, b = sy(g.dots[i + 1]) + dy, r = Math.max(.8 / px, (1.7 + Math.min(60, Math.abs(g.dots[i + 2])) * .05) * u * r0 * fat); if (Math.abs(a) < 1e5 && Math.abs(b) < 1e5) { ctx.moveTo(a + r, b); ctx.arc(a, b, r, 0, 7); } } ctx.fill(); };
  ctx.globalAlpha = .3; ctx.strokeStyle = ctx.fillStyle = '#0d3a30'; for (const k of order) { ctx.lineWidth = wide(k) * 1.15; trace(groups.get(k), 1.4 * u, 2.6 * u); } dots(1.1, 1.4 * u, 2.6 * u); ctx.globalAlpha = 1;
  for (const k of order) { const w = wide(k); ctx.strokeStyle = '#5a2412'; ctx.lineWidth = w; trace(groups.get(k), 0, 0); } for (const k of order) { const w = wide(k); ctx.strokeStyle = '#b9643a'; ctx.lineWidth = w * .72; trace(groups.get(k), -w * .06, -w * .1); } for (const k of order) { const w = wide(k); if (w < 1 / px) continue; ctx.strokeStyle = '#f6c5a4'; ctx.lineWidth = w * .24; trace(groups.get(k), -w * .16, -w * .22); }
  ctx.fillStyle = '#5a2412'; dots(1, 0, 0); ctx.fillStyle = '#cf7a4c'; dots(.8, -.15 * u, -.2 * u); ctx.fillStyle = '#ffd9bf'; dots(.3, -.5 * u, -.6 * u); ctx.restore();
}
