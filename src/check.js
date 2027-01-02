// Relva: names, types, and the safety rules.  Syntax tree -> typed tree ("HIR").
//   HIR expressions have {h, t}; statements have {s}; patterns have {p}; loops sources have {gen}.
import { RelvaError } from './syntax.js';
import { endless } from './endless.js';
import { TYPE_HINTS, CALL_HINTS, METHOD_HINTS, VALUE_HINTS } from './habits.js';
import {
  Types,
  INT,
  I32,
  BYTE,
  FLOAT,
  F32,
  BOOL,
  TEXT,
  UNIT,
  NEVER,
  NONE,
  EMPTY,
  BASE,
  isInt,
  isFloat,
  isNum,
  tstr,
} from './types.js';

const upper = s => /^[A-Z]/.test(s);
// properties of typed nodes that point at declarations, not at child nodes
export const LINKS = new Set(['t', 'v', 'iv', 'vt', 'fn', 'table', 'f', 'vr', 'roots', 'r', 'et', 'pos', 'soft']);
export const AGGS = new Set(['sum', 'count', 'min', 'max', 'any', 'all', 'first', 'argmin', 'argmax']);
const MATH1 = new Set(['sqrt', 'floor', 'ceil', 'round', 'sin', 'cos', 'tan', 'exp', 'ln', 'abs']);
const TEXTFN = {
  lower: [],
  upper: [],
  trim: [],
  contains: [TEXT],
  starts_with: [TEXT],
  ends_with: [TEXT],
  find: [TEXT],
  split: [TEXT],
  lines: [],
  words: [],
  chars: [],
  replace: [TEXT, TEXT],
  repeat: [INT],
  to_int: [],
  to_float: [],
};
const LISTMUT = { push: 1, pop: 0, insert: 2, remove: 1, clear: 0, extend: 1, reverse: 0, sort: 0, swap: 2 };
const DRAW = {
  draw_clear: [INT],
  draw_fade: [FLOAT],
  draw_dot: [FLOAT, FLOAT, INT],
  draw_circle: [FLOAT, FLOAT, FLOAT, INT],
  draw_glow: [FLOAT, FLOAT, FLOAT, INT, FLOAT],
  draw_ring: [FLOAT, FLOAT, FLOAT, INT, FLOAT],
  draw_line: [FLOAT, FLOAT, FLOAT, FLOAT, INT],
  screen_w: [],
  screen_h: [],
  touch_x: [],
  touch_y: [],
  touching: [],
};
// what can't be undone, so an `attempt` refuses it. (Printed text is held back instead, and random numbers move on, so
// that another try gets new luck.)
// A block that can never succeed only looks ahead. It may draw, because showing the guess is the only reason to draw
// there.
const LASTING = [
  ['saves', /^(write|append)_file$/, 'writes a file', "a file on disk can't be rolled back: write it after the block"],
  [
    'draws',
    /^draw_/,
    'draws',
    "what is on the screen can't be taken back: draw it after the block, or let the block always end in `reject`, if it only looks ahead",
  ],
  ['asks', /^input$/, 'reads the input', "what was read can't be given back: read it before the block"],
];
// built-in functions of text and lists that are written after a dot. Your own function may have the same name:
// `join("Ada")` is yours, `names.join(", ")` is built in
const METHODS = new Set(['join', 'last', ...Object.keys(TEXTFN), ...Object.keys(LISTMUT)]),
  reserved = n => BUILTINS.has(n) && !METHODS.has(n);
export const BUILTINS = new Set([
  'print',
  'len',
  'clamp',
  'pow',
  'atan2',
  'dot',
  'rand',
  'rand_int',
  'seed',
  'fail',
  'assert',
  'clock',
  'input',
  'args',
  'read_file',
  'write_file',
  'append_file',
  'join',
  'last',
  'doomed',
  'cascade',
  ...AGGS,
  ...MATH1,
  ...Object.keys(TEXTFN),
  ...Object.keys(LISTMUT),
  ...Object.keys(DRAW),
  ...Object.keys(BASE),
]);

const like = g => (g ? `did you mean \`${g}\`?` : undefined);
function near(name, options, most = 2) {
  let best = null,
    bd = Math.min(name.length < 5 ? 2 : 3, most + 1); // two slips in a short word make it another word
  if (name.length < 3) return null;
  for (const o of options) {
    if (Math.abs(o.length - name.length) >= bd) continue;
    const d = slips(name.toLowerCase(), o.toLowerCase());
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}
// how many letters are missing, too many, wrong, or have changed places with the next one
export function slips(a, b) {
  let before = [],
    last = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length];
}

// After a `commit`, a variable may have lost its row, so reading it gives an `A?`. Whether anything deletes such rows at
// all is known only at the end. So if the program is refused, it is looked at again, and there a row that can't be gone
// is an `A`. That begins with the deletions that are certain, and goes on until a look finds no other ones. What the
// very first look accepts stays as it is
//
// If that is not enough, and a loop commits, it is looked at once more. Up to here every row was in doubt at the start of a
// round. Now it is there, if it was there before the loop. Each look sees whether every way through a round brings it
// back. If one doesn't, that goes into `lost`, and the next look knows it
export function checkFiles(files, js) {
  const look = again => {
      const ck = new Checker(files, again);
      ck.forJs = js;
      return ck.run();
    },
    said = ck => ck.errors.filter(e => !e.silent).map(e => `${e.pos} ${e.message}`),
    first = look(null),
    going = first.errors.length ? first.certain() : null;
  if (!going) return first;
  const tries = [];
  for (const lost of going.some ? [false, true] : [true]) {
    // what the first look could not make sense of, it left out, and there can be loops in it
    if (lost && ![first, ...tries].some(ck => ck.rounds)) break;
    for (const empties of first.empties.size ? [new Set(), first.empties] : [new Set()]) {
      const known = { going: new Set(going.all), during: new Map(), empties, lost: lost ? new Map() : null };
      let ck;
      do ck = look(known);
      while (ck.tell(known));
      if (!ck.errors.length) return ck;
      tries.push(ck);
    }
  }
  // It has mistakes either way. If one of them was only about a row that can't be gone, the second look knows better, and
  // if it was about one that each round brings back, the one after that
  const [best] = tries.sort((a, b) => said(a).length - said(b).length || !a.again.lost - !b.again.lost),
    same = said(best);
  return said(first).every(e => same.includes(e)) ? first : best;
}

// stands with the `attempt`s in `fx.weak`, if there really was a `commit`, and not only a loop with one that begins a round
const TAKEN = {};
// for `fx.dead`: nobody knows how it goes on here, because the line in front of it has a mistake
const BROKEN = 'broken';

export class Checker {
  constructor(files, again = null) {
    this.files = files;
    this.again = again; // what the second look knows: see `tell` and `empties`
    this.empties = new Set(); // where variables stand that somebody sets to `none`, or to what may be `none`
    this.asks = new Set(); // the types of what may be gone after a `commit`, if this statement uses it
    this.stays = new Set(); // the same for all statements with a mistake
    this.handed = new Set(); // and the types of what a function has handed back
    this.rounds = false; // does a loop bring back a row in every round, that is in doubt when a round begins?
    this.lost = new Map(); // for each loop where variables stand that a round can leave without their row
    for (const m of files)
      Object.assign(m, { types: new Map(), variants: new Map(), fns: new Map(), consts: new Map() });
    this.mod = files[0];
    this.ast = files[0].ast;
    this.ty = new Types();
    this.all = [];
    this.tables = [];
    this.structs = [];
    this.enums = [];
    this.insts = new Map();
    this.errors = [];
    this.doubts = []; // see insist
    this.struck = new Set(); // the tables that a `delete` or a `clear` names
    this.strikes = []; // and where it does
    this.tried = new Map(); // the tables that only lose rows in questions, and where
    this.during = new Map(); // what can run in these questions, see `questions`
    this.made = []; // which function calls which
    this.doing = null;
    this.fixed = new Map(); // the constants that are used: what each is, and which others it is made of
    this.fixing = null;
    this.taken = new Set(); // functions whose name somebody meant for a variable
    this.changed = new Set(); // where parameters stand that would have to be `mut`
    this.varId = 0;
    this.fieldId = 0;
    this.notes = [];
    this.endless = new Set(); // functions that were refused by `mustEnd`
  }
  // `see`: what else the mistake may be about, as [its name, its place]. Its line is added to the hint, see `alsoIn`
  err(msg, pos, hint, ...see) {
    throw Object.assign(new RelvaError(msg, pos, hint), { see: see.filter(Boolean) });
  }
  twice(d, all, what = '') {
    this.err(`${what}\`${d.name}\` is defined twice`, d.pos, 'give one of them another name', [
      `the other \`${d.name}\``,
      all.get(d.name).pos,
    ]);
  }
  // where a value comes from: a variable, a field or a function
  origin(h) {
    const x = h.h === 'Wrap' ? h.e : h,
      d = x.h === 'Var' ? x.v : ['Col', 'Fld', 'Back'].includes(x.h) ? x.f : x.h === 'Call' ? x.fn.decl : null;
    return d?.pos ? [d.name, d.pos] : null;
  }
  // `see` is what asks for the type `t`, while `f` looks at a value for it. `fit()` needs it for a part of the value,
  // such as one item of a list
  because(t, see, f) {
    const why = this.why;
    this.why = { t, see };
    try {
      return f();
    } finally {
      this.why = why;
    }
  }
  whose(want) {
    let t = this.why?.t;
    while (t && t !== want) t = t.k === 'opt' || t.k === 'list' ? t.of : null;
    return t ? this.why.see : null;
  }
  // the one name that nothing uses, if a name is missing: somebody has renamed it here, and not everywhere
  unused(names) {
    let seen = this.mod.words; // how often each word stands in this file
    if (!seen) {
      seen = this.mod.words = new Map();
      for (const w of this.mod.text.match(/\w+/g) ?? []) seen.set(w, (seen.get(w) ?? 0) + 1);
    }
    const all = [...names].filter(n => !/^(main|frame)$/.test(n) && seen.get(n) === 1);
    return all.length === 1 ? all[0] : null;
  }
  guard(f) {
    const { fx, mod } = this;
    try {
      return f();
    } catch (e) {
      this.keep(e);
      this.fx = fx;
      this.mod = mod;
      return null;
    }
  }
  // An echo of a mistake that was reported already is thrown like any other, and not shown. So is a name that doesn't
  // exist, from its second use on.
  echo() {
    throw Object.assign(new RelvaError('', 0), { silent: true });
  }
  // The tables that lose rows whatever happens: the main program says so itself, and no `attempt` takes it back. But only
  // if knowing that could help a statement with a mistake, because a row in it can't be gone, or may have come back
  certain() {
    if (!this.stays.size) return null;
    const own = this.strikes.filter(s => s.fx.inst === this.main && !s.on.size && !s.table.lasting),
      gone = this.goAlong(new Set(own.map(s => s.table)), true);
    const some = [...this.stays].some(t => this.handed.has(t) || !this.dies(t, gone));
    return some || this.rounds ? { some, all: [...gone].map(t => t.ast) } : null;
  }
  // Adds to `known` which tables lose rows for good, and which ones only in questions: in what functions and `attempt`s
  // that can be. Is any of it new?
  tell({ going, during, lost }) {
    let news = false;
    const add = (set, x) => {
      if (set.has(x)) return;
      set.add(x);
      news = true;
    };
    for (const t of this.struck) add(going, t.ast);
    for (const [t, { fns, ls }] of this.during) {
      if (!during.has(t.ast)) during.set(t.ast, { fns: new Set(), ls: new Set() });
      for (const i of fns) add(during.get(t.ast).fns, i.decl);
      for (const l of ls) add(during.get(t.ast).ls, l.at);
    }
    if (lost)
      for (const [at, vs] of this.lost) {
        if (!lost.has(at)) lost.set(at, new Set());
        for (const v of vs) add(lost.get(at), v);
      }
    return news;
  }
  // In the second look: is the row in `v` surely there? `at` is where a `commit` could have taken it, see `fx.weak`
  surely(v, at) {
    if (at === false) return true; // a function has just handed it back
    const { going, during } = this.learnt();
    return (
      !this.dies(v.t, going) &&
      !during.some(
        ([t, { fns, ls }]) =>
          (fns.has(this.fx.inst.decl) || [...at].some(l => ls.has(l.at))) && this.dies(v.t, new Set([t])),
      )
    );
  }
  learnt() {
    if (!this.facts) {
      const { going, during } = this.again,
        find = asts => this.tables.filter(t => asts.has(t.ast));
      this.facts = {
        going: new Set(find(going)),
        during: find(during).map(t => [t, during.get(t.ast)]),
        any: new Set([...find(going), ...find(during)]),
      };
    }
    return this.facts;
  }
  // The first look puts such rows in an `[A?]`, where one that goes becomes `none`. In an `[A]` it would vanish. So if
  // one could go, even if only later or in a question, the second look has to do the same
  kept(h) {
    return this.again && h.soft && this.dies(h.soft, this.learnt().any) ? this.maybe(h) : h;
  }
  // `soft` is the type of a row, or of a struct or an enum with one, that comes from a variable which a `commit` may have
  // emptied. In the first look such a value is an `A?`, and in the second one an `A` if it can't be gone. Somebody may
  // ask about it all the same, because that was needed up to 0.18
  maybe(h) {
    if (h.t.k === 'opt' || h.soft !== h.t) return h;
    return h.h === 'Unwrap' && h.e.weak ? h.e : { h: 'Wrap', e: h, t: this.ty.opt(h.t), pos: h.pos };
  }
  softIn(hs) {
    return hs.find(h => h?.soft)?.soft;
  }
  // `v` gets the value `h`, or an entry with it
  empty(v, h) {
    if (v?.soft && this.hollow(h)) this.empties.add(v.pos);
  }
  // Can `h`, or an entry of it, be `none` for another reason than a `commit`?
  hollow(h) {
    let t = h.t;
    while (t.k === 'list') t = t.of;
    if ((t.k !== 'opt' && t !== NONE) || h.h === 'Wrap') return false;
    if (h.h === 'Var' && this.empties.has(h.v.pos)) return true;
    const parts =
      h.h === 'List'
        ? h.items
        : h.h === 'ListCat'
          ? [h.a, h.b]
          : h.h === 'Fill'
            ? [h.e]
            : h.h === 'Comp'
              ? [h.body]
              : h.h === 'If' || h.h === 'Match'
                ? this.inner(h).map(b => b.val)
                : null;
    return parts ? parts.some(x => x && this.hollow(x)) : !h.soft;
  }
  // Somebody asks whether `h` is `none`. If it can't be, that is a mistake, but behind another one nobody knows whether a
  // `commit` came before
  asked(h) {
    if (h.t.k !== 'opt' && this.fx.failed && h.h === 'Var' && this.ty.fragile(h.t)) this.echo();
  }
  keep(e) {
    if (!(e instanceof RelvaError)) throw e;
    if (this.errors.some(x => x.message === e.message && (x.pos === e.pos || e.message.startsWith('there is no'))))
      e.silent = true;
    this.errors.push(e);
    for (const t of this.asks) this.stays.add(t);
  }
  // names the types that a function without written ones was used with
  using(e, fx = this.fx) {
    const d = fx.inst.decl;
    if (d.params?.some(p => !p.type))
      e.message += ` (while using \`${d.name}\` with ${fx.inst.params.map(p => '`' + tstr(p.t) + '`').join(', ')})`;
    return e;
  }
  // After a mistake, goes on with the next statement. What the broken one would have made is unknown from here on, and
  // nothing is said about where the program goes.
  recover(s, f) {
    const { fx, mod } = this,
      scopes = fx.scopes.length,
      loops = fx.loops.length,
      was = this.save(),
      around = this.asks;
    this.doing = s;
    this.asks = new Set();
    try {
      f();
    } catch (e) {
      if (e instanceof RelvaError && !e.silent && !e.whole) this.using(e, fx);
      this.keep(e);
      this.fx = fx;
      this.mod = mod;
      fx.scopes.length = scopes;
      fx.loops.length = loops;
      this.load(was);
      fx.warned = true;
      fx.dead = BROKEN;
      fx.failed = (fx.failed ?? 0) + 1;
      if (this.mayCommit([s]) && !this.leaves(s)) this.weaken(s.pos); // it would have been a `commit`
      // some of the calls in it were never looked at. Without a note of them, `happening` would think that nobody calls
      // these functions
      for (const n of this.called([s]).calls)
        if (this.fns.has(n)) this.made.push({ d: this.fns.get(n), to: null, ...this.here() });
      if (s.k === 'Let') this.declare(s.name, INT, s.pos, true).lost = true;
      if (s.k === 'Assign' && s.place.k === 'Name') this.fx.weak.delete(this.seek(s.place.n));
    } finally {
      for (const t of this.asks) around.add(t);
      this.asks = around;
    }
  }
  // Every file has its own names. A name means whatever it means in the file that is being checked.
  get types() {
    return this.mod.types;
  }
  get variants() {
    return this.mod.variants;
  }
  get fns() {
    return this.mod.fns;
  }
  get consts() {
    return this.mod.consts;
  }
  // your own function that a call means, if any
  fnOf(f) {
    return f.k === 'Field' && METHODS.has(f.n) ? undefined : this.fns.get(f.n);
  }
  within(m, f) {
    const old = this.mod;
    this.mod = m;
    try {
      return f();
    } finally {
      this.mod = old;
    }
  }
  addVariants(o) {
    for (const v of o.variants) {
      if (!this.variants.has(v.name)) this.variants.set(v.name, []);
      this.variants.get(v.name).push(v);
    }
  }
  bring(u) {
    const m = u.from,
      file = `\`${u.path}\``;
    if (m === this.mod) this.err('this file is using itself', u.pathPos);
    for (const x of u.names)
      this.guard(() => {
        const own = [...m.types.values(), ...m.fns.values(), ...m.consts.values()].filter(d => d.mod === m),
          d = own.find(y => y.name === x.name),
          open = y => y.pub || y.ast?.pub;
        if (!d) {
          const g = near(
            x.name,
            own.filter(open).map(y => y.name),
          );
          this.err(`${file} has no \`${x.name}\``, x.pos, g ? `did you mean \`${g}\`?` : undefined);
        }
        if (!open(d))
          this.err(`\`${x.name}\` is private to ${file}`, x.pos, `write \`pub\` in front of it there to share it`);
        const t = !d.ast ? (d.k === 'Fn' ? this.fns : this.consts) : this.types;
        if (t.get(x.as) === d) this.err(`\`${x.as}\` is already here`, x.asPos);
        if (this.types.has(x.as) || this.fns.has(x.as) || this.consts.has(x.as))
          this.err(
            `this file already has something called \`${x.as}\``,
            x.asPos,
            `use another name for it here: \`use ${x.name} as ${upper(x.name) ? 'Other' + x.name : 'other_' + x.name} from ...\``,
          );
        if (reserved(x.as)) this.err(`\`${x.as}\` is built in`, x.asPos, 'pick another name with `as`');
        t.set(x.as, d);
        if (d.k === 'enum') this.addVariants(d);
      });
  }

  run() {
    for (const m of this.files)
      for (const d of m.ast.items)
        if (d.k !== 'Use')
          this.guard(() => {
            this.mod = m;
            d.mod = m;
            if (d.k === 'Const') {
              if (this.consts.has(d.name)) this.twice(d, this.consts);
              this.consts.set(d.name, d);
              return;
            }
            if (d.k === 'Fn') {
              if (this.fns.has(d.name)) this.twice(d, this.fns, 'function ');
              if (reserved(d.name)) this.err(`\`${d.name}\` is built in`, d.pos, 'pick another name');
              this.fns.set(d.name, d);
              return;
            }
            if (this.types.has(d.name)) this.twice(d, this.types);
            const o = {
              k: d.k.toLowerCase(),
              name: d.name,
              mod: m,
              pos: d.pos,
              ast: d,
              lasting: !!d.lasting, // no row of this table is ever deleted
              fields: [],
              variants: [],
              keys: [],
            };
            this.types.set(d.name, o);
            this.all.push(o);
            ({ table: this.tables, struct: this.structs, enum: this.enums })[o.k].push(o);
            o.id = this.tables.length - 1;
            if (o.k === 'enum') {
              const listed = new Set();
              for (const v of d.variants) {
                if (listed.has(v.name)) this.err(`variant \`${v.name}\` is listed twice`, v.pos);
                listed.add(v.name);
                const vv = { name: v.name, en: o, tag: o.variants.length, ast: v, fields: [] };
                o.variants.push(vv);
              }
            }
            this.addVariants(o);
          });
    // two files may use the same name for different things: `id` tells them apart inside the compiler, `label` in
    // messages
    const ids = new Set(this.all.map(o => o.name)),
      used = new Set(),
      named = new Map();
    for (const o of this.all) named.set(o.name, (named.get(o.name) || 0) + 1);
    for (const o of this.all) {
      let id = o.name;
      for (let n = 2; used.has(id) || (id !== o.name && ids.has(id)); n++) id = `${o.name}_${n}`;
      used.add(id);
      o.sym = id;
      o.label = named.get(o.name) > 1 ? `${o.name} of ${o.mod.name}` : o.name;
    }
    // the one struct that comes with the language. A program that has its own `Doomed` keeps it
    const field = (name, t) => ({ name, type: { k: 'TName', n: t }, pos: 0 }),
      mine = this.all.some(o => o.name === 'Doomed');
    let sym = 'Doomed';
    while (used.has(sym)) sym += '_';
    this.fields(
      (this.doom = {
        k: 'struct',
        name: 'Doomed',
        sym,
        label: mine ? 'the built-in Doomed' : 'Doomed',
        mod: this.files[0],
        pos: 0,
        ast: { fields: [field('name', 'text'), field('rows', 'int'), field('emptied', 'int')] },
        fields: [],
        variants: [],
        keys: [],
      }),
    );
    this.doom.fields.slice(1).forEach(f => {
      f.def = { h: 'Const', v: 0n, t: INT };
    });
    if (this.errors.length) return this;
    for (const m of this.files)
      for (const u of m.ast.items)
        if (u.k === 'Use')
          this.guard(() => {
            this.mod = m;
            this.bring(u);
          });
    if (this.errors.length) return this;
    for (const o of this.all) this.guard(() => this.within(o.mod, () => this.fields(o)));
    for (const o of this.tables)
      for (const f of o.fields) if (f.back) this.guard(() => this.within(o.mod, () => this.back(o, f)));
    if (this.errors.length) return this;
    for (const o of [...this.structs, ...this.enums])
      this.guard(() => {
        try {
          this.ty.leaves(o.k === 'struct' ? this.ty.struct(o) : this.ty.enum(o));
        } catch (e) {
          if (!e.recursive) throw e;
          if (e.recursive.d !== o) return; // only something inside it does, and that has a message of its own
          this.err(
            `\`${o.name}\` contains itself, so it would be infinitely large`,
            o.pos,
            'make it a `table`: rows can link to each other freely',
          );
        }
      });
    if (this.errors.length) return this;
    for (const o of this.tables)
      if (o.keys.length && o.keys.every(k => !this.ty.leaves(k.t).length))
        this.guard(() =>
          this.err(
            `\`${o.keys[0].name}\` holds nothing, so it can't tell two rows apart`,
            o.keys[0].pos,
            `give \`${tstr(o.keys[0].t)}\` a field, or use something else as the key, such as a number`,
          ),
        );
    if (this.errors.length) return this;
    this.mod = this.files[0];
    this.findCommits();
    for (const o of [...this.tables, ...this.structs]) for (const f of o.fields) this.default(o, f);
    for (const m of this.files)
      for (const d of m.fns.values())
        if (d.mod === m && d.params.every(p => p.type))
          this.guard(() =>
            this.within(m, () =>
              this.instance(
                d,
                d.params.map(p => this.type(p.type)),
                d.pos,
              ),
            ),
          );
    for (const m of this.files.slice(1))
      if (m.ast.top.length)
        this.guard(() =>
          this.err(
            'only the file you run can have statements outside functions',
            m.ast.top[0].pos,
            'put this in a function and call it from the main file',
          ),
        );
    // the program is either top-level statements or `fn main()`
    const top = this.ast.top,
      own = n => {
        const d = this.fns.get(n);
        return d?.mod === this.mod ? d : undefined;
      },
      mainFn = own('main');
    if (top.length && mainFn)
      this.guard(() => this.err('use either top-level statements or `fn main()`, not both', top[0].pos));
    else if (mainFn) {
      if (mainFn.params.length) this.guard(() => this.err('`main` takes no parameters', mainFn.pos));
      else this.main = [...this.insts.values()].find(i => i.decl === mainFn);
    } else
      this.guard(() => {
        this.main = this.instance(
          { k: 'Fn', name: 'main', params: [], ret: null, body: top, pos: 0, top: true, mod: this.mod },
          [],
          0,
        );
      });
    this.frame = [...this.insts.values()].find(i => i.decl === own('frame'));
    if (this.frame && (this.frame.params.length !== 1 || this.frame.params[0].t !== FLOAT))
      this.guard(() => this.err('`frame` should look like `fn frame(t: float)`', this.frame.decl.pos));
    this.exports = [];
    this.leftOut = [];
    this.settleDeletions();
    if (!this.errors.length) {
      this.effects();
      this.contracts();
      this.constants();
      this.returns();
    }
    if (this.forJs && !this.errors.length) this.guard(() => this.doors());
    return this;
  }

