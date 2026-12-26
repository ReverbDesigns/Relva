// Relva: the C side of `relva build file.rv --lib`. Writes the header that C and C++ see, and the doors behind it: one
// for every function that may be called and one for every field that can be read. runtime/lib.c is the half that is the
// same for every program.
// What can cross is decided once, for JavaScript and C alike, in check.js and lower.js (`border`).
const C = {
    int: 'int64_t',
    i32: 'int32_t',
    byte: 'uint8_t',
    float: 'double',
    f32: 'float',
    bool: 'bool',
    text: 'const char *',
  },
  MT = { int: 'i64', i32: 'i32', byte: 'i32', float: 'f64', f32: 'f32', bool: 'i32', text: 'P', row: 'u32', list: 'P' };
const WT = { i32: 'i32', i64: 'i64', f64: 'f64', f32: 'f32', r: 'u32', p: 'P', u8: 'u8' },
  SIZE = { int: 8, float: 8, i32: 4, f32: 4, byte: 1 };
// words that C, C++ or their usual headers have taken. As the name of a field or a parameter they get a `_`
const TAKEN = new Set(
  `alignas alignof and and_eq asm assert auto bitand bitor bool break case catch char char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield
decltype default delete do double dynamic_cast else enum errno explicit export extern false float for friend goto if inline int linux long mutable namespace new noexcept not not_eq nullptr offsetof operator or or_eq private protected public register
reinterpret_cast requires restrict return short signed sizeof static static_assert static_cast stderr stdin stdout struct switch template this thread_local throw true try typedef typeid typename typeof typeof_unqual union unix unsigned using virtual void volatile wchar_t while xor xor_eq
EOF NULL NAN INFINITY`.split(/\s+/),
);
const field = n => (TAKEN.has(n) || /^_[A-Z_]/.test(n) ? n + '_' : n),
  q = s => JSON.stringify(s),
  a_ = s => `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`,
  cname = f => f.replace(/\./g, '$');
export const libName = s => {
  const n = s.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z]/.test(n) ? n : 'relva_' + n;
};

