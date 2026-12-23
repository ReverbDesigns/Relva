// Maybe. A sheet of copper, with every future the program tries scratched into it for one frame.
import { context, shader, Still } from './gl.js';

// A swallow seen from above, flying to the right: half an outline, mirrored. Points along each curve, then cut into triangles.
function swallow() {
  const pt = [], q = (a, b, c, n) => { for (let i = 0; i < n; i++) { const t = i / n, u = 1 - t; pt.push([u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]); } };
  q([1.06, 0], [.92, .1], [.7, .13], 6); q([.7, .13], [.5, .16], [.42, .2], 4); q([.42, .2], [.38, .62], [-.02, 1.02], 12); q([-.02, 1.02], [-.34, 1.32], [-.72, 1.5], 12); q([-.72, 1.5], [-.38, 1.06], [-.26, .78], 10); q([-.26, .78], [-.14, .4], [-.2, .17], 10); q([-.2, .17], [-.5, .1], [-.72, .15], 6); q([-.72, .15], [-1.15, .24], [-1.72, .44], 10); q([-1.72, .44], [-1.2, .14], [-.86, 0], 10); pt.push([-.86, 0]);
  const area = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), left = pt.map((_, i) => i), out = [], sign = Math.sign(pt.reduce((s, p, i) => { const n = pt[(i + 1) % pt.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0));
  for (let guard = 0; left.length > 2 && guard < 9999; guard++) for (let i = 0; i < left.length; i++) { const [a, b, c] = [left[(i + left.length - 1) % left.length], left[i], left[(i + 1) % left.length]].map(k => pt[k]); if (area(a, b, c) * sign <= 1e-9) continue;
    if (left.some(k => { const p = pt[k]; return p !== a && p !== b && p !== c && area(a, b, p) * sign >= 0 && area(b, c, p) * sign >= 0 && area(c, a, p) * sign >= 0; })) continue; out.push(...a, ...b, ...c); left.splice(i, 1); break; }
  const all = []; for (const m of [1, -1]) for (let i = 0; i < out.length; i += 2) all.push(out[i], out[i + 1] * m); return new Float32Array(all);
}

export class Maybe {
  constructor(canvas) {
    const gl = this.gl = context(canvas, { antialias: true }); this.lines = new Float32Array(5 * 40000); this.dots = new Float32Array(4 * 12000); this.nl = this.nd = 0;
    this.drawApi = { rt_draw_line: (x0, y0, x1, y1, k) => { if (this.nl < 40000) { this.lines.set([x0, y0, x1, y1, Number(k)], this.nl++ * 5); } }, rt_draw_dot: (x, y, k) => { if (this.nd < 12000) this.dots.set([x, y, Number(k), 0], this.nd++ * 4); } };
    this.sheet = new Still(gl, `in vec2 uv; out vec4 o; uniform vec2 size; uniform float px;
      void main() { vec2 p = vec2(uv.x, 1. - uv.y) * size; float fine = noise(vec2(p.x * .005, p.y * 2.3)) * .45 + noise(vec2(p.x * .013 + 7., p.y * 1.1)) * .35 + noise(vec2(p.x * .03 + 3., p.y * .45)) * .2, wide = fbm3(p * .0013 + 2.);
        float across = (p.x * .8 + p.y * .42) / size.y + wide * .35, window = smoothstep(.12, .42, across) * smoothstep(.95, .6, across) + .6 * smoothstep(1.35, 1.5, across) * smoothstep(1.85, 1.6, across); // light from a tall window, smeared sideways by the brushing
        vec3 c = mix(rgb(0xB4603B), rgb(0xF0B08C), clamp(.18 + .62 * window + .5 * (fine - .5) * (.5 + window), 0., 1.)); c = mix(c, rgb(0x7E3A20), .55 * smoothstep(.45, 1.2, length((uv - .5) * vec2(1.05, 1.15)) * 1.25));
        o = vec4(srgb(c), 1); }`);
    this.scratch = shader(gl, `layout(location = 0) in vec4 seg; layout(location = 1) in float k; uniform vec2 size, off; uniform float px, light; out float a;
      void main() { vec2 A = seg.xy, B = seg.zw, d = normalize(B - A + 1e-6), n = vec2(-d.y, d.x); float w = max(.5 / px, .22 + .13 * k) * .5 + .22; vec2 p = mix(A, B, float(gl_VertexID & 1)) + n * (float(gl_VertexID >> 1) * 2. - 1.) * w + off; a = (.3 + .13 * k); gl_Position = vec4(p / size * vec2(2, -2) + vec2(-1, 1), 0, 1); }`,
      `in float a; out vec4 o; uniform float light; void main() { float k = min(a, 1.); o = light > .5 ? vec4(vec3(1., .85, .72) * k * .5, k * .5) : vec4(vec3(.17, .055, .025) * k, k); }`);
    this.dot = shader(gl, `layout(location = 0) in vec4 d; uniform vec2 size; out vec2 v; out float k; void main() { k = d.z; v = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * 1.3; float r = k < 0. ? 3.4 : 0.; gl_Position = vec4((d.xy + v * r) / size * vec2(2, -2) + vec2(-1, 1), 0, 1); }`,
      `in vec2 v; in float k; out vec4 o; void main() { float r = length(v), a = smoothstep(1.15, .85, r); vec3 c = mix(rgb(0x2E8C78), rgb(0x9ED8C6), smoothstep(1., .2, r + v.y * .4)); o = vec4(srgb(c) * a, a); }`);
    this.coin = shader(gl, `layout(location = 0) in vec4 c; layout(location = 1) in vec2 more; uniform vec2 size; uniform float shadow; out vec2 v; out float spin, r, px, fade; void main() { r = c.z; spin = c.w; fade = more.x; px = more.y; float grow = mix(1.8, 1., smoothstep(0., 1., fade)); v = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * (shadow > .5 ? 1.7 : 1.08); vec2 p = c.xy + v * r * grow + shadow * vec2(3.5, 7.) * (1. + 2.5 * (1. - fade)); gl_Position = vec4(p / size * vec2(2, -2) + vec2(-1, 1), 0, 1); }`,
      `in vec2 v; in float spin, r, px, fade; out vec4 o; uniform float shadow;
      float relief(vec2 p) { float d = length(p), h = smoothstep(1., .965, d) - .55 * smoothstep(.87, .82, d); float a = atan(p.y, p.x), bead = cos(a * 44.); h += .22 * smoothstep(.2, .9, bead) * smoothstep(.76, .785, d) * smoothstep(.83, .81, d); // a rim, a ring of beads and a wreath of leaves
        for (int i = 0; i < 9; i++) { float t = float(i) * .6981 + .2; vec2 c = vec2(cos(t), sin(t)) * .5, q = p - c; float s = sin(t + 1.05), k = cos(t + 1.05); q = vec2(k * q.x + s * q.y, -s * q.x + k * q.y); float e = length(q / vec2(.25, .085)); h += .42 * smoothstep(1., .5, e) - .16 * smoothstep(.02, 0., abs(q.y)) * smoothstep(1., .8, e); }
        return h + .5 * smoothstep(.17, .1, length(p)); }
      void main() { float d = length(v); if (shadow > .5) { float a = .42 * smoothstep(1.5, .55, d) * mix(.45, 1., fade); o = vec4(vec3(.12, .03, .012) * a, a); return; }
        float s = sin(spin), k = cos(spin); mat2 R = mat2(k, s, -s, k); vec2 q = R * v, e = vec2(1.6 / (r * px), 0) + vec2(.012, 0); float h = relief(q); vec2 g = vec2(relief(q + e) - relief(q - e), relief(q + e.yx) - relief(q - e.yx)) / (2. * e.x); g = transpose(R) * g; vec3 n = normalize(vec3(-g * .085, 1));
        vec3 l = room(reflect(vec3(0, 0, -1), n * vec3(1, -1, 1)) + vec3(v.x * .25, .22 - v.y * .5, 0)); vec3 c = COPPER * vec3(1., .74, .62) * (.16 + 1.05 * l) * (.7 + .4 * h); float a = smoothstep(1.02, 1. - 1.6 / (r * px), d); o = vec4(srgb(1. - exp(-c * 1.5)) * a, a); }`);
    this.bird = shader(gl, `layout(location = 0) in vec2 p; uniform vec2 size, at, way; uniform float flap, scale, shadow; out vec2 v; void main() { v = p; float wing = smoothstep(.15, 1.5, abs(p.y)); vec2 q = vec2(p.x - wing * .34 * flap, p.y * (1. - .3 * flap * wing)) * scale; q = vec2(q.x * way.x - q.y * way.y, q.x * way.y + q.y * way.x) + at; gl_Position = vec4(q / size * vec2(2, -2) + vec2(-1, 1), 0, 1); }`,
      `in vec2 v; out vec4 o; uniform float shadow, alpha; uniform vec2 way; void main() { if (shadow > .5) { o = vec4(vec3(.1, .025, .01) * .075, .075); return; } float wing = abs(v.y); vec3 n = normalize(vec3(-.35, v.y * .9 * exp(-wing * 3.) + .15 * sign(v.y), 1.)); n.xy = vec2(n.x * way.x - n.y * way.y, n.x * way.y + n.y * way.x);
        float up = dot(n, normalize(vec3(-.45, -.8, .6))); vec3 c = mix(rgb(0x0E1517), rgb(0x1E4A4A), clamp(up * 1.1 - .1, 0., 1.)); c += rgb(0x6FB9A8) * .35 * pow(max(up, 0.), 9.); float quill = smoothstep(.35, .5, wing) * (.5 + .5 * sin((v.x * 1.1 - wing * .55) * 70.)); c *= 1. - .22 * quill; o = vec4(srgb(c) * alpha, alpha); }`);
    this.vaoL = gl.createVertexArray(); gl.bindVertexArray(this.vaoL); this.bufL = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufL); gl.bufferData(gl.ARRAY_BUFFER, this.lines.byteLength, gl.DYNAMIC_DRAW); for (const [i, n, o] of [[0, 4, 0], [1, 1, 16]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 20, o); gl.vertexAttribDivisor(i, 1); }
    this.vaoD = gl.createVertexArray(); gl.bindVertexArray(this.vaoD); this.bufD = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufD); gl.bufferData(gl.ARRAY_BUFFER, this.dots.byteLength, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(0, 1);
    this.vaoC = gl.createVertexArray(); gl.bindVertexArray(this.vaoC); this.bufC = gl.createBuffer(); this.coins = new Float32Array(6 * 200); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufC); gl.bufferData(gl.ARRAY_BUFFER, this.coins.byteLength, gl.DYNAMIC_DRAW); for (const [i, n, o] of [[0, 4, 0], [1, 2, 16]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 24, o); gl.vertexAttribDivisor(i, 1); }
    const mesh = swallow(); this.nb = mesh.length / 2; this.vaoB = gl.createVertexArray(); gl.bindVertexArray(this.vaoB); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.empty = gl.createVertexArray(); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  begin() { this.nl = this.nd = 0; }
  // how many futures ended this frame, and how many of them badly: every future marks its end with a dot
  futures() { let dead = 0; for (let i = 0; i < this.nd; i++) if (this.dots[i * 4 + 2] < 0) dead++; return [this.nd, dead]; }
  draw(p, { w, h, px, t = 0, flap = 0 }) {
    const gl = this.gl; gl.bindVertexArray(this.empty); this.sheet.draw(w, h, px); gl.enable(gl.BLEND);
    if (this.nl) { gl.bindVertexArray(this.vaoL); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufL); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.lines, 0, this.nl * 5); for (const [lit, ox, oy] of [[1, .5, .8], [0, 0, 0]]) { this.scratch.use().f('size', w, h).f('px', px).f('light', lit).f('off', ox, oy); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.nl); } }
    if (this.nd) { gl.bindVertexArray(this.vaoD); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufD); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dots, 0, this.nd * 4); this.dot.use().f('size', w, h); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.nd); }
    const n = Math.min(200, p.len('Penny')); if (n) { const x = p.col('Penny.at.x'), y = p.col('Penny.at.y'), r = p.col('Penny.r'), s = p.col('Penny.spin'), a = p.col('Penny.age'), g = (c, i) => Number(c.v[c.at + i * c.step]); for (let i = 0; i < n; i++) this.coins.set([g(x, i), g(y, i), g(r, i), g(s, i), Math.min(1, g(a, i) / 14), px], i * 6);
      gl.bindVertexArray(this.vaoC); gl.bindBuffer(gl.ARRAY_BUFFER, this.bufC); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.coins, 0, n * 6); for (const shadow of [1, 0]) { this.coin.use().f('size', w, h).f('shadow', shadow); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); } }
    if (p.len('Swallow')) { const x = p.get('Swallow.at.x'), y = p.get('Swallow.at.y'), wx = p.get('Swallow.way.x'), wy = p.get('Swallow.way.y'), s = this.bird.use().f('size', w, h).f('way', wx, wy).f('flap', flap).f('scale', 24); gl.bindVertexArray(this.vaoB); s.f('shadow', 1); for (let i = 0; i < 12; i++) { s.f('at', x + 7 + Math.cos(i * 2.4) * Math.sqrt(i) * 1.6, y + 15 + Math.sin(i * 2.4) * Math.sqrt(i) * 1.6); gl.drawArrays(gl.TRIANGLES, 0, this.nb); } s.f('shadow', 0).f('at', x, y).f('alpha', 1); gl.drawArrays(gl.TRIANGLES, 0, this.nb); }
    gl.bindVertexArray(null);
  }
}
