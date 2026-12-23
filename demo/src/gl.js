// A few helpers over WebGL2. Tables go to the GPU as they lie in memory: one texture of 32-bit words per group of columns.
export const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; precision highp sampler2D;
#define PI 3.14159265
uint word(usampler2D t, int i) { return texelFetch(t, ivec2(i & 2047, i >> 11), 0).r; }
float real(usampler2D t, int i) { return uintBitsToFloat(word(t, i)); }
vec2 real2(usampler2D t, int i) { return vec2(real(t, i), real(t, i + 1)); }
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= .5; } return s; }
float fbm3(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= .5; } return s / .875; }
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
vec3 rgb(int c) { return lin(vec3(c >> 16 & 255, c >> 8 & 255, c & 255) / 255.); }
vec3 film(vec3 x) { return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
const vec3 COPPER = vec3(.955, .638, .538); // what bare copper reflects head on
// a photographer's room: a warm floor, a wide soft box overhead and a narrow strip to one side
vec3 room(vec3 d) {
  vec3 c = mix(vec3(.10, .075, .06), vec3(.42, .5, .52), smoothstep(-.5, .9, d.y));
  c += vec3(2.6, 2.5, 2.3) * smoothstep(.55, .8, d.y) * smoothstep(.75, .2, abs(d.x + .2));
  c += vec3(1.9, 1.75, 1.5) * smoothstep(.16, .06, abs(d.x - .62)) * smoothstep(.7, .1, abs(d.y));
  return c + vec3(.35, .16, .07) * smoothstep(-.1, -.9, d.y);
}
`;

export function context(canvas, opt = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance', ...opt });
  if (!gl) throw new Error('This plate needs WebGL 2.'); gl.getExtension('EXT_color_buffer_float'); return gl;
}
export function shader(gl, vs, fs) {
  const p = gl.createProgram(), add = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, COMMON + src); gl.compileShader(s); gl.attachShader(p, s); return s; };
  const a = add(gl.VERTEX_SHADER, vs), b = add(gl.FRAGMENT_SHADER, fs); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error([gl.getProgramInfoLog(p), gl.getShaderInfoLog(a), gl.getShaderInfoLog(b)].join('\n'));
  const at = new Map(), u = n => { if (!at.has(n)) at.set(n, gl.getUniformLocation(p, n)); return at.get(n); };
  return { at: u, use() { gl.useProgram(p); return this; }, i(n, v) { gl.uniform1i(u(n), v); return this; }, f(n, ...v) { gl[`uniform${v.length}f`](u(n), ...v); return this; }, m4(n, v) { gl.uniformMatrix4fv(u(n), false, v); return this; }, m3(n, v) { gl.uniformMatrix3fv(u(n), false, v); return this; }, fv(n, k, v) { gl[`uniform${k}fv`](u(n), v); return this; } };
}
export const FULL = `out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0, 1); }`;
export const full = gl => gl.drawArrays(gl.TRIANGLES, 0, 3);

// Columns of tables, for shaders. `columns('x y')` declares functions x(row) and y(row), and Tables says where to find them. The compiler decides which columns
// lie side by side in memory, and that can change with every edit of the program. So each group goes to the GPU once per frame, as it is, and every column is looked up on its own.
export const columns = (names, type = 'float') => names.split(' ').map(n => `uniform usampler2D ${n}T; uniform ivec2 ${n}A; ${type} ${n}(int i) { return ${type === 'int' ? 'int' : 'uintBitsToFloat'}(word(${n}T, i * ${n}A.x + ${n}A.y)); }\n`).join('');
export class Tables {
  constructor(gl) { this.gl = gl; this.tex = new Map(); this.sent = new Set(); }
  fresh() { this.sent.clear(); return this; }
  bind(prog, sh, names) { // { x: 'Bead.at.x', ... }
    const gl = this.gl, units = new Map();
    for (const [name, column] of Object.entries(names)) {
      const s = prog.store(column); if (!units.has(s.group)) { const u = units.size; units.set(s.group, u); gl.activeTexture(gl.TEXTURE0 + u); this.send(s); }
      sh.i(name + 'T', units.get(s.group)); gl.uniform2i(sh.at(name + 'A'), s.size / 4, s.off / 4);
    }
  }
  send(s) {
    const gl = this.gl; let t = this.tex.get(s.group); if (!t) { this.tex.set(s.group, t = { tex: gl.createTexture(), rows: 0 }); gl.bindTexture(gl.TEXTURE_2D, t.tex); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); }
    gl.bindTexture(gl.TEXTURE_2D, t.tex); if (this.sent.has(s.group)) return; this.sent.add(s.group);
    const words = Math.ceil(s.bytes.length / 4), rows = Math.max(1, Math.ceil(words / 2048)); if (rows > t.rows) { t.rows = Math.ceil(rows * 1.5); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, 2048, t.rows, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, null); }
    const all = new Uint32Array(s.bytes.buffer, s.bytes.byteOffset & ~3, words), whole = Math.floor(words / 2048); // a column of bytes would need more care; none is drawn
    if (whole) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2048, whole, gl.RED_INTEGER, gl.UNSIGNED_INT, all); if (words > whole * 2048) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, whole, words - whole * 2048, 1, gl.RED_INTEGER, gl.UNSIGNED_INT, all.subarray(whole * 2048));
  }
}
export function target(gl, w, h, { format = gl.RGBA16F, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE, depth = false } = {}) {
  const tex = gl.createTexture(), fb = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, wrap);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); let rb = null;
  if (depth) { rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { tex, fb, w, h, free() { gl.deleteTexture(tex); gl.deleteFramebuffer(fb); if (rb) gl.deleteRenderbuffer(rb); } };
}
// A picture that doesn't move: painted once for each size, then only copied.
export class Still {
  constructor(gl, fs) { this.gl = gl; this.paint = shader(gl, FULL, fs); this.copy = shader(gl, FULL, `in vec2 uv; out vec4 o; uniform sampler2D pic; void main() { o = texelFetch(pic, ivec2(gl_FragCoord.xy), 0); }`); }
  // `wide` and `high` in pixels of the canvas; `set` gives the painting shader what it needs
  make(wide, high, key, set, wrap) { const gl = this.gl; if (this.key === key) return this.t.tex; this.t?.free(); this.key = key; this.t = target(gl, Math.max(1, wide), Math.max(1, high), { format: gl.RGBA8, wrap }); gl.bindFramebuffer(gl.FRAMEBUFFER, this.t.fb); gl.viewport(0, 0, wide, high); gl.disable(gl.BLEND); set(this.paint.use()); full(gl); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return this.t.tex; }
  draw(w, h, px) { const gl = this.gl, W = gl.canvas.width, H = gl.canvas.height, tex = this.make(W, H, [W, H, w, h].join(), s => s.f('size', w, h).f('px', px)); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); sampler(gl, 0, tex, this.copy.use(), 'pic'); full(gl); }
}
export function sampler(gl, unit, tex, sh, name) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); sh.i(name, unit); }