// for `compile`: `compile(src, { lib: asLib('game') })`
export const asLib = name => (js, file) => emitLib(js, { name, file });
// `js` is what lower.js says about the border, `name` what every name begins with. Gives { header, tables, doors }, or
// why it can't be done
export function emitLib({ types, rows, doors }, { name, file }) {
  if (/^(rt|lib|relva|js|b|list|st|va|T|R|pthread|f\d+)$/.test(name))
    return {
      error: `a library can't be called \`${name}\`, because names that begin with \`${name}_\` are in use inside of it`,
      hint: 'choose another name with `-o`, for example `-o libgame.a`',
    };
  const used = new Map(),
    P = name + '_',
    clash = [],
    claim = (n, what) => {
      if (used.has(n)) clash.push([n, what, used.get(n)]);
      used.set(n, what);
      return n;
    };
  for (const w of [
    'world',
    'world_start',
    'world_end',
    'world_running',
    'world_tidy',
    'world_threads',
    'world_options',
  ])
    used.set(P + w, 'a name that every library has');
  for (const d of doors) claim(P + d.name, `the function \`${d.name}\``);
  for (const t of rows) {
    claim(P + t.name, `the table \`${t.name}\``);
    claim(`${P}${t.name}_gone`, `the question whether a row of \`${t.name}\` is gone`);
    for (const f of t.fields) claim(`${P}${t.name}_${f[0]}`, `the field \`${f[0]}\` of \`${t.name}\``);
  }
  if (clash.length) {
    const [n, x, y] = clash[0];
    return { error: `in C, ${x} and ${y} would both be called \`${n}\``, hint: 'give one of them another name' };
  }
  const plain = t => t[0] === 'enum' && t[2].every(v => !v[1].length),
    pointer = i => (types[i][0] === 'opt' && ['row', 'text'].includes(types[types[i][1]][0]) ? types[i][1] : null); // `Player?` and `text?` are pointers that can be NULL

  // ---- names
  const names = new Map(),
    free = n => {
      let m = P + n,
        k = 2;
      while (used.has(m)) m = `${P}${n}_${k++}`;
      used.set(m, 'a type');
      return m;
    };
  const tag = i => {
    const t = types[i];
    return t[0] === 'row'
      ? rows[t[1]].name
      : t[0] === 'opt'
        ? 'maybe_' + tag(t[1])
        : t[0] === 'list'
          ? tag(t[1]) + '_list'
          : t[0] === 'struct' || t[0] === 'enum'
            ? t[1]
            : t[0];
  };
  types.forEach((t, i) => {
    if (t[0] === 'struct' || t[0] === 'enum') names.set(i, free(t[1]));
  });
  types.forEach((t, i) => {
    if (t[0] === 'enum') {
      t[2].forEach(([v], k) => names.set(`${i}.${k}`, free(`${t[1]}_${v}`)));
      if (!plain(t)) names.set(`${i}.kind`, free(`${t[1]}_kind`));
    }
  });
  types.forEach((t, i) => {
    if (t[0] === 'list' || (t[0] === 'opt' && pointer(i) === null)) names.set(i, free(tag(i)));
  });
  const type = i => {
      const t = types[i];
      return t[0] === 'row'
        ? `${P}${rows[t[1]].name} *`
        : pointer(i) !== null
          ? type(pointer(i))
          : (C[t[0]] ?? names.get(i));
    },
    decl = (i, n) => type(i) + (type(i).endsWith('*') ? '' : ' ') + n;
  const relva = i => {
    const t = types[i];
    return t[0] === 'row'
      ? rows[t[1]].name
      : t[0] === 'opt'
        ? relva(t[1]) + '?'
        : t[0] === 'list'
          ? `[${relva(t[1])}]`
          : t[1] && typeof t[1] === 'string'
            ? t[1]
            : t[0];
  };
  const width = i => {
    const t = types[i];
    return t[0] === 'opt'
      ? t[2].length
      : t[0] === 'struct'
        ? t[2].reduce((a, f) => a + f[3], 0)
        : t[0] === 'enum'
          ? t[3].length
          : 1;
  };
  const machine = i => {
    // the machine type of every scalar in the value
    const t = types[i];
    if (t[0] === 'opt') return types[t[1]][0] === 'row' ? ['u32'] : ['i32', ...machine(t[1])];
    if (t[0] === 'struct') return t[2].flatMap(f => machine(f[1]));
    if (t[0] !== 'enum') return [MT[t[0]]];
    const r = ['i32'];
    for (const [, fs] of t[2])
      for (const [, u, slots] of fs)
        machine(u).forEach((m, j) => {
          r[slots[j]] = m;
        });
    return r;
  };

  // ---- the header: every type after the ones it is made of
  const out = [],
    seen = new Set(),
    opaque = rows.map(t => `typedef struct ${P}${t.name} ${P}${t.name};`),
    ahead = [];
  const define = i => {
      if (seen.has(i)) return;
      seen.add(i);
      const t = types[i],
        n = names.get(i);
      if (t[0] === 'list') {
        if (!SIZE[types[t[1]][0]] && types[t[1]][0] !== 'bool') later.push(t[1]);
        ahead.push(`typedef struct ${n} ${n};`);
        const e = type(t[1]);
        out.push(`struct ${n} { ${e.endsWith('*') ? `${e}const *` : `const ${e} *`}items; size_t count; };`);
      } // a pointer needs no complete type, so a tree can hold a list of trees
      else if (t[0] === 'opt') {
        define(t[1]);
        if (pointer(i) === null) {
          ahead.push(`typedef struct ${n} ${n};`);
          out.push(`struct ${n} { bool has; ${decl(t[1], 'value')}; };`);
        }
      } else if (t[0] === 'struct') {
        t[2].forEach(f => define(f[1]));
        ahead.push(`typedef struct ${n} ${n};`);
        out.push(`struct ${n} { ${t[2].map(([f, u]) => decl(u, field(f)) + ';').join(' ')} };`);
      } else if (t[0] === 'enum') {
        const cases = `{ ${t[2].map((v, k) => names.get(`${i}.${k}`)).join(', ')} }`,
          e = plain(t) ? n : names.get(`${i}.kind`);
        ahead.push(`typedef enum ${e} ${cases} ${e};`);
        if (plain(t)) return;
        t[2].forEach(v => v[1].forEach(f => define(f[1])));
        ahead.push(`typedef struct ${n} ${n};`);
        t[2].forEach(([, fs], k) => {
          if (fs.length)
            out.push(`struct ${names.get(`${i}.${k}`)} { ${fs.map(([f, u]) => decl(u, field(f)) + ';').join(' ')} };`);
        });
        out.push(
          `struct ${n} { ${e} kind; union { ${t[2].flatMap(([v, fs], k) => (fs.length ? `struct ${names.get(`${i}.${k}`)} ${field(v)};` : [])).join(' ')} }; };`,
        );
      }
    },
    later = [];
  types.forEach((t, i) => define(i));
  while (later.length) define(later.pop());

  // ---- from the program to C. `L(k)` is the text for the k-th machine value
  const get = (i, L) => {
    const t = types[i],
      T = type(i);
    switch (t[0]) {
      case 'bool':
        return `${L(0)} != 0`;
      case 'text':
        return `lib_give(${L(0)})`;
      case 'row':
        return `lib_row(${t[1]}, ${L(0)})`;
      case 'list':
        return `from${i}(${L(0)})`;
      case 'opt':
        return types[t[1]][0] === 'row'
          ? get(t[1], L)
          : pointer(i) !== null
            ? `(${L(0)} ? ${get(t[1], k => L(k + 1))} : 0)`
            : `(${L(0)} ? (${T}){ 1, ${get(t[1], k => L(k + 1))} } : (${T}){ 0 })`;
      case 'struct':
        return `(${T}){ ${t[2].map(([, u, at]) => get(u, k => L(at + k))).join(', ')} }`;
      case 'enum':
        return plain(t)
          ? `(${T})${L(0)}`
          : `(${t[2].map(([v, fs], k) => `${k < t[2].length - 1 ? `${L(0)} == ${k} ? ` : ''}(${T}){ .kind = ${names.get(`${i}.${k}`)}${fs.length ? `, .${field(v)} = { ${fs.map(([, u, slots]) => get(u, j => L(slots[j]))).join(', ')} }` : ''} }`).join(' : ')})`;
      default:
        return L(0);
    }
  };
  // ---- from C to the program: one text for every machine value of `x`. The checks have been made before (see `fits`)
  const zero = v => (v === -1 ? 'LIB_NIL' : '0');
  const give = (i, x) => {
    const t = types[i];
    switch (t[0]) {
      case 'bool':
        return [`(${x} ? 1 : 0)`];
      case 'text':
        return [`lib_take(${x})`];
      case 'row':
        return [`lib_find(${t[1]}, ${x})`];
      case 'list':
        return [`to${i}(${x})`];
      case 'opt': {
        if (types[t[1]][0] === 'row') return [`lib_find(${types[t[1]][1]}, ${x})`];
        const p = pointer(i) !== null,
          has = p ? x : `${x}.has`;
        return [
          `(${has} ? 1 : 0)`,
          ...give(t[1], p ? x : `${x}.value`).map((e, k) => `(${has} ? ${e} : ${zero(t[2][k + 1])})`),
        ];
      }
      case 'struct':
        return t[2].flatMap(([f, u]) => give(u, `${x}.${field(f)}`));
      case 'enum': {
        if (plain(t)) return [`(i32)${x}`];
        const r = t[3].map(zero);
        r[0] = `(i32)${x}.kind`;
        t[2].forEach(([v, fs], k) =>
          fs.forEach(([f, u, slots]) =>
            give(u, `${x}.${field(v)}.${field(f)}`).forEach((e, j) => {
              r[slots[j]] = `(${x}.kind == ${k} ? ${e} : ${r[slots[j]]})`;
            }),
          ),
        );
        return r;
      }
      default:
        return [x];
    }
  };
  // ---- whether a value from C is in order, as a condition that also writes the message. null if it can't be wrong
  const fits = (i, x) => {
    const t = types[i],
      all = cs => cs.filter(Boolean).join(' && ') || null,
      at = (c, s) => c && `(${c} || lib_at(${q(s)}))`;
    switch (t[0]) {
      case 'text':
        return `(${x} || lib_wrong(" needs a text, but got NULL"))`;
      case 'row':
        return `lib_is_row(${t[1]}, ${x})`;
      case 'list':
        return `fits${i}(${x})`;
      case 'opt': {
        if (pointer(i) !== null) return types[t[1]][0] === 'row' ? `lib_may_be_row(${types[t[1]][1]}, ${x})` : null;
        const c = fits(t[1], `${x}.value`);
        return c && `(!${x}.has || ${c})`;
      }
      case 'struct':
        return all(t[2].map(([f, u]) => at(fits(u, `${x}.${field(f)}`), '.' + field(f))));
      case 'enum': {
        const k = plain(t) ? x : `${x}.kind`,
          range = `((u32)${k} < ${t[2].length} || lib_case(${q(t[2].map((v, j) => names.get(`${i}.${j}`)).join(', '))}, (i32)${k}))`;
        return all([
          plain(t) ? range : at(range, '.kind'),
          ...(plain(t)
            ? []
            : t[2].map(([v, fs], j) => {
                const c = all(
                  fs.map(([f, u]) => at(fits(u, `${x}.${field(v)}.${field(f)}`), `.${field(v)}.${field(f)}`)),
                );
                return c && `(${k} != ${j} || (${c}))`;
              })),
        ]);
      }
      default:
        return null;
    }
  };
  // numbers, and structs of them that C lays out as the program does, are copied in one piece
  const same = (i, off) => {
    let o = 0,
      al = 1;
    const go = j => {
      const t = types[j];
      if (SIZE[t[0]]) {
        const s = SIZE[t[0]];
        o = Math.ceil(o / s) * s;
        al = Math.max(al, s);
        if (off.shift() !== o) return false;
        o += s;
        return true;
      }
      if (t[0] !== 'struct') return false;
      const a = align(j);
      o = Math.ceil(o / a) * a;
      const r = t[2].every(f => go(f[1]));
      o = Math.ceil(o / a) * a;
      return r;
    };
    return go(i);
  };
  const align = i => {
    const t = types[i];
    return SIZE[t[0]] ?? (t[0] === 'struct' ? Math.max(1, ...t[2].map(f => align(f[1]))) : 8);
  };
  const lists = types.flatMap((t, i) => (t[0] === 'list' ? [i] : [])),
    helpers = [];
  for (const i of lists) {
    const n = names.get(i);
    helpers.push(`static ${n} from${i}(P p); static P to${i}(${n} v); static int fits${i}(${n} v);`);
  }
  for (const i of lists) {
    const [, of, stride, off, w] = types[i],
      n = names.get(i),
      T = type(of),
      block = same(of, [...off]),
      ok = fits(of, 'v.items[k]');
    helpers.push(
      block
        ? `_Static_assert(sizeof(${T}) == ${stride}, "layout");
static ${n} from${i}(P p) { size_t n = (size_t)LLEN(p); if (!n) return (${n}){ 0 }; ${T} *r = lib_new(n * ${stride}); memcpy(r, p + 8, n * ${stride}); return (${n}){ r, n }; }
static P to${i}(${n} v) { if (!v.count) return 0; P p = rt_list_new(${stride}, (i64)v.count, 0); memcpy(p + 8, v.items, v.count * ${stride}); return p; }`
        : `static ${n} from${i}(P p) { size_t n = (size_t)LLEN(p); if (!n) return (${n}){ 0 }; ${T} *r = lib_new(n * sizeof *r); for (size_t k = 0; k < n; k++) { P e = p + 8 + k * ${stride}; r[k] = ${get(of, k => `(*(${WT[w[k]]} *)(e + ${off[k]}))`)}; } return (${n}){ r, n }; }
static P to${i}(${n} v) { if (!v.count) return 0; P p = rt_list_new(${stride}, (i64)v.count, 0); for (size_t k = 0; k < v.count; k++) { P e = p + 8 + k * ${stride}; ${give(
            of,
            'v.items[k]',
          )
            .map((x, k) => `*(${WT[w[k]]} *)(e + ${off[k]}) = ${x};`)
            .join(' ')} } return p; }`,
    );
    helpers.push(
      `static int fits${i}(${n} v) { if ((P)__builtin_frame_address(0) < rt_low) rt_trap(T_STACK, 0, 0, 0); if (v.count > 0x7fffffff) return lib_wrong(" has too many items"); if (v.count && !v.items) return lib_wrong(" says it has items, but \`items\` is NULL");${ok ? ` for (size_t k = 0; k < v.count; k++) if (!(${ok})) return lib_item(k);` : ''} return 1; }`,
    );
  }

  // ---- the doors
  const answer = (i, call, done, ret) => {
    const m = machine(i);
    return m.length === 1
      ? `${m[0]} v = ${call}; ${decl(i, 'r')} = ${get(i, () => 'v')};${done ? ` ${cname(done)}(v);` : ''}`
      : `${ret} v = ${call}; ${decl(i, 'r')} = ${get(i, k => `v.v${k}`)};${done ? ` ${cname(done)}(${m.map((_, k) => `v.v${k}`).join(', ')});` : ''}`;
  };
  const tuple = i =>
      'R_' +
      machine(i)
        .map(m => ({ i32: 'w', i64: 'i', f64: 'd', f32: 'f', u32: 'r', P: 'p' })[m])
        .join(''),
    nothing = i => `(${type(i)}){ 0 }`,
    ends = 'if (LIB_MARK(lib_door)) { lib_fell(); ';
  const params = (d, n) =>
      [
        `${P}world *${d.params.some(p => p[0] === 'world') ? 'world_' : 'world'}`,
        ...d.params.map((p, k) => decl(p[1], n(p[0], k))),
      ].join(', '),
    heads = [],
    bodies = [];
  for (const d of doors) {
    const none = d.ret === null ? 'return;' : `return ${nothing(d.ret)};`,
      ok = d.params
        .map(([n, u], k) => {
          const c = fits(u, 'a' + k);
          return c && `(${c} || lib_at(${q(`\`${field(n)}\``)}))`;
        })
        .filter(Boolean),
      T = d.ret === null ? 'void ' : type(d.ret).replace(/([^*])$/, '$1 ');
    const call = `${cname(d.door)}(${d.params.flatMap(([, u], k) => give(u, 'a' + k)).join(', ')})`,
      moved = d.commits ? ' lib_moved();' : '';
    heads.push(
      `// ${d.name}(${d.params.map(([n, u]) => `${n}: ${relva(u)}`).join(', ')})${d.ret === null ? '' : ` -> ${relva(d.ret)}`}\n${T}${P}${d.name}(${params(d, field)});`,
    );
    const body =
      d.ret === null
        ? `${call};${moved} lib_left(${q(d.name)});`
        : `${answer(d.ret, call, d.done, tuple(d.ret)).replace(/; /, `;${moved} `)} return lib_left(${q(d.name)}) ? r : ${nothing(d.ret)};`;
    bodies.push(
      `LIB_OUT ${T}${P}${d.name}(${params({ params: d.params.map(p => ['', p[1]]) }, (_, k) => 'a' + k)}) { if (!lib_enter(world, ${q(d.name)})) ${none} ${ends}${none} }${ok.length ? ` if (!(${ok.join(' && ')})) { lib_refused(${q(d.name)}); ${none} }` : ''} ${body} }`,
    );
  }
  const rowHeads = rows.map((t, k) => {
    const T = P + t.name,
      r = [`bool ${T}_gone(${T} *row);`];
    bodies.push(`LIB_OUT bool ${T}_gone(${T} *row) { return lib_gone(${k}, row); }`);
    for (const [f, door, u, done] of t.fields) {
      const n = `${t.name}_${f}`,
        head = `${type(u).replace(/([^*])$/, '$1 ')}${P}${n}(${T} *row)`,
        look = `u32 r_ = lib_look(${k}, row, ${q(n)}); if (r_ == LIB_NIL) return ${nothing(u)};`,
        simple = machine(u).every(m => m !== 'P' && m !== 'u32');
      r.push(head + ';');
      bodies.push(
        `LIB_OUT ${head} { ${look} ${simple ? `${answer(u, `${cname(door)}(r_)`, done, tuple(u))} return r;` : `lib_busy = 1; ${ends}return ${nothing(u)}; } ${answer(u, `${cname(door)}(r_)`, done, tuple(u))} return lib_left(${q(n)}) ? r : ${nothing(u)};`} }`,
      ); // reading plain numbers can't go wrong
    }
    return `// a row of the table ${t.name}\n${r.join('\n')}`;
  });
  const guard = `RELVA_${name.toUpperCase()}_H`,
    header = `// Made by Relva from ${file}. Don't change this file: change ${file} and build it again.
//
// Rows are pointers that you can pass on, compare and keep for as long as you like. There is nothing to free: a row that was deleted is recognized.
// Texts and lists that a call gives you stay until ${P}world_tidy or ${P}world_end. A game tidies up once per frame.
// Texts are UTF-8. There can be many worlds, and all of them together take calls from one thread at a time.
#ifndef ${guard}
#define ${guard}
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

typedef struct ${P}world ${P}world;
typedef struct ${P}world_options {
  void (*print)(const char *line, void *user);    // gets every line that the program prints. Without it, they go to the standard output
  void (*error)(const char *message, void *user); // gets every mistake, and then the call gives back zeros. Without it, the message is shown and the whole program ends
  void *user;                                     // whatever these two should get, such as the room that this world belongs to
  int64_t seed;                                   // where the random numbers start. 0 leaves it to the program
} ${P}world_options;
// Starts a new world. NULL stands for no options. Gives NULL if the program stopped right away.
${P}world *${P}world_start(const ${P}world_options *options);
// Ends a world and gives back everything. All its rows are gone then. Nothing happens if it has ended before, or for NULL.
void ${P}world_end(${P}world *world);
// False after the end, after the program stopped with an error, and for NULL.
bool ${P}world_running(${P}world *world);
// Lets go of all texts and lists that calls to this world gave you.
void ${P}world_tidy(${P}world *world);
// From now on, a \`par for\` that tries things in an \`attempt\` may use up to so many threads. They end before the call does. A new world uses only the thread that calls it.
void ${P}world_threads(${P}world *world, int threads);
${opaque.length || ahead.length ? '\n' + [...opaque, ...ahead, ...out].join('\n') + '\n' : ''}${rowHeads.length ? '\n' + rowHeads.join('\n\n') + '\n' : ''}
${heads.join('\n')}

#ifdef __cplusplus
}
#endif
#endif
`;
  bodies.push(`LIB_OUT ${P}world *${P}world_start(const ${P}world_options *o) { return lib_world_start(o ? o->print : 0, o ? o->error : 0, o ? o->user : 0, o ? o->seed : 0); }
LIB_OUT void ${P}world_end(${P}world *world) { lib_world_end(world); }
LIB_OUT bool ${P}world_running(${P}world *world) { return lib_world_running(world); }
LIB_OUT void ${P}world_tidy(${P}world *world) { lib_world_tidy(world); }
LIB_OUT void ${P}world_threads(${P}world *world, int threads) { lib_world_threads(world, threads); }`);
  return {
    name,
    header,
    type,
    names,
    field,
    tables: rows.map(t => `{ ${q(t.name)}, ${q(a_(t.name))}, ${t.kind} }, `).join(''),
    doors: [...helpers, ...bodies].join('\n'),
  };
}
