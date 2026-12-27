// Relva: the steps that lower.js makes of a program, in a form that people can read. This is what `relva steps` prints.
// Both emitters start from these steps. It is a file of its own, so that the playground doesn't have to carry it.
import { fileAt, lineCol } from './syntax.js';

const TYPE = { r: 'row', p: 'address' }, // the others are called i32, i64, f32 and f64 here too
  SIGN = {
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
    shl: '<<',
    shr: '>>',
    shru: '>>>',
  };

// The functions of the program itself, or those that `wanted` names. A name can be that of a function in the program, or
// one that lower.js gave it, such as `relva_commit`
export function stepsText(prog, files, ty, wanted = []) {
  const own = prog.funcs.filter(f => f.user),
    chosen = wanted.length ? prog.funcs.filter(f => wanted.includes(f.name) || wanted.includes(f.user)) : own,
    missing = wanted.filter(w => !chosen.some(f => f.name === w || f.user === w)),
    made = prog.funcs.filter(f => !f.user).map(f => f.name),
    out = chosen.map(f => functionText(f, prog, files, ty));
  if (!wanted.length && made.length) out.push(`The compiler also made ${made.join(', ')}. Name one to see it.`);
  return { text: out.join('\n\n'), missing };
}

function functionText(f, prog, files, ty) {
  const lines = [],
    name = names(f, ty),
    typed = new Set(f.params),
    kinds = new Map(), // the number of a block or a loop -> which of the two it is
    used = new Set(); // those that some step leaves or starts again
  const type = t => TYPE[t] ?? t,
    local = id => name.get(id) ?? `v${id}`,
    set = id => (typed.has(id) ? local(id) : (typed.add(id), `${local(id)}: ${type(f.locals[id])}`));
  walk(f.body, s => {
    if (s.s === 'br' || s.s === 'brif') used.add(s.lb);
  });

  // values. `x` puts brackets around whatever has more than one part, `top` leaves the outermost ones out
  const top = e => x(e).replace(/^\((.*)\)$/s, (all, inner) => (closed(inner) ? inner : all)),
    x = e => {
      switch (e.k) {
        case 'c':
          return constant(e.t, e.v);
        case 'l':
          return local(e.id);
        case 'g':
          return e.id;
        case 'sd':
          return JSON.stringify(prog.texts[e.id]);
        case 'sl': {
          const { items } = prog.lists[e.id],
            one = l => (l.length === 1 ? x(l[0]) : `(${l.map(x).join(', ')})`);
          return `[${items.slice(0, 8).map(one).join(', ')}${items.length > 8 ? `, ... ${items.length} in all` : ''}]`;
        }
        case 'len':
          return `len(${top(e.p)})`;
        case 'tlen':
          return `bytes(${top(e.p)})`;
        case 'ea':
          return `(${x(e.p)} + ${x(e.i)} * ${e.st})`;
        case 'ld':
          return `${type(e.w)}[${top(e.p)}${e.off ? ` + ${e.off}` : ''}]`;
        case 'col':
          return `${e.c.name}[${top(e.i)}]`;
        case 'cptr':
          return `start(${e.c.name})`;
        case 'sel':
          return `(${x(e.c)} ? ${x(e.a)} : ${x(e.b)})`;
        case 'full':
          return `full(${top(e.p)}, ${top(e.n)})`;
        case 'room':
          return `too_small(${top(e.p)}, ${top(e.need)})`;
        case 'chkop':
          return `checked(${x(e.a)} ${SIGN[e.op]} ${x(e.b)})`;
        case 'b':
          return `(${x(e.a)} ${SIGN[e.op]} ${x(e.b)})`;
        case 'u':
          return e.op === 'eqz' ? `not ${x(e.a)}` : `${e.op}(${top(e.a)})`;
      }
      throw new Error('steps: ' + e.k);
    };

  let said = f.inst && !f.inst.decl.top ? source(f.inst.decl.pos, files) : ''; // the line of the program that was shown last
  const start = said,
    put = (d, s) => lines.push('  '.repeat(d) + s);
  function steps(ss, d) {
    for (const s of ss) {
      const pos = prog.origin.get(s),
        from = pos === undefined ? said : source(pos, files);
      if (from !== said) put(d, `# ${(said = from)}`);
      step(s, d);
    }
  }
  function step(s, d) {
    switch (s.s) {
      case 'set':
        return put(d, `${set(s.id)} = ${top(s.e)}`);
      case 'gset':
        return put(d, `${s.id} = ${top(s.e)}`);
      case 'st':
        return put(d, `${type(s.w)}[${top(s.p)}${s.off ? ` + ${s.off}` : ''}] = ${top(s.e)}`);
      case 'cst':
        return put(d, `${s.c.name}[${top(s.i)}] = ${top(s.e)}`);
      case 'call':
        return put(
          d,
          `${s.rets.length ? s.rets.map(set).join(', ') + ' = ' : ''}${s.f}(${s.args.map(top).join(', ')})`,
        );
      case 'if':
        put(d, `if ${top(s.c)}`);
        steps(s.a, d + 1);
        if (!s.b.length) return;
        put(d, 'else');
        return steps(s.b, d + 1);
      case 'blk':
      case 'loop':
        kinds.set(s.lb, s.s);
        if (!used.has(s.lb) && !s.turn) return steps(s.body, d); // nothing refers to it
        put(d, `${s.s === 'loop' ? 'loop' : 'block'} ${s.lb}${s.turn ? ', one worker after the other' : ''}`);
        return steps(s.body, d + 1);
      case 'br':
      case 'brif':
        return put(
          d,
          `${s.s === 'brif' ? `if ${top(s.c)}: ` : ''}${kinds.get(s.lb) === 'loop' ? 'repeat' : 'leave'} ${s.lb}`,
        );
      case 'for': {
        const how = [
          s.split && 'by workers with a world of their own',
          s.par && !s.split && 'by several workers',
          !s.par && s.indep && 'in any order',
          s.red?.length && `adding up ${s.red.map(r => local(r.id)).join(', ')}`,
        ].filter(Boolean);
        put(
          d,
          `for ${set(s.id)} in ${top(s.lo)}..${s.last ? '=' : ''}${x(s.hi)}${s.step > 1 ? ` step ${s.step}` : ''}${how.length ? `   # ${how.join(', ')}` : ''}`,
        );
        return steps(s.body, d + 1);
      }
      case 'lane':
        return put(d, `${set(s.id)} = ${local(s.of)} + ${s.k}`);
      case 'ret':
        return put(d, `return ${s.es.map(top).join(', ')}`.trimEnd());
      case 'chk':
        return put(d, `stop unless ${top(s.i)} is in 0..${x(s.n)}`);
      case 'copy':
        return put(d, `copy ${top(s.n)} bytes from ${top(s.a)} to ${top(s.d)}`);
      case 'fill':
        return put(d, `fill ${top(s.n)} bytes at ${top(s.p)} with ${s.v}`);
      case 'cfill':
        return put(d, `fill ${s.c.name} with ${s.v}, ${top(s.n)} rows`);
      case 'ccopy':
        return put(d, `copy ${top(s.n)} rows from ${s.back ? top(s.p) : s.c.name} to ${s.back ? s.c.name : top(s.p)}`);
      case 'cgrow':
        return put(d, `grow ${s.c.name} from ${top(s.n)} to ${top(s.cap)} rows`);
      case 'unreachable':
        return put(d, 'never gets here');
    }
    throw new Error('steps: ' + s.s);
  }
  steps(f.body, 1);
  const takes = f.params.map(id => `${local(id)}: ${type(f.locals[id])}`).join(', ');
  return `${f.name}(${takes})${f.rets.length ? ` -> ${f.rets.map(type).join(', ')}` : ''}${start && `   # ${start}`}\n${lines.join('\n')}`;
}