  // A function that calls itself on every way through it never returns. In WebAssembly it runs out of stack, but a C
  // compiler may turn it into a loop, and then the program would hang without a word
  returns() {
    for (const { fns, calls } of endless([...this.insts.values()], LINKS)) {
      const names = [...new Set(fns.map(f => `\`${f.name}\``))],
        n = names.length,
        [f] = names,
        last = n > 5 ? `${n - 3} more` : names.pop();
      this.guard(() =>
        this.err(
          n > 1
            ? `${names.slice(0, n > 5 ? 3 : n).join(', ')} and ${last} always call each other, so ${n > 2 ? 'none of them' : 'neither'} can ever return`
            : `every way through ${f} calls ${f} again, so it can never return`,
          calls[0].pos,
          'it needs a way to end without that call, such as an `if` with a `return`. What should go on for ever is a `while true { ... }`',
        ),
      );
    }
  }

  // A constant is worked out wherever it is used, so it has to come out the same every time. One that is made of another
  // that doesn't is left out: that one has a message of its own
  constants() {
    const bad = new Set();
    for (let more = true; more;) {
      more = false;
      for (const [c, { h, uses }] of this.fixed) {
        if (bad.has(c) || !h) continue;
        const why = uses.some(u => bad.has(u)) ? '' : this.unsteady(h);
        if (why === null) continue;
        bad.add(c);
        more = true;
        if (why) c.why = why;
      }
    }
    for (const c of bad)
      if (c.why && !this.fixed.get(c).uses.some(u => bad.has(u)))
        this.guard(() =>
          this.within(c.mod, () => this.err(`constant \`${c.name}\` ${c.why[0]}`, c.pos, c.why[1](c.name))),
        );
  }
  // why a value may come out differently the next time, or do something on the way, and what to write instead
  unsteady(h) {
    const again = n =>
        `write \`fn ${n}() = ...\`, and \`${n}()\` works it out anew each time. For a value that stays, write \`let\` where you need it`,
      once = n => `write \`let ${n} = ...\` where the program starts, and hand it to the functions that need it`,
      acts = n => `write \`fn ${n}() = ...\`, and it happens whenever you call \`${n}()\``,
      table = t => [`depends on the table \`${t.name}\`, so it could change`, again],
      calls = [],
      met = new Set();
    let found = null;
    const go = (x, by) => {
      if (found || !x || typeof x !== 'object') return;
      if (Array.isArray(x)) return x.forEach(y => go(y, by));
      if (!(x.h || x.s || x.p || x.gen || x.blk || x.cond || x.arg || x.arm || (x.e && x.fmt !== undefined))) return;
      const say = ([what, hint]) => (found = [by ? `calls \`${by.name}\`, which ${what}` : what, hint]);
      if (x.h === 'New') return say([`adds to the table \`${x.table.name}\``, again]);
      if (x.h === 'Find' || x.s === 'Clear' || (x.gen && x.kind === 'table')) return say(table(x.table));
      if (x.h === 'Rows' || x.h === 'TableRef') return say(table(x.table));
      if (x.h === 'Col') return say(table(x.f.owner));
      if (x.h === 'Back' || x.h === 'BackLen' || (x.gen && x.kind === 'back')) return say(table(x.f.owner));
      if (['Doomed', 'Doomeds', 'Cascade'].includes(x.h) || x.s === 'Commit' || x.s === 'Delete')
        return say(['depends on the tables, so it could change', again]);
      if (x.h === 'Print') return say(['prints', acts]);
      if (x.h === 'B') {
        const f = x.f === 'seed_now' ? 'seed' : x.f;
        if (['rand', 'rand_int', 'seed'].includes(f)) return say([`uses \`${f}()\`, so it could change`, again]);
        if (f === 'clock') return say(['uses `clock()`, so it could change', again]);
        if (f === 'input') return say(['uses `input()`, so it could change', once]);
        if (f === 'read_file') return say(['reads a file, and that could change', once]);
        if (/^(write|append)_file$/.test(f)) return say(['writes a file', acts]);
        if (/^draw_/.test(f)) return say(['draws', acts]);
      }
      if (x.h === 'Call' && !met.has(x.fn)) {
        met.add(x.fn);
        calls.push([x.fn, by ?? x.fn]); // the message names the function that stands in the constant itself
      }
      for (const k in x) if (!LINKS.has(k)) go(x[k], by);
      if (x.p === 'const') go(x.v, by);
    };
    go(h, null);
    for (let i = 0; i < calls.length && !found; i++) go(calls[i][0].body, calls[i][1]);
    return found;
  }

  // what JavaScript or C may call: the main file's functions marked `pub`, except those that need something the caller
  // doesn't have. `forJs` is 'C' when C asks
  doors() {
    const inC = this.forJs === 'C',
      who = inC ? 'C' : 'JavaScript',
      all = this.ast.items.filter(d => d.k === 'Fn' && d.pub);
    if (!all.length)
      this.err(
        `nothing in this file is marked \`pub\`, so ${who} would have nothing to call`,
        undefined,
        `write \`pub fn\` instead of \`fn\` for every function that ${who} may call`,
      );
    for (const d of all) {
      const inst = [...this.insts.values()].find(i => i.decl === d),
        mut = d.params.find(p => p.mut),
        why = d.params.some(p => !p.type)
          ? 'its parameters have no types'
          : mut
            ? `it changes \`${mut.name}\` for its caller, and ${inC ? 'that ends at the border. Let it return the new value' : 'JavaScript has no variable that Relva could change'}`
            : inst?.eff.draws
              ? `it draws, and ${who} has no screen that belongs to Relva. Let it return what should be drawn`
              : d.name === 'then' && !inC
                ? 'JavaScript would take the whole program for a promise. Give it another name'
                : null;
      if (why) this.leftOut.push([d.name, why]);
      else if (inst) this.exports.push(inst);
    }
  }

  // ---- declarations
  named(n) {
    return this.types.get(n) ?? (n === 'Doomed' ? this.doom : undefined);
  }
  type(a) {
    if (a.k === 'TList') return this.ty.list(this.type(a.of));
    if (a.k === 'TOpt') return this.ty.opt(this.type(a.of));
    if (BASE[a.n]) return BASE[a.n];
    const d = this.named(a.n);
    if (!d) {
      const own = near(a.n, this.types.keys(), 1),
        g = near(a.n, [...Object.keys(BASE), ...this.types.keys()]) || this.unused(this.types.keys());
      this.err(
        `there is no type called \`${a.n}\``,
        a.pos,
        like(own) || TYPE_HINTS.get(a.n) || like(g),
        this.placeOf(this.types.get(own || (!TYPE_HINTS.has(a.n) && g))),
      );
    }
    return d.k === 'table' ? this.ty.link(d) : d.k === 'struct' ? this.ty.struct(d) : this.ty.enum(d);
  }
  fields(o) {
    const add = (list, f, owner) => {
      if (list.some(x => x.name === f.name)) this.err(`field \`${f.name}\` is listed twice`, f.pos);
      const g = { name: f.name, owner, ast: f, pos: f.pos, id: this.fieldId++, i: list.length };
      list.push(g);
      if (f.back) {
        g.back = f.back;
        return;
      }
      g.t = this.type(f.type);
      g.key = !!f.key;
      if (g.key) {
        o.keys.push(g);
        if (!this.keyable(g.t))
          this.err(
            `\`${tstr(g.t)}\` can't be a key`,
            f.pos,
            'keys are whole numbers, text, bools, links, or structs and enums made of those',
          );
      }
    };
    if (o.k === 'enum') for (const v of o.variants) for (const f of v.ast.fields) add(v.fields, f, o);
    else for (const f of o.ast.fields) add(o.fields, f, o);
  }
  // This runs before anybody has looked whether a type contains itself. `seen` stops at one that does, and it gets its
  // message later
  keyable(t, seen = new Set()) {
    if (isInt(t) || t === TEXT || t === BOOL || t.k === 'link' || seen.has(t)) return true;
    if (t.k === 'opt') return this.keyable(t.of, seen);
    if (t.k !== 'struct' && t.k !== 'enum') return false;
    seen.add(t);
    const parts = t.k === 'struct' ? t.d.ast.fields : t.d.ast.variants.flatMap(v => v.fields);
    return this.within(t.d.mod, () => parts.every(f => this.keyable(this.type(f.type), seen)));
  }
  back(o, f) {
    const t = this.types.get(f.back.table),
      pos = f.back.pos;
    if (!t || t.k !== 'table') this.noTable(f.back.table, pos);
    const l = t.fields.find(x => x.name === f.back.field);
    if (!l || l.back)
      this.err(
        `table \`${t.name}\` has no field \`${f.back.field}\``,
        pos,
        like(
          near(
            f.back.field,
            t.ast.fields.filter(x => !x.back).map(x => x.name),
          ),
        ),
        [t.name, t.pos],
      );
    if (!l.t) return; // its own type was refused already
    const lt = l.t.k === 'opt' ? l.t.of : l.t;
    if (lt.k !== 'link' || lt.table !== o)
      this.err(
        `\`${t.name}.${l.name}\` does not point at \`${o.name}\``,
        pos,
        `\`back\` lists the rows whose link points here, so \`${t.name}.${l.name}\` must have type \`${o.name}\` or \`${o.name}?\``,
        [l.name, l.pos],
      );
    if (l.chain) this.err(`\`${t.name}.${l.name}\` already has a \`back\` field: \`${o.name}.${l.chain.name}\``, pos);
    f.link = l;
    l.chain = f;
    f.t = {
      k: 'back',
      key: `back ${t.name}.${l.name}`,
      name: `the rows of ${t.name} linked by \`${l.name}\``,
      f,
      table: t,
    };
  }
  // Which functions can reach a `commit`?  Decided before types are known. One inside an `attempt` doesn't count: it is
  // only tried, and taken back.
  findCommits() {
    const direct = new Map(),
      calls = new Map();
    const scan = (x, c) => {
      if (Array.isArray(x)) return x.forEach(y => scan(y, c));
      if (!x || typeof x !== 'object') return;
      if (x.k === 'Attempt') return scan(x.els, c);
      if (x.k === 'Commit') c.commit = true;
      if (x.k === 'Call' && !(x.f.k === 'Field' && METHODS.has(x.f.n))) c.calls.add(x.f.n);
      for (const k in x) if (k !== 'pos') scan(x[k], c);
    };
    for (const m of this.files)
      for (const d of m.fns.values())
        if (d.mod === m) {
          const c = { commit: false, calls: new Set() };
          scan(d.expr || d.body, c);
          direct.set(d, c.commit);
          calls.set(d, [...c.calls].map(n => m.fns.get(n)).filter(Boolean));
        }
    for (let ch = true; ch;) {
      ch = false;
      for (const [n, cs] of calls)
        if (!direct.get(n))
          for (const m of cs)
            if (direct.get(m)) {
              direct.set(n, true);
              ch = true;
            }
    }
    this.commits = direct;
    this.called = ast => {
      const c = { commit: false, calls: new Set() };
      scan(ast, c);
      return c;
    };
    this.mayCommit = ast => {
      const c = this.called(ast);
      return c.commit || [...c.calls].some(n => direct.get(this.fns.get(n)));
    };
  }

  // ---- functions
  // What a field gets if nobody says it. Another default may need it first, so it's worked out when it's asked for. It
  // runs wherever a value is made without the field, so that is also where it deletes and calls
  default(o, f) {
    if (!f.ast?.def || f.def || f.broken) return;
    if (f.busy)
      this.err(`the default value of \`${f.name}\` needs itself`, f.ast.def.pos, 'write a value there that ends');
    f.busy = true;
    const [struck, strikes, made] = [new Set(this.struck), this.strikes.length, this.made.length];
    this.guard(() => {
      this.enter({ name: 'default', params: [], decl: o });
      f.def = this.fit(this.ex(f.ast.def, f.t), f.t, f.ast.def.pos);
      this.leave();
    });
    f.broken = !f.def;
    Object.assign(f, { strikes: this.strikes.splice(strikes), made: this.made.splice(made) });
    this.struck = struck;
  }
  enter(inst, mod = inst.decl.mod) {
    const old = this.fx;
    this.fx = {
      mod: this.mod,
      inst,
      scopes: [new Map()],
      gone: new Map(),
      // variables whose rows a `commit` may have taken, each with the `attempt`s in which that was. `false`: a function has
      // handed them back since
      weak: new Map(),
      dead: false,
      loops: [],
      old,
    };
    this.mod = mod;
    return this.fx;
  }
  leave() {
    this.mod = this.fx.mod;
    this.fx = this.fx.old;
  }
  instance(d, ts, pos, softs = []) {
    const key = d.name + '@' + d.pos + '(' + ts.map(t => t.key).join(',') + ')';
    let inst = this.insts.get(key);
    if (inst) {
      if (!inst.ret)
        this.err(
          `\`${d.name}\` calls itself, so it needs a written return type`,
          pos,
          `add \`-> type\` to \`fn ${d.name}\``,
        );
      return inst;
    }
    this.mustEnd(d, ts, pos);
    inst = {
      name: d.name,
      key,
      decl: d,
      id: this.insts.size,
      params: [],
      ret: d.ret ? this.within(d.mod, () => this.type(d.ret)) : null,
      commits: !!(this.commits.get(d) || (d.top && this.mayCommit(d.body))),
    };
    if (!d.ret && d.body && !this.givesValue(d.body)) inst.ret = UNIT; // no `return` with a value anywhere, so it can call itself without saying what it returns
    this.insts.set(key, inst);
    this.enter(inst);
    try {
      d.params.forEach((p, i) => {
        const v = this.declare(p.name, ts[i], p.pos, p.mut);
        v.param = i;
        v.mutParam = p.mut;
        if (!p.type) v.soft = softs[i];
        inst.params.push(v);
      });
      const say = !d.ret;
      if (d.expr) {
        this.fx.okCall = d.expr;
        const see = [d.name, d.pos],
          v = this.because(inst.ret, see, () => this.ex(d.expr, inst.ret || undefined)),
          h = inst.ret ? this.fit(v, inst.ret, d.expr.pos, see) : v;
        if (h.t === NONE)
          this.err('I cannot tell what kind of optional this is', d.expr.pos, 'write the return type with `->`');
        if (!inst.ret) {
          this.returnable(h, d.expr.pos);
          inst.ret = h.t === NEVER ? UNIT : h.t;
          inst.soft = h.soft;
        }
        inst.body = { blk: 1, ss: [], val: h, t: h.t, dead: false };
        this.mutsStrong(d.expr.pos);
      } else {
        if (say) inst.infer = true;
        const want = inst.ret && inst.ret !== UNIT ? inst.ret : null;
        const b = this.because(want, [d.name, d.pos], () => this.block(d.body, want, !!want));
        if (!inst.ret) {
          inst.ret = UNIT;
          inst.bad = this.fx.failed;
        }
        if (want && !b.dead && (!b.val || b.t === UNIT))
          this.err(
            `\`${d.name}\` promises \`${tstr(want)}\` but can reach the end without returning one`,
            d.pos,
            'every way through it needs a `return`, or a `fail(...)`',
          );
        if (!b.dead) this.mutsStrong(d.pos);
        inst.body = b;
      }
    } catch (e) {
      this.leave();
      if (!inst.ret) {
        inst.ret = UNIT;
        inst.bad = true;
      }
      throw e;
    }
    this.leave();
    return inst;
  }
  // An untyped function is checked anew for each type that it is called with. If it calls itself with a deeper one each
  // time, as in `f([x])`, there is no end to them. Without that there is: values that only change places, as in
  // `f(b, a)`, have so many orders and no more
  mustEnd(d, ts, pos) {
    if (this.endless.has(d)) this.echo();
    let first = null;
    for (let fx = this.fx; fx; fx = fx.old) if (fx.inst.decl === d) first = fx.inst;
    if (!first) return;
    const depth = t => (t.k === 'list' || t.k === 'opt' ? 1 + depth(t.of) : 0),
      most = Math.max(...ts.map(depth));
    if (most < 12 + Math.max(...first.params.map(p => depth(p.t)))) return;
    this.endless.add(d);
    const p = d.params[ts.findIndex(t => depth(t) === most)].name,
      e = new RelvaError(
        `\`${d.name}\` calls itself with another type each time, so there is no end to it`,
        pos,
        `write which type \`${p}\` has, for example \`${p}: int\``,
      );
    throw Object.assign(e, { whole: true });
  }
  givesValue(x) {
    return Array.isArray(x)
      ? x.some(y => this.givesValue(y))
      : !!x &&
          typeof x === 'object' &&
          ((x.k === 'Return' && !!x.e) || Object.keys(x).some(k => k !== 'pos' && this.givesValue(x[k])));
  }
  mutsStrong(pos) {
    for (const v of this.fx.inst.params)
      if (v.mutParam && this.fx.weak.has(v))
        this.doubt(
          v,
          new RelvaError(
            `\`${v.name}\` may have been deleted by a commit, but it is handed back to the caller here`,
            pos,
            `give \`${v.name}\` a fresh row before returning, or make the parameter optional`,
          ),
        );
  }
  // A variable was used as if a `commit` had left its row alone. That is right if nothing in the whole program deletes
  // such rows, which is known only at the end. Until then the mistake is a doubt. The program insists on the row all the
  // same, so it would stop rather than go on with one that is gone
  insist(x, pos, n = '') {
    this.doubt(x.v, this.gone(x.v.name, pos, n));
    return { h: 'Unwrap', e: x, t: x.t.of, pos };
  }
  gone(name, pos, n = '') {
    return new RelvaError(
      `\`${name}\` may have been deleted by a \`commit\``,
      pos,
      `check it first: \`if let ${name} = ${name} { ... }\`, or insist with \`${name}!${n}\``,
    );
  }
  doubt(v, e) {
    const at = this.fx.weak.get(v);
    if (at === false) return;
    // an entry of a list has no `commit` behind it: the one that could take it out is just being called
    this.doubts.push({ v, e: this.using(e), s: this.doing, fx: this.fx, at: at ?? this.here().on });
  }
  // In which function we are, and in which `attempt`s
  here() {
    return { fx: this.fx, on: new Set(this.fx.loops.filter(l => l.attempt)) };
  }
  // Every `delete` and `clear` is known now, and so is what goes along with their rows. What is only deleted in an
  // `attempt` that always ends in `reject` is there again afterwards. So it can only be missing meanwhile
  settleDeletions() {
    const asks = on => [...on].some(l => l.asks),
      real = this.happening(asks),
      gone = new Set([...this.struck].filter(t => !this.strikes.some(s => s.table === t)));
    for (const s of this.strikes) {
      const tried = asks(s.on) || !real.has(s.fx.inst);
      if (!tried && !s.table.lasting) gone.add(s.table);
      for (const [t, way] of this.waysFrom(s.table, !tried))
        if (tried) this.tried.set(t, [...(this.tried.get(t) ?? []), s]);
        else if (t.lasting) this.keep(this.using(this.mustLast(t, way, s), s.fx));
    }
    this.struck = this.goAlong(gone, true);
    for (const t of this.struck) this.tried.delete(t);
    const during = (this.during = new Map([...this.tried].map(([t, at]) => [t, this.questions(at)])));
    const told = new Map(); // once for each variable in a statement will do
    for (const { v, e, s, fx, at } of this.doubts) {
      if (s && told.get(s)?.has(v)) continue;
      const t = [...during.keys()].find(t => {
        const { fns, ls } = during.get(t);
        return (fns.has(fx.inst) || [...at].some(l => ls.has(l))) && this.dies(v.t, new Set([t]));
      });
      if (!t && !this.dies(v.t, this.struck)) continue;
      if (t) e.see = [...(e.see ?? []), [`the question that deletes rows of \`${t.name}\``, this.tried.get(t)[0].pos]];
      this.keep(e);
      told.set(s, (told.get(s) ?? new Set()).add(v));
    }
  }
  // The functions whose deletions last. A function that is only called in an `attempt` that always ends in `reject`
  // isn't one of them
  happening(asks) {
    const called = new Set(this.made.map(c => c.to ?? c.d));
    return this.callsFrom(
      this.starts(i => called.has(i) || called.has(i.decl)),
      c => !asks(c.on),
    );
  }
  // where something begins: the main program, `frame`, what the main file offers with `pub`, and what nobody calls yet
  starts(called) {
    const door = i => i.decl.pub && i.decl.mod === this.files[0];
    return [...this.insts.values()].filter(i => i === this.main || i === this.frame || door(i) || !called(i));
  }
  // these functions, and all that they call on the way
  callsFrom(fns, ok = () => true) {
    if (!this.callsOf) {
      this.callsOf = new Map();
      for (const c of this.made)
        if (c.to && this.callsOf.has(c.fx.inst)) this.callsOf.get(c.fx.inst).push(c);
        else if (c.to) this.callsOf.set(c.fx.inst, [c]);
    }
    const all = new Set(fns);
    for (const i of all) for (const c of this.callsOf.get(i) ?? []) if (ok(c)) all.add(c.to);
    return all;
  }
  // The questions in which these deletions can happen, and the functions that can run meanwhile
  questions(strikes) {
    const ls = new Set(),
      fns = new Set(),
      from = new Set(strikes.filter(s => ![...s.on].some(l => l.asks)).map(s => s.fx.inst));
    for (const s of strikes) for (const l of s.on) if (l.asks) ls.add(l);
    // who can get to one of them, and in which question does that begin?
    for (const i of from)
      for (const c of this.made)
        if (c.to === i) {
          const asks = [...c.on].filter(l => l.asks);
          if (asks.length) asks.forEach(l => ls.add(l));
          else from.add(c.fx.inst);
        }
    for (const c of this.made) if (c.to && [...c.on].some(l => ls.has(l))) fns.add(c.to);
    return { ls, fns: this.callsFrom(fns) };
  }
  // The tables that lose rows when `table` does, each with the shortest way there: which field needs which table.
  // `spare`: not past a `lasting` one, because once its rows stay, so do all that need them
  waysFrom(table, spare) {
    const ways = new Map([[table, []]]);
    for (const [from, way] of ways)
      for (const t of spare && from.lasting ? [] : this.tables) {
        const f = !ways.has(t) && t.fields.find(f => !f.back && this.dies(f.t, new Set([from])));
        if (f) ways.set(t, [...way, { t, f, from }]);
      }
    return ways;
  }
  mustLast(t, way, { pos, on }) {
    const { f } = way.at(-1) ?? {},
      ask = on.size ? '. Or let every way through the `attempt` end in `reject`, and it only asks' : '',
      needs = way.map(w => `\`${w.t.name}.${w.f.name}\` needs its \`${w.from.name}\``).join(', and '),
      e = f
        ? new RelvaError(
            `deleting rows of \`${way[0].from.name}\` would take rows of \`${t.name}\` along, but \`${t.name}\` is \`lasting\``,
            pos,
            `${needs}. With \`${f.name}: ${tstr(f.t)}?\` the row stays, and \`${f.name}\` becomes \`none\`. If it still has to say which one, keep its name as text${ask}`,
          )
        : new RelvaError(
            `rows of \`${t.name}\` can't be deleted, because it is \`lasting\``,
            pos,
            `leave the row and mark it in a field, or take out \`lasting\`${ask}`,
          );
    return Object.assign(e, { see: [this.placeOf(t)] });
  }

