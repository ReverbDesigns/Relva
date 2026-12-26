// Relva: writes the JavaScript file that lets a page, or Node, call a program. The code made here fits this one
// program: how to read its answers, and how to check and hand over what JavaScript passes. glue.js is the half that
// never changes.
const lit = v =>
  typeof v === 'bigint' ? `${v}n` : Array.isArray(v) ? `[${v.map(lit).join(', ')}]` : JSON.stringify(v);
const key = n => (n === '__proto__' ? '["__proto__"]' : n),
  a_ = s => `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`,
  ticked = ns => ns.map(n => `\`${n}\``).join(', ');
const LOAD = {
  u8: a => `V.getUint8(${a})`,
  i32: a => `V.getInt32(${a}, true)`,
  r: a => `V.getInt32(${a}, true)`,
  p: a => `V.getInt32(${a}, true)`,
  i64: a => `long(${a})`,
  f32: a => `V.getFloat32(${a}, true)`,
  f64: a => `V.getFloat64(${a}, true)`,
};
const STORE = {
  u8: (a, x) => `V.setUint8(${a}, ${x})`,
  i32: (a, x) => `V.setInt32(${a}, ${x}, true)`,
  r: (a, x) => `V.setInt32(${a}, ${x}, true)`,
  p: (a, x) => `V.setInt32(${a}, ${x}, true)`,
  i64: (a, x) => `put(V, ${a}, ${x})`,
  f32: (a, x) => `V.setFloat32(${a}, ${x}, true)`,
  f64: (a, x) => `V.setFloat64(${a}, ${x}, true)`,
};
const LISTED = { int: 'toWhole' },
  CHECK = {
    int: 'toInt',
    i32: 'toI32',
    byte: 'toByte',
    float: 'toFloat',
    f32: 'toFloat',
    bool: 'toBool',
    text: 'toText',
  },
  SAME = { int: 'BigInt64Array', i32: 'Int32Array', byte: 'Uint8Array', float: 'Float64Array', f32: 'Float32Array' };
const RESERVED = new Set(
  'arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(
    ' ',
  ),
);

