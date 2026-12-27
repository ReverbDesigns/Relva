// Programs with odd types: structs, enums and tables that hold each other in every way, also in circles, with values made to fit. What they print is of no interest, only that they get through.
export function makeTypes(R, pick) {
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)), names = [], kinds = new Map(), fields = new Map(), keys = new Map();
  for (const [k, l, n] of [['struct', 'S', 1 + R(3)], ['enum', 'E', R(3)], ['table', 'T', 1 + R(2)]]) for (let i = 0; i < n; i++) { names.push(l + i); kinds.set(l + i, k); }
  const base = ['int', 'text', 'bool', 'float', 'byte', 'i32', 'f32'], loose = R(4) === 0; // `loose`: types may contain themselves, and then the program is refused
  const type = (from, d = 0) => {
    const x = R(10);
    if (x < 4 || d > 2) return pick(base.slice(0, 4 + R(4)));
    if (x < 6) return `[${type('', d + 1)}]`; // a list may hold anything, also what it is in
    if (x < 7) { const t = type(from, d + 1); return t.endsWith('?') ? t : t + '?'; }
    const fine = loose || !from ? names : names.filter(n => kinds.get(n) === 'table' || (kinds.get(from) !== 'table' ? names.indexOf(n) < names.indexOf(from) && kinds.get(from) !== 'table' : true));
    return fine.length ? pick(fine) : 'int';
  };
  const decls = names.map(n => {
    const k = kinds.get(n);
    if (k === 'enum') {
      const vs = many(1 + R(4), i => ({ name: `${n}V${i}`, types: many(R(3), () => type(n)) }));
      vs.push({ name: `${n}Z`, types: [] });
      fields.set(n, vs);
      return `enum ${n} { ${vs.map(v => v.name + (v.types.length ? `(${v.types.join(', ')})` : '')).join(', ')} }`;
    }
    const fs = many(R(5) ? 1 + R(4) : 0, i => ({ name: `f${i}`, type: type(n) }));
    const fit = fs.map((f, i) => i).filter(i => !/[[]|float|f32/.test(fs[i].type) || R(12) === 0), key = k === 'table' && fit.length && R(3) ? pick(fit) : -1;
    if (key >= 0) keys.set(n, fs[key]);
    fields.set(n, fs);
    return `${k} ${n} { ${fs.map((f, i) => `${f.name}: ${f.type}${i === key ? ' key' : ''}`).join(', ')} }`;
  });
  const value = (t, d = 0) => {
    if (d > 9) return 'none'; // this type contains itself
    if (t.endsWith('?')) return R(3) && d < 4 ? value(t.slice(0, -1), d + 1) : 'none';
    if (t[0] === '[') return `[${many(d > 2 ? 0 : R(3), () => value(t.slice(1, -1), d + 1)).join(', ')}]`;
    const k = kinds.get(t);
    if (k === 'struct') return `${t}(${fields.get(t).map(f => value(f.type, d + 1)).join(', ')})`;
    if (k === 'enum') { const v = d > 3 ? fields.get(t).at(-1) : pick(fields.get(t)); return v.name + (v.types.length ? `(${v.types.map(x => value(x, d + 1)).join(', ')})` : ''); }
    if (k === 'table') return d < 2 && R(3) === 0 ? `new ${t}(${fields.get(t).map(f => value(f.type, d + 2)).join(', ')})` : `(first(${t}) or_new_${t})`;
    return { int: () => `${R(9)}`, i32: () => `${R(9)}`, byte: () => `${R(9)}`, float: () => `${R(9)}.5`, f32: () => `${R(9)}.5`, bool: () => pick(['true', 'false']), text: () => `"${pick(['', 'a', 'bc'])}"` }[t]();
  };
  const row = t => `any_${t.toLowerCase()}()`, out = [...decls];
  // a row of each table, so that a link always has something to point at. It fails while there is none
  for (const n of names) if (kinds.get(n) === 'table') out.push(`fn ${row(n).slice(0, -2)}() -> ${n} { if let r = first(${n}) { return r }; fail("no ${n}") }`);
  const fix = s => s.replace(/\(first\((T\d)\) or_new_T\d\)/g, (_, t) => row(t));
  out.push('fn twice(x) { print("{x}"); let y = [x, x]; print(y, y == [x], y.contains(x)) }');
  const some = () => { const t = type('', 0); return [t, fix(value(t))]; };
  const stmt = () => {
    const [t, v] = some(), n = pick(names), k = kinds.get(n), x = `v${R(1000)}`;
    switch (R(12)) {
      case 0: return `{ let ${x}: ${t} = ${v}; print(${x}, ${x} == ${x}) }`;
      case 1: return `{ var ${x}: [${t}] = [${v}]; ${x}.push(${fix(value(t))}); ${x}.reverse(); print(${x}, ${x}.contains(${x}[0])); ${t.endsWith('?') ? `${x}.clear()` : `print(${x}.pop())`} }`;
      case 2: return `twice(${kinds.get(t) || base.includes(t) ? v : '1'})`;
      case 3: return k === 'table' ? `for r in ${n} { print(r); break }` : `print(${fix(value(n))})`;
      case 4: { if (k !== 'table') return `print([${fix(value(n))}] == [${fix(value(n))}])`; const f = keys.get(n); return f ? `if let r = ${n}[${fix(value(f.type))}] { print("found", r) }` : `print(len(${n}))`; }
      case 5: { const f = k !== 'enum' && fields.get(n).length ? pick(fields.get(n)) : null; if (!f || (k === 'table' && f === keys.get(n))) return 'print("-")'; return k === 'table' ? `if let r = first(${n}) { r.${f.name} = ${fix(value(f.type))}; print(r.${f.name}) }` : `{ var ${x} = ${fix(value(n))}; ${x}.${f.name} = ${fix(value(f.type))}; print(${x}) }`; }
      case 6: return `attempt { ${stmt().replace(/\n/g, '; ')}; ${pick(['reject', 'print("kept")'])} }`;
      case 7: { const t = pick(names.filter(n => kinds.get(n) === 'table')); return `if let r = first(${t}) { delete r }\ncommit`; }
      case 8: { const t = pick(names.filter(n => kinds.get(n) === 'table')); return `print(${pick([`[r for r in ${t}]`, `count(r for r in ${t})`, `len(${t})`, `cascade()`])})`; }
      case 9: return k === 'enum' ? `match ${fix(value(n))} { ${fields.get(n).map((v, i) => `${v.name}${v.types.length ? `(${v.types.map((_, j) => `a${j}`).join(', ')})` : ''} => print(${i}${v.types.map((_, j) => `, a${j}`).join('')})`).join(', ')} }` : `print("${n}")`;
      default: return `print(${v})`;
    }
  };
  for (const n of names) if (kinds.get(n) === 'table') out.push(...many(R(3), () => `new ${n}(${fields.get(n).map(f => fix(value(f.type))).join(', ')})`));
  out.push(...many(3 + R(8), stmt));
  return out.join('\n') + '\n';
}