  // ---- scopes and flow
  declare(name, t, pos, mut = false) {
    const v = { v: 1, id: this.varId++, name, t, mut, pos, fn: this.fx.inst };
    if (name !== '_') this.fx.scopes[this.fx.scopes.length - 1].set(name, v);
    else {
      v.name = 'unused';
      this.fx.scopes[this.fx.scopes.length - 1].set('_' + v.id, v);
    }
    return v;
  }
  seek(n) {
    const s = this.fx.scopes;
    for (let i = s.length - 1; i >= 0; i--) {
      const v = s[i].get(n);
      if (v) return v;
    }
    return null;
  }
  find(n) {
    const v = this.seek(n);
    return v?.lost ? this.echo() : v;
  }
  scoped(f) {
    this.fx.scopes.push(new Map());
    const r = f();
    for (const [n, v] of this.fx.scopes.pop()) this.fx.gone.set(n, v);
    return r;
  }
  save() {
    return { weak: new Map(this.fx.weak), dead: this.fx.dead };
  }
  load(s) {
    this.fx.weak = new Map(s.weak);
    this.fx.dead = s.dead;
  }
  // Some places are looked at only to learn their type, before what runs first. After that they are looked at again, and
  // only then it counts whether a row in them may be gone. So here every row is there, except if that makes no sense, as
  // for `d!`
  ahead(f) {
    const at = this.mark(),
      { fx, mod } = this,
      scopes = fx.scopes.length,
      loops = fx.loops.length;
    try {
      fx.weak = new Map();
      return f();
    } catch (e) {
      if (!(e instanceof RelvaError) || !at.weak.size) throw e;
      this.fx = fx;
      this.mod = mod;
      fx.scopes.length = scopes;
      fx.loops.length = loops;
      this.rewind(at);
      return f();
    } finally {
      this.rewind(at);
    }
  }
  mark() {
    return { ...this.save(), doubts: this.doubts.length };
  }
  rewind(m) {
    this.load(m);
    this.doubts.length = m.doubts;
  }
  // Two ways come together. One that has left doesn't count. One with a mistake only counts if no other gets here
  join(a, b) {
    const way = s => (s.dead === BROKEN ? 1 : s.dead ? 0 : 2);
    if (way(a) !== way(b)) return this.load(way(a) > way(b) ? a : b);
    this.fx.weak = new Map(a.weak);
    for (const [v, at] of b.weak) {
      const other = a.weak.get(v);
      this.fx.weak.set(v, at && other ? new Set([...at, ...other]) : at || other || false);
    }
    this.fx.dead = a.dead;
  }
  // `f` looks at a part of an expression that may not run at all, such as the right side of `and`, or what a list is made
  // of. So what is in doubt before it stays in doubt after it, and a `return` in it doesn't end the function
  perhaps(f) {
    const s = this.save(),
      r = f();
    this.join(s, this.save());
    return r;
  }
  liveVars() {
    const r = [];
    for (const s of this.fx.scopes) for (const v of s.values()) r.push(v);
    return r;
  }
  onCommit(pos, what) {
    // in a trial, nothing outside of it is touched for good. So only what goes on inside the trial counts
    const tried = this.fx.loops.findLastIndex(l => l.attempt);
    if (tried >= 0) this.fx.loops[tried].commit ??= { pos, what };
    for (const l of this.fx.loops.slice(tried + 1)) {
      if (l.walks)
        this.err(
          `${what} can't run while looping over ${l.walks}`,
          pos,
          'commit moves rows around: `delete` inside the loop, then `commit` after it',
        );
      if (l.expr)
        this.err(
          `${what} can't run in the middle of an expression`,
          pos,
          'values computed earlier on this line might no longer exist: give it its own statement',
        );
    }
    const roots = this.liveVars().filter(v => this.ty.hasLink(v.t)),
      at = this.here().on.add(TAKEN);
    for (const v of roots)
      if (this.ty.fragile(v.t)) {
        this.fx.weak.set(v, at);
        v.everWeak = true;
        v.weakPos = pos;
      }
    return roots;
  }
  // is there a `return`, `break`, `continue` or `reject` in it?
  leaves(x) {
    if (!x || typeof x !== 'object') return false;
    if (['Return', 'Break', 'Continue', 'Reject'].includes(x.k)) return true;
    return Object.entries(x).some(([k, y]) => k !== 'pos' && this.leaves(y));
  }
  // From here on, a `commit` may have taken the rows in all variables
  weaken(pos) {
    const at = this.here().on;
    for (const v of this.liveVars())
      if (this.ty.fragile(v.t)) {
        this.fx.weak.set(v, at);
        v.everWeak = true;
        v.weakPos ??= pos;
      }
  }
  loop(info, at, asts, f, after) {
    // anything the loop might delete has to be treated as deleted from the first iteration on
    const commits = this.mayCommit(asts),
      was = this.save().weak;
    if (commits) {
      if (info.walks) {
        let p = null;
        const look = x => {
          if (p !== null || !x || typeof x !== 'object') return;
          if (x.k === 'Attempt') return look(x.els);
          if (x.k === 'Commit' || (x.k === 'Call' && this.commits.get(this.fnOf(x.f)))) {
            p = x;
            return;
          }
          for (const k in x) if (k !== 'pos') look(x[k]);
        };
        look(asts);
        this.fx.loops.push(info);
        this.onCommit(p.pos, p.k === 'Commit' ? '`commit`' : `\`${p.f.n}\` commits, so it`);
      }
      this.weaken(asts[0]?.pos);
      this.begins(at, was);
    }
    const s = this.save();
    Object.assign(info, { breaks: [], nexts: [] });
    this.fx.loops.push(info);
    const r = f();
    this.fx.loops.pop();
    if (commits) this.ends(info, at, s);
    else this.load(s);
    after?.(r);
    return r;
  }
  // When a round of a loop that commits begins, every row is in doubt. But if the look relies on rounds that bring their
  // rows back, each is as sure as before the loop, or as one that a function has just handed back
  begins(at, was) {
    const lost = this.again?.lost;
    for (const v of this.fx.weak.keys())
      if (lost && !lost.get(at)?.has(v.pos)) this.fx.weak.set(v, was.get(v) ?? false);
  }
  // After such a loop: did each round bring back what was there when it began (`s`)? The loop is left where a round
  // begins, in a `while` after its condition, and at each `break`
  ends(info, at, s) {
    const lost = this.again?.lost,
      rounds = [...info.nexts, this.save()].filter(e => !e.dead),
      ways = [info.out ?? s, ...info.breaks];
    this.load(s);
    for (const [v, on] of s.weak) {
      const more = es => es.flatMap(e => [...(e.weak.get(v) || [])]).filter(x => !on || !on.has(x)),
        gone = more(rounds);
      if (gone.length) {
        if (!this.lost.has(at)) this.lost.set(at, new Set());
        this.lost.get(at).add(v.pos);
      } else if (!lost) this.rounds = true;
      const all = [...gone, ...more(ways)];
      if (all.length) this.fx.weak.set(v, new Set([...(on || []), ...all]));
    }
  }