// `js` is what lower.js says about the border. Returns the two files as text, or why it can't be done
export function emitJs({ js, bytes, data, files, leftOut, trials }, { name, glue, crew, runtime, base64 }) {
  const { types, rows, doors } = js;
  for (const t of types)
    if (t[0] === 'enum')
      for (const [v, fs] of t[2])
        if (fs.some(f => f[0] === 'kind'))
          return {
            error: `\`${t[1]}.${v}\` has a field called \`kind\`, but JavaScript needs that word for the name of the case`,
            hint: 'give the field another name',
          };
  for (const t of rows)
    if (t.fields.some(f => f[0] === 'gone'))
      return {
        error: `\`${t.name}\` has a field called \`gone\`, but JavaScript needs that word to ask whether the row still exists`,
        hint: 'give the field another name',
      };
  const parts = t =>
    t[0] === 'opt' || t[0] === 'list'
      ? [t[1]]
      : t[0] === 'struct'
        ? t[2].map(f => f[1])
        : t[0] === 'enum'
          ? t[2].flatMap(v => v[1].map(f => f[1]))
          : [];
  const reach = from => {
      const s = new Set(),
        go = i => {
          if (!s.has(i)) {
            s.add(i);
            parts(types[i]).forEach(go);
          }
        };
      from.forEach(go);
      return s;
    },
    holds = (i, kinds) => [...reach([i])].some(j => kinds.includes(types[j][0]));
  const size = i => {
      const t = types[i];
      return t[0] === 'opt'
        ? t[2].length
        : t[0] === 'struct'
          ? t[2].reduce((a, f) => a + f[3], 0)
          : t[0] === 'enum'
            ? t[3].length
            : 1;
    },
    plain = t => t[2].every(v => !v[1].length);

  // ---- from the program to JavaScript. `L(k)` is the text for the k-th machine value
  const read = (i, L) => {
    const t = types[i];
    switch (t[0]) {
      case 'int':
        return L(0).startsWith('long(') ? L(0) : `int(${L(0)})`;
      case 'bool':
        return `!!${L(0)}`;
      case 'text':
        return `text(${L(0)})`;
      case 'row':
        return `row(${t[1]}, ${L(0)})`;
      case 'list':
        return `list${i}(${L(0)})`;
      case 'opt':
        return types[t[1]][0] === 'row' ? read(t[1], L) : `(${L(0)} ? ${read(t[1], k => L(k + 1))} : null)`;
      case 'struct':
        return `{ ${t[2].map(([n, u, at]) => `${key(n)}: ${read(u, k => L(at + k))}`).join(', ')} }`;
      case 'enum':
        return `enum${i}(${Array.from({ length: size(i) }, (_, k) => L(k)).join(', ')})`;
      default:
        return L(0);
    }
  };
  const reader = i => {
    const e = size(i) === 1 ? read(i, () => 'v') : read(i, k => `v[${k}]`);
    return `v => ${e.startsWith('{') ? `(${e})` : e}`;
  };
  const out = [...reach([...doors.flatMap(d => d.ret ?? []), ...rows.flatMap(t => t.fields.map(f => f[2]))])].flatMap(
    i => {
      const t = types[i];
      if (t[0] === 'enum') {
        if (plain(t)) return `const enum${i} = k => ${lit(t[2].map(v => v[0]))}[k];`;
        const as = t[3].map((_, k) => 'a' + k);
        return `const enum${i} = (${as.join(', ')}) => (${t[2].map(([v, fs], k) => `${k < t[2].length - 1 ? `a0 === ${k} ? ` : ''}{ kind: ${lit(v)}${fs.map(([n, u, slots]) => `, ${key(n)}: ${read(u, j => as[slots[j]])}`).join('')} }`).join(' : ')});`;
      }
      if (t[0] !== 'list') return [];
      const [, of, stride, off, w] = t,
        V = holds(of, ['row']) ? 'mem()' : 'V'; // reading a row can make memory grow, and then the old view of it is useless
      return `const list${i} = p => { if (!p) return []; const V = mem(), n = V.getInt32(p, true), r = new Array(n); for (let k = 0, e = p + 8; k < n; k++, e += ${stride}) r[k] = ${read(of, k => LOAD[w[k]](off[k] ? `e + ${off[k]}` : 'e').replace(/^V/, V))}; return r; };`;
    },
  );

  // ---- from JavaScript to the program: checks the value `x` and gives its machine value, or a list of them. `at` is the place that an error names
  const give = (i, x, at, listed) => {
      const t = types[i];
      return listed && LISTED[t[0]]
        ? `${LISTED[t[0]]}(${x}, ${at})`
        : CHECK[t[0]]
          ? `${CHECK[t[0]]}(${x}, ${at})`
          : t[0] === 'row'
            ? `toRow(${t[1]}, ${x}, ${at})`
            : `to${i}(${x}, ${at})`;
    },
    spread = (i, x, at) => `${size(i) === 1 ? '' : '...'}${give(i, x, at)}`;
  // a struct of plain values is checked and stored field by field, without an array in between
  const flat = i => {
    const t = types[i];
    if (t[0] !== 'struct' || t[2].some(f => !CHECK[types[f[1]][0]] || types[f[1]][0] === 'text')) return null;
    return {
      check: `shape(u, ${lit(`${a_(t[1])} with ${ticked(t[2].map(f => f[0]))}`)}); ${only(
        t[2].map(f => f[0]),
        a_(t[1]),
      )
        .replace(/\bin v\b/, 'in u')
        .replace('odd(v,', 'odd(u,')} `,
      leaves: t[2].map(([n, u]) => [field(n).replace(/^v/, 'u'), u]),
      name: j => lit('.' + t[2][j][0]),
    };
  };
  const only = (ns, what) =>
      `for (const k in v) if (${ns.map(n => `k !== ${lit(n)}`).join(' && ')}) odd(v, k, ${lit(what)});`,
    field = n => (/^__proto__$/.test(n) ? `v[${lit(n)}]` : `v.${n}`);
  const taken_ = [...reach(doors.flatMap(d => d.params.map(p => p[1])))].flatMap(i => {
    const t = types[i];
    switch (t[0]) {
      case 'opt':
        return types[t[1]][0] === 'row'
          ? `const to${i} = (v, at) => v === null || v === undefined || lost(${types[t[1]][1]}, v) ? -1 : ${give(t[1], 'v', 'at')};`
          : `const to${i} = (v, at) => v === null || v === undefined ? ${lit(t[2])} : [1, ${spread(t[1], 'v', 'at')}];`;
      case 'struct':
        return `const to${i} = (v, at) => { try { shape(v, ${lit(`${a_(t[1])} with ${ticked(t[2].map(f => f[0]))}`)}); ${only(
          t[2].map(f => f[0]),
          a_(t[1]),
        )} return ${(x => (size(i) === 1 ? x : `[${x}]`))(t[2].map(([n, u]) => spread(u, field(n), lit('.' + n))).join(', '))}; } catch (x) { throw inside(x, at); } };`;
      case 'enum': {
        const names = t[2].map(v => v[0]).join(', ');
        if (plain(t))
          return `const to${i} = (v, at) => { const k = ${lit(t[2].map(v => v[0]))}.indexOf(v); return k < 0 ? wrong(at, ${lit('one of ' + t[2].map(v => lit(v[0])).join(', '))}, v) : k; };`;
        const cases = t[2].map(([v, fs], k) => {
          const L = [k, ...t[3].slice(1).map(lit)];
          fs.forEach(([, u, slots], j) =>
            slots.forEach((s, m) => {
              L[s] = size(u) === 1 ? `a${j}` : `a${j}[${m}]`;
            }),
          );
          return `case ${lit(v)}: { ${only(['kind', ...fs.map(f => f[0])], a_(v))} ${fs.map(([n, u], j) => `const a${j} = ${give(u, field(n), lit('.' + n))}; `).join('')}return [${L.join(', ')}]; }`;
        });
        return `const to${i} = (v, at) => { try { switch (shape(v, ${lit(`an object whose \`kind\` is one of ${names}`)}).kind) { ${cases.join(' ')} } wrong('.kind', ${lit(`one of ${names}`)}, v.kind); } catch (x) { throw inside(x, at); } };`;
      }
      case 'list': {
        const [, of, stride, off, w] = t,
          u = types[of][0],
          at = k => (off[k] ? `e + ${off[k]}` : 'e'),
          fresh = holds(of, ['text', 'list']) ? 'V = mem(); ' : ''; // making a text or a list can move memory
        return `const to${i} = (v, at) => { const n = many(v, at); if (!n) return 0; const p = list(n, ${stride}); let V = mem(), k = 0; ${SAME[u] ? `if (v instanceof ${SAME[u]}) { new ${SAME[u]}(V.buffer, p + 8, n).set(v); return p; } ` : ''}try { for (let e = p + 8; k < n; k++, e += ${stride}) { ${
          flat(of)
            ? `const u = v[k]; ${flat(of).check}${flat(of)
                .leaves.map(([x, t], j) => `const a${j} = ${give(t, x, flat(of).name(j), true)}; `)
                .join('')}${w.map((x, j) => STORE[x](at(j), `a${j}`)).join('; ')}`
            : `const a = ${give(of, 'v[k]', "''", true)}; ${fresh}${w.map((x, j) => STORE[x](at(j), size(of) === 1 ? 'a' : `a[${j}]`)).join('; ')}`
        }; } } catch (x) { throw inside(x, \`\${at}[\${k}]\`); } return p; };`;
      }
      default:
        return [];
    }
  });

  // ---- a call with ordinary values takes a short way: they are checked here, one by one, and whatever doesn't fit goes to `slow`, which knows what to say
  const FITS = {
    int: a => `Number.isSafeInteger(${a})`,
    float: a => `typeof ${a} === 'number'`,
    f32: a => `typeof ${a} === 'number'`,
    bool: a => `(${a} === true || ${a} === false)`,
    i32: a => `typeof ${a} === 'number' && ${a} === (${a} | 0)`,
    byte: a => `typeof ${a} === 'number' && ${a} === (${a} & 255)`,
  };
  const quick = d => {
    if (!d.quick) return 'null';
    const n = d.params.length,
      a = d.params.map((_, k) => 'a' + k),
      ks = d.params.map(p => types[p[1]]),
      r = ks.map((t, k) => (t[0] === 'row' ? 'r' + k : null)).filter(Boolean),
      t = d.ret === null ? null : types[d.ret];
    const fits = [
        `arguments.length === ${n}`,
        'ready()',
        ...ks.map((t, k) => (t[0] === 'row' ? `(r${k} = place(${t[1]}, a${k})) >= 0` : FITS[t[0]](a[k]))),
      ],
      call = `P[${lit(d.quick)}](${ks.map((t, k) => (t[0] === 'row' ? 'r' + k : t[0] === 'bool' ? `a${k} ? 1 : 0` : a[k])).join(', ')})`;
    const answer = !t
      ? ''
      : t[0] === 'int'
        ? 'return Number.isSafeInteger(v) ? v : int(P.js$whole());'
        : `return ${size(d.ret) === 1 ? read(d.ret, () => 'v') : read(d.ret, k => `v[${k}]`)};`;
    return `(P, slow) => function (${a.join(', ')}) { ${r.length ? `let ${r.join(', ')}; ` : ''}if (!(${fits.join(' && ')})) return slow(...arguments); ${t ? 'let v; ' : ''}try { ${t ? 'v = ' : ''}${call}; } catch (e) { fell(e, ${d.commits}); } ${d.commits ? 'moved(); ' : ''}${d.prints ? (t ? `try { ${answer} } finally { said(); }` : 'said();') : answer} }`;
  };

  // ---- the same for people and editors: TypeScript names for the program's types
  const taken = new Set(['World', 'Options', 'Stopped', 'Gone', 'Map', 'Error', 'Promise', ...Object.values(SAME)]),
    names = new Map(),
    called = (kind, i, n) => {
      const k = kind + i;
      if (!names.has(k)) {
        let m = n,
          j = 2;
        while (taken.has(m)) m = `${n}_${j++}`;
        taken.add(m);
        names.set(k, m);
      }
      return names.get(k);
    };
  const ts = (i, given) => {
    const t = types[i];
    switch (t[0]) {
      case 'int':
        return given ? 'number | bigint' : 'number';
      case 'bool':
        return 'boolean';
      case 'text':
        return 'string';
      case 'row':
        return called('row', t[1], rows[t[1]].name);
      case 'struct':
      case 'enum':
        return called('type', i, t[1]);
      case 'opt':
        return `${ts(t[1], given)} | null${given ? ' | undefined' : ''}`;
      case 'list': {
        const e = ts(t[1], given);
        return `${given ? 'readonly ' : ''}${/ /.test(e) ? `(${e})` : e}[]${given && SAME[types[t[1]][0]] ? ` | ${SAME[types[t[1]][0]]}` : ''}`;
      }
      default:
        return 'number';
    }
  };
  const decl = types.flatMap((t, i) =>
    t[0] === 'struct'
      ? `export interface ${ts(i)} { ${t[2].map(([n, u]) => `${n}: ${ts(u)}`).join('; ')} }`
      : t[0] === 'enum'
        ? `export type ${ts(i)} = ${t[2].map(([v, fs]) => (plain(t) ? lit(v) : `{ kind: ${lit(v)}${fs.map(([n, u]) => `; ${n}: ${ts(u)}`).join('')} }`)).join(' | ')};`
        : [],
  );
  const rowDecl = rows.map(
    (t, i) =>
      `/** A row of the table \`${t.name}\`. It stays right after every \`commit\`, or \`gone\` becomes true. */\nexport interface ${called('row', i, t.name)} { readonly [row]: ${lit(t.name)}; readonly gone: boolean${t.fields.map(([n, , u]) => `; readonly ${n}: ${ts(u)}`).join('')} }`,
  );
  const head = `// Made by Relva from ${name}. Don't change this file: change ${name} and build it again.\n`,
    links = t => t.fields.filter(f => holds(f[2], ['row'])).map(f => f[0]);
  const text = `${head}const FILES = ${lit(files)};
const LEFT_OUT = ${lit(leftOut)};
const PROGRAM = '${base64(bytes)}';
const DATA = '${base64(data)}';
const RUNTIME = '${base64(runtime)}';
const TRIALS = ${trials && crew ? lit(trials) : 'null'}; // for each loop that tries things: how many bytes a row hands back
${trials && crew ? `const Crew = (() => {\n${crew.replace(/^export /gm, '')}\nreturn { hire, split };\n})();\n` : ''}

// What JavaScript sees of the rows, and what it can call. This half fits this program only
function border({ mem, text, int, long, row, toInt, toWhole, put, toI32, toByte, toFloat, toBool, toText, toRow, lost, shape, odd, many, list, wrong, inside, ready, place, fell, moved, said }) {
${[...out, ...taken_].map(l => `  ${l}\n`).join('')}  const rows = [${rows
    .map(
      t => `
    { name: ${lit(t.name)}, kind: ${t.kind}, hidden: ${lit(t.hidden)}, links: ${lit(links(t))}, fields: [${t.fields.map(([n, door, u, done]) => `[${lit(n)}, ${lit(door)}, ${reader(u)}, ${lit(done)}]`).join(', ')}] },`,
    )
    .join('')}
  ], doors = [${doors
    .map(
      d => `
    { name: ${lit(d.name)}, door: ${lit(d.door)}, count: ${d.params.length}, take: a => [${d.params.map(([n, u], k) => spread(u, `a[${k}]`, lit(`\`${n}\``))).join(', ')}], read: ${d.ret === null ? 'null' : reader(d.ret)}, done: ${lit(d.done)}, commits: ${d.commits}, quick: ${quick(d)} },`,
    )
    .join('')}
  ];
  return { rows, doors };
}

${glue}`;
  const optional = i => types[i][0] === 'opt',
    dts = `${head}declare const row: unique symbol;\n${[...decl, ...rowDecl].join('\n')}
export interface World {
${doors.map(d => `  ${d.name}(${d.params.map(([n, u], k) => `${RESERVED.has(n) ? n + '_' : n}${d.params.slice(k).every(p => optional(p[1])) ? '?' : ''}: ${ts(u, true)}`).join(', ')}): ${d.ret === null ? 'void' : ts(d.ret)};`).join('\n')}
}
export interface Options {
  /** Gets every line that the program prints. Without it, the lines go to the console. */
  print?: (line: string) => void;
  /** Where the random numbers start. */
  seed?: number;
  /** What \`args()\` gives. */
  args?: readonly string[];
  /** What \`input()\` gives. */
  input?: string;
  /** The files that the program can read, and where the ones it writes end up. */
  files?: Map<string, string>;
  /** How many threads a \`par for\` may use when it tries things in an \`attempt\`. Without it, one row comes after the other. A page needs to be cross-origin isolated for this. */
  workers?: number;
}
/** Starts a world of its own. It resolves once the statements of ${name} outside of functions have run. */
export function start(options?: Options): Promise<World>;
/** The program stopped with an error. The world it happened in takes no more calls. */
export class Stopped extends Error { line?: number; file?: string }
/** A row was used after it was deleted. */
export class Gone extends Error {}
`;
  return { text, dts };
}
