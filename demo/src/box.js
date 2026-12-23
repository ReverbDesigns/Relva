// The music box: a punched strip of old copper runs over a roller and strikes twelve copper rods.
// Everything that moves is read from the program's tables: which rods there are, where the holes are, and how strongly each overtone of each rod still rings.
import { context, shader, sampler, Still, FULL, full } from './gl.js';

// How a bar that is free at both ends bends, in its first four ways. The still points of the first are where the cords go through.
const WAYS = [4.73004074, 7.85320462, 10.9956078, 14.1371655], STILL = .2242;
function bends(n) { const a = new Float32Array(n * 4); WAYS.forEach((b, k) => { const s = (Math.cosh(b) - Math.cos(b)) / (Math.sinh(b) - Math.sin(b)); for (let i = 0; i < n; i++) { const x = b * i / (n - 1); a[i * 4 + k] = (Math.cosh(x) + Math.cos(x) - s * (Math.sinh(x) + Math.sin(x))) / 2; } }); return a; }

export const ROWS = 12, STEPS = 32;
export class Box {
  constructor(canvas) {
    const gl = this.gl = context(canvas); this.none = gl.createVertexArray(); this.bend = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.bend); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 256, 1, 0, gl.RGBA, gl.FLOAT, bends(256)); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    // The strip is a loop, so its old copper is painted once: thick and thin green, marks of the rollers, and a few places worn down to the metal.
    this.foil = new Still(gl, `in vec2 uv; out vec4 o; uniform vec2 size;
      vec3 metal(vec2 T) { float age = fbm(T * .012 + 4.) * .62 + fbm3(T * .07) * .42, roll = noise(vec2(T.x * .012, T.y * 1.9)); vec3 m = mix(rgb(0xB9DFD1), rgb(0x5C9F8B), smoothstep(.30, .86, age)) * (.92 + .16 * roll); return mix(m, rgb(0xB06A45), .55 * smoothstep(.66, .8, fbm(T * vec2(.012, .03) + 31.)) * smoothstep(.35, .7, roll)); }
      void main() { vec2 T = uv * size; o = vec4(srgb(mix(metal(T), metal(T - vec2(size.x, 0)), smoothstep(size.x * .85, size.x, T.x))), 1); }`);
    this.sh = shader(gl, FULL, `in vec2 uv; out vec4 o; uniform vec2 size; uniform float px, flip, pos, stepW, row, top, crest, R, x0; uniform float L[12], pull[12], here[12]; uniform vec4 ring[12]; uniform int hole[12]; uniform vec3 hover; uniform sampler2D bend, foil;
      const vec2 SUN = vec2(9., 15.); // how far a shadow falls to the right and down
      float box(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
      vec2 turn(vec2 v) { return flip > .5 ? v.yx : v; }
      float cover(float d) { return clamp(.5 - d * px, 0., 1.); }
      vec4 ways(float x) { float f = clamp(x, 0., 1.) * 255.; int i = int(f); return mix(texelFetch(bend, ivec2(i, 0), 0), texelFetch(bend, ivec2(min(i + 1, 255), 0), 0), f - float(i)); }
      // a polished tube, lit by one long lamp above and to the left; v runs from one side to the other
      vec3 tube(float v, float grain) { v = clamp(v, -1., 1.); float z = sqrt(1. - v * v), lamp = exp(-pow((v + .42 + grain) / .15, 2.)), thin = exp(-pow((v - .52 + grain) / .07, 2.)), sky = smoothstep(.6, -.8, v), floor_ = smoothstep(.3, .95, v); vec3 c = vec3(.80, .262, .105) * (.09 + .95 * sky + .42 * floor_) + vec3(1., .70, .50) * (1.25 * lamp + .16 * thin); return 1. - exp(-1.55 * c * mix(.28, 1., smoothstep(.05, .6, z))); }
      float along(float y) { float f = (y - top) / row - .5; int i = int(clamp(floor(f), 0., 10.)); return mix(L[i], L[i + 1], clamp(f - float(i), 0., 1.)); }
      float mid(int i) { return top + (float(i) + .5) * row; }
      float rodShade(vec2 p) { float s = 0.; int k = int(floor((p.y - top) / row)); for (int j = k - 1; j <= k + 1; j++) { if (j < 0 || j > 11 || here[j] <= 0.) continue; s = max(s, here[j] * smoothstep(15., -9., box(p - vec2(x0 + pull[j] + L[j] * .5, mid(j)), vec2(L[j] * .5, row * .235), 3.))); } return s; }
      float cords(vec2 p, float w) { if (p.y > mid(11) + row * .5) return 0.; float l = along(p.y); return max(smoothstep(w, w * .35, abs(p.x - x0 - ${STILL} * l)), smoothstep(w, w * .35, abs(p.x - x0 - ${(1 - STILL).toFixed(4)} * l))); }
      void main() {
        vec2 p = turn(vec2(uv.x, 1. - uv.y) * size), sun = turn(SUN); float high = 12. * row, y0 = top - row * .28, y1 = top + high + row * .28, end = crest + R;
        // the wall, and what throws a shadow on it
        vec3 c = rgb(0xEAF2ED); vec2 q = p - sun; float shade = .34 * rodShade(q); shade = max(shade, .4 * smoothstep(17., -11., box(q - vec2(end * .5 - 400., (y0 + y1) * .5), vec2(end * .5 + 400., (y1 - y0) * .5), 6.))); shade = max(shade, .42 * smoothstep(12., -8., box(q - vec2(crest, (y0 + y1) * .5), vec2(R, (y1 - y0) * .5 + 17.), 5.))); shade = max(shade, .3 * cords(p - sun * .8, 3.4));
        c *= mix(vec3(1), vec3(.33, .46, .42), shade); c = mix(c, rgb(0x5E4636), cords(p, 1.35));
        // the roller
        float d = box(p - vec2(crest, (y0 + y1) * .5), vec2(R, (y1 - y0) * .5 + 17.), 4.); vec3 roller = tube((p.x - crest) / R, (noise(vec2(p.x * 2.1, p.y * .03)) - .5) * .10); float neck = abs(abs(p.y - (y0 + y1) * .5) - (y1 - y0) * .5 - 11.); roller *= mix(.45, 1., smoothstep(.6, 1.8, neck)); c = mix(c, roller, cover(d));
        // the strip: flat until the crest, then round the roller and away
        if (p.x < end && p.y > y0 - 1. && p.y < y1 + 1.) {
          float t = clamp((p.x - crest) / R, 0., 1.), a = asin(min(t, .9999)), u = p.x < crest ? crest - p.x : -R * a, lean = cos(a), s = pos + u / stepW, k = floor(s + .5); int i = int(clamp(floor((p.y - top) / row), 0., 11.)), at = int(mod(k, 32.));
          vec3 m = lin(texture(foil, vec2(s / 32., (p.y - y0) / (y1 - y0))).rgb);
          float bar = abs(mod(s + .5, 8.) - 4.); bar = (4. - bar) * stepW; m *= 1. - .3 * smoothstep(1.3, .3, bar); // a scored line after every eight steps
          vec2 l = vec2((s - k) * stepW * max(lean, .15), p.y - mid(i)); float r = min(stepW * .34, row * .25), h = length(l) - r; bool on = p.y > top && p.y < top + high && (hole[i] >> at & 1) == 1; vec2 way = turn(l / max(length(l), .01));
          float light = dot(-way, normalize(vec2(-.5, -.86)));
          if (!on) m *= 1. - .34 * smoothstep(1.9, .9, length(l)) * step(top, p.y) * step(p.y, top + high); // a pricked mark wherever a hole could go
          else { m = mix(m, mix(rgb(0x7A3A20), rgb(0xFFD0AE), smoothstep(-.8, .95, light)), cover(h - 2.1)); vec3 under = mix(rgb(0x0E2A24), rgb(0x3E6F62), smoothstep(-.2, 1.5, dot(way, vec2(.5, .86)) * length(l) / r)); float over = cover(abs(p.x - crest) - R); under = mix(under, roller * 1.25 + .06, over); m = mix(m, under, cover(h)); }
          m *= mix(.3, 1., lean) ; m += vec3(.5) * smoothstep(.09, 0., abs(t - .34)) * .3 * step(crest, p.x);
          if (hover.z > 0. && float(i) == hover.x && float(at) == hover.y) m = mix(m, rgb(0x14110E), cover(abs(h - 4.5) - 1.1));
          float e = min(p.y - y0, y1 - p.y); m = mix(m, p.y - y0 < 3. ? rgb(0xF3CDB2) : rgb(0x5B2A17), smoothstep(1.7, .7, e)); c = mix(c, m, cover(-e) * cover(p.x - end)); }
        // the rods. One that rings is seen in ten places at once, as an eye would see it
        int near = int(floor((p.y - top) / row)); for (int i = max(0, near - 1); i <= min(11, near + 1); i++) {
          float len = L[i], thick = row * .235; vec2 q = p - vec2(x0 + pull[i], mid(i));
          if (here[i] < 1.) { vec2 g = p - vec2(x0 + len * .5, mid(i)); float d = abs(box(g, vec2(len * .5, thick), 3.)) - .7; c = mix(c, rgb(0x7E9C91), cover(d) * step(.5, fract((abs(g.y) > thick - 1.5 ? p.x : p.y) / 9.)) * (1. - here[i])); if (here[i] <= 0.) continue; }
          if (q.x < -2. || q.x > len + 2.) continue; vec4 m = ways(q.x / len) * ring[i]; float wide = dot(abs(m), vec4(1)); if (abs(q.y) > thick + wide + 2.) continue;
          int n = wide < .25 ? 1 : 10; vec3 sum = vec3(0); float all = 0., rim = smoothstep(3., .5, min(q.x, len - q.x)) * sign(q.x - len * .5), grain = (noise(vec2(q.x * .05, q.y * 3. + float(i) * 9.)) - .5) * .13; float tie = min(abs(q.x - ${STILL} * len), abs(q.x - ${(1 - STILL).toFixed(4)} * len));
          for (int k = 0; k < n; k++) { float w = n == 1 ? 0. : dot(m, cos(vec4(1, 2, 3, 4) * PI * (float(k) + .5) / float(n) + vec4(0, 1, 2, 3))), v = (q.y - w) / thick, a = cover(abs(q.y - w) - thick); if (a <= 0.) continue; vec3 z = tube(v * .99, grain * .5); z = mix(z, rim > 0. ? vec3(.16, .04, .015) : vec3(.95, .55, .36), abs(rim) * .6); z = mix(z, mix(rgb(0x3B2A21), rgb(0x9A7C66), smoothstep(.7, -.9, v)), cover(tie - 1.5)); sum += z * a; all += a; }
          if (all > 0.) c = mix(c, sum / all, all / float(n) * cover(-min(q.x, len - q.x)) * here[i]); }
        o = vec4(srgb(c) + (hash(gl_FragCoord.xy) - .5) / 255., 1); }`);
  }
  // where everything goes. On a narrow screen the strip comes down from above and the rods hang below it
  place(w, h, pitch) {
    const flip = w < 700, A = flip ? h : w, C = flip ? w : h, row = Math.min(flip ? 60 : 48, (C - (flip ? 24 : 104)) / ROWS), crest = Math.round(A * (flip ? .5 : .6)), R = flip ? 19 : 30, x0 = crest + R + (flip ? 20 : 34), long = Math.min(A - x0 - (flip ? 22 : 72), flip ? 320 : 560), low = Math.min(...pitch.filter(v => v > 0), 1e9);
    return this.at = { w, h, flip, row, top: (C - row * ROWS) / 2, crest, R, x0, step: flip ? 25 : Math.max(26, crest / STEPS), L: pitch.map(p => p > 0 ? long * Math.sqrt(low / p) : 0) };
  }
  // what is under the pointer: a rod, or a place on the strip
  under(x, y, pos) {
    const a = this.at, [p, q] = a.flip ? [y, x] : [x, y], r = Math.floor((q - a.top) / a.row); if (r < 0 || r >= ROWS) return null; const bar = ROWS - 1 - r;
    if (p > a.x0 - 14) return p < a.x0 + a.L[r] + 14 ? { bar, row: r } : null; if (p > a.crest + 6) return null; const k = Math.round(pos + (a.crest - p) / a.step); return { bar, row: r, step: ((k % STEPS) + STEPS) % STEPS };
  }
  draw({ w, h, px, pos, pitch, ring, holes, here, pull, hover }) {
    const gl = this.gl, a = this.place(w, h, pitch), bits = new Int32Array(ROWS); for (const v of holes) { const r = ROWS - 1 - (v >> 5); if (r >= 0 && r < ROWS) bits[r] |= 1 << (v & 31); }
    const amp = new Float32Array(ROWS * 4); for (let r = 0; r < ROWS; r++) for (let k = 0; k < 4; k++) amp[r * 4 + k] = Math.min(a.row * .36, (ring[(ROWS - 1 - r) * 4 + k] || 0) * 95 * Math.pow(.62, k)) || 0;
    gl.bindVertexArray(this.none); const fw = a.step * STEPS, fh = a.row * (ROWS + .56), foil = this.foil.make(Math.round(fw * px), Math.round(fh * px), [fw, fh, px].join(), s => s.f('size', fw, fh), gl.REPEAT);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height); const s = this.sh.use(); sampler(gl, 1, foil, s, 'foil'); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.bend); s.i('bend', 0).f('size', w, h).f('px', px).f('flip', a.flip ? 1 : 0).f('pos', pos).f('stepW', a.step).f('row', a.row).f('top', a.top).f('crest', a.crest).f('R', a.R).f('x0', a.x0);
    s.fv('L', 1, a.L).fv('pull', 1, pull).fv('here', 1, here).fv('ring', 4, amp).f('hover', hover ? hover.row : -1, hover?.step ?? -1, hover && hover.step !== undefined ? 1 : 0); gl.uniform1iv(s.at('hole'), bits); full(gl);
  }
}
