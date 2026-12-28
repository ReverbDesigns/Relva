// Relva: LIR -> C.  The generated file includes runtime/rt.c, so the C compiler sees and inlines everything.
import { workers } from './split.js';
const CT = { i32: 'i32', i64: 'i64', f64: 'f64', f32: 'f32', r: 'u32', p: 'P' },
  WT = { ...CT, u8: 'u8' },
  SZ = { u8: 1, i32: 4, f32: 4, r: 4, i64: 8, f64: 8, p: 8 };
const BIN = {
  add: '+',
  sub: '-',
  mul: '*',
  div: '/',
  and: '&',
  or: '|',
  xor: '^',
  eq: '==',
  ne: '!=',
  lt: '<',
  le: '<=',
  gt: '>',
  ge: '>=',
};

// How gcc turns the C into a program, fast or with every memory detector on. `-ffp-contract=off` keeps a * b + c in two
// steps, each with its own rounding, as WebAssembly does it. Left to itself, gcc fuses them on computers that can, and
// then the same program gives other numbers there.
// A library travels: it runs on every computer of the same kind, not only on one like this, and it brings no threads of
// its own. `-fexceptions` lets a C++ handler throw.
// On Windows, gcc has no memory detectors, so only the checks of numbers and the count of blocks are left. A program
// there brings along what it needs of gcc, and gets a stack as large as elsewhere.
// On a Mac, `gcc` is Apple's clang. It has no OpenMP, so there a `par for` that doesn't try things runs row by row. It
// looks after the end of the stack by itself, and makes programs for Apple's own processors without being told.
const WINDOWS = globalThis.process?.platform === 'win32',
  MAC = globalThis.process?.platform === 'darwin',
  DETECTORS = WINDOWS
    ? ['-fsanitize=undefined', '-fsanitize-undefined-trap-on-error']
    : ['-fsanitize=address,undefined', '-fno-sanitize-recover=all'];
export const gccOptions = (paranoid, lib) => [
  ...(paranoid
    ? ['-O1', '-g', '-DRELVA_ASAN', ...DETECTORS, '-fno-sanitize=alignment']
    : lib
      ? ['-O3']
      : ['-O3', ...(MAC && process.arch === 'arm64' ? [] : ['-march=native']), ...(MAC ? [] : ['-fopenmp'])]),
  ...(lib ? ['-fPIC', '-fexceptions'] : []),
  '-w',
  '-fwrapv',
  '-fno-math-errno',
  '-ffp-contract=off',
  ...(WINDOWS ? ['-static', '-Wl,--stack,16777216'] : MAC ? [] : ['-fstack-clash-protection']),
];