  // ---- blocks and statements
  block(ss, want, needVal) {
    return this.scoped(() => {
      const out = [],
        last = ss.at(-1),
        before = this.fx.failed ?? 0;
      let val = null,
        t = UNIT,
        bad = !!last; // a mistake in the last line, so nobody knows the value
      ss.forEach((s, i) =>
        this.recover(s, () => {
          if (this.fx.dead && !this.fx.warned) {
            const last = ss[i - 1],
              how = { Return: 'return', Break: 'break', Continue: 'continue', Reject: 'reject' }[last?.k];
            this.fx.warned = true;
            this.err(
              'this line can never run',
              s.pos,
              how && `the \`${how}\` in front of it ends the block`,
              how && [how, last.pos],
            );
          }
          const full = e =>
            !!e.els && (e.els.length !== 1 || e.els[0].k !== 'ExprS' || e.els[0].e.k !== 'If' || full(e.els[0].e));
          const e =
            i < ss.length - 1 || !needVal
              ? null
              : s.k === 'ExprS' && (s.e.k !== 'If' || full(s.e))
                ? s.e
                : s.k === 'Attempt' && s.says && !s.els
                  ? s
                  : null;
          if (e) {
            this.fx.okCall = e;
            if (!want) this.fx.open = e;
            val = this.ex(e, want || undefined);
            if (want) val = this.fit(val, want, e.pos);
            t = val.t;
            if (t === NEVER) this.fx.dead = true;
          } else out.push(this.stmt(s));
          if (s === last) bad = false;
        }),
      );
      const dead = this.fx.dead;
      if (dead) t = NEVER;
      return { blk: 1, ss: out, val, t, dead, bad, hurt: this.fx.failed > before };
    });
  }
  stmt(s) {
    const fx = this.fx,
      r = this['s' + s.k](s);
    if (r) r.pos = s.pos;
    return r;
  }
  sBlock(s) {
    return { s: 'Block', b: this.block(s.body, null, false) };
  }
  sLet(s) {
    const want = s.type ? this.type(s.type) : undefined;
    this.fx.okCall = s.init;
    const st = !want && !s.els && this.again?.empties.has(s.pos) ? this.save() : null;
    let e = this.ex(s.init, s.els && want ? this.ty.opt(want) : want);
    if (st && e.soft) {
      // it becomes `none` later, so its type has to allow that from the beginning
      const t = this.loosely(e.t, e.soft);
      this.load(st);
      e = this.fit(this.ex(s.init, t), t, s.init.pos);
    }
    if (s.els) {
      e = this.maybe(e);
      if (e.t.k !== 'opt')
        this.err(
          `\`let ... else\` needs something that can be \`none\`, but this is \`${tstr(e.t)}\``,
          s.init.pos,
          s.init.k === 'Attempt'
            ? 'an `attempt` that gives an answer always ends in `reject`, so it needs no `else`'
            : undefined,
        );
      const st = this.save(),
        b = this.block(s.els, null, false);
      if (!b.dead) this.err('the `else` part has to leave: use `return`, `break`, `continue` or `fail(...)`', s.pos);
      this.load(st);
      if (want && e.t.of !== want) this.err(`expected \`${tstr(want)}\`, found \`${tstr(e.t.of)}\``, s.init.pos);
      return { s: 'LetElse', v: this.declare(s.name, e.t.of, s.pos, s.mut), e, els: b };
    }
    if (want) e = this.fit(e, want, s.init.pos);
    if (e.t === NONE)
      this.err(
        'I cannot tell what kind of optional this is',
        s.init.pos,
        `write the type: \`${s.mut ? 'var' : 'let'} ${s.name}: Type? = none\``,
      );
    if (e.t === UNIT && s.below) this.err('expected a value after `=`', s.below);
    if (e.t === UNIT || e.t === NEVER || e.t.k === 'tableref' || e.t.k === 'back')
      this.err(
        e.t.k === 'back' ? `\`${s.name}\` can't hold a back-link list directly` : 'this has no value to store',
        s.init.pos,
        e.t.k === 'back' || e.t.k === 'tableref'
          ? 'loop over it, or copy it with `[x for x in ...]`'
          : e.fn
            ? `a function that gives something back has a type for it, and a \`return\`: \`fn ${e.fn.name}(...) -> int\``
            : undefined,
      );
    const v = this.declare(s.name, e.t, s.pos, s.mut);
    if (!want) v.soft = e.soft;
    return { s: 'Let', v, e };
  }
  // `[A]` becomes `[A?]`
  loosely(t, of) {
    return t === of ? this.ty.opt(t) : t.k === 'list' ? this.ty.list(this.loosely(t.of, of)) : t;
  }
  sExprS(s) {
    this.fx.okCall = s.e;
    if (s.e.k === 'If' || s.e.k === 'Match') return { s: 'Expr', e: this.ex(s.e, undefined, true) };
    const e = this.ex(s.e);
    if (!['Call', 'New', 'B', 'If', 'Print', 'Fail', 'Assert', 'Cascade'].includes(e.h))
      this.err(
        'this value is computed and then thrown away',
        s.e.pos,
        s.e.k === 'Bin' && s.e.op === '=='
          ? 'did you mean `=`?'
          : this.fx.inst?.ret && this.fx.inst.ret === e.t
            ? 'write `return` in front of it to give it back, or remove it'
            : 'store it with `let`, or remove it',
      );
    if (e.h === 'B' && (e.f === 'write_file' || e.f === 'append_file'))
      this.err(`\`${e.f}\` can fail, and nothing here notices`, s.e.pos, `\`if not ${e.f}(...) { fail("...") }\``);
    if (e.h === 'B' && e.f === 'seed_now')
      this.err(
        '`seed()` without a number says where the random numbers are now, and nothing here keeps that',
        s.e.pos,
        'keep it with `let here = seed()`, and go back there with `seed(here)`. `seed(5)` starts them at 5',
      );
    if (e.t === NEVER) this.fx.dead = true;
    return { s: 'Expr', e };
  }
  sAssign(s) {
    this.setting = s;
    this.fx.okCall = s.op ? null : s.e;
    let v;
    const pre = s.place.k === 'Name' && !upper(s.place.n) && this.find(s.place.n);
    if (!s.op) {
      // the right side runs first, and may commit, before the place is looked at
      const pt = pre ? pre.t : this.ahead(() => this.place(s.place).t);
      const p0 = pre ? { h: 'Var', v: pre } : null;
      v = this.because(pt, pre && this.origin(p0), () => this.ex(s.e, pt));
      if (pre) {
        this.canChange(pre, s.place.pos);
        this.empty(pre, v);
        v = this.fit(v, pre.t, s.e.pos, this.origin(p0));
        this.fx.weak.delete(pre);
        return { s: 'Assign', place: { h: 'Var', v: pre, t: pre.t }, e: v, op: '' };
      }
      const p = this.place(s.place);
      this.empty(this.root(p).v, v);
      return { s: 'Assign', place: p, e: this.fit(v, p.t, s.e.pos, this.origin(p)), op: '' };
    }
    // here too: the place is looked at twice, first for its type, and then in the state that the right side leaves
    const pt = this.ahead(() => this.place(s.place).t);
    if (pt.k === 'list' && s.op === '+') {
      const more = this.ex(s.e, pt),
        p = this.place(s.place);
      this.empty(this.root(p).v, more);
      return { s: 'Expr', e: { h: 'B', f: 'extend', place: p, args: [this.fit(more, p.t, s.e.pos)], t: UNIT } };
    }
    const rhs = this.ex(s.e, isNum(pt) ? pt : undefined),
      p = this.place(s.place),
      name = e => (e.k === 'Name' ? e.n : e.k === 'Field' ? `${name(e.e)}.${e.n}` : 'x'),
      r = this.arith(s.op, { ...p }, rhs, s.pos, undefined, name(s.place));
    if (r.t !== p.t) this.err(`this would turn \`${tstr(p.t)}\` into \`${tstr(r.t)}\``, s.pos);
    return { s: 'Assign', place: p, e: r.b, op: s.op, r };
  }
  // what stands after `where`: one question, or a list like the one after `if` when it gives names to what it finds
  filter(w) {
    return Array.isArray(w) ? this.conds(w, false, 'where') : this.fit(this.ex(w, BOOL), BOOL, w.pos);
  }
  conds(cs, first, word = 'if') {
    // returns HIR conditions; bindings are declared in the current scope
    return cs.map((c, i) => {
      if (i === 0 && first) this.fx.okCall = c.e;
      if (c.name === null) return { cond: 1, e: this.fit(this.ex(c.e, BOOL), BOOL, c.e.pos) };
      const e = this.maybe(this.ex(c.e));
      this.asked(e);
      if (e.t.k !== 'opt')
        this.err(
          `\`${word} let\` needs something that can be \`none\`, but this is always \`${tstr(e.t)}\``,
          c.e.pos,
          e.t.k === 'none' ? undefined : `use a plain \`let ${c.name} = ...\``,
          this.origin(e),
        );
      return { cond: 1, v: this.declare(c.name, e.t.of, c.pos), e };
    });
  }
  sWhile(s) {
    const info = {};
    return this.loop(
      info,
      s,
      [...s.conds.map(c => c.e), s.body],
      () =>
        this.scoped(() => {
          const conds = this.conds(s.conds.slice(0, 1), true);
          info.out = this.save(); // as for `if`
          conds.push(...this.conds(s.conds.slice(1), false));
          return { s: 'While', conds, b: this.block(s.body, null, false) };
        }),
      r => {
        // `while true` without a `break` never ends normally
        const brk = x =>
          Array.isArray(x)
            ? x.some(brk)
            : !!x &&
              typeof x === 'object' &&
              (x.k === 'Break' ||
                (x.k !== 'While' && x.k !== 'For' && Object.keys(x).some(k => k !== 'pos' && brk(x[k]))));
        if (s.conds.length === 1 && s.conds[0].e.k === 'Bool' && s.conds[0].e.v && !brk(s.body)) {
          r.forever = true;
          this.fx.dead = true;
        }
      },
    );
  }
  source(g, down) {
    // `down`: may `order by` stand here?
    const x = g.src,
      name = g.vars[0];
    if (x.k === 'Range') {
      if (g.vars.length > 1) this.err('a range gives one number at a time', g.pos);
      if (x.a.k === 'Int' && x.b.k === 'Int' && x.a.v > x.b.v)
        this.err(
          `\`${x.a.v}${x.incl ? '..=' : '..'}${x.b.v}\` is always empty, because ${x.a.v} is larger than ${x.b.v}`,
          x.pos,
          down
            ? `to count down, write \`for ${name} in ${x.b.v}..=${x.a.v} order by ${name} desc\``
            : `put the smaller number first: \`${x.b.v}..=${x.a.v}\``,
        );
      let a = this.ex(x.a, INT),
        b = this.ex(x.b, INT);
      if (a.lit && isInt(b.t)) a = this.adapt(a, b.t, x.a.pos);
      a = this.fit(a, INT, x.a.pos);
      b = this.fit(b, INT, x.b.pos);
      return { gen: 1, kind: 'range', lo: a, hi: b, incl: x.incl, vt: INT };
    }
    if (x.k === 'Name' && upper(x.n) && this.types.get(x.n)?.k === 'table') {
      if (g.vars.length > 1) this.err('looping over a table gives one row at a time', g.pos);
      const tb = this.types.get(x.n);
      return { gen: 1, kind: 'table', table: tb, vt: this.ty.link(tb), walks: `\`${tb.name}\`` };
    }
    const e = this.ex(x);
    if (e.t.k === 'back') {
      if (g.vars.length > 1) this.err('looping over back-links gives one row at a time', g.pos);
      return {
        gen: 1,
        kind: 'back',
        f: e.f,
        row: e.row,
        vt: this.ty.link(e.t.table),
        walks: `\`${e.f.owner.name}.${e.f.name}\``,
      };
    }
    if (e.t.k === 'list')
      return {
        gen: 1,
        kind: 'list',
        e,
        soft: e.soft,
        vt: e.t.of,
        walks: this.ty.hasLink(e.t) ? 'a list that contains links' : null,
      };
    this.err(
      `I can't loop over \`${tstr(e.t)}\``,
      x.pos,
      e.t === TEXT
        ? 'use `.chars()`, `.words()` or `.lines()`'
        : e.t === INT
          ? 'write a range such as `0..n`'
          : undefined,
    );
  }
  // run f inside the nested loops described by gens
  gens(gs, f, i = 0, acc = [], stmt = false) {
    if (i === gs.length) return f(acc);
    const g = gs[i],
      src = this.source(g, stmt && i === gs.length - 1);
    if (g.order.length && (i < gs.length - 1 || !stmt))
      this.err('`order by` can only go on the last `for` of a list or a `for` loop', g.order[0].e.pos);
    const inside = () => {
      if (g.vars.length > 1) {
        src.iv = this.declare(g.vars[0], INT, g.pos);
        src.v = this.declare(g.vars[1], src.vt, g.pos);
      } else src.v = this.declare(g.vars[0], src.vt, g.pos);
      src.v.loopVar = true;
      src.v.soft = src.soft;
      if (g.where) src.where = this.filter(g.where);
      acc.push(src);
      return this.gens(gs, f, i + 1, acc, stmt);
    };
    return this.perhaps(() => this.scoped(inside));
  }
  // Would this question about the loop variable `i` get the same answer whenever it is asked, and can it never stop the
  // program?
  calm(e, i) {
    if (!e || e.k === 'Int' || e.k === 'Bool') return true;
    if (e.k === 'Un') return e.op === 'not' && this.calm(e.e, i);
    if (e.k === 'Name') {
      const v = this.seek(e.n);
      return e.n === i || (v ? !v.mut && !v.lost && !this.ty.hasLink(v.t) : this.consts.has(e.n));
    }
    return (
      e.k === 'Bin' &&
      this.calm(e.a, i) &&
      (['and', 'or', '==', '!=', '<', '<=', '>', '>='].includes(e.op)
        ? this.calm(e.b, i)
        : ['%', '/'].includes(e.op) && e.b.k === 'Int' && e.b.v > 0n)
    );
  }
  sFor(s) {
    let g = s.gen;
    if (g.order.length) {
      if (s.par) this.err('a `par for` has no order', g.order[0].e.pos);
      if (g.vars.length > 1) this.err('`order by` works with a single loop variable', g.pos);
      const [o] = g.order;
      if (
        g.order.length === 1 &&
        g.src.k === 'Range' &&
        o.e.k === 'Name' &&
        o.e.n === g.vars[0] &&
        this.calm(g.where, o.e.n)
      )
        g = { ...g, order: [], down: o.desc }; // no need to collect and sort the numbers: count
      else {
        const named = Array.isArray(g.where)
          ? [...new Set([g.vars[0], ...g.where.filter(c => c.name).map(c => c.name)])].filter(n => n !== '_')
          : null;
        g = {
          vars: named ? ['_'] : g.vars,
          src: {
            k: 'Comp',
            body: named
              ? { k: 'Kept', names: named, pos: g.pos }
              : g.vars[0] === '_'
                ? { k: 'Int', v: 0n, pos: g.pos }
                : { k: 'Name', n: g.vars[0], pos: g.pos },
            gens: [g],
            pos: g.pos,
          },
          where: null,
          order: [],
          pos: g.pos,
          named,
        };
      }
    }
    const src = this.source(g, !s.par);
    src.down = !!g.down;
    return this.loop({ walks: src.walks }, s, [g.where, s.body], () =>
      this.scoped(() => {
        if (g.vars.length > 1) {
          src.iv = this.declare(g.vars[0], INT, g.pos);
          src.v = this.declare(g.vars[1], src.vt, g.pos);
        } else src.v = this.declare(g.vars[0], src.vt, g.pos);
        src.v.loopVar = true;
        src.v.soft = src.soft;
        if (g.where) src.where = this.filter(g.where);
        if (s.par && src.kind !== 'table')
          this.err('`par for` works on tables', s.pos, 'for example: `par for p in Particle { ... }`');
        const kept = (g.named || []).map((n, i) => {
          const f = src.vt.d.fields[i],
            v = this.declare(n, f.t, g.pos);
          v.loopVar = n === g.vars[0];
          return {
            s: 'Let',
            view: true,
            v,
            e: { h: 'Fld', e: { h: 'Var', v: src.v, t: src.vt, pos: g.pos }, f, t: f.t, pos: g.pos },
          };
        });
        const b = this.block(s.body, null, false);
        b.ss.unshift(...kept);
        return { s: 'For', par: s.par, g: src, b };
      }),
    );
  }
  // A loop with `order by` asks every row first. This is what it keeps of each: the row, and what its `where` found
  // then
  eKept(e) {
    const vals = e.names.map(n => this.ex({ k: 'Name', n, pos: e.pos })),
      d = {
        k: 'struct',
        name: 'Kept',
        sym: `kept$${this.varId++}`,
        label: 'Kept',
        mod: this.mod,
        pos: e.pos,
        keys: [],
        variants: [],
      };
    d.fields = vals.map((v, i) => ({ name: e.names[i], owner: d, id: this.fieldId++, i, t: v.t, pos: e.pos }));
    return { h: 'Struct', vals, order: vals.map((_, i) => i), t: this.ty.struct(d) };
  }
  sReturn(s) {
    const inst = this.fx.inst;
    let e = null;
    const tried = this.fx.loops.filter(l => l.attempt).pop();
    if (tried)
      this.err(
        "`return` can't leave an `attempt` block",
        s.pos,
        tried.answers ? 'its answer goes after `reject`, as in `reject 0`' : 'finish the block first, or `reject` it',
      );
    if (s.e) {
      this.fx.okCall = s.e;
      const see = [inst.name, inst.decl.pos];
      e = this.because(inst.ret, see, () => this.ex(s.e, inst.ret || undefined));
      if (!inst.decl.ret) inst.soft ??= e.soft;
      if (inst.decl.top) this.err('top-level code has nobody to return a value to', s.pos);
      if (!inst.ret) {
        if (e.t === NONE || e.t === UNIT) this.err('write the return type of this function with `->`', s.pos);
        this.returnable(e, s.e.pos);
        inst.ret = e.t;
      }
      if (inst.ret === UNIT)
        this.err(`\`${inst.name}\` does not return a value`, s.pos, `add \`-> ${tstr(e.t)}\` to its first line`);
      e = this.fit(e, inst.ret, s.e.pos, see);
    } else if (inst.ret && inst.ret !== UNIT) this.err(`\`return\` needs a value of type \`${tstr(inst.ret)}\``, s.pos);
    else inst.ret = UNIT;
    this.mutsStrong(s.pos);
    this.fx.dead = true;
    return { s: 'Return', e };
  }
  sBreak(s) {
    return this.jump('Break', s);
  }
  sContinue(s) {
    return this.jump('Continue', s);
  }
  jump(k, s) {
    const l = this.fx.loops.filter(x => !x.expr).pop();
    if (!l) this.err(`\`${k.toLowerCase()}\` only makes sense inside a loop`, s.pos);
    if (l.attempt)
      this.err(
        `\`${k.toLowerCase()}\` can't leave an \`attempt\` block`,
        s.pos,
        l.answers ? 'its answer goes after `reject`, as in `reject 0`' : 'finish the block first, or `reject` it',
      );
    l[k === 'Break' ? 'breaks' : 'nexts'].push(this.save());
    this.fx.dead = true;
    return { s: k, pos: s.pos };
  }
  sDelete(s) {
    const one = () => {
      let e = this.ex(s.e);
      if (e.weak) e = this.insist(e, s.e.pos); // it may be gone, and then this says so
      const row = e.t.k === 'opt' ? e.t.of : e.t;
      if (row.k === 'link') this.struck.add(row.table); // even if something else is wrong with it
      if (e.t.k !== 'link')
        this.err(
          `\`delete\` needs a row, but this is \`${tstr(e.t)}\``,
          s.e.pos,
          e.t.k === 'opt' && e.t.of.k === 'link'
            ? 'check it first with `if let`'
            : 'other values clean up after themselves',
          this.placeOf(e.t.d),
        );
      this.strikes.push({ table: e.t.table, pos: s.e.pos, ...this.here() });
      return { s: 'Delete', e };
    };
    if (!s.gens.length) return one();
    const src = this.gens(s.gens, gs => ({ gs, d: one() }));
    return this.nest(src.gs, src.d);
  }
  nest(gs, inner) {
    let r = inner;
    for (let i = gs.length - 1; i >= 0; i--) r = { s: 'For', g: gs[i], b: { blk: 1, ss: [r], val: null, t: UNIT } };
    return r;
  }
  sClear(s) {
    const t = this.types.get(s.table);
    if (t?.k !== 'table') this.noTable(s.table, s.pos);
    this.struck.add(t);
    this.strikes.push({ table: t, pos: s.pos, ...this.here() });
    return { s: 'Clear', table: t };
  }
  sCommit(s) {
    return { s: 'Commit', roots: this.onCommit(s.pos, '`commit`') };
  }
  sAttempt(s) {
    const st = this.save(),
      l = { attempt: true, at: s };
    this.fx.loops.push(l);
    const a = this.block(s.body, null, false);
    this.fx.loops.pop();
    const after = this.save(),
      ends = after.dead,
      cut = ends === BROKEN;
    l.asks = !!ends;
    after.dead = false;
    this.load(st);
    if (l.commit && !ends)
      this.err(
        `${l.commit.what} can't run in an \`attempt\` that may succeed`,
        l.commit.pos,
        'let every way through the block end in `reject`, so that it only asks. Then do the real thing after it: `if attempt { delete x; commit; reject good() } { delete x; commit }`',
      );
    const b = s.els ? this.block(s.els, null, false) : null,
      dead = ends && this.fx.dead;
    if (cut && dead) after.dead = BROKEN;
    if (!ends || (cut && dead)) this.join(after, this.save());
    this.fx.dead = cut && dead ? BROKEN : dead; // the program only goes on after it if one of the two blocks does
    return { s: 'Attempt', a, b };
  }
  // `attempt { ... reject value }` as a value: takes everything back, and only the answer comes out
  eAttempt(e, want) {
    const st = this.save(),
      before = this.errors.length,
      l = { attempt: true, at: e, want, answers: [], pos: [], asks: true };
    this.fx.loops.push(l);
    const b = this.block(e.body, null, false);
    this.fx.loops.pop();
    if (this.errors.length > before) this.echo(); // the answer may be what was wrong
    if (!l.answers.length)
      this.err(
        'this `attempt` has to give an answer, but no `reject` in it carries one',
        e.pos,
        'end it with `reject` and a value. Without an answer, it needs a line of its own',
      );
    if (!b.dead)
      this.err(
        'this `attempt` can reach its end without giving an answer',
        e.pos,
        'end every way through it with `reject` and a value',
      );
    const soft = this.softIn(l.answers.map(a => a.val));
    const t = this.merge(l.answers, want, l.pos);
    this.load(st);
    if (t === NEVER) this.err('this `attempt` never gets as far as an answer', e.pos);
    return { h: 'Ahead', b, t, soft };
  }
  sReject(s) {
    const l = this.fx.loops.filter(l => l.attempt).pop();
    if (!l) this.err('`reject` only makes sense inside an `attempt` block', s.pos);
    if (!s.e) {
      if (l.answers)
        this.err(
          'this `reject` needs a value, because its `attempt` has to give an answer',
          s.pos,
          'write the answer after it, as in `reject 0`',
        );
      this.fx.dead = true;
      return { s: 'Reject' };
    }
    if (!l.answers)
      this.err(
        'nobody asks this `attempt` for an answer',
        s.pos,
        'keep it, as in `let answer = attempt { ... }`, or write `reject` without a value',
      );
    this.fx.okCall = s.e;
    const val = this.ex(s.e, l.want);
    if (val.t === UNIT || val.t.k === 'tableref' || val.t.k === 'back')
      this.err(
        'this has no value to give as an answer',
        s.e.pos,
        val.t.k === 'back' ? 'copy the rows with `[x for x in ...]`' : undefined,
      );
    const r = { s: 'Reject', val, t: val.t };
    l.answers.push(r);
    l.pos.push(s.e.pos);
    this.fx.dead = true;
    return r;
  }

  // ---- fitting a value to an expected type
  adapt(h, t, pos) {
    if (!h.lit || h.t === t) return h;
    if (isInt(h.t) && isFloat(t)) return { ...h, v: Number(h.v), t };
    if (isFloat(h.t) && isFloat(t)) return { ...h, t }; // written without a type, so it can still be either
    if (isInt(h.t) && isInt(t)) {
      const [lo, hi] =
        t === BYTE ? [0n, 255n] : t === I32 ? [-(2n ** 31n), 2n ** 31n - 1n] : [-(2n ** 63n), 2n ** 63n - 1n];
      if (h.v < lo || h.v > hi) this.err(`${h.v} does not fit in \`${tstr(t)}\``, pos);
      return { ...h, t };
    }
    return h;
  }
  level(a, b, pos) {
    if (a.t !== b.t && a.lit && isNum(b.t)) a = this.adapt(a, b.t, pos);
    if (a.t !== b.t && b.lit && isNum(a.t)) b = this.adapt(b, a.t, pos);
    return [a, b];
  }
  // `to`: what the value is for, as in `see`
  fit(h, want, pos, to) {
    if (h.t === want || h.t === NEVER) return h;
    if (h.lit) {
      const a = this.adapt(h, want, pos);
      if (a.t === want) return a;
    }
    if (want.k === 'opt') {
      if (h.t === NONE) return { h: 'None', t: want };
      if (h.t.k !== 'opt') return { h: 'Wrap', e: this.fit(h, want.of, pos, to), t: want };
    }
    if (this.again && h.soft && h.t.k === 'list' && want === this.loosely(h.t, h.soft)) {
      // an `[A?]` in the first look
      const v = this.scoped(() => this.declare('_row', h.t.of, pos)),
        g = { gen: 1, kind: 'list', e: h, v, vt: h.t.of };
      v.loopVar = true;
      const body = this.fit({ h: 'Var', v, weak: false, t: v.t, soft: h.soft }, want.of, pos, to);
      return { h: 'Comp', gs: [g], body, order: [], t: want, pos };
    }
    let hint;
    if (h.t.k === 'opt' && h.t.of === want) {
      if (h.weak) return this.insist(h, pos);
      hint = 'it might be `none`: use `if let`, `??`, or `!`';
    } else if (isNum(h.t) && isNum(want)) hint = `convert it: \`${tstr(want)}(...)\``;
    else if (want === TEXT) hint = 'put it in text: `"{value}"`';
    else if (h.t.k === 'back') hint = 'copy it with `[x for x in ...]`';
    else if (want === BOOL && isNum(h.t)) hint = 'compare it, for example with `!= 0`';
    else if (want === BOOL && h.t.k === 'opt') hint = 'compare it with `!= none`';
    this.err(`expected \`${tstr(want)}\`, found \`${tstr(h.t)}\``, pos, hint, to ?? this.whose(want), this.origin(h));
  }