// What the program calls the variables. Two with one name get their number behind it, and so does one that looks like a
// number itself
function names(f, ty) {
  const called = new Map();
  for (const [v, m] of f.vars)
    m.l.forEach((e, i) => {
      const path = ty.leaves(v.t)[i]?.path;
      if (v.name && e.k === 'l' && !called.has(e.id))
        called.set(e.id, v.name + (path ? '.' + path.replaceAll('$', '.') : ''));
    });
  const often = new Map();
  for (const n of called.values()) often.set(n, (often.get(n) ?? 0) + 1);
  for (const [id, n] of called) if (often.get(n) > 1 || /^v\d+$/.test(n)) called.set(id, `${n}.${id}`);
  return called;
}

function source(pos, files) {
  const i = fileAt(files, pos),
    { text, base, name } = files[i],
    { line } = lineCol(text, pos - base);
  return `${i ? name + ', ' : ''}line ${line}: ${text.split('\n')[line - 1].trim()}`;
}

function constant(t, v) {
  if (t === 'r') return v === -1 ? 'none' : String(v);
  if (t === 'p') return 'nothing';
  if (t !== 'f64' && t !== 'f32') return String(v);
  return Object.is(v, -0) ? '-0.0' : Number.isInteger(v) && Math.abs(v) < 1e21 ? v + '.0' : String(v);
}

// Are the brackets in `s` in pairs, so that the ones around it belong together?
function closed(s) {
  let depth = 0;
  for (const c of s.replace(/"(\\.|[^"\\])*"/g, '')) {
    depth += (c === '(') - (c === ')');
    if (depth < 0) return false;
  }
  return depth === 0;
}

export function walk(ss, f) {
  for (const s of ss) {
    f(s);
    for (const b of [s.body, s.a, s.b]) if (Array.isArray(b)) walk(b, f);
  }
}
