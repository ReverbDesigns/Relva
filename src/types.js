// Relva: types and their flattening into machine-level "leaves".
// Every value in the language is a flat tuple of scalars. Nothing ever has an address.
const base = (k, name) => ({ k, key: name, name });
export const INT = base('int', 'int'),
  I32 = base('i32', 'i32'),
  BYTE = base('byte', 'byte'),
  FLOAT = base('float', 'float'),
  F32 = base('f32', 'f32'),
  BOOL = base('bool', 'bool'),
  TEXT = base('text', 'text'),
  UNIT = base('unit', 'nothing'),
  NEVER = base('never', 'never'),
  NONE = base('none', 'none'),
  EMPTY = base('empty', 'an empty list'); // EMPTY never leaves the check of an `if` or a `match`
export const BASE = Object.assign(
  Object.create(null), // so that a type called `constructor` isn't found in here
  { int: INT, i32: I32, byte: BYTE, float: FLOAT, f32: F32, bool: BOOL, text: TEXT },
);
export const isInt = t => t === INT || t === I32 || t === BYTE;
export const isFloat = t => t === FLOAT || t === F32;
export const isNum = t => isInt(t) || isFloat(t);
export const tstr = t => t.name;

const SCALAR = {
  int: { mt: 'i64', w: 'i64', kind: 'num' },
  i32: { mt: 'i32', w: 'i32', kind: 'num' },
  byte: { mt: 'i32', w: 'u8', kind: 'num' },
  float: { mt: 'f64', w: 'f64', kind: 'num' },
  f32: { mt: 'f32', w: 'f32', kind: 'num' },
  bool: { mt: 'i32', w: 'u8', kind: 'bool' },
  text: { mt: 'p', w: 'p', kind: 'text' },
};

export class Types {
  constructor() {
    this.m = new Map();
  }
  mk(key, name, f) {
    let t = this.m.get(key);
    if (!t) {
      t = f();
      t.key = key;
      t.name = name;
      this.m.set(key, t);
    }
    return t;
  }
  link(table) {
    return this.mk(table.sym, table.label, () => ({ k: 'link', table }));
  }
  opt(of) {
    return this.mk(of.key + '?', of.name + '?', () => ({ k: 'opt', of }));
  }
  list(of) {
    return this.mk('[' + of.key + ']', '[' + of.name + ']', () => ({ k: 'list', of }));
  }
  struct(d) {
    return this.mk(d.sym, d.label, () => ({ k: 'struct', d }));
  }
  enum(d) {
    return this.mk(d.sym, d.label, () => ({ k: 'enum', d }));
  }

  // Flatten a type to its scalar leaves. `path` names the leaf for readable output.
  leaves(t) {
    if (t.lv) return t.lv;
    if (t.busy) throw { recursive: t };
    t.busy = true;
    try {
      return (t.lv = this.flatten(t));
    } finally {
      t.busy = false;
    }
  }
  flatten(t) {
    let r;
    if (SCALAR[t.k]) r = [{ ...SCALAR[t.k], path: '' }];
    else if (t.k === 'link') r = [{ mt: 'r', w: 'r', kind: 'link', table: t.table, req: true, path: '' }];
    else if (t.k === 'list') r = [{ mt: 'p', w: 'p', kind: 'list', elem: t.of, path: '' }];
    else if (t.k === 'opt') {
      if (t.of.k === 'link') r = [{ mt: 'r', w: 'r', kind: 'link', table: t.of.table, req: false, path: '' }];
      else r = [{ mt: 'i32', w: 'u8', kind: 'flag', path: 'has' }, ...this.leaves(t.of)];
    } else if (t.k === 'struct') {
      r = [];
      t.off = [];
      for (const f of t.d.fields) {
        t.off.push(r.length);
        for (const l of this.leaves(f.t)) r.push({ ...l, path: l.path ? f.name + '$' + l.path : f.name });
      }
    } else if (t.k === 'enum') {
      // payload slots of the same kind are shared between variants
      r = [{ mt: 'i32', w: 'u8', kind: 'tag', path: 'tag' }];
      t.slots = [];
      const id = l =>
        `${l.mt}|${l.w}|${l.kind === 'flag' || l.kind === 'tag' || l.kind === 'bool' ? 'num' : l.kind}|${l.table ? l.table.sym + l.req : ''}|${l.elem ? l.elem.key : ''}`;
      const have = [];
      for (const v of t.d.variants) {
        const used = new Set(),
          map = [];
        for (const f of v.fields)
          map.push(
            this.leaves(f.t).map(l => {
              let i = have.findIndex((h, j) => h === id(l) && !used.has(j));
              if (i < 0) {
                i = have.length;
                have.push(id(l));
                r.push({ ...l, path: 'v' + i });
              }
              used.add(i);
              return i + 1;
            }),
          );
        t.slots.push(map);
      }
    } else if (t.k === 'unit' || t.k === 'never' || t.k === 'none') r = [];
    else throw new Error('no leaves for ' + t.k);
    return r;
  }
  hasHeap(t) {
    return this.leaves(t).some(l => l.kind === 'text' || l.kind === 'list');
  }
  // does the value contain links anywhere (also inside lists)?
  hasLink(t, seen = new Set()) {
    if (t.hl !== undefined) return t.hl;
    if (seen.has(t)) return false;
    seen.add(t);
    const r = this.leaves(t).some(l => l.kind === 'link' || (l.kind === 'list' && this.hasLink(l.elem, seen)));
    if (seen.size === 1 || r) t.hl = r;
    return r;
  }
  // the tables whose rows the value can name, also inside lists
  rowsIn(t, seen = new Set(), out = new Set()) {
    if (!seen.has(t)) {
      seen.add(t);
      for (const l of this.leaves(t))
        if (l.kind === 'link') out.add(l.table);
        else if (l.kind === 'list') this.rowsIn(l.elem, seen, out);
    }
    return out;
  }
  // would the value itself be lost if a row it names were deleted?
  fragile(t) {
    if (t.k === 'link') return true;
    if (t.k === 'struct') return t.d.fields.some(f => this.fragile(f.t));
    if (t.k === 'enum') return t.d.variants.some(v => v.fields.some(f => this.fragile(f.t)));
    return false;
  }
  // struct made only of one numeric type: gets arithmetic for free
  vecOf(t) {
    if (t.k !== 'struct') return null;
    let s = null;
    for (const f of t.d.fields) {
      const x = isNum(f.t) ? f.t : this.vecOf(f.t);
      if (!x || (s && s !== x)) return null;
      s = x;
    }
    return s;
  }
}