  // ---- expressions
  ex(e, want, asStmt) {
    const f = this['e' + e.k];
    if (!f) this.err('I cannot use this here', e.pos);
    const ok = this.fx.okCall === e;
    const r = f.call(this, e, want, asStmt, ok);
    if (r.pos === undefined) r.pos = e.pos;
    return r;
  }
  eInt(e, want) {
    const h = { h: 'Const', v: e.v, t: INT, lit: true };
    const w = want?.k === 'opt' ? want.of : want;
    return w && isNum(w) ? this.adapt(h, w, e.pos) : h;
  }
  eFloat(e, want) {
    return { h: 'Const', v: e.v, t: want === F32 ? F32 : FLOAT, lit: true };
  }
  eBool(e) {
    return { h: 'Const', v: e.v ? 1 : 0, t: BOOL };
  }
  eNone(e, want) {
    return { h: 'None', t: want?.k === 'opt' ? want : NONE };
  }
  eStr(e) {
    if (e.parts.every(p => typeof p === 'string')) return { h: 'Text', v: e.parts.join(''), t: TEXT };
    return {
      h: 'Interp',
      t: TEXT,
      parts: e.parts.map(p => {
        if (typeof p === 'string') return p;
        const x = this.ex(p.e);
        this.showable(x, p.e.pos);
        if (p.fmt && p.fmt.prec >= 0 && !isNum(x.t)) this.err('decimals only apply to numbers', p.e.pos);
        if (p.fmt?.zeros && !isNum(x.t))
          this.err('only numbers can be filled up with zeros', p.e.pos, 'leave out the `0` in front of the width');
        return { e: x, fmt: p.fmt };
      }),
    };
  }
  showable(x, pos) {
    if (x.t === UNIT || x.t.k === 'tableref') this.err('this has no value to show', pos);
    if (x.t.k === 'back')
      this.err('this is a list of back-links', pos, 'show it with `[x for x in ...]` or `len(...)`');
    if (x.t === NONE) this.err('this is always `none`', pos);
  }
  eName(e, want) {
    const n = e.n;
    if (!upper(n)) {
      const v = this.find(n);
      if (v) {
        if (v.soft) this.asks.add(v.soft);
        if (!this.fx.weak.has(v)) return { h: 'Var', v, weak: false, t: v.t, soft: v.soft };
        const h = { h: 'Var', v, weak: true, t: this.ty.opt(v.t), soft: v.t },
          at = this.fx.weak.get(v);
        this.asks.add(v.t);
        if (!at) this.handed.add(v.t);
        return this.again && this.surely(v, at) ? { h: 'Unwrap', e: h, t: v.t, soft: v.t, pos: e.pos } : h;
      }
      const c = this.consts.get(n);
      if (c) {
        if (c.busy) this.err(`constant \`${n}\` depends on itself`, c.pos);
        c.busy = true;
        const fx = this.fx,
          around = this.fixing;
        around?.uses.push(c);
        if (!this.fixed.has(c)) this.fixed.set(c, { h: null, uses: [] });
        this.fixing = this.fixed.get(c);
        this.enter(fx.inst, c.mod);
        try {
          return (this.fixing.h = this.ex(c.e, want));
        } finally {
          this.leave();
          this.fixing = around;
          c.busy = false;
        }
      }
      const set = this.setting?.place === e ? this.setting : null;
      if (this.fns.has(n) || BUILTINS.has(n)) {
        if (set) this.taken.add(n);
        else if (this.taken.has(n) && this.errors.length) this.echo(); // it was meant as a variable, and that has been said
        this.err(
          `\`${n}\` is a function`,
          e.pos,
          set ? `a variable of that name begins with \`let\` or \`var\`: \`var ${n} = ...\`` : `call it: \`${n}(...)\``,
        );
      }
      const gone = this.fx.gone.get(n);
      if (gone)
        this.err(
          `there is nothing called \`${n}\` here`,
          e.pos,
          `\`${n}\` ends with the block it is made in. Make it in front of the block: \`var ${n} = ...\``,
          [n, gone.pos],
        );
      const names = [...this.fx.scopes.flatMap(s => [...s.keys()]), ...this.consts.keys()],
        g = near(n, names) || (VALUE_HINTS.has(n) ? null : this.unused(names));
      if (
        this.mod === this.files[0] &&
        this.ast.top.some(s => s.name === n && /^Let/.test(s.k)) &&
        !this.fx.inst?.decl?.top
      )
        this.err(
          `\`${n}\` belongs to the main program`,
          e.pos,
          'a function sees its parameters, constants and tables: pass it in, or keep it in a table',
        );
      this.err(
        `there is nothing called \`${n}\` here`,
        e.pos,
        VALUE_HINTS.get(n) ||
          like(g) ||
          (set && !set.op && this.fx.scopes.length > 2
            ? `create it in front of the block, so that it is still there afterwards: \`var ${n} = ...\``
            : set
              ? `create it with \`${set.op ? `var ${n} = ...\`` : `let ${n} = ...\`, or with \`var\` if it changes later`}`
              : `create it with \`let ${n} = ...\``),
        g && [g, (this.seek(g) ?? this.consts.get(g)).pos],
      );
    }
    const vs = this.pickVariant(n, want, e.pos, true);
    if (vs) {
      if (vs.fields.length)
        this.err(`\`${n}\` carries values: \`${n}(${vs.fields.map(f => f.name).join(', ')})\``, e.pos);
      return { h: 'Variant', vr: vs, args: [], order: [], t: this.ty.enum(vs.en) };
    }
    const d = this.named(n);
    if (d?.k === 'table') return { h: 'TableRef', table: d, t: { k: 'tableref', key: d.sym, name: `the table ${n}` } };
    const g =
      near(n, [...this.types.keys(), ...this.variants.keys()]) ||
      (VALUE_HINTS.has(n) ? null : this.unused(this.types.keys()));
    this.err(
      d ? `\`${n}\` is a type, not a value` : `there is nothing called \`${n}\``,
      e.pos,
      d?.k === 'struct' ? `make one: \`${n}(...)\`` : like(g) || VALUE_HINTS.get(n),
      this.placeOf(d ?? this.types.get(g)),
    );
  }
  pickVariant(n, want, pos, soft) {
    const vs = this.variants.get(n);
    if (!vs) return null;
    const w = want?.k === 'opt' ? want.of : want;
    if (w?.k === 'enum') {
      const v = vs.find(x => x.en === w.d);
      if (v) return v;
    }
    if (vs.length > 1)
      this.err(
        `\`${n}\` exists in ${vs.map(v => '`' + v.en.name + '`').join(' and ')}`,
        pos,
        `say which: \`${vs[0].en.name}.${n}\``,
      );
    return vs[0];
  }
  eList(e, want) {
    const w = want?.k === 'opt' ? want.of : want;
    let et = w?.k === 'list' ? w.of : null;
    if (!e.items.length) {
      if (!et && this.fx.open === e) return { h: 'List', items: [], t: EMPTY, pos: e.pos };
      if (!et)
        this.err(
          'I cannot tell what this empty list holds',
          e.pos,
          [...this.consts.values()].some(c => c.e === e)
            ? 'a `const` never changes. A list that grows is a `var`, and a function gets it as a parameter. Or make each value a row of a `table`'
            : 'write the type, for example `var xs: [int] = []`',
        );
      return { h: 'List', items: [], t: this.ty.list(et) };
    }
    let hs = e.items.map(x => this.ex(x, et || undefined));
    if (!et) {
      hs = hs.map(h => this.kept(h));
      et = hs[0].t;
      for (const h of hs) {
        if (et === NONE || (et.k !== 'opt' && h.t.k === 'opt' && h.t.of === et)) et = h.t;
        else if (h.t === NONE && et.k !== 'opt') et = this.ty.opt(et);
        else if (et === INT && h.t === FLOAT && hs[0].lit) et = FLOAT;
      }
      if (et === NONE) this.err('I cannot tell what kind of optional this is', e.pos);
    }
    this.storable(et, e.pos);
    const soft = this.softIn(hs);
    hs = hs.map((h, i) => this.fit(h, et, e.items[i].pos));
    return { h: 'List', items: hs, t: this.ty.list(et), soft };
  }
  storable(t, pos) {
    if (t.k === 'back' || t.k === 'tableref' || t === UNIT || t === NEVER)
      this.err(
        `a list can't hold ${t.k === 'back' ? 'back-links; copy them first with `[x for x in ...]`' : 'this'}`,
        pos,
      );
  }
  eFill(e, want) {
    const w = want?.k === 'list' ? want.of : undefined;
    let v = this.ex(e.e, w);
    v = w ? this.fit(v, w, e.e.pos) : this.kept(v);
    if (v.t === NONE) this.err('I cannot tell what kind of optional this is', e.pos);
    this.storable(v.t, e.pos);
    return { h: 'Fill', e: v, n: this.fit(this.ex(e.n, INT), INT, e.n.pos), t: this.ty.list(v.t), soft: v.soft };
  }
  eComp(e, want) {
    const w = want?.k === 'list' ? want.of : undefined;
    return this.gens(
      e.gens,
      gs => {
        let b = this.ex(e.body, w);
        b = w ? this.fit(b, w, e.body.pos) : this.kept(b);
        if (b.t === NONE) this.err('I cannot tell what kind of optional this is', e.pos);
        this.storable(b.t, e.body.pos);
        const order = e.gens[e.gens.length - 1].order.map(o => {
          const k = this.ex(o.e);
          if (!isNum(k.t) && k.t !== TEXT && k.t !== BOOL)
            this.err(`I can't put \`${tstr(k.t)}\` in order`, o.e.pos, 'order by a number or text');
          return { ord: 1, h: 'Ord', e: k, desc: o.desc };
        });
        return { h: 'Comp', gs, body: b, order, t: this.ty.list(b.t), soft: b.soft };
      },
      0,
      [],
      true,
    );
  }
  eAgg(e, want) {
    if (!AGGS.has(e.op))
      this.err(
        `\`${e.op}(... for ...)\` isn't a thing`,
        e.pos,
        'use sum, count, min, max, any, all, first, argmin or argmax',
      );
    if (e.op === 'first' && e.gens[e.gens.length - 1].order.length) {
      const c = this.eComp({ body: e.body, gens: e.gens, pos: e.pos });
      return { h: 'B', f: 'first', args: [c], t: this.ty.opt(c.t.of) };
    }
    return this.gens(e.gens, gs => {
      let b = this.ex(e.body, e.op === 'any' || e.op === 'all' ? BOOL : undefined);
      const p = e.body.pos;
      let t;
      if (e.op === 'sum') {
        if (b.lit && b.t === INT && want === FLOAT) b = this.adapt(b, FLOAT, p);
        t = b.t;
        if (!isNum(t) && !this.ty.vecOf(t)) this.err(`I can't add up \`${tstr(t)}\``, p);
      } else if (e.op === 'count') t = INT;
      else if (e.op === 'min' || e.op === 'max') {
        t = b.t;
        if (!isNum(t) && t !== TEXT) this.err(`I can't compare \`${tstr(t)}\``, p);
        t = this.ty.opt(t);
      } else if (e.op === 'any' || e.op === 'all') {
        b = this.fit(b, BOOL, p);
        t = BOOL;
      } else if (e.op === 'first') {
        if (b.t.k === 'opt') this.err('`first` of something optional is confusing', p, 'filter with `where` instead');
        this.storable(b.t, p);
        t = this.ty.opt(b.t);
      } else {
        if (!isNum(b.t))
          this.err(
            `\`${e.op}\` needs a number to compare`,
            p,
            `put it in front, as in \`${e.op}(${gs[0].v.name}.size for ${gs[0].v.name} in ...)\`: the answer is still the \`${gs[0].v.name}\``,
          );
        t = this.ty.opt(gs[0].v.t);
        if (gs[0].v.t.k === 'opt') this.err(`\`${e.op}\` over optional items is not supported`, p);
      }
      return { h: 'Agg', op: e.op, gs, body: b, t };
    });
  }
  eUn(e, want) {
    if (e.op === 'not') return { h: 'Not', e: this.fit(this.ex(e.e, BOOL), BOOL, e.e.pos), t: BOOL };
    const x = this.ex(e.e, want);
    if (e.op === '~') {
      if (!isInt(x.t)) this.err('`~` needs a whole number', e.pos);
      return { h: 'Un', op: '~', e: x, t: x.t };
    }
    if (!isNum(x.t) && !this.ty.vecOf(x.t)) this.err(`I can't negate \`${tstr(x.t)}\``, e.pos);
    return { h: 'Un', op: '-', e: x, t: x.t };
  }
  eBin(e, want) {
    const { op } = e;
    if (op === 'and' || op === 'or')
      return {
        h: op === 'and' ? 'And' : 'Or',
        a: this.fit(this.ex(e.a, BOOL), BOOL, e.a.pos),
        b: this.perhaps(() => this.fit(this.ex(e.b, BOOL), BOOL, e.b.pos)),
        t: BOOL,
      };
    if (op === '??') {
      const a = this.maybe(this.ex(e.a, want && want.k !== 'opt' ? this.ty.opt(want) : want));
      this.asked(a);
      if (a.t.k !== 'opt') this.err(`the left side of \`??\` is never \`none\``, e.a.pos);
      let b = this.perhaps(() => this.ex(e.b, a.t.of));
      if (b.t !== a.t && b.t !== NONE) b = this.fit(b, a.t.of, e.b.pos);
      if (b.t === NONE) return a;
      return { h: 'Else', a, b, t: b.t === a.t ? a.t : a.t.of, soft: b.soft ?? a.soft };
    }
    if (op === 'in') {
      const l = this.ex(e.b);
      if (l.t.k !== 'list')
        this.err(
          `\`in\` needs a list on the right, not \`${tstr(l.t)}\``,
          e.b.pos,
          l.t.k === 'tableref' ? 'every row is always in its table' : undefined,
        );
      return { h: 'B', f: 'contains', args: [l, this.fit(this.ex(e.a, l.t.of), l.t.of, e.a.pos)], t: BOOL };
    }
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) return this.compare(op, this.ex(e.a), this.ex(e.b), e);
    const w = want && (isNum(want) || this.ty.vecOf(want)) ? want : undefined;
    return this.arith(
      op,
      this.ex(e.a, isNum(w || UNIT) ? w : undefined),
      this.ex(e.b, isNum(w || UNIT) ? w : undefined),
      e.pos,
      w,
    );
  }
  compare(op, a, b, e) {
    const eq = op === '==' || op === '!=';
    if (a.t === NONE) b = this.maybe(b);
    if (b.t === NONE) a = this.maybe(a);
    if (a.t !== b.t) {
      [a, b] = this.level(a, b, e.pos);
      if (a.t.k === 'opt' && a.t !== b.t) b = this.fit(b, a.t, e.b.pos);
      else if (b.t.k === 'opt' && a.t !== b.t) a = this.fit(a, b.t, e.a.pos);
      if (a.t !== b.t)
        this.err(
          `I can't compare \`${tstr(a.t)}\` with \`${tstr(b.t)}\``,
          e.pos,
          isNum(a.t) && isNum(b.t)
            ? `convert one side: \`${tstr(isFloat(a.t) ? a.t : b.t)}(...)\``
            : a.t === NONE || b.t === NONE
              ? `a value of the type \`${tstr(a.t === NONE ? b.t : a.t)}\` is never missing`
              : undefined,
          this.origin(a),
          this.origin(b),
        );
    }
    if (eq ? a.t.k === 'back' || a.t.k === 'tableref' || a.t === UNIT || a.t === NONE : !(isNum(a.t) || a.t === TEXT))
      this.err(
        `\`${op}\` doesn't work on \`${tstr(a.t)}\``,
        e.pos,
        a.t.k === 'opt' && isNum(a.t.of) ? 'it might be `none`: use `??` or `if let` first' : undefined,
      );
    return { h: 'Cmp', op, a, b, t: BOOL };
  }
  // what to write when two kinds of number meet. After `place +=` only the right side can be converted
  mixed(op, a, b, want, place) {
    const fl = [a, b].filter(isFloat),
      to = place ? a : fl.length === 1 ? fl[0] : want === a || want === b ? want : fl.length ? FLOAT : INT;
    return `numbers never convert silently: write \`${place && fl.length === 1 && fl[0] === b ? `${place} = ${tstr(a)}(float(${place}) ${op} ...)` : `${tstr(to)}(...)`}\``;
  }
  arith(op, a, b, pos, want, place) {
    const va = this.ty.vecOf(a.t),
      vb = this.ty.vecOf(b.t);
    if (va || vb) {
      if (!['+', '-', '*', '/'].includes(op)) this.err(`\`${op}\` doesn't work on \`${tstr(va ? a.t : b.t)}\``, pos);
      if (va && !vb) b = this.adapt(b, va, pos);
      if (vb && !va) a = this.adapt(a, vb, pos);
      if (va && vb ? a.t !== b.t : va ? b.t !== va : a.t !== vb)
        this.err(
          `I can't use \`${op}\` between \`${tstr(a.t)}\` and \`${tstr(b.t)}\``,
          pos,
          isNum(va ? b.t : a.t) ? `numbers never convert silently: write \`${tstr(va || vb)}(...)\`` : undefined,
          this.origin(a),
          this.origin(b),
        );
      return { h: 'VArith', op, a, b, t: va ? a.t : b.t, et: va || vb };
    }
    if (op === '+' && a.t === TEXT && b.t === TEXT) return { h: 'Cat', a, b, t: TEXT };
    if (op === '+' && a.t.k === 'list' && a.t === b.t) return { h: 'ListCat', a, b, t: a.t, soft: this.softIn([a, b]) };
    [a, b] = this.level(a, b, pos);
    if (!isNum(a.t) || a.t !== b.t) {
      const m = [a.t, b.t].find(t => t.k === 'opt');
      this.err(
        `I can't use \`${op}\` between \`${tstr(a.t)}\` and \`${tstr(b.t)}\``,
        pos,
        m
          ? a.weak || b.weak
            ? 'the row may have been deleted by a `commit`: check it with `if let`'
            : 'one side might be `none`: use `??`, `if let` or `!`'
          : isNum(a.t) && isNum(b.t)
            ? this.mixed(op, a.t, b.t, want, place)
            : a.t === TEXT || b.t === TEXT
              ? 'put values in text with `"{value}"`'
              : undefined,
        this.origin(a),
        this.origin(b),
      );
    }
    if (['&', '|', '^', '<<', '>>'].includes(op) && !isInt(a.t)) this.err(`\`${op}\` needs whole numbers`, pos);
    return { h: 'Arith', op, a, b, t: a.t, pos };
  }
  eUnwrap(e, want) {
    const x = this.maybe(this.ex(e.e, want ? (want.k === 'opt' ? want : this.ty.opt(want)) : undefined));
    this.asked(x);
    if (x.t.k !== 'opt')
      this.err(
        `\`!\` is for things that can be \`none\`, but this is always \`${tstr(x.t)}\``,
        e.pos,
        'remove the `!`',
        this.origin(x),
      );
    return { h: 'Unwrap', e: x, t: x.t.of, pos: e.pos };
  }
  eField(e, want) {
    if (e.e.k === 'Name' && upper(e.e.n)) {
      const d = this.types.get(e.e.n);
      if (d?.k === 'enum') {
        const v = d.variants.find(x => x.name === e.n);
        if (!v) this.err(`\`${d.name}\` has no variant \`${e.n}\``, e.pos);
        if (v.fields.length) this.err(`\`${e.n}\` carries values: write \`${d.name}.${e.n}(...)\``, e.pos);
        return { h: 'Variant', vr: v, args: [], order: [], t: this.ty.enum(d) };
      }
    }
    let x = this.ex(e.e);
    if (e.opt) {
      x = this.maybe(x);
      this.asked(x);
      if (x.t.k !== 'opt') this.err('`?.` is for things that can be `none`', e.pos, 'use a plain `.`', this.origin(x));
      const v = this.scoped(() => this.declare('_opt', x.t.of, e.pos)),
        f = this.member({ h: 'Var', v, t: v.t }, e.n, e.pos);
      const isO = f.t.k === 'opt',
        t = isO ? f.t : this.ty.opt(f.t);
      if (f.t.k === 'back') this.err("`?.` can't reach a back-link list", e.pos, 'use `if let`');
      return {
        h: 'If',
        conds: [{ cond: 1, v, e: x }],
        then: { blk: 1, ss: [], val: isO ? f : { h: 'Wrap', e: f, t }, t },
        els: { blk: 1, ss: [], val: { h: 'None', t }, t },
        t,
      };
    }
    return this.member(x, e.n, e.pos, this.aims?.has(e));
  }
  member(x, n, pos, aimed) {
    if (x.weak) x = this.insist(x, pos, '.' + n);
    const t = x.t;
    if (t.k === 'opt') {
      const hint = !aimed
        ? 'use `?.`, `if let`, or `!`'
        : t.of.k === 'struct'
          ? 'change a copy, and store that: `if let a = x { var b = a; b.n = 1; x = b }`'
          : 'use `if let`, or `!`: `?.` only reads';
      this.err(`this might be \`none\`, so it has no \`.${n}\` yet`, pos, hint);
    }
    if (n === 'len' && (t.k === 'list' || t === TEXT || t.k === 'back' || t.k === 'tableref')) return this.len(x);
    if (t.k === 'link' || t.k === 'struct') {
      const d = t.k === 'link' ? t.table : t.d,
        f = d.fields.find(y => y.name === n);
      if (!f) {
        const g = near(
          n,
          d.fields.map(y => y.name),
        );
        this.err(
          `\`${d.name}\` has no field \`${n}\``,
          pos,
          g ? `did you mean \`${g}\`?` : `it has: ${d.fields.map(y => y.name).join(', ')}`,
          [d.name, d.pos],
          this.origin(x),
        );
      }
      if (f.back) return { h: 'Back', row: x, f, t: f.t };
      return t.k === 'link' ? { h: 'Col', row: x, f, t: f.t, pos } : { h: 'Fld', e: x, f, t: f.t, pos };
    }
    this.err(
      `\`${tstr(t)}\` has no field \`${n}\``,
      pos,
      t.k === 'tableref'
        ? `the fields belong to its rows: \`for x in ${t.name.slice(10)} { print(x) }\``
        : ['list', 'text'].includes(t.k)
          ? METHOD_HINTS.get(n) || `to call a function on it write \`.${n}(...)\``
          : undefined,
    );
  }
  len(x) {
    if (x.t.k === 'tableref') return { h: 'Rows', table: x.table, t: INT };
    if (x.t.k === 'back') return { h: 'BackLen', row: x.row, f: x.f, t: INT };
    return { h: 'B', f: 'len', args: [x], t: INT };
  }
  eIndex(e) {
    const x = this.ex(e.e);
    if (x.t.k === 'tableref') {
      const tb = x.table;
      if (!tb.keys.length)
        this.err(
          `\`${tb.name}\` has no key to look up`,
          e.pos,
          'mark a field with `key`, for example `name: text key`',
        );
      const as = [e.i, ...e.more];
      if (as.length !== tb.keys.length)
        this.err(`\`${tb.name}\` is looked up by ${tb.keys.map(k => '`' + k.name + '`').join(', ')}`, e.pos);
      return {
        h: 'Find',
        table: tb,
        args: as.map((a, i) => this.fit(this.ex(a, tb.keys[i].t), tb.keys[i].t, a.pos)),
        t: this.ty.opt(this.ty.link(tb)),
      };
    }
    if (e.more.length) this.err('one index at a time', e.pos);
    let i = this.ex(e.i, INT);
    i = this.fit(i, INT, e.i.pos);
    if (x.t === TEXT) return { h: 'B', f: 'byte_at', args: [x, i], t: INT, pos: e.pos };
    if (x.t.k !== 'list')
      this.err(
        `I can't index into \`${tstr(x.t)}\``,
        e.pos,
        x.t.k === 'back'
          ? 'copy it to a list first: `[x for x in ...]`'
          : x.t.k === 'opt'
            ? 'it might be `none`: use `if let` or `!`'
            : undefined,
      );
    return { h: 'Idx', e: x, i, t: x.t.of, pos: e.pos, soft: x.soft };
  }
  eSlice(e) {
    const x = this.ex(e.e);
    if (x.t !== TEXT && x.t.k !== 'list') this.err(`I can't take a slice of \`${tstr(x.t)}\``, e.pos);
    const a = e.a ? this.fit(this.ex(e.a, INT), INT, e.a.pos) : { h: 'Const', v: 0n, t: INT },
      b = e.b ? this.fit(this.ex(e.b, INT), INT, e.b.pos) : null;
    return { h: 'B', f: 'slice', args: b ? [x, a, b] : [x, a], t: x.t, pos: e.pos, soft: x.soft };
  }
  fill(d, args, pos, what) {
    // match call arguments with fields, by position or name
    const whence = [d.name, d.pos];
    const fs = d.fields.filter(f => !f.back),
      out = new Map();
    let i = 0,
      named = false;
    for (const a of args) {
      let f;
      if (a.mut) this.err('`mut` only goes in calls to functions', a.pos);
      if (a.name) {
        named = true;
        f = fs.find(x => x.name === a.name);
        if (!f) {
          const g = near(
            a.name,
            fs.map(x => x.name),
          );
          const bk = d.fields.find(x => x.name === a.name && x.back);
          this.err(
            `${what} has no field \`${a.name}\``,
            a.pos,
            bk
              ? `\`${a.name}\` fills itself in from \`${bk.back.table}.${bk.back.field}\``
              : g
                ? `did you mean \`${g}\`?`
                : undefined,
            whence,
          );
        }
      } else {
        if (named) this.err('give the remaining values by name too', a.pos);
        f = fs[i++];
        if (!f) this.err(`${what} has only ${fs.length} field${fs.length === 1 ? '' : 's'}`, a.pos, undefined, whence);
      }
      if (out.has(f)) this.err(`\`${f.name}\` is given twice`, a.pos);
      const see = [f.name, f.pos];
      out.set(
        f,
        this.fit(
          this.because(f.t, see, () => this.ex(a.e, f.t)),
          f.t,
          a.e.pos,
          see,
        ),
      );
    }
    const missing = [],
      order = [...out.keys()];
    const vals = fs.map(f => {
      if (out.has(f)) return out.get(f);
      this.default(d, f);
      if (f.broken) this.echo();
      if (f.def) {
        for (const s of f.strikes ?? []) this.strikes.push({ ...s, ...this.here() });
        for (const c of f.made ?? []) this.made.push({ ...c, ...this.here() });
        return f.def;
      }
      if (f.t.k === 'opt') return { h: 'None', t: f.t };
      if (f.t.k === 'list') return { h: 'List', items: [], t: f.t };
      missing.push(f.name);
      return null;
    });
    if (missing.length)
      this.err(
        `${what} needs ${missing.map(m => '`' + m + '`').join(', ')}`,
        pos,
        `for example \`${missing[0]}: ...\``,
        [missing[0], fs.find(f => f.name === missing[0]).pos],
      );
    return { vals, order: order.map(f => fs.indexOf(f)) };
  }
  noTable(name, pos, more = '') {
    const d = this.types.get(name),
      g = d
        ? null
        : near(
            name,
            this.tables.map(t => t.name),
          ) || this.unused(this.tables.map(t => t.name));
    this.err(
      `there is no table called \`${name}\``,
      pos,
      d ? `\`${name}\` is ${d.k === 'enum' ? 'an enum' : 'a struct'}${more}` : TYPE_HINTS.get(name) || like(g),
      this.placeOf(d ?? this.types.get(g)),
    );
  }
  placeOf(d) {
    return d?.pos ? [d.name, d.pos] : null;
  }
  eNew(e) {
    const d = this.types.get(e.table);
    if (d?.k !== 'table') this.noTable(e.table, e.pos, ', and its values are made without `new`');
    const { vals, order } = this.fill(d, e.args, e.pos, `\`${d.name}\``);
    return { h: 'New', table: d, vals, order, t: this.ty.link(d), pos: e.pos };
  }
  // if / match as statement or value
  // An empty list in a branch has the type of the lists in the other branches. If all are empty, only a branch around
  // this one may know it (`open`).
  merge(bs, want, poss, open) {
    let t = null;
    bs.forEach((b, i) => {
      if (b.val)
        this.passable(
          b.val,
          b.val.pos ?? poss[i],
          "a branch can't give",
          b.t.k === 'back'
            ? `choose the row first, and write \`.${b.val.f?.name}\` after that: \`(if ... { a } else { b }).${b.val.f?.name}\``
            : 'use the table inside each branch',
        );
    });
    for (const b of bs) {
      if (b.t === NEVER || b.t === EMPTY) continue;
      if (!t) t = b.t;
      else if (t !== b.t) {
        if (t === NONE) t = b.t.k === 'opt' ? b.t : this.ty.opt(b.t);
        else if (b.t === NONE) t = t.k === 'opt' ? t : this.ty.opt(t);
        else if (b.t.k === 'opt' && b.t.of === t) t = b.t;
        else if (isFloat(b.t) && isInt(t)) t = b.t;
      }
    }
    const empty = bs.filter(b => b.val?.t === EMPTY);
    if (empty.length) {
      t ??= bs.map(b => b.val?.t).find(x => x && x !== EMPTY && x !== NEVER) ?? null; // after a mistake, every branch counts as one that never ends
      if (!t && bs.some(b => b.bad)) this.echo(); // a mistake in another branch hides what the list holds
      if (!t && open) return EMPTY;
      if (t === NONE) t = null;
      const l = t?.k === 'opt' ? t.of : t;
      if (!t)
        this.err(
          'I cannot tell what this empty list holds',
          this.hole(empty[0].val).pos,
          'write the type, for example `var xs: [int] = []`',
        );
      if (l.k !== 'list') this.err(`expected \`${tstr(t)}\`, found an empty list`, this.hole(empty[0].val).pos);
      for (const b of empty) {
        this.learn(b.val, l);
        if (b.t === EMPTY) b.t = l;
      }
    }
    t = want || t || NEVER;
    if (t === NEVER && bs.some(b => b.hurt)) this.echo(); // no branch has a value, because of a mistake that has been told
    if (t === NONE) this.err('I cannot tell what kind of optional this is', poss[0]);
    bs.forEach((b, i) => {
      if (b.t !== NEVER) {
        if (!b.val && t !== UNIT) this.err(`this branch has no value, but \`${tstr(t)}\` is expected`, poss[i]);
        if (b.val) {
          b.val = this.fit(b.val, t, b.val.pos ?? poss[i]);
          b.t = t;
        }
      }
    });
    return t;
  }
  inner(h) {
    return h.h === 'If' ? [h.then, h.els] : h.h === 'Match' ? h.arms.map(a => a.b) : [];
  }
  hole(h) {
    const b = this.inner(h).find(b => b.val?.t === EMPTY);
    return b ? this.hole(b.val) : h;
  }
  learn(h, t) {
    for (const b of this.inner(h))
      if (b.val?.t === EMPTY) {
        this.learn(b.val, t);
        if (b.t === EMPTY) b.t = t;
      }
    h.t = t;
  }
  // these two are places in the data, not values
  passable(x, pos, who, hint) {
    if (x.t.k === 'back' || x.t.k === 'tableref')
      this.err(`${who} ${x.t.k === 'back' ? 'a list of back-links' : 'a whole table'}`, pos, hint);
  }
  returnable(x, pos) {
    this.passable(
      x,
      pos,
      "a function can't return",
      x.t.k === 'back' ? 'copy the rows with `[x for x in ...]`' : 'use the table by its name',
    );
  }
  eIf(e, want, asStmt, ok) {
    return this.inExpr(asStmt || ok, () => this.eIf_(e, want, asStmt));
  }
  inExpr(fine, f) {
    if (fine) return f();
    this.fx.loops.push({ expr: true });
    try {
      return f();
    } finally {
      this.fx.loops.pop();
    }
  }
  eIf_(e, want, asStmt) {
    if (!asStmt) this.fx.dead = false; // after a mistake, everything counts as out of reach, but it still has a value
    const s0 = this.save(),
      open = this.fx.open === e;
    let conds, then;
    if (!asStmt && !e.els) this.err('an `if` used as a value needs an `else`', e.pos);
    this.fx.scopes.push(new Map());
    // only the first condition can commit, so nothing is in more doubt than after it
    conds = this.conds(e.conds.slice(0, 1), true);
    const sc = this.save();
    conds.push(...this.conds(e.conds.slice(1), false));
    then = this.block(e.then, asStmt ? null : want, !asStmt);
    this.fx.scopes.pop();
    const s1 = this.save();
    this.load({ weak: sc.weak, dead: false });
    const els = e.els
      ? asStmt && e.els.length === 1 && e.els[0].k === 'ExprS' && e.els[0].e.k === 'If'
        ? this.elseIf(e.els[0].e)
        : this.block(e.els, asStmt ? null : want, !asStmt)
      : null;
    const s2 = this.save();
    this.join(s1, s2);
    const soft = asStmt ? undefined : this.softIn([then.val, els.val]),
      t = asStmt ? (this.fx.dead ? NEVER : UNIT) : this.merge([then, els], want, [e.pos, e.pos], open);
    return { h: 'If', conds, then, els, t, soft };
  }
  elseIf(e) {
    const h = this.eIf(e, undefined, true);
    return { blk: 1, ss: [{ s: 'Expr', e: h }], val: null, t: h.t, dead: h.t === NEVER };
  }
  eMatch(e, want, asStmt, ok) {
    return this.inExpr(asStmt || ok, () => this.eMatch_(e, want, asStmt));
  }
  eMatch_(e, want, asStmt) {
    if (!asStmt) this.fx.dead = false; // as for `if`
    const open = this.fx.open === e;
    this.fx.okCall = e.e;
    let x = this.ex(e.e);
    if (x.t.k === 'back' || x.t.k === 'tableref' || x.t === UNIT || x.t === NONE)
      this.err("I can't match on this", e.e.pos);
    const none = ['PNone', 'PSome', 'PWild', 'PBind'];
    if (e.arms.some(a => a.pats.some(p => p.k === 'PNone' || p.k === 'PSome'))) x = this.maybe(x);
    if (x.weak && !e.arms.some(a => a.pats.some(p => none.includes(p.k)))) x = this.insist(x, e.e.pos);
    const s0 = this.save(),
      arms = [],
      ends = [],
      seen = this.seen();
    if (!e.arms.length) this.err('`match` needs at least one arm', e.pos);
    for (const a of e.arms) {
      if (seen.all) this.err('this arm can never be reached', a.pos);
      this.load(s0);
      this.fx.scopes.push(new Map());
      const pats = a.pats.map(p => this.pat(p, x.t, a.pats.length > 1));
      for (const p of pats) if (p.p === 'bind') p.v.soft = x.soft;
      const guard = a.guard ? this.fit(this.ex(a.guard, BOOL), BOOL, a.guard.pos) : null;
      const b = this.block(a.body, asStmt ? null : want, !asStmt);
      this.fx.scopes.pop();
      arms.push({ arm: 1, pats, guard, b });
      ends.push(this.save());
      if (!guard) for (const p of pats) this.cover(p, seen);
    }
    this.exhaust(x.t, seen, e.pos);
    let st = ends[0];
    for (const s of ends.slice(1)) {
      this.join(st, s);
      st = this.save();
    }
    this.load(st);
    const soft = asStmt ? undefined : this.softIn(arms.map(a => a.b.val));
    const t = asStmt
      ? this.fx.dead
        ? NEVER
        : UNIT
      : this.merge(
          arms.map(a => a.b),
          want,
          e.arms.map(a => a.pos),
          open,
        );
    return { h: 'Match', e: x, arms, t, soft };
  }
  seen() {
    return { vs: new Set(), all: false, none: false, in: null };
  }
  always(p) {
    return p.p === 'wild' || p.p === 'bind';
  }
  cover(p, seen) {
    if (this.always(p)) seen.all = true;
    else if (p.p === 'variant' && p.subs.every(s => this.always(s))) seen.vs.add(p.vr.tag);
    else if (p.p === 'none') seen.none = true;
    else if (p.p === 'some') this.cover(p.sub, (seen.in ??= this.seen()));
    else if (p.p === 'const' && p.t === BOOL) seen.vs.add(Number(p.v.v));
  }
  exhaust(t, seen, pos) {
    const miss = this.missing(t, seen);
    if (miss.length)
      this.err(
        `this \`match\` misses ${miss.map(m => '`' + m + '`').join(', ')}`,
        pos,
        'add the missing arms, or `_ => ...` for everything else',
      );
  }
  missing(t, seen) {
    if (seen.all) return [];
    return t.k === 'enum'
      ? t.d.variants
          .filter(v => !seen.vs.has(v.tag))
          .map(v => v.name + (v.fields.length ? `(${v.fields.map(() => '_').join(', ')})` : ''))
      : t === BOOL
        ? [0, 1].filter(b => !seen.vs.has(b)).map(b => (b ? 'true' : 'false'))
        : t.k === 'opt'
          ? [
              ...(seen.none ? [] : ['none']),
              ...(!seen.in ? ['some(_)'] : this.missing(t.of, seen.in).map(m => (m === '_' ? 'some(_)' : m))),
            ]
          : ['_'];
  }
  pat(p, t, noBind) {
    switch (p.k) {
      case 'PWild':
        return { p: 'wild' };
      case 'PBind':
        if (noBind) this.err("names can't be used together with `|`", p.pos);
        if (p.n !== '_' && this.fx.scopes.at(-1).has(p.n))
          this.err(`\`${p.n}\` is listed twice`, p.pos, "write `_` for what you don't need");
        return { p: 'bind', v: this.declare(p.n, t, p.pos) };
      case 'PNone':
        if (t.k !== 'opt') this.err(`\`${tstr(t)}\` is never \`none\``, p.pos);
        return { p: 'none' };
      case 'PSome':
        if (t.k !== 'opt') this.err(`\`${tstr(t)}\` is never \`none\``, p.pos, 'match the value directly');
        return { p: 'some', sub: this.pat(p.sub, t.of, noBind) };
      case 'PLit': {
        const v = this.fit(this.ex(p.e, t.k === 'opt' ? t.of : t), t.k === 'opt' ? t.of : t, p.pos);
        const c = { p: 'const', v, t: v.t };
        return t.k === 'opt' ? { p: 'some', sub: c } : c;
      }
      case 'PVar': {
        if (t.k === 'opt') {
          if (
            /^(Some|None|Just|Nothing|Ok|Err)$/.test(p.n) &&
            !(t.of.k === 'enum' && t.of.d.variants.some(x => x.name === p.n))
          )
            this.err(
              `\`${tstr(t)}\` has no variant \`${p.n}\``,
              p.pos,
              'the arms are `none => ...`, and a name for the value if there is one: `x => ...`',
            );
          return { p: 'some', sub: this.pat(p, t.of, noBind) };
        }
        if (t.k !== 'enum') this.err(`\`${tstr(t)}\` has no variants`, p.pos);
        const v = t.d.variants.find(x => x.name === p.n);
        if (!v || (p.en && this.types.get(p.en) !== t.d)) {
          const g = near(
            p.n,
            t.d.variants.map(x => x.name),
          );
          this.err(
            `\`${t.d.name}\` has no variant \`${p.n}\``,
            p.pos,
            g ? `did you mean \`${g}\`?` : `it has: ${t.d.variants.map(x => x.name).join(', ')}`,
          );
        }
        if (p.subs.length !== v.fields.length)
          this.err(
            `\`${v.name}\` carries ${v.fields.length} value${v.fields.length === 1 ? '' : 's'}`,
            p.pos,
            v.fields.length
              ? `\`${v.name}(${v.fields.map(f => (/^\d/.test(f.name) ? '_' : f.name)).join(', ')})\``
              : undefined,
          );
        return { p: 'variant', vr: v, et: t, subs: p.subs.map((s, i) => this.pat(s, v.fields[i].t, noBind)) };
      }
    }
  }

  // ---- places that can be changed
  canChange(v, pos) {
    if (v.mut) return;
    if (v.param !== undefined) this.changed.add(v.pos);
    this.err(
      `\`${v.name}\` can't be changed`,
      pos,
      v.param !== undefined
        ? `write \`mut ${v.name}\` in the parameter list to change the caller's value, or copy it: \`var ${v.name}2 = ${v.name}\``
        : v.loopVar
          ? 'loop variables are read-only; to change a list item write `xs[i] = ...`'
          : `declare it with \`var ${v.name} = ...\``,
      [v.name, v.pos],
    );
  }
  place(e) {
    let own = e; // the name that the place begins with
    this.aims ??= new WeakSet(); // the fields on the way, for better hints
    while (own.e && ['Field', 'Index'].includes(own.k)) {
      this.aims.add(own);
      if (own.opt) this.err('`?.` only reads, so nothing can be stored there', own.pos, 'use `if let`, or `!`');
      own = own.e;
    }
    const h = this.strong(this.ex(e), e.pos);
    this.checkPlace(h, e.pos, own);
    return h;
  }
  // A place in a variable that a `commit` may have emptied, as if its row were still there
  strong(h, pos) {
    if (h.h === 'Fld' || h.h === 'Idx') h.e = this.strong(h.e, pos);
    const v = h.h === 'Var' && h.weak ? h.v : h.h === 'Unwrap' && h.e.weak ? h.e.v : null;
    if (!v) return h;
    if (h.h === 'Var') this.doubt(v, this.gone(v.name, pos)); // otherwise `insist` has done it
    return { h: 'Var', v, weak: false, t: v.t };
  }
  checkPlace(h, pos, own) {
    if (h.h === 'Var') {
      this.canChange(h.v, pos);
      return;
    }
    if (h.h === 'Col') {
      if (h.f.key) this.err(`\`${h.f.name}\` is a key, so it can't change`, pos, 'delete the row and make a new one');
      return;
    }
    if (h.h === 'Fld' || h.h === 'Idx') return this.checkPlace(h.e, pos, own);
    if (h.h === 'Back')
      this.err(
        `\`${h.f.name}\` keeps itself up to date`,
        pos,
        `change \`${h.f.link.owner.name}.${h.f.link.name}\` instead`,
      );
    if (h.h === 'Rows' || (h.h === 'B' && h.f === 'len')) this.err("a length can't be assigned", pos);
    this.err(
      "this can't be changed",
      pos,
      h.h === 'Unwrap'
        ? 'change a copy, and store that: `var b = a!`, then `b.n = 1` and `a = b`. The rows of a `table` can be changed right here'
        : own?.k === 'Name' && this.consts.has(own.n)
          ? `a \`const\` stays as it is. If it changes, make it a \`var\`, or keep it in a \`table\``
          : undefined,
    );
  }
  root(h) {
    while (h.h === 'Fld' || h.h === 'Idx') h = h.e;
    return h;
  }
  // A function that commits gets an entry of a list to change. Then the entry has to be in the same place afterwards. But
  // a list loses the entries whose rows go, and a list in a struct goes along with it. So each value on the way counts
  staysPut(h, pos, d) {
    let within = false;
    for (let x = h; ; x = x.e) {
      within ||= x.h === 'Idx';
      if (within && this.ty.fragile(x.t))
        this.doubt(
          { t: x.t },
          new RelvaError(
            `\`${d.name}\` commits, which could take this value out of its list`,
            pos,
            'copy the value to a `var` first',
          ),
        );
      if (x.h !== 'Fld' && x.h !== 'Idx') return;
    }
  }
  // A function that commits gets a field of a row to change. It works on a copy, which goes back into the row after the
  // call. So the row has to be in its place then. And the field must hold nothing that a `commit` repairs or lets go,
  // because it would find that twice: in the row and in the copy
  rowStays(h, r, pos, d) {
    const direct = x => x === r || (x.h === 'Fld' && direct(x.e)),
      bare = t =>
        isNum(t) ||
        t === BOOL ||
        (t.k === 'opt' && bare(t.of)) ||
        (t.k === 'struct' && t.d.fields.every(f => bare(f.t))) ||
        (t.k === 'enum' && t.d.variants.every(v => v.fields.every(f => bare(f.t))));
    if (!direct(h) || !bare(h.t))
      this.err(
        `\`${d.name}\` commits, so it can't change a text, a list or a link right in a row`,
        pos,
        'copy the value to a `var`, call, and store it back',
      );
    this.doubt(
      { t: this.ty.link(r.f.owner) },
      new RelvaError(
        `\`${d.name}\` commits, which could delete the row this value lives in`,
        pos,
        'copy the value to a `var` first',
      ),
    );
  }
  // the fields of a struct that lead to a place, such as `.a.b.`, up to the first index: nobody knows which entry that is
  pathOf(h) {
    const up = h.h === 'Fld' || h.h === 'Idx' ? this.pathOf(h.e) : '.';
    return h.h === 'Fld' && !up.endsWith('[')
      ? `${up}${h.f.name}.`
      : h.h === 'Idx' && !up.endsWith('[')
        ? up + '['
        : up;
  }

  // ---- calls
  eCall(e, want, asStmt, ok) {
    let { f, args } = e,
      name = f.n;
    if (f.k === 'Field') {
      if (f.e.k === 'Name' && upper(f.e.n) && this.types.get(f.e.n)?.k === 'enum') {
        const d = this.types.get(f.e.n),
          v = d.variants.find(x => x.name === name);
        if (!v) this.err(`\`${d.name}\` has no variant \`${name}\``, f.pos);
        return this.variant(v, args, e.pos);
      }
      if (f.opt) this.err('`?.` works on fields, not calls', f.pos, 'use `if let`');
      if (
        f.e.k === 'Name' &&
        /^[Mm]ath$/.test(f.e.n) &&
        !this.seek(f.e.n) &&
        !this.consts.has(f.e.n) &&
        !this.types.has(f.e.n)
      )
        this.err(`there is nothing called \`${f.e.n}\` here`, f.e.pos, `the functions stand alone: \`${name}(...)\``);
      args = [{ name: null, mut: false, e: f.e, recv: true, pos: f.e.pos }, ...args];
    }
    if (upper(name)) {
      const v = this.pickVariant(name, want, e.pos);
      if (v) return this.variant(v, args, e.pos);
      const d = this.named(name);
      if (d?.k === 'struct') {
        const { vals, order } = this.fill(d, args, e.pos, `\`${name}\``);
        return { h: 'Struct', vals, order, t: this.ty.struct(d) };
      }
      if (d?.k === 'table')
        this.err(`rows are made with \`new\``, e.pos, `write \`new ${name}(...)\``, [d.name, d.pos]);
      const small = name[0].toLowerCase() + name.slice(1),
        known = this.fns.has(small) || BUILTINS.has(small);
      this.err(
        `there is nothing called \`${name}\``,
        e.pos,
        like(near(name, [...this.types.keys(), ...this.variants.keys()]) || (known && small)) || CALL_HINTS.get(name),
      );
    }
    const d = this.fnOf(f);
    if (d) return this.callFn(d, args, e, ok);
    if (BUILTINS.has(name))
      try {
        return this.builtin(name, args, e, want);
      } catch (x) {
        if (x instanceof RelvaError && this.fns.has(name))
          x.hint = `after a dot, \`${name}\` is the built-in one. Yours is called like this: \`${name}(...)\``;
        throw x;
      }
    const v = this.seek(name);
    if (v)
      this.err(
        `\`${name}\` is a value, not a function`,
        e.pos,
        v.t.k === 'list' || v.t === TEXT ? `one of its values is \`${name}[0]\`` : undefined,
        [name, v.pos],
      );
    const hint = (f.k === 'Field' ? METHOD_HINTS : CALL_HINTS).get(name),
      own = near(name, this.fns.keys()) || (hint ? null : this.unused(this.fns.keys()));
    this.err(
      `there is no function called \`${name}\``,
      e.pos,
      like(own) || hint || like(near(name, BUILTINS)),
      own && [own, this.fns.get(own).pos],
    );
  }
  variant(v, args, pos) {
    const { vals, order } = this.fill({ fields: v.fields, name: v.name, pos: v.ast.pos }, args, pos, `\`${v.name}\``);
    return { h: 'Variant', vr: v, args: vals, order, t: this.ty.enum(v.en) };
  }
  callFn(d, args, e, ok) {
    const out = [],
      ts = [],
      call = { d, to: null, ...this.here() };
    this.made.push(call);
    if (args.length !== d.params.length || args.some(a => a.name && !d.params.some(p => p.name === a.name))) {
      const bad = args.find(a => a.name && !d.params.some(p => p.name === a.name));
      this.err(
        bad
          ? `\`${d.name}\` has no parameter \`${bad.name}\``
          : `\`${d.name}\` takes ${d.params.length} value${d.params.length === 1 ? '' : 's'}, but got ${args.length}`,
        bad ? bad.pos : e.pos,
        `\`${d.name}(${d.params.map(p => (p.mut ? 'mut ' : '') + p.name).join(', ')})\``,
      );
    }
    const roots = [],
      place = (a, i) => (a.name ? d.params.findIndex(p => p.name === a.name) : i),
      // values with names run in the order of the parameters, so that is also the order to look at them
      given = args.map((a, i) => [a, place(a, i)]).sort((a, b) => a[1] - b[1]);
    given.forEach(([a, j]) => {
      const p = d.params[j],
        pt = p.type ? this.within(d.mod, () => this.type(p.type)) : undefined;
      if (out[j]) this.err(`\`${p.name}\` is given twice`, a.pos);
      if (p.mut) {
        if (!a.mut && !a.recv) this.err(`\`${d.name}\` changes this value`, a.pos, `say so at the call: \`mut ...\``);
        const h = this.place(a.e);
        if (pt && h.t !== pt) this.err(`expected \`${tstr(pt)}\`, found \`${tstr(h.t)}\``, a.pos);
        if (pt && this.root(h).h === 'Var') this.empty(this.root(h).v, { t: pt });
        const r = this.root(h),
          x = { of: r.h === 'Var' ? r.v : r.f, path: this.pathOf(h) };
        // two different fields of one struct are fine
        if (roots.some(y => y.of === x.of && (y.path.startsWith(x.path) || x.path.startsWith(y.path))))
          this.err("the same value can't be changed through two parameters at once", a.pos);
        roots.push(x);
        if (r.h === 'Col' && this.commits.get(d)) this.rowStays(h, r, a.pos, d);
        if (this.commits.get(d)) this.staysPut(h, a.pos, d);
        out[j] = { arg: 1, mut: true, e: h };
        ts[j] = h.t;
        return;
      }
      if (a.mut && this.changed.has(p.pos) && this.errors.length) this.echo(); // it should, and the function has been told
      if (a.mut) this.err(`\`${d.name}\` doesn't change this value`, a.pos, 'remove `mut`');
      const see = [d.name, d.pos];
      let h = this.because(pt, see, () => this.ex(a.e, pt));
      if (pt) h = this.fit(h, pt, a.e.pos, see);
      else {
        if (h.t === NONE) this.err('I cannot tell what kind of optional this is', a.pos);
        if (h.t.k === 'back' || h.t.k === 'tableref' || h.t === UNIT)
          this.err(
            "this can't be passed to a function",
            a.pos,
            h.t.k === 'back' ? 'pass the row, or copy the links with `[x for x in ...]`' : undefined,
          );
      }
      out[j] = { arg: 1, e: h };
      ts[j] = h.t === NEVER && pt ? pt : h.t;
    });
    let inst;
    try {
      inst = this.instance(
        d,
        ts,
        e.pos,
        out.map(a => a.e.soft),
      );
    } catch (er) {
      if (d.params.every(p => p.type) || !(er instanceof RelvaError) || er.whole) throw er;
      er.message += ` (while using \`${d.name}\` with ${ts.map(t => '`' + tstr(t) + '`').join(', ')})`;
      throw er;
    }
    call.to = inst;
    if (inst.bad) this.echo();
    out.forEach((a, i) => {
      const v = a.mut && this.root(a.e).v;
      if (v?.soft && (this.empties.has(inst.params[i].pos) || (inst.commits && !d.params[i].type)))
        this.empties.add(v.pos);
    });
    if (inst.soft) this.asks.add(inst.soft);
    const h = { h: 'Call', fn: inst, args: out, t: inst.ret, pos: e.pos, soft: inst.soft };
    if (inst.commits) {
      if (!ok)
        this.err(
          `\`${d.name}\` commits, so it needs a line of its own`,
          e.pos,
          `\`let x = ${d.name}(...)\` first, then use \`x\``,
        );
      h.roots = this.onCommit(e.pos, `\`${d.name}\` commits, so it`);
      // What the function had to hand back whole is there again. Checking it stays allowed, as it was needed up to 0.17
      for (const a of out) if (a.mut && a.e.h === 'Var' && this.fx.weak.has(a.e.v)) this.fx.weak.set(a.e.v, false);
    }
    return h;
  }
  builtin(n, args, e, want) {
    const pos = e.pos,
      A = args.map(a => a.e),
      need = (k, sig) => {
        if (args.length === k) return;
        const own = args[0]?.recv ? 1 : 0, // the `xs` of `xs.pop()` isn't one that somebody would count
          takes = k > own ? `${k - own} value${k - own === 1 ? '' : 's'}` : 'nothing';
        this.err(`\`${n}\` takes ${takes}, but got ${args.length - own}`, pos, sig);
      };
    const bad = args.find(a => a.name || (a.mut && !LISTMUT.hasOwnProperty(n)));
    if (bad) this.err(bad.name ? `\`${n}\` has no named parameters` : 'remove `mut`', bad.pos);
    const arg = (i, t) => this.fit(this.ex(A[i], t), t, A[i].pos),
      B = (f, as, t, more) => ({ h: 'B', f, args: as, t, pos, ...more });
    if (BASE[n]) {
      need(1);
      const t = BASE[n];
      if (t === TEXT) {
        const x = this.ex(A[0]);
        this.showable(x, A[0].pos);
        return x.t === TEXT ? x : { h: 'Interp', parts: [{ e: x, fmt: null }], t: TEXT };
      }
      const x = this.ex(A[0]);
      if (!(isNum(x.t) || (x.t === BOOL && isInt(t))) || t === BOOL)
        this.err(
          `I can't turn \`${tstr(x.t)}\` into \`${n}\``,
          pos,
          x.t === TEXT && isNum(t) ? `use \`.to_${isInt(t) ? 'int' : 'float'}()\`, which can fail` : undefined,
        );
      return x.t === t ? { ...x, lit: false } : { h: 'Cast', e: x, t };
    }
    if (n === 'print') {
      const xs = A.map(a => {
        const x = this.ex(a);
        this.showable(x, a.pos);
        return x;
      });
      return { h: 'Print', args: xs, t: UNIT };
    }
    if (n === 'fail') {
      need(1);
      return { h: 'Fail', e: arg(0, TEXT), t: NEVER, pos };
    }
    if (n === 'assert') {
      if (args.length < 1 || args.length > 2) need(1);
      return { h: 'Assert', c: arg(0, BOOL), e: args[1] ? this.perhaps(() => arg(1, TEXT)) : null, t: UNIT, pos };
    }
    if (n === 'len') {
      need(1);
      const x = this.ex(A[0]);
      if (!(x.t.k === 'list' || x.t === TEXT || x.t.k === 'back' || x.t.k === 'tableref'))
        this.err(`\`${tstr(x.t)}\` has no length`, pos);
      return this.len(x);
    }
    if (n === 'doomed' && !A.length) return { h: 'Doomeds', t: this.ty.list(this.ty.struct(this.doom)), pos };
    if (n === 'doomed') {
      need(
        1,
        '`doomed(row)` is true once the row was deleted but not yet committed, and `doomed()` counts such rows for every table',
      );
      const x = this.ex(A[0]);
      if (x.weak) this.fit(x, x.t.of, A[0].pos); // the row may be gone already, and this says so
      if (x.t.k === 'opt' && x.t.of.k === 'link') {
        // an empty link is not doomed
        const v = this.scoped(() => this.declare('_opt', x.t.of, pos)),
          is = val => ({ blk: 1, ss: [], val, t: BOOL });
        return {
          h: 'If',
          conds: [{ cond: 1, v, e: x }],
          then: is({ h: 'Doomed', e: { h: 'Var', v, t: v.t }, t: BOOL }),
          els: is({ h: 'Const', v: 0, t: BOOL }),
          t: BOOL,
        };
      }
      if (x.t.k !== 'link') this.err('`doomed` needs a row', pos);
      return { h: 'Doomed', e: x, t: BOOL };
    }
    if (n === 'cascade') {
      need(0, '`cascade()` marks every row that the next `commit` would take along, and says how many it marked');
      return { h: 'Cascade', t: INT, pos };
    }
    if (n === 'clock') {
      need(0);
      return B('clock', [], FLOAT);
    }
    if (n === 'input') {
      need(0, 'print the question first: `input()` only reads a line');
      return B('input', [], TEXT);
    }
    if (n === 'args') {
      need(0);
      return B('args', [], this.ty.list(TEXT));
    }
    if (n === 'read_file') {
      need(1, '`read_file("name.txt")` gives a `text?`');
      return B(n, [arg(0, TEXT)], this.ty.opt(TEXT));
    }
    if (n === 'write_file' || n === 'append_file') {
      need(2, `\`${n}("name.txt", text)\` says whether it worked`);
      return B(n, [arg(0, TEXT), arg(1, TEXT)], BOOL);
    }
    if (n === 'rand') {
      need(0);
      return B('rand', [], FLOAT);
    }
    if (n === 'rand_int') {
      need(1, '`rand_int(6)` gives 0 to 5');
      return B('rand_int', [arg(0, INT)], INT);
    }
    if (n === 'seed' && !A.length) return B('seed_now', [], INT);
    if (n === 'seed') {
      need(1);
      return B('seed', [arg(0, INT)], UNIT);
    }
    if (DRAW[n]) {
      const sig = DRAW[n];
      need(sig.length);
      return B(
        n,
        sig.map((t, i) => arg(i, t)),
        n === 'touching' ? BOOL : sig.length ? UNIT : FLOAT,
      );
    }
    if (n === 'dot') {
      need(2);
      const a = this.ex(A[0]),
        v = this.ty.vecOf(a.t);
      if (!v) this.err('`dot` needs two structs made of numbers', pos);
      return B('dot', [a, arg(1, a.t)], v);
    }
    const small = as => ({
      h: 'Cast',
      e: B(
        n,
        as.map(e => ({ h: 'Cast', e, t: FLOAT })),
        FLOAT,
      ),
      t: F32,
    }); // computed as `float`, and rounded back
    if (n === 'pow' || n === 'atan2') {
      need(2);
      const as = this.level(this.ex(A[0], FLOAT), this.ex(A[1], FLOAT), pos);
      return as.every(a => a.t === F32)
        ? small(as)
        : B(
            n,
            as.map((a, i) => this.fit(a, FLOAT, A[i].pos)),
            FLOAT,
          );
    }
    if (n === 'clamp') {
      need(3, '`clamp(x, low, high)`');
      const x = this.ex(A[0], want);
      if (!isNum(x.t)) this.err('`clamp` needs numbers', pos);
      return B('clamp', [x, arg(1, x.t), arg(2, x.t)], x.t);
    }
    if (MATH1.has(n)) {
      need(1);
      let x = this.ex(A[0], n === 'abs' ? want : FLOAT);
      if (x.lit && n !== 'abs') x = this.adapt(x, FLOAT, pos);
      if (n === 'abs' ? !isNum(x.t) : !isFloat(x.t))
        this.err(
          `\`${n}\` needs a \`float\`, but this is \`${tstr(x.t)}\``,
          A[0].pos,
          isNum(x.t) ? 'convert it: `float(...)`' : undefined,
        );
      return x.t === F32 && ['sin', 'cos', 'tan', 'exp', 'ln'].includes(n) ? small([x]) : B(n, [x], x.t);
    }
    if ((n === 'min' || n === 'max') && args.length === 2) {
      let a = this.ex(A[0], want),
        b = this.ex(A[1], want);
      [a, b] = this.level(a, b, pos);
      if (a.t !== b.t || !isNum(a.t))
        this.err(
          `\`${n}\` needs two numbers of the same type, not \`${tstr(a.t)}\` and \`${tstr(b.t)}\``,
          pos,
          isNum(a.t) && isNum(b.t) ? this.mixed(n, a.t, b.t, want) : undefined,
        );
      return B(n, [a, b], a.t);
    }
    if (AGGS.has(n) && args.length === 1 && n !== 'first') {
      const x = this.ex(A[0]);
      if (x.t.k !== 'list' && x.t.k !== 'back' && x.t.k !== 'tableref')
        this.err(`\`${n}\` works on lists and loops`, pos, `for example \`${n}(x for x in xs)\``);
      if (n === 'count') return this.len(x);
      const nm = { k: 'Name', n: 'it', pos };
      return this.eAgg(
        { op: n, body: nm, gens: [{ vars: ['it'], src: A[0], where: null, order: [], pos }], pos },
        want,
      );
    }
    if (!A.length) this.err(`\`${n}\` needs a value to work on`, pos);
    // what changes a list with a value runs the value first, and `contains` of a `back` list its row, see below
    const later = LISTMUT[n] ? 'list' : n === 'contains' && A[0].k === 'Field' ? 'back' : null;
    let x0 = later && this.ahead(() => this.ex(A[0]));
    if (!later || x0.t.k !== later) x0 = this.ex(A[0]);
    if (x0.t.k === 'opt')
      this.err(`this might be \`none\`, so \`.${n}()\` can't be used yet`, pos, 'use `if let`, `??` or `!`');
    if (n === 'first' && (x0.t.k === 'tableref' || x0.t.k === 'back')) {
      need(1);
      return this.eAgg(
        {
          op: n,
          body: { k: 'Name', n: 'it', pos },
          gens: [{ vars: ['it'], src: A[0], where: null, order: [], pos }],
          pos,
        },
        want,
      );
    }
    if (x0.t === TEXT && TEXTFN[n]) {
      const sig = TEXTFN[n];
      need(sig.length + 1);
      const as = [x0, ...sig.map((t, i) => arg(i + 1, t))];
      return B(
        'text_' + n,
        as,
        {
          contains: BOOL,
          starts_with: BOOL,
          ends_with: BOOL,
          find: this.ty.opt(INT),
          split: this.ty.list(TEXT),
          lines: this.ty.list(TEXT),
          words: this.ty.list(TEXT),
          chars: this.ty.list(TEXT),
          to_int: this.ty.opt(INT),
          to_float: this.ty.opt(FLOAT),
        }[n] || TEXT,
      );
    }
    if (x0.t.k === 'list') {
      const t = x0.t,
        el = t.of;
      if (n === 'contains') {
        need(2);
        return B('contains', [x0, arg(1, el)], BOOL);
      }
      if (n === 'first' || n === 'last') {
        need(1);
        if (el.k === 'opt') this.err(`\`${n}\` of a list of optionals is confusing`, pos, 'index it instead');
        return B(n, [x0], this.ty.opt(el));
      }
      if (n === 'join') {
        need(2);
        if (el !== TEXT) this.err('`join` needs a list of text', pos, '`["{x}" for x in xs].join(", ")`');
        return B('join', [x0, arg(1, TEXT)], TEXT);
      }
      if (LISTMUT.hasOwnProperty(n)) {
        need(LISTMUT[n] + 1, n === 'pop' ? '`.remove(0)` takes out the first one' : undefined);
        const strong = h => {
          x0 = this.strong(h, A[0].pos);
          this.checkPlace(x0, A[0].pos);
        };
        if (!LISTMUT[n]) strong(x0);
        const P = (as, r) => {
            if (as.length) strong(this.ex(A[0])); // the place is looked at once more, after the values
            return { h: 'B', f: n, place: x0, args: as, t: r, pos };
          },
          of = this.origin(this.root(x0)),
          item = (i, t) => {
            const h = this.because(t, of, () => this.ex(A[i], t));
            this.empty(this.root(x0).v, h);
            return this.fit(h, t, A[i].pos, of);
          };
        if (n === 'push') return P([item(1, el)], UNIT);
        if (n === 'pop') {
          if (el.k === 'opt') this.err('`pop` on a list of optionals is confusing', pos);
          return P([], this.ty.opt(el));
        }
        if (n === 'insert') return P([arg(1, INT), item(2, el)], UNIT);
        if (n === 'remove') {
          const h = P([arg(1, INT)], el);
          return Object.assign(h, { soft: x0.soft });
        }
        if (n === 'extend') return P([item(1, t)], UNIT);
        if (n === 'swap') return P([arg(1, INT), arg(2, INT)], UNIT);
        if (n === 'sort' && !isNum(el) && el !== TEXT)
          this.err(`I don't know how to sort \`${tstr(el)}\``, pos, '`xs = [x for x in xs order by x.something]`');
        return P([], UNIT);
      }
    }
    if (x0.t.k === 'back' && n === 'contains') {
      need(2);
      const l = this.ty.link(x0.t.table);
      // the row in question runs first
      const row = this.fit(this.ex(A[1], l), l, A[1].pos);
      x0 = this.ex(A[0]);
      return this.compare('==', { h: 'Col', row, f: x0.f.link, t: x0.f.link.t }, x0.row, { pos, a: A[0], b: A[0] });
    }
    this.err(
      `\`${n}\` doesn't work on \`${tstr(x0.t)}\``,
      pos,
      n === 'push' && x0.t.k === 'tableref' ? `write \`new ${x0.t.name.slice(10)}(...)\`` : undefined,
    );
  }

  // ---- effects: which columns does each function read and write, and through which rows?
  // `reads`, `writes`, `news` and `dels` hold everything that happens on the way. `last` holds what is still so
  // afterwards: what a trial changes and takes back isn't in there.
  effects() {
    const list = [...this.insts.values()].filter(i => i.body);
    this.deleted = this.deletions(list.map(i => i.body));
    this.cascading = this.takesAlong(this.deleted).along; // what `cascade()` can mark
    for (const i of list) {
      i.eff = {
        reads: new Set(),
        writes: new Map(),
        news: new Set(),
        dels: new Map(),
        commits: i.commits,
        hides: null,
        prints: false,
        rand: false,
        time: false,
        heap: false,
        loads: false,
        saves: false,
        draws: false,
        asks: false,
        tries: false,
        last: nothing(),
      };
      i.own = this.collect(i.body, i);
      if (this.ty.hasHeap(i.ret)) i.own.heap = true;
    }
    for (let ch = true; ch;) {
      ch = false;
      for (const i of list) {
        const e = i.eff,
          before = size(e);
        apply(e, i.own, i);
        for (const c of i.own.calls) apply(e, this.through(c, i, i.own.quiet.has(c)), i);
        if (size(e) !== before) ch = true;
      }
    }
    function size(e) {
      let n =
        e.reads.size +
        e.news.size +
        !!e.hides +
        e.prints +
        !!e.rand +
        !!e.time +
        e.heap +
        e.loads +
        e.saves +
        e.draws +
        e.asks +
        e.tries;
      for (const s of e.writes.values()) n += s.size + 1;
      for (const s of e.dels.values()) n += s.size + 1;
      if (e.last) {
        n += e.last.news.size + e.last.prints;
        for (const k of ['writes', 'dels']) for (const s of e.last[k].values()) n += s.size + 1;
      }
      return n;
    }
    function apply(e, x) {
      x.reads.forEach(f => e.reads.add(f));
      x.news.forEach(t => e.news.add(t));
      e.prints ||= x.prints;
      e.rand ||= x.rand;
      e.time ||= x.time;
      e.heap ||= x.heap;
      e.loads ||= x.loads;
      e.saves ||= x.saves;
      e.draws ||= x.draws;
      e.asks ||= x.asks;
      e.tries ||= x.tries;
      e.hides ||= x.hides;
      if (x.last) into(e.last, x.last);
      for (const k of ['writes', 'dels'])
        for (const [f, s] of x[k]) {
          if (!e[k].has(f)) e[k].set(f, new Set());
          s.forEach(r => e[k].get(f).add(r));
        }
    }
    this.hides = list.some(i => i.eff.hides); // is there a trial with a `commit` in it?
    // which tables can ever lose rows?
    this.mortal = new Set();
    for (const i of list) for (const t of i.eff.dels.keys()) this.mortal.add(t);
    this.goAlong(this.mortal);
    // `settleDeletions` relied on that, and on what lasts. So this looks for it once more, in the finished program
    const called = new Set(list.flatMap(i => i.own.calls.map(c => c.fn))),
      real = new Set(this.starts(i => called.has(i)).filter(i => i.own));
    for (const i of real) for (const c of i.own.calls) if (!i.own.quiet.has(c)) real.add(c.fn);
    for (const t of this.goAlong(new Set([...real].flatMap(i => [...i.own.kills]))))
      if (!this.struck.has(t)) throw new Error(`rows of ${t.name} go for good, and nobody knew`);
    for (const t of this.mortal)
      if (!this.struck.has(t) && !this.tried.has(t)) throw new Error(`rows of ${t.name} go, and nobody knew`);
  }
  // adds the tables whose rows go along when the ones in `gone` lose some. Those that last can be left out
  goAlong(gone, spare) {
    for (let ch = true; ch;) {
      ch = false;
      for (const t of this.tables)
        if (!gone.has(t) && !(spare && t.lasting) && t.fields.some(f => !f.back && this.dies(f.t, gone))) {
          gone.add(t);
          ch = true;
        }
    }
    return gone;
  }
  // the tables that a `delete` or a `clear` somewhere in here names
  deletions(h, out = new Set()) {
    if (Array.isArray(h)) h.forEach(x => this.deletions(x, out));
    else if (h && typeof h === 'object') {
      if (h.s === 'Delete') out.add(h.e.t.table);
      if (h.s === 'Clear') out.add(h.table);
      for (const k in h) if (!LINKS.has(k)) this.deletions(h[k], out);
    }
    return out;
  }
  // is a value of this type lost when a row it needs is gone?
  dies(t, gone = this.mortal) {
    return t.k === 'link'
      ? gone.has(t.table)
      : t.k === 'struct'
        ? t.d.fields.some(f => this.dies(f.t, gone))
        : t.k === 'enum'
          ? t.d.variants.some(v => v.fields.some(f => this.dies(f.t, gone)))
          : false;
  }
  // or does it only lose something: an optional, or an entry of a list?
  loosens(t, gone, inside = false, seen = new Set()) {
    if (t.k === 'link') return inside && gone.has(t.table);
    const k = t.key + inside;
    if (seen.has(k)) return false;
    seen.add(k);
    return t.k === 'opt' || t.k === 'list'
      ? this.loosens(t.of, gone, true, seen)
      : t.k === 'struct'
        ? t.d.fields.some(f => this.loosens(f.t, gone, inside, seen))
        : t.k === 'enum'
          ? t.d.variants.some(v => v.fields.some(f => this.loosens(f.t, gone, inside, seen)))
          : false;
  }
  // what goes along when rows of these tables are deleted: tables that lose rows too, and fields whose links are
  // emptied
  takesAlong(tables) {
    const gone = new Set(tables),
      along = new Set(),
      own = t => t.fields.filter(f => !f.back);
    for (let ch = true; ch;) {
      ch = false;
      for (const t of this.tables)
        if (!along.has(t) && own(t).some(f => this.dies(f.t, gone))) {
          along.add(t);
          gone.add(t);
          ch = true;
        }
    }
    return { along: [...along], empties: this.tables.flatMap(own).filter(f => this.loosens(f.t, gone)) };
  }
  // effects of one call seen from the caller: parameter rows become the caller's rows. A `quiet` call sits in a trial,
  // so nothing of it lasts, except what it draws
  through(c, inst, quiet) {
    const e = c.fn.eff,
      map = s => {
        const r = new Set();
        for (const k of s) r.add(typeof k === 'number' ? this.rowRoot(c.args[k]?.e) : k);
        return r;
      },
      m = x => new Map([...x].map(([f, s]) => [f, map(s)]));
    return {
      reads: e.reads,
      news: e.news,
      prints: e.prints,
      rand: e.rand,
      time: e.time,
      heap: e.heap,
      loads: e.loads,
      saves: e.saves,
      draws: e.draws,
      asks: e.asks,
      tries: e.tries,
      hides: e.hides || (quiet && e.commits) ? c : null,
      writes: m(e.writes),
      dels: m(e.dels),
      last: quiet
        ? { ...nothing(), prints: e.draws }
        : { writes: m(e.last.writes), news: e.last.news, dels: m(e.last.dels), prints: e.last.prints },
    };
  }
  // a row reached directly through a parameter or loop variable, or '*' for "some other row"
  rowRoot(h) {
    return h?.h === 'Var' && !h.v.mut ? (h.v.param !== undefined ? h.v.param : h.v) : '*';
  }
  collect(body, inst) {
    const x = {
      reads: new Set(),
      writes: new Map(),
      news: new Set(),
      dels: new Map(),
      prints: false,
      rand: false,
      time: false,
      heap: false,
      loads: false,
      saves: false,
      draws: false,
      asks: false,
      tries: false,
      hides: null,
      last: nothing(),
      kills: new Set(), // the tables that a `delete` or a `clear` names, outside of trials
      quiet: new Set(),
      calls: [],
      readVia: [],
      sets: [],
      resizes: [],
    };
    let trial = 0;
    const put = (m, f, r) => {
        if (!m.has(f)) m.set(f, new Set());
        m.get(f).add(r);
      },
      wr = (k, f, r) => {
        put(x[k], f, r);
        if (!trial) put(x.last[k], f, r);
      };
    const wrPlace = h => {
      const r = this.root(h);
      if (r.h === 'Col') return wr('writes', r.f, this.rowRoot(r.row));
      x.sets.push(r.v);
      let p = h,
        ix = false;
      while (p !== r) {
        ix ||= p.h === 'Idx';
        p = p.e;
      }
      if (ix) x.mem = true;
      else x.resizes.push(r.v);
    };
    const go = (h, lhs) => {
      if (Array.isArray(h)) {
        h.forEach(y => go(y));
        return;
      }
      if (!h || typeof h !== 'object') return;
      if (!(h.h || h.s || h.p || h.gen || h.blk || h.cond || h.arg || h.arm || (h.e && h.fmt !== undefined))) return;
      if (h.h === 'Col') {
        x.reads.add(h.f);
        x.readVia.push({ f: h.f, r: this.rowRoot(h.row), pos: h.pos });
        go(h.row);
        return;
      }
      if (h.h === 'Back' || h.h === 'BackLen' || (h.gen && h.kind === 'back')) {
        x.reads.add(h.f.link);
        x.readVia.push({ f: h.f.link, r: '*', pos: h.pos });
      }
      if (h.h === 'Doomed') x.readVia.push({ f: h.e.t.table, r: this.rowRoot(h.e), pos: h.pos }); // the mark of a row belongs to its table, not to a field
      if (h.h === 'Doomeds') {
        const gone = new Set([...this.deleted, ...this.cascading]);
        for (const t of this.tables)
          for (const f of t.fields)
            if (!f.back && this.loosens(f.t, gone)) {
              x.reads.add(f);
              x.readVia.push({ f, r: '*', pos: h.pos });
            }
      } // it looks for links to marked rows
      if (h.h === 'Cascade') {
        // it asks every mark, follows every link that a row can't do without, and marks rows
        const gone = new Set([...this.deleted, ...this.cascading]);
        for (const t of gone) x.readVia.push({ f: t, r: '*', pos: h.pos });
        if (!trial) x.marks ??= h;
        for (const t of this.cascading) {
          wr('dels', t, '*');
          for (const f of t.fields)
            if (!f.back && this.dies(f.t, gone)) {
              x.reads.add(f);
              x.readVia.push({ f, r: '*', pos: h.pos });
            }
        }
      }
      if (!trial && (h.s === 'Delete' || h.s === 'Clear')) x.kills.add(h.s === 'Clear' ? h.table : h.e.t.table);
      if (h.h === 'Find') h.table.keys.forEach(k => x.reads.add(k));
      if (h.h === 'New') {
        x.news.add(h.table);
        if (!trial) x.last.news.add(h.table);
      }
      if (h.h === 'Print') {
        x.prints = true;
        if (!trial) x.last.prints = true;
      }
      if (h.h === 'B' && ['rand', 'rand_int', 'seed', 'seed_now', 'input', 'args'].includes(h.f)) x.rand = h.f;
      if (h.h === 'B' && h.f === 'clock') x.time = true;
      if (h.h === 'B' && h.f === 'read_file') x.loads = true;
      if (h.h === 'B' && (h.f === 'write_file' || h.f === 'append_file')) x.saves = true;
      if (h.h === 'B' && /^draw_/.test(h.f)) x.prints = x.draws = x.last.prints = true;
      if (h.h === 'B' && h.f === 'input') x.asks = true;
      if (
        ['Interp', 'Cat', 'ListCat', 'List', 'Comp', 'Fill'].includes(h.h) ||
        (h.h === 'B' && (h.place || /^text_|^slice$|^join$|^input$|^args$|^read_file$/.test(h.f)))
      )
        x.heap = true;
      if ((h.s === 'Let' || h.s === 'LetElse' || h.cond || h.p === 'bind') && h.v && h.v.t && this.ty.hasHeap(h.v.t))
        x.heap = true;
      if (
        h.h &&
        h.t?.key &&
        !['Var', 'Col', 'Fld', 'Idx', 'Text', 'None'].includes(h.h) &&
        !['tableref', 'back', 'never', 'unit', 'none'].includes(h.t.k) &&
        this.ty.hasHeap(h.t)
      )
        x.heap = true;
      if (h.h === 'Call') {
        x.calls.push(h);
        if (trial) x.quiet.add(h);
        if (h.args.some(a => a.mut && this.ty.hasHeap(a.e.t))) x.mem = true;
        for (const a of h.args) if (a.mut) wrPlace(a.e);
      }
      if (h.h === 'B' && h.place) {
        wrPlace(h.place);
      }
      if (h.s === 'Assign') {
        wrPlace(h.place);
        go(h.e);
        if (h.op) go(h.place);
        else {
          let p = h.place;
          while (p.h === 'Fld' || p.h === 'Idx') {
            if (p.h === 'Idx') go(p.i);
            p = p.e;
          }
          if (p.h === 'Col') {
            go(p.row);
          }
        }
        return;
      }
      if (h.s === 'Commit') {
        if (trial) x.hides ??= h;
        else x.commit = true;
      }
      if (h.s === 'Attempt' || h.h === 'Ahead') x.heap = x.tries = true;
      if (h.s === 'Delete') wr('dels', h.e.t.table, this.rowRoot(h.e));
      if (h.s === 'Clear') wr('dels', h.table, '*');
      const back = h.h === 'Ahead' ? 'b' : h.s === 'Attempt' && h.a.dead ? 'a' : null; // this part always ends in `reject`
      for (const k in h)
        if (!LINKS.has(k)) {
          if (k === back) trial++;
          go(h[k]);
          if (k === back) trial--;
        }
      if (h.p === 'const') go(h.v);
    };
    go(body);
    return x;
  }
  effOf(node, inst) {
    // full effects of a piece of a function, calls included
    const x = this.collect(node, inst),
      e = {
        reads: new Set(x.reads),
        writes: new Map(x.writes),
        news: new Set(x.news),
        dels: new Map(x.dels),
        prints: x.prints,
        rand: x.rand,
        time: x.time,
        heap: x.heap,
        loads: x.loads,
        saves: x.saves,
        draws: x.draws,
        asks: x.asks,
        tries: x.tries,
        hides: x.hides,
        commits: !!x.commit,
        sets: x.sets,
        resizes: x.resizes,
        mem: !!x.mem,
        marks: x.marks,
        readVia: [...x.readVia],
        calls: x.calls,
        quiet: x.quiet,
        last: into(nothing(), x.last),
      };
    for (const c of x.calls) {
      const y = this.through(c, inst, x.quiet.has(c));
      into(e.last, y.last);
      y.reads.forEach(f => {
        e.reads.add(f);
      });
      y.news.forEach(t => e.news.add(t));
      e.prints ||= y.prints;
      e.rand ||= y.rand;
      e.time ||= y.time;
      e.heap ||= y.heap;
      e.loads ||= y.loads;
      e.saves ||= y.saves;
      e.draws ||= y.draws;
      e.asks ||= y.asks;
      e.tries ||= y.tries;
      e.hides ||= y.hides;
      e.commits ||= c.fn.commits && !x.quiet.has(c);
      for (const k of ['writes', 'dels'])
        for (const [f, s] of y[k]) {
          e[k].set(f, new Set([...(e[k].get(f) || []), ...s]));
        }
      for (const r of this.readsVia(c.fn))
        e.readVia.push({ f: r.f, r: typeof r.r === 'number' ? this.rowRoot(c.args[r.r]?.e) : r.r, pos: c.pos });
    }
    return e;
  }
  readsVia(fn, seen = new Set()) {
    if (fn.via) return fn.via;
    if (seen.has(fn)) return [];
    seen.add(fn);
    const out = fn.own.readVia.map(r => ({ f: r.f, r: typeof r.r === 'number' || r.r === '*' ? r.r : '*' }));
    for (const c of fn.own.calls)
      for (const r of this.readsVia(c.fn, seen))
        out.push({
          f: r.f,
          r: typeof r.r === 'number' ? (q => (typeof q === 'number' ? q : '*'))(this.rowRoot(c.args[r.r]?.e)) : '*',
        });
    return (fn.via = out);
  }
  contracts() {
    // a link that may be missing is emptied when its row goes. In a key, that would change the key, and two rows could
    // end up with the same one Only deletions that last count, or a `commit` that is tried, which empties links as
    // well. A function that is called in trials alone deletes nothing for good, so look at those where something
    // starts: the main program, `pub`, and what nobody calls yet
    const list = [...this.insts.values()].filter(i => i.eff),
      called = new Set(list.flatMap(i => i.own.calls.map(c => c.fn))),
      lost = new Set(
        this.hides
          ? this.deleted
          : list.filter(i => i === this.main || i.decl.pub || !called.has(i)).flatMap(i => [...i.eff.last.dels.keys()]),
      ),
      gone = [...lost, ...this.takesAlong(lost).along];
    for (const t of this.tables)
      for (const f of t.fields)
        if (f.key)
          this.guard(() => {
            const of = gone.find(g => this.loosens(f.t, new Set([g])));
            if (!of) return;
            this.err(
              `\`${f.name}\` is a key, but it would lose its link when a row of \`${of.name}\` goes`,
              f.pos,
              `then two rows could end up with the same key. ${f.t.k === 'opt' && f.t.of.k === 'link' ? `Make it \`${of.name} key\`, and the row goes along` : 'Leave the `?` out, and the row goes along'}, or use something else as the key, such as a number`,
            );
          });
    for (const i of this.insts.values())
      this.guard(() => {
        if (i.decl.pure) {
          const e = i.eff,
            w = [...e.last.writes.keys()][0],
            d = [...e.last.dels.keys()][0],
            n = [...e.last.news][0];
          const why = w
            ? `changes \`${w.owner.name}.${w.name}\``
            : d
              ? `deletes from \`${d.name}\``
              : n
                ? `adds to \`${n.name}\``
                : e.saves
                  ? 'writes files'
                  : e.loads
                    ? 'reads files'
                    : e.last.prints
                      ? 'prints'
                      : e.rand
                        ? 'uses random numbers or input'
                        : e.commits
                          ? 'commits'
                          : null;
          if (why) this.err(`\`${i.name}\` is marked \`pure\`, but it ${why}`, i.decl.pos);
        }
        const visit = h => {
          if (Array.isArray(h)) return h.forEach(visit);
          if (
            !h ||
            typeof h !== 'object' ||
            !(h.s || h.h || h.blk || h.gen || h.cond || h.arg || h.arm || (h.e && h.fmt !== undefined))
          )
            return; // the last one is a value in a text
          if (h.s === 'For') this.guard(() => this.loopRules(h, i));
          if (h.h === 'Ahead') {
            const T = this.ty.rowsIn(h.t),
              made = [...this.effOf(h.b, i).news].find(t => T.has(t));
            if (made)
              this.guard(() =>
                this.err(
                  `the answer could be a row of \`${made.name}\` that this \`attempt\` adds, and that row is gone when it ends`,
                  h.pos,
                  'answer with something from the row instead, such as its key',
                ),
              );
          }
          const tried = h.s === 'Attempt' ? h.a : h.h === 'Ahead' ? h.b : null;
          if (tried)
            for (const [flag, test, does, why] of LASTING)
              if (flag !== 'draws' || !tried.dead)
                this.guard(() => {
                  const c = this.culprit(tried, flag, test);
                  if (c)
                    this.err(
                      `${c.h === 'Call' ? `\`${c.fn.name}\` ${does}, so it` : `\`${c.f}\``} can't run inside \`attempt\``,
                      c.pos,
                      why,
                    );
                });
          if (h.h === 'Call')
            for (const a of h.args)
              if (a.mut) {
                const r = this.root(a.e);
                if (r.h === 'Col' && (h.fn.eff.reads.has(r.f) || h.fn.eff.writes.has(r.f)))
                  this.guard(() =>
                    this.err(
                      `\`${h.fn.name}\` also uses \`${r.f.owner.name}.${r.f.name}\` directly, while changing it through \`mut\``,
                      h.pos,
                      'copy the value to a `var`, call, and store it back',
                    ),
                  );
              }
          for (const k in h) if (!LINKS.has(k)) visit(h[k]);
        };
        visit(i.body);
      });
  }
  // the first thing in here that does something an `attempt` could not take back
  culprit(h, flag, test) {
    if (!h || typeof h !== 'object') return null;
    if (h.h === 'B' && test.test(h.f)) return h;
    if (h.h === 'Call' && h.fn.eff[flag]) return h;
    for (const k in h)
      if (!LINKS.has(k)) {
        const r = this.culprit(h[k], flag, test);
        if (r) return r;
      }
    return null;
  }
  // Can the rows of this table loop be processed in any order, or all at once?
  independent(h, inst) {
    const e = this.effOf([h.b, h.g.where], inst),
      v = h.g.v,
      bad = (why, pos, hint) => ({ why, pos: pos ?? h.pos, hint });
    const l = e.last,
      apart = e.tries || e.heap; // `apart`: each worker gets a world of its own, so it may try things and build text and lists. What counts is what lasts
    if (e.commits) return bad('it commits');
    if (e.hides)
      return bad(
        'it tries a `commit`',
        e.hides.pos,
        "workers can't do that yet: use a plain `for`, or `cascade()` in place of the `commit`, and leave out what is `doomed(...)`",
      );
    if (l.news.size)
      return bad(
        `it adds rows to \`${[...l.news][0].name}\``,
        undefined,
        'collect what you need, then add the rows after the loop',
      );
    if (e.marks)
      return bad(
        '`cascade()` marks rows that other workers may be working on',
        e.marks.pos,
        'call it once, after the loop',
      );
    const dc = e.calls.find(c => !e.quiet.has(c) && c.fn.eff.last.dels.size);
    if (dc)
      return bad(`it calls \`${dc.fn.name}\`, which deletes rows`, dc.pos, 'put the `delete` directly in the loop');
    if (e.saves || e.loads)
      return bad(`it ${e.saves ? 'writes' : 'reads'} files`, undefined, 'do that before or after the loop');
    if (l.prints) return bad('it prints or draws, and the order would be random');
    if (e.rand === 'input' || e.rand === 'args')
      return bad(`it calls \`${e.rand}()\``, undefined, 'do that before the loop, and use what it gave you');
    if (e.rand) return bad('it uses the shared random-number generator');
    if (e.time)
      return bad(
        'it reads the clock, so the answer would depend on the timing',
        undefined,
        'call `clock()` before the loop, and use that number in it',
      );
    if (apart && l.dels.size)
      return bad(
        `it deletes rows, and it also ${e.tries ? 'tries things in an `attempt`' : 'builds text or lists'}`,
        undefined,
        'ask in one loop and note the answer in a field, then delete in another loop',
      );
    for (const [f, s] of l.writes) {
      if ([...s].some(r => r !== v))
        return bad(
          `it changes \`${f.owner.name}.${f.name}\` on rows other than \`${v.name}\``,
          undefined,
          `two workers could write the same row: change only \`${v.name}\`, or use a plain \`for\``,
        );
      if (f.chain) return bad(`it re-links \`${f.owner.name}.${f.name}\`, which has back-links`);
      if (!f.t || this.ty.hasHeap(f.t))
        return bad(
          `it changes text or lists in \`${f.owner.name}.${f.name}\``,
          undefined,
          'a worker can hand back numbers, bools and links',
        );
      const r = e.readVia.find(q => q.f === f && q.r !== v);
      if (r)
        return bad(
          `it changes \`${f.owner.name}.${f.name}\` while also reading it from other rows`,
          r.pos,
          'the answer would depend on timing: write to a second field, then copy it over in another loop',
        );
    }
    for (const [t, s] of l.dels) {
      if ([...s].some(r => r !== v)) return bad(`it deletes rows other than \`${v.name}\``);
      const r = e.readVia.find(q => q.f === t && q.r !== v);
      if (r)
        return bad(
          `it deletes rows of \`${t.name}\` while also asking whether other rows are doomed`,
          r.pos,
          'the answer would depend on timing: ask in one loop, and delete in another',
        );
    }
    return { ok: true, eff: e, apart };
  }
  loopRules(h, inst) {
    if (h.g.kind === 'back') {
      const e = this.effOf([h.g.where, h.b], inst);
      if (e.writes.has(h.g.f.link))
        this.err(
          `this loop walks \`${h.g.f.owner.name}.${h.g.f.name}\` and changes \`${h.g.f.link.owner.name}.${h.g.f.link.name}\` at the same time`,
          h.pos,
          `copy the rows first: \`for x in [x for x in ...${h.g.f.name}] { ... }\``,
        );
    }
    if (h.g.kind !== 'table') return;
    const r = this.independent(h, inst);
    h.apart = h.par && !!r.apart;
    h.indep = !!r.ok && !r.apart && (h.par || (!r.eff.dels.size && !r.eff.mem));
    if (!h.par) return;
    if (!r.ok) this.err(`this loop can't run in parallel: ${r.why}`, r.pos, r.hint);
    // outer variables may only be folded into with += min= style updates
    const inner = new Set();
    const decl = x => {
      if (Array.isArray(x)) return x.forEach(decl);
      if (!x || typeof x !== 'object') return;
      if (x.s === 'Let' || x.s === 'LetElse' || x.cond || x.gen || x.p === 'bind') {
        if (x.v) inner.add(x.v);
        if (x.iv) inner.add(x.iv);
      }
      for (const k in x) if (!LINKS.has(k)) decl(x[k]);
    };
    decl([h.b, h.g.where]);
    inner.add(h.g.v);
    const red = new Map(),
      reads = new Set();
    let deep = 0;
    const scan = x => {
      if (Array.isArray(x)) return x.forEach(scan);
      if (!x || typeof x !== 'object' || !(x.s || x.h || x.blk || x.gen || x.cond || x.arg || x.arm || x.p)) return;
      if (x.s === 'Break' && !deep)
        this.err("`break` can't be used in a `par for`", x.pos, 'other workers would already be past that point');
      if (x.s === 'Return') this.err("`return` can't be used in a `par for`", x.pos);
      if (x.s === 'While' || x.s === 'For') {
        deep++;
        for (const k in x) if (!LINKS.has(k)) scan(x[k]);
        deep--;
        return;
      } // a `break` in here only leaves this loop
      if (x.s === 'Assign' && this.root(x.place).h === 'Var') {
        const v = this.root(x.place).v;
        if (!inner.has(v)) {
          if (x.place.h !== 'Var' || x.op !== '+' || !isNum(v.t))
            this.err(
              `workers can't share \`${v.name}\``,
              x.pos,
              ['min', 'max'].includes(x.e.f) && x.place.h === 'Var'
                ? `without a loop it works: \`${v.name} = ${x.e.f}(${v.name}, ${x.e.f}(... for ... in ...) ?? ${v.name})\``
                : `the only shared update allowed is \`${v.name} += ...\``,
            );
          red.set(v, '+');
          scan(x.e);
          return;
        }
      }
      if (x.arg && x.mut) {
        const r = this.root(x.e);
        if (r.h === 'Var' && !inner.has(r.v))
          this.err(
            `workers can't share \`${r.v.name}\``,
            x.e.pos,
            isNum(r.v.t)
              ? `the only shared update allowed is \`${r.v.name} += ...\`, written in the loop itself`
              : 'keep it in a field of the row, and add it up after the loop',
          );
      }
      if (x.h === 'Var' && !inner.has(x.v)) reads.add(x.v);
      for (const k in x) if (!LINKS.has(k)) scan(x[k]);
    };
    scan([h.b, h.g.where]);
    for (const v of red.keys())
      if (reads.has(v)) this.err(`workers can't read \`${v.name}\` while they are adding to it`, h.pos);
    for (const v of r.eff.sets)
      if (!inner.has(v) && !red.has(v))
        this.err(
          `workers can't share \`${v.name}\``,
          h.pos,
          'keep the answer in a field of the row, and collect it after the loop',
        );
    h.red = [...red.keys()];
  }
}

