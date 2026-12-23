// Gone. Draws the Bead table: the vertex shader reads a bead, then follows its link to the bead ahead.
import { context, shader, Still, columns, Tables } from './gl.js';

export class Gone {
  constructor(canvas) {
    const gl = this.gl = context(canvas, { antialias: true, depth: true }); this.tables = new Tables(gl);
    this.ground = new Still(gl, `in vec2 uv; out vec4 o; uniform vec2 size; uniform float px;
      void main() { vec2 p = vec2(uv.x, 1. - uv.y) * size; // chalky patina, as on an old roof: run-off streaks, paler blooms, a few pits down to the metal
        float bloom = fbm(p * .0032 + 4.), streak = fbm3(vec2(p.x * .035, p.y * .0022)), grain = noise(p * .9) * .5 + noise(p * 2.1) * .5, pit = smoothstep(.735, .8, fbm(p * .021 + 9.));
        vec3 c = mix(rgb(0x7FB5A5), rgb(0xA9D0C3), smoothstep(.3, .7, bloom)); c = mix(c, rgb(0x6EA596), .5 * smoothstep(.5, .85, streak)); c *= .965 + .07 * grain; c = mix(c, rgb(0x5C8474), .26 * pit);
        o = vec4(srgb(c), 1); }`);
    // Each wire keeps one depth, so wires that share a path never swap places. First the metal, then the shade each wire throws on whatever lies under it.
    const follow = `${columns('x y shade')}${columns('ahead', 'int')}uniform vec2 size; uniform float spread; out vec2 v; out float s, w; out vec2 tan_, pos;
      vec2 P(int i) { return vec2(x(i), y(i)); }
      void main() { int i = gl_InstanceID, j = ahead(i); gl_Position = vec4(2, 2, 2, 1); if (j < 0) return; int k = ahead(j); // the bead ahead, and the one ahead of that
        vec2 a = P(i), b = P(j), d = b - a, e = k < 0 ? d : P(k) - b; if (dot(d, d) > 1600.) return;
        bool front = (gl_VertexID & 1) == 1; float side = float(gl_VertexID >> 1) * 2. - 1.; vec2 t = normalize((front ? e : d) + 1e-5); // neighbours share their corners exactly
        s = shade(i); w = mix(.8, 1.9, pow(fract(s * 7.31), 2.)); float r = w + spread; v = vec2(side * r, 0); tan_ = t; pos = (front ? b : a) + vec2(-t.y, t.x) * side * r;
        gl_Position = vec4(pos / size * vec2(2, -2) + vec2(-1, 1), fract(s * 91.7) * 1.8 - .9, 1); }`;
    this.wire = shader(gl, follow, `in vec2 v; in float s, w; in vec2 tan_, pos; out vec4 o; uniform vec2 light, size;
      void main() { float h = clamp(v.x / w, -1., 1.); vec2 t = normalize(tan_), side = vec2(-t.y, t.x); vec3 n = normalize(vec3(side * h, sqrt(max(0., 1. - h * h)) + .1));
        vec2 to = (light - pos) / size.y; float near = 1. / (1. + 1.7 * dot(to, to)); vec3 L = normalize(vec3(to * .8, .6)), H = normalize(L + vec3(0, 0, 1));
        vec3 base = mix(vec3(.36, .075, .03), vec3(.82, .27, .13), smoothstep(0., 1., fract(s * 3.7))), hot = vec3(1., .5, .33); base = mix(base, vec3(.95, .42, .25), step(.92, s)); if (s < .045) { base = vec3(.075, .25, .19); hot = vec3(.5, .9, .75); } // here and there one that has already turned green
        float th = dot(vec3(t, 0), H), shine = sqrt(max(0., 1. - th * th)); vec3 c = base * (.17 + .85 * max(0., dot(n, L)) * (.42 + near)) + hot * (.2 * pow(shine, 20.) + .95 * pow(shine, 150.)) * (.16 + near) * n.z * n.z;
        o = vec4(srgb(1. - exp(-c * 1.7)), 1); }`);
    this.under = shader(gl, follow, `in vec2 v; in float s, w; in vec2 tan_, pos; out vec4 o;
      void main() { vec2 t = normalize(tan_), side = vec2(-t.y, t.x); float a = .5 * (1. - smoothstep(w * .5, w + 4.5, abs(v.x - 1.6 * dot(side, vec2(.42, .9))))); o = vec4(vec3(.05, .055, .045) * a, a); }`);
    this.flake = shader(gl, `${columns('x y age')}uniform vec2 size; uniform float px; out vec2 v; out float a, k;
      void main() { int i = gl_InstanceID; vec2 p = vec2(x(i), y(i)); a = age(i); k = hash(float(i) + floor(p.x)); v = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; float r = (1.1 + 2.4 * hash(float(i) * 1.7)) * (1. - a * .6); p += v * r; gl_Position = vec4(p / size * vec2(2, -2) + vec2(-1, 1), 0, 1); }`,
      `in vec2 v; in float a, k; out vec4 o; void main() { float r = length(v), c = smoothstep(1., .7, r) * smoothstep(1., .55, a); vec3 g = mix(vec3(.75, .27, .12), vec3(1., .74, .52), k); o = vec4(srgb(1. - exp(-g * (2.4 - 1.3 * r))) * c, c); }`);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  draw(p, { w, h, px, light }) {
    const gl = this.gl; this.ground.draw(w, h, px); gl.enable(gl.BLEND); this.tables.fresh();
    const n = p.len('Bead'); if (n) {
      const pass = (s, spread) => { s.use().f('size', w, h).f('light', ...light).f('spread', spread); this.tables.bind(p, s, { x: 'Bead.at.x', y: 'Bead.at.y', ahead: 'Bead.ahead', shade: 'Bead.shade' }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); };
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND); pass(this.wire, 0); gl.enable(gl.BLEND); gl.depthMask(false); pass(this.under, 4.5); gl.disable(gl.DEPTH_TEST); gl.depthMask(true); }
    const m = p.len('Filing'); if (m) { const s = this.flake.use().f('size', w, h).f('px', px); this.tables.bind(p, s, { x: 'Filing.at.x', y: 'Filing.at.y', age: 'Filing.age' }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, m); }
  }
}
