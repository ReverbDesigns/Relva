// Films a drawing program with ffmpeg: node web/film.mjs examples/koi.vg assets/pond.gif [width] [height] [seconds] [warm-up seconds]
// The pictures are the program's own output, frame by frame. The end fades into the beginning, so the film can loop.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, execFileSync } from 'node:child_process'; import { once } from 'node:events'; import { fileURLToPath } from 'node:url';
import { compile, formatError } from '../src/verdigris.js'; import { instantiate } from '../src/host.js';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), [file, out, w = 800, h = 400, secs = 5.2, warm = 4] = process.argv.slice(2), W = +w, H = +h, src = fs.readFileSync(file, 'utf8'), c = compile(src);
if (!c.ok) { console.error(c.errors.map(e => formatError(src, e)).join('\n')); process.exit(1); }
const p = instantiate(new WebAssembly.Module(fs.readFileSync(path.join(root, 'runtime/rt.wasm'))), c.bytes, c.data, { write() {} }), fb = p.screen(W, H); p.main();
// someone feeds the fish: [second, x, y] as parts of the picture
const taps = [[0.4, 0.3, 0.4], [0.7, 0.34, 0.5], [2.6, 0.72, 0.55], [2.9, 0.68, 0.45]], FPS = 60, KEEP = 3, FADE = 10, film = path.join(os.tmpdir(), `vg-film-${process.pid}.mp4`);
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS / KEEP), '-i', '-', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv444p', film], { stdio: ['pipe', 'inherit', 'inherit'] });
const n = Math.round(secs * FPS / KEEP), keep = [], total = (n + FADE) * KEEP, w0 = Math.round(warm * FPS);
for (let i = 0; i < w0 + total; i++) {
  const s = (i - w0) / FPS, t = taps.find(t => s >= t[0] && s < t[0] + 0.2); p.touch(t ? t[1] * W : 0, t ? t[2] * H : 0, !!t); p.frame(i / FPS);
  if (i >= w0 && (i - w0) % KEEP === 0) keep.push(Buffer.from(p.pixels(fb, W, H)));
}
for (let k = 0; k < n; k++) { // the first pictures are mixed with the ones that follow the last
  let f = keep[k]; if (k < FADE) { const a = (k + 1) / (FADE + 1), g = keep[n + k], m = Buffer.alloc(f.length); for (let j = 0; j < f.length; j++) m[j] = f[j] * a + g[j] * (1 - a); f = m; }
  if (!ff.stdin.write(f)) await once(ff.stdin, 'drain');
}
ff.stdin.end(); await once(ff, 'close');
if (!out.endsWith('.gif')) fs.copyFileSync(film, out);
else execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', film, '-vf', 'fps=12.5,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', out]);
fs.unlinkSync(film); console.log(`${out}: ${n} pictures, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