// what stays changed after a piece of code: at first nothing, and then what its parts add to it
const nothing = () => ({ writes: new Map(), news: new Set(), dels: new Map(), prints: false });
function into(all, x) {
  x.news.forEach(t => all.news.add(t));
  all.prints ||= x.prints;
  for (const k of ['writes', 'dels'])
    for (const [f, s] of x[k]) {
      if (!all[k].has(f)) all[k].set(f, new Set());
      s.forEach(r => all[k].get(f).add(r));
    }
  return all;
}
// for every function: what it touches, what its deletions take along, and what it only tries
export function describeEffects(ck) {
  const of = t => t.label.slice(t.name.length),
    nm = f => `${f.owner.name}.${f.name}${of(f.owner)}`,
    tn = t => t.label,
    out = [];
  for (const i of ck.insts.values()) {
    if (!i.eff) continue;
    const e = i.eff,
      l = e.last,
      w = [...l.writes.keys()].map(nm).sort(),
      r = [...e.reads]
        .filter(f => !l.writes.has(f))
        .map(nm)
        .sort();
    const go = ck.takesAlong(l.dels.keys()),
      only = (all, some) => [...all].filter(x => !some.has(x)),
      tries = [
        ...only(e.writes.keys(), l.writes).map(nm).sort(),
        ...only(e.news, l.news)
          .map(t => 'new ' + tn(t))
          .sort(),
        ...only(e.dels.keys(), l.dels)
          .map(t => 'delete ' + tn(t))
          .sort(),
        ...(e.hides ? ['commit'] : []),
      ];
    out.push({
      name: i.decl.top ? 'program' : i.name,
      sig: i.params.map(p => tstr(p.t)).join(', '),
      reads: r,
      writes: w,
      adds: [...l.news].map(tn).sort(),
      deletes: [...l.dels.keys()].map(tn).sort(),
      along: go.along.map(tn).sort(),
      empties: go.empties.map(nm).sort(),
      tries,
      commits: e.commits,
      loads: e.loads,
      saves: e.saves,
      prints: l.prints,
      random: !!e.rand,
      pure: !w.length && !l.news.size && !l.dels.size && !e.commits && !l.prints && !e.rand && !e.loads && !e.saves,
    });
  }
  return out;
}
export function effectText(e) {
  const list = (what, xs) => (xs.length ? `\n  ${what.padEnd(9)}${xs.join(', ')}` : '');
  return `${e.name}(${e.sig})${e.pure ? '  pure' : ''}${list('reads', e.reads)}${list('changes', e.writes)}${list('adds', e.adds)}${list('deletes', e.deletes)}${list('with it', e.along)}${list('empties', e.empties)}${list('tries', e.tries)}${e.tries.length ? ' (and takes it back)' : ''}${e.commits ? '\n  commits' : ''}${e.loads ? '\n  reads files' : ''}${e.saves ? '\n  writes files' : ''}`;
}