const stT = S => (S.cols.length > 1 ? 'T$' + S.name : WT[S.cols[0].w]);
// `lib` is what emit_lib.js wrote: then there is no `main`, only doors for a program in C.
// `lines` is for `relva profile`: it says in which file and line a place is. Then every line of the C says where it comes
// a number the way C writes it
const constant = (t, v) => {
  if (t === 'i64') return v === -(2n ** 63n) ? 'INT64_MIN' : `${v}LL`;
  if (t === 'i32') return v === -2147483648 ? 'INT32_MIN' : String(v);
  if (t === 'r') return `${v >>> 0}u`;
  if (t === 'p') return '((P)0)';
  let s = Object.is(v, -0)
    ? '-0.0'
    : v === Infinity
      ? 'INFINITY'
      : v === -Infinity
        ? '-INFINITY'
        : v !== v
          ? 'NAN'
          : String(v);
  if (/^-?\d+$/.test(s)) s += '.0';
  return t === 'f32' ? `((f32)${s})` : v < 0 || Object.is(v, -0) ? `(${s})` : s;
};
// from: "/relva/0" is the program's first file, and "/relva/made" what the compiler added.
export function emitC(prog, { runtime = 'rt.c', files = ['main.rv'], lib = null, lines = null } = {}) {
  const out = [],
    sigs = new Map(),
    w = s => out.push(s),
    crew = prog.splits ? workers(prog) : null,
    again = lib || crew ? circular(prog.funcs) : null,
    cn = lib ? n => n.replace(/\./g, '$') : n => n;
  if (lib) w(`#define _GNU_SOURCE\n#define RELVA_LIB\n${lib.header}`);
  if (crew) w('#define RELVA_TRIALS');
  w(`#include "${runtime}"`);
  if (crew) w(`#include "${runtime.replace(/rt\.c$/, 'split.h')}"`);
  w(`#ifdef RELVA_ASAN
#define HOIST(T, n)
#define COL(n) n${crew ? '\n#define KHOIST(T, n)\n#define KCOL(n) w->n' : ''}
#else
#define HOIST(T, n) T *const l_##n = n;
#define COL(n) l_##n${crew ? '\n#define KHOIST(T, n) T *const l_##n = w->n;\n#define KCOL(n) l_##n' : ''}
#endif
static inline i64 relva_add(i64 a, i64 b, i32 line) { i64 r; if (UNLIKELY(__builtin_add_overflow(a, b, &r))) rt_trap(T_OVERFLOW, line, 0, 0); return r; }
static inline i64 relva_sub(i64 a, i64 b, i32 line) { i64 r; if (UNLIKELY(__builtin_sub_overflow(a, b, &r))) rt_trap(T_OVERFLOW, line, 0, 0); return r; }`);
  for (const S of prog.stores) {
    if (S.cols.length > 1)
      w(
        `typedef struct { ${S.cols.map(c => `${WT[c.w]} c${c.id};`).join(' ')} } T$${S.name}; // ${S.cols.map(c => c.name).join(', ')}`,
      );
    w(`static ${stT(S)} *${S.name};`);
  }
  for (const g of prog.globals) w(`static ${CT[g.t]} ${g.id};`);
  prog.texts.forEach((t, i) => {
    const b = new TextEncoder().encode(t);
    w(
      `static const struct { i32 rc, n; char b[${b.length + 1}]; } tx${i} = { -1, ${b.length}, "${[...b].map(x => (x === 34 || x === 92 || x === 63 ? '\\' + String.fromCharCode(x) : x >= 32 && x < 127 ? String.fromCharCode(x) : '\\' + x.toString(8).padStart(3, '0'))).join('')}" };`,
    );
  });
  prog.lists.forEach(({ lay, items }, i) => {
    const ord = lay.lv.map((_, k) => k).sort((a, b) => lay.off[a] - lay.off[b]),
      none = !ord.length, // a struct without fields still takes a byte in a list
      item = none
        ? 'u8'
        : ord.length === 1
          ? WT[lay.lv[0].w]
          : `struct { ${ord.map(k => `${WT[lay.lv[k].w]} c${k};`).join(' ')} }`,
      at = e => (e.k === 'c' ? constant(e.t, e.v) : `(P)&${e.k === 'sd' ? 'tx' : 'ls'}${e.id}`),
      rows = items.map(l => (none ? '0' : ord.length === 1 ? at(l[0]) : `{${ord.map(k => at(l[k])).join(', ')}}`));
    w(`static const struct { i32 n, cap; ${item} v[${items.length}]; } ls${i} = { ${items.length}, ${items.length}, {`);
    for (let k = 0; k < rows.length; k += 16) w('  ' + rows.slice(k, k + 16).join(', ') + ',');
    w('} };');
  });
  const ret = f => {
    if (!f.rets.length) return 'void';
    if (f.rets.length === 1) return CT[f.rets[0]];
    const k = 'R_' + f.rets.map(t => ({ i32: 'w', i64: 'i', f64: 'd', f32: 'f', r: 'r', p: 'p' })[t]).join('');
    if (!sigs.has(k)) {
      sigs.set(k, 1);
      w(`typedef struct { ${f.rets.map((t, i) => `${CT[t]} v${i};`).join(' ')} } ${k};`);
    }
    return k;
  };
  // a function with `kid` is the same one again, for a worker of a loop that tries things: it works on the world `w` of
  // that worker
  if (crew)
    w(
      `typedef struct { ${crew.stores.map(S => `${stT(S)} *${S.name};`).join(' ')} ${crew.globals.map(g => `${CT[g.t]} ${g.id};`).join(' ')} P low; const i32 *stop; } Kid; // what changes in a trial, and what it reads`,
    );
  const kid = f =>
    `static ${ret(f)} ${cn(f.name)}$kid(${['Kid *restrict const w', ...f.params.map(p => `${CT[f.locals[p]]} l${p}`)].join(', ')})`;
  const heads = prog.funcs.map(f => {
    const cold = /\$(grow|rehash|tidy|tidy\$u)$/.test(f.name) || f.name === 'relva_commit' || f.name === 'relva_fini';
    return `static ${cold || (lib && f.name.startsWith('js$')) ? '__attribute__((noinline)) ' : ''}${ret(f)} ${cn(f.name)}(${f.params.map(p => `${CT[f.locals[p]]} l${p}`).join(', ') || 'void'})`;
  });
  heads.forEach(h => w(h + ';'));
  if (crew) {
    crew.funcs.forEach(f => w(kid(f) + ';'));
    crew.loops.forEach(l => w(`static void kid$${l.id}(Split *s);`));
  }
  const fm = new Map(prog.funcs.map(f => [f.name, f]));

  const line = pos => {
      const [file, n] = lines(pos);
      return `#line ${n} "/relva/${file}"\n`;
    },
    loops = new Map(); // a loop that tries things -> where it is
  const write = (f, head, kid, loop) => {
    const cols = new Set(),
      alias = new Map(),
      body = [];
    let ind = '  ',
      from = !lines ? '' : loop ? loops.get(loop.s) : f.user ? line(f.inst.decl.pos) : '#line 1 "/relva/made"\n';
    const start = from;
    const alone = lib || kid; // no threads in here
    const any = f.name.startsWith('undo$') ? '_' : ''; // what an `attempt` saves goes over in pieces of 8 bytes, whatever is in them
    const p = s => body.push(from + ind + s),
      cast = (t, e) => `((${t})${e})`;
    const ix = e =>
      e.k === 'l' && alias.has(e.id)
        ? alias.get(e.id)
        : e.k === 'c'
          ? String(e.v)
          : e.t === 'i64'
            ? x(e)
            : `(i64)${x(e)}`;
    const col = c => {
        cols.add(c.store);
        return `${kid ? 'KCOL' : 'COL'}(${c.store.name})`;
      },
      at = (c, i) => `${col(c)}[${i}]${c.store.cols.length > 1 ? '.c' + c.id : ''}`;
    const x = e => {
      switch (e.k) {
        case 'c':
          return constant(e.t, e.v);
        case 'l':
          return alias.has(e.id) ? `(u32)(${alias.get(e.id)})` : `l${e.id}`;
        case 'g':
          return kid ? 'w->' + e.id : e.id;
        case 'sd':
          return `((P)&tx${e.id})`;
        case 'sl':
          return `((P)&ls${e.id})`;
        case 'len':
          return `LLEN(${x(e.p)})`;
        case 'tlen':
          return `TLEN(${x(e.p)})`;
        case 'ea':
          return `(${x(e.p)} + ${ix(e.i)} * ${e.st})`;
        case 'ld':
          return `*(${WT[e.w]}${any} *)(${x(e.p)}${e.off ? ' + ' + e.off : ''})`;
        case 'col':
          return at(e.c, ix(e.i));
        case 'cptr':
          return `((P)${col(e.c)})`;
        case 'sel':
          return `(${x(e.c)} ? ${x(e.a)} : ${x(e.b)})`;
        case 'full':
          return `(!${x(e.p)} || ${x(e.n)} == LCAP(${x(e.p)}))`;
        case 'room':
          return `(!${x(e.p)} || ${x(e.need)} > LCAP(${x(e.p)}))`;
        case 'chkop':
          return e.op === 'mul'
            ? `rt_mul_ov(${x(e.a)}, ${x(e.b)}, ${e.line})`
            : `relva_${e.op}(${x(e.a)}, ${x(e.b)}, ${e.line})`;
        case 'b': {
          const a = x(e.a),
            b = x(e.b),
            t = e.a.t,
            wide = t === 'i64';
          if (e.op === 'shl') return `(${CT[t]})((${wide ? 'u64' : 'u32'})${a} << (${b} & ${wide ? 63 : 31}))`;
          if (e.op === 'shr') return `(${a} >> (${b} & ${wide ? 63 : 31}))`;
          if (e.op === 'shru') return `(${CT[t]})((${wide ? 'u64' : 'u32'})${a} >> (${b} & ${wide ? 63 : 31}))`;
          return `(${a} ${BIN[e.op]} ${b})`;
        }
        case 'u': {
          const a = x(e.a),
            f3 = e.a.t === 'f32' ? 'f' : '';
          switch (e.op) {
            case 'eqz':
              return `!${a}`;
            case 'ext':
              return cast('i64', a);
            case 'extu':
              return `((i64)(u32)${a})`;
            case 'wrap':
              return cast('i32', a);
            case 'neg':
              return `(-${a})`;
            case 'floor':
            case 'ceil':
            case 'sqrt':
            case 'trunc':
              return `${e.op}${f3}(${a})`;
            case 'abs':
              return `fabs${f3}(${a})`;
            case 'promote':
              return cast('f64', a);
            case 'demote':
              return cast('f32', a);
            case 'f2i':
              return `rt_f2i(${a})`;
            case 'i2f':
            case 'w2f':
              return cast(CT[e.t], a);
            case 'p2i':
              return `((i64)(intptr_t)${a})`;
            case 'i2p':
              return `((P)(intptr_t)${a})`;
            case 'i2r':
            case 'w2r':
              return cast('u32', a);
            case 'r2w':
              return cast('i32', a);
          }
        }
      }
      throw new Error('C: ' + e.k + ' ' + e.op);
    };
    const used = new Set();
    const scan = ss => {
      for (const s of ss) {
        if (s.s === 'br' || s.s === 'brif') used.add(s.lb);
        if (s.body) scan(s.body);
        if (s.a && Array.isArray(s.a)) scan(s.a);
        if (Array.isArray(s.b)) scan(s.b);
      }
    };
    scan(f.body);
    const setsIn = (ss, r) => {
      for (const s of ss) {
        if (s.s === 'set' || s.s === 'for' || s.s === 'lane') r.add(s.id);
        if (s.rets) s.rets.forEach(i => r.add(i));
        if (s.body) setsIn(s.body, r);
        if (Array.isArray(s.a)) setsIn(s.a, r);
        if (Array.isArray(s.b)) setsIn(s.b, r);
      }
      return r;
    };
    const isTop = new Set();
    const stmts = ss => {
      if (!lines) return ss.forEach(stmt);
      const outer = from;
      for (const s of ss) {
        if (prog.origin.has(s)) from = line(prog.origin.get(s));
        stmt(s);
      }
      from = outer;
    };
    const stmt = s => {
      switch (s.s) {
        case 'set':
          return p(`l${s.id} = ${x(s.e)};`);
        case 'gset':
          return p(`${kid ? 'w->' : ''}${s.id} = ${x(s.e)};`);
        case 'st':
          return p(`*(${WT[s.w]}${any} *)(${x(s.p)}${s.off ? ' + ' + s.off : ''}) = ${x(s.e)};`);
        case 'cst':
          return p(`${at(s.c, ix(s.i))} = ${x(s.e)};`);
        case 'call': {
          const g = fm.get(s.f),
            c =
              kid && g
                ? `${cn(s.f)}$kid(${['w', ...s.args.map(x)].join(', ')})`
                : `${cn(s.f)}(${s.args.map(x).join(', ')})`;
          if (!s.rets.length) return p(c + ';');
          if (s.rets.length === 1) return p(`l${s.rets[0]} = ${c};`);
          return p(`{ ${ret(g)} t = ${c}; ${s.rets.map((r, i) => `l${r} = t.v${i};`).join(' ')} }`);
        }
        case 'if': {
          p(`if (${x(s.c)}) {`);
          const i = ind;
          ind += '  ';
          stmts(s.a);
          ind = i;
          if (s.b.length) {
            p('} else {');
            ind += '  ';
            stmts(s.b);
            ind = i;
          }
          return p('}');
        }
        case 'blk':
          if (s.turn) {
            if (!alone) p('#pragma omp ordered');
            p('{');
          }
          stmts(s.body);
          if (s.turn) p('}');
          if (used.has(s.lb)) p(`B${s.lb}:;`);
          return;
        case 'loop': {
          if (!used.has(s.lb)) return stmts(s.body);
          isTop.add(s.lb);
          p(`B${s.lb}:;`);
          if (kid && f.user) poll();
          return stmts(s.body);
        }
        case 'br':
          return p(`goto B${s.lb};`);
        case 'brif':
          return p(`if (${x(s.c)}) goto B${s.lb};`);
        case 'for': {
          const v = `ix${s.id}`,
            step = s.step || 1;
          if (s.split && !kid) return apart(s, v);
          if (s.par && !alone) {
            const red = new Set([...s.red.map(r => r.id), ...(s.turns || [])]),
              pr = [...setsIn(s.body, new Set([s.id]))].filter(i => !red.has(i));
            p(
              `#pragma omp parallel for ${s.turns ? 'schedule(static, 1) ordered' : 'schedule(static)'} if (${x(s.hi)} > ${s.turns ? 2 : 8192})${pr.length ? ` private(${pr.map(i => 'l' + i).join(',')})` : ''}${s.red.map(r => ` reduction(+:l${r.id})`).join('')}`,
            );
          } else if (s.indep) p('#pragma GCC ivdep');
          if (s.last) {
            p(`if (${x(s.lo)} <= ${x(s.hi)}) { i64 ${v} = ${x(s.lo)}; do {`);
            const i = ind;
            ind += '  ';
            p(`l${s.id} = ${v};`);
            if (kid && f.user && long(s.body)) poll();
            stmts(s.body);
            ind = i;
            return p(`} while (${v}++ < ${x(s.hi)}); }`);
          } // the largest number has no number after it, so this asks first and counts then
          p(
            `for (i64 ${v} = ${x(s.lo)}; ${v} < ${s.hi.t === 'i64' ? x(s.hi) : '(i64)' + x(s.hi)}; ${step === 1 ? v + '++' : `${v} += ${step}`}) {`,
          );
          const i = ind;
          ind += '  ';
          if (s.t === 'r') alias.set(s.id, v);
          else p(`l${s.id} = (${CT[s.t]})${v};`);
          const uses = s.t === 'i32';
          if (uses) alias.set(s.id, v);
          if (kid && f.user && long(s.body)) poll();
          stmts(s.body);
          ind = i;
          alias.delete(s.id);
          return p('}');
        }
        case 'lane':
          alias.set(s.id, `(ix${s.of} + ${s.k})`);
          return;
        case 'ret':
          return p(
            !s.es.length
              ? 'return;'
              : s.es.length === 1
                ? `return ${x(s.es[0])};`
                : `return (${ret(f)}){ ${s.es.map(x).join(', ')} };`,
          );
        case 'chk':
          return p(
            `if (UNLIKELY((u64)${x(s.i)} >= (u64)${x(s.n)})) rt_trap(T_INDEX, ${s.line}, ${x(s.i)}, ${x(s.n)});`,
          );
        case 'copy':
          return p(`memmove(${x(s.d)} + 8, ${x(s.a)} + 8, (size_t)${x(s.n)});`);
        case 'fill':
          return p(`memset(${x(s.p)}, ${s.v}, (size_t)${x(s.n)});`);
        case 'cfill':
          return p(`if (${x(s.n)}) memset(${col(s.c)}, ${s.v}, (size_t)${x(s.n)} * ${SZ[s.c.w]});`);
        case 'ccopy': {
          const n = `(size_t)${x(s.n)} * sizeof(${WT[s.c.w]})`;
          return p(`if (${x(s.n)}) memcpy(${s.back ? `${col(s.c)}, ${x(s.p)}` : `${x(s.p)}, ${col(s.c)}`}, ${n});`);
        }
        case 'cgrow':
          if (kid)
            return p(
              `w->${s.c.name} = (${stT(s.c)} *)rt_kid_grow((P)w->${s.c.name}, sizeof(${stT(s.c)}), ${x(s.cap)}, ${x(s.n)});`,
            );
          return p(
            `${s.c.name} = (${stT(s.c)} *)rt_col_grow((P)${s.c.name}, sizeof(${stT(s.c)}), ${x(s.cap)}, ${x(s.n)});`,
          );
        case 'unreachable':
          return p('__builtin_trap();');
      }
      throw new Error('C: ' + s.s);
    };
    // One worker may be in a row that a plain `for` never reaches, and that never ends. So when another one stops with
    // an error, everybody stops: a worker asks now and then
    const poll = () => p('if (UNLIKELY(__atomic_load_n(w->stop, __ATOMIC_RELAXED))) rt_kid_stops();'),
      long = ss =>
        ss.some(
          s =>
            s.s === 'for' ||
            s.s === 'loop' ||
            (s.s === 'call' && fm.has(s.f)) ||
            [s.body, s.a, s.b].some(b => Array.isArray(b) && long(b)),
        );
    // a loop that tries things, see runtime/split.h. What a row hands back lies in a block, for some rows at a time:
    // first what they add to each sum, then one column after the other
    const sum = (l, k, v) => `*(${CT[l.t]}_ *)(out + (${k ? `${k} * (i64)(hi - lo) + ` : ''}${v} - lo) * 8)`,
      cells = (own, sums, way) => {
        p(`P at = out + ${sums.length * 8} * (i64)(hi - lo);`);
        for (const c of own)
          p(
            `rt_split_cells(at, (P)${c.store.cols.length > 1 ? `&${col(c)}->c${c.id}` : col(c)}, sizeof(${stT(c.store)}), ${SZ[c.w]}, lo, hi, ${way}); at += ${SZ[c.w]} * (i64)(hi - lo);`,
          );
      };
    const apart = (s, v) => {
      if (lines && !loops.has(s)) loops.set(s, from);
      const sp = `sp${s.id}`,
        { own, sums } = s.split,
        l = crew.loops.find(l => l.s === s),
        i = ind,
        more = () => {
          ind += '  ';
        },
        less = () => {
          ind = ind.slice(2);
        };
      p(`{ Split ${sp}; const With$${l.id} with = { ${l.takes.map(k => 'l' + k).join(', ') || 0} };`);
      more();
      p(
        `rt_split_begin(&${sp}, ${x(s.hi)}, ${sums.length * 8 + own.reduce((a, c) => a + SZ[c.w], 0)}, ${[...[...l.changed].map(S => `(i64)sizeof(${stT(S)}) * ${S.table.n.id}`), ...l.keys.map(T => `(i64)${T.hc.id} * 8`)].join(' + ') || 0}, ${[...l.changed].map(S => `(i64)sizeof(${stT(S)})`).join(' + ') || 0}, ${l.changed.size}, ${[...new Set([...l.changed].map(S => S.table))].map(T => `(i64)${T.cap.id}`).join(' + ') || 0}, kid$${l.id}, &with);`,
      );
      p(`while (rt_split_next(&${sp})) {`);
      more();
      p(`const i32 lo = ${sp}.lo, hi = ${sp}.hi; const P out = ${sp}.out;`);
      p(`if (${sp}.got) {`);
      more();
      if (sums.length) {
        p(`for (i64 ${v} = lo; ${v} < hi; ${v}++) {`);
        more();
        sums.forEach((l, k) => p(`l${l.id} = ${sum(l, k, v)};`));
        alias.set(s.id, v);
        stmts(s.body.slice(-1));
        alias.delete(s.id);
        less();
        p('}');
      }
      if (own.length) cells(own, sums, false);
      less();
      p(`} else for (i64 ${v} = lo; ${v} < hi; ${v}++) {`);
      more();
      alias.set(s.id, v);
      stmts(s.body);
      alias.delete(s.id);
      less();
      p('}');
      ind = i;
      p('} }');
    };
    const work = ({ s, takes, changed, keys }) => {
      // what a worker does: it copies what a trial can change, and then takes piece after piece
      const v = `ix${s.id}`,
        { own, sums } = s.split,
        news = new Set(keys.map(T => T.h.id));
      f.params = [];
      p('i32 at = -1, lo, hi; P out;');
      p(`while (rt_kid_next(s, &at, &lo, &hi, &out)) {`);
      ind += '  ';
      p(`for (i64 ${v} = lo; ${v} < hi; ${v}++) {`);
      ind += '  ';
      alias.set(s.id, v);
      stmts(s.body.slice(0, -1));
      alias.delete(s.id);
      sums.forEach((l, k) => p(`${sum(l, k, v)} = l${l.id};`));
      ind = ind.slice(2);
      p('}');
      if (own.length) cells(own, sums, true);
      ind = ind.slice(2);
      p('}');
      return [
        `const With$${loop.id} *const with = s->with; Kid *const w = (Kid *)rt_kid_alloc(sizeof(Kid)); w->low = (P)__builtin_frame_address(0) - KID_STACK + KID_SPARE; w->stop = &s->stop;`,
        ...takes.map(k => `l${k} = with->l${k};`),
        ...crew.stores.map(
          S =>
            `w->${S.name} = ${changed.has(S) ? `(${stT(S)} *)rt_kid_col((P)${S.name}, sizeof(${stT(S)}), ${S.table.n.id}, ${S.table.cap.id}, ${prog.stores.indexOf(S)})` : S.name};`,
        ),
        ...crew.globals.map(
          ({ id }) =>
            `w->${id} = ${news.has(id) ? `rt_kid_copy(${id}, (i64)${id.replace(/^h\$/, 'hc$')} * 8)` : id.startsWith('ul$') ? 0 : id.startsWith('us$') ? `rt_kid_list(${id}, 8)` : id};`,
        ),
      ];
    };
    // i32 list loops use the wide index for addressing but the plain local for values
    let first = [];
    if (loop) first = work(loop);
    else stmts(f.body);
    const top = s => w(start + s);
    top(head + ' {');
    const ps = new Set(f.params),
      by = {};
    f.locals.forEach((t, i) => {
      if (!ps.has(i)) (by[CT[t]] ??= []).push('l' + i);
    });
    for (const t in by) top(`  ${t === 'P' ? 'P ' + by[t].join(', ') : t + ' ' + by[t].join(', ')};`);
    first.forEach(l => top('  ' + l));
    for (const c of cols) top(`  ${kid ? 'KHOIST' : 'HOIST'}(${stT(c)}, ${c.name})`);
    if (!loop && alone && again?.has(f.name))
      top(`  if (UNLIKELY((P)__builtin_frame_address(0) < ${kid ? 'w->low' : 'rt_low'})) rt_trap(T_STACK, 0, 0, 0);`);
    body.forEach(w);
    top('}');
  };
  if (crew)
    for (const l of crew.loops)
      w(
        `typedef struct { ${l.takes.map(k => `${CT[l.f.locals[k]]} l${k};`).join(' ') || 'char none;'} } With$${l.id}; // the variables around the loop in ${l.f.name}`,
      );
  prog.funcs.forEach((f, i) => write(f, heads[i]));
  if (crew) {
    crew.funcs.forEach(f => write(f, kid(f), true));
    crew.loops.forEach(l => write({ ...l.f }, `static void kid$${l.id}(Split *s)`, true, l));
  }
  if (lines) w('#line 1 "/relva/made"');
  w(
    `static const char *const relva_files[] = { ${files.map(f => '"' + [...new TextEncoder().encode(f)].map(b => '\\' + b.toString(8).padStart(3, '0')).join('') + '"').join(', ')} };`,
  );
  if (lib) {
    // everything of the program's own that belongs to one world, and how it is put aside for another one
    const own = [...prog.stores.map(S => [S.name, stT(S) + ' *']), ...prog.globals.map(g => [g.id, CT[g.t] + ' '])];
    w(
      `typedef struct { ${own.map(([, t], k) => `${t}k${k};`).join(' ')} char none; } RelvaKept;\nstatic void relva_keep(RelvaKept *k) { ${own.map(([n], k) => `k->k${k} = ${n};`).join(' ')} }\nstatic void relva_bring(const RelvaKept *k) { ${own.map(([n], k) => `${n} = k->k${k};`).join(' ')} }`,
    );
    if (fm.has('relva_fini')) w('#define RELVA_FINI');
    w(
      `#define LIB_NAME "${lib.name}"\n#define LIB_TABLES ${lib.tables}\n#include "${runtime.replace(/rt\.c$/, 'lib.c')}"`,
    );
    w(
      `static void relva_begin(void) { ${prog.main}(); }\nstatic void relva_open(void) {\n  rt_files = relva_files;\n#ifndef RELVA_ASAN`,
    );
    prog.stores.forEach((S, k) => w(`  ${S.name} = (${stT(S)} *)rt_col_reserve(sizeof(${stT(S)}), ${k});`));
    w('#endif\n}\nstatic void relva_close(void) {');
    prog.stores.forEach((S, k) => w(`  if (${S.name}) rt_col_drop((P)${S.name}, sizeof(${stT(S)}), ${k});`));
    w(`}\n${lib.doors}`);
    return out.join('\n') + '\n';
  }
  w(
    'int main(int argc, char **argv) {\n#ifdef _WIN32\n  rt_windows(&argc, &argv);\n#endif\n  rt_files = relva_files; rt_argc = argc; rt_argv = argv;',
  );
  if (out.some(l => l.includes('#pragma omp'))) w('  #pragma omp parallel');
  w('  rt_guard();');
  if (lines) w('  rt_profile();');
  w('#ifndef RELVA_ASAN');
  prog.stores.forEach((S, k) => w(`  ${S.name} = (${stT(S)} *)rt_col_reserve(sizeof(${stT(S)}), ${k});`));
  w('#endif');
  w(`  ${prog.main}();`);
  if (prog.frame) w(`  for (int i = 0; i < 60; i++) ${prog.frame}(i / 60.0);`);
  w('  rt_flush();');
  if (fm.has('relva_fini'))
    w(
      '  relva_fini(); if (rt_live) { fflush(stdout); fprintf(stderr, "LEAK: %lld blocks still held\\n", (long long)rt_live); return 99; }',
    );
  w('  return 0;\n}');
  return out.join('\n') + '\n';
}
// the functions that can end up calling themselves, straight away or through others
function circular(funcs) {
  const calls = new Map(
      funcs.map(f => {
        const to = new Set(),
          go = ss => {
            for (const s of ss) {
              if (s.s === 'call') to.add(s.f);
              for (const b of [s.body, s.a, s.b]) if (Array.isArray(b)) go(b);
            }
          };
        go(f.body);
        return [f.name, to];
      }),
    ),
    r = new Set();
  for (const f of calls.keys()) {
    const seen = new Set(),
      todo = [...calls.get(f)];
    while (todo.length) {
      const g = todo.pop();
      if (g === f) {
        r.add(f);
        break;
      }
      if (!seen.has(g)) {
        seen.add(g);
        todo.push(...(calls.get(g) ?? []));
      }
    }
  }
  return r;
}
