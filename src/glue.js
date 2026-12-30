// This half of the file is the same for every program. The compiler wrote what is above it.
// the program stopped with an error, for example at an index outside a list
export class Stopped extends Error {
  name = 'Stopped';
}
// the row was deleted, but JavaScript still used it
export class Gone extends Error {
  name = 'Gone';
}

const WHY = {
  1: (a, b) => `index ${a} is outside a list of length ${b}`,
  2: () => '`!` was used on `none`',
  3: () => 'division by zero',
  5: () => 'this assert is false',
  6: () => 'a row with this key already exists',
  7: () => 'the number got too big for its type',
  8: () => 'out of memory',
  9: a => `a size or count of ${a} is not possible`,
};
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
  a_ = s => `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`;
let modules, crew;
// Rows that JavaScript forgot. One registry for all worlds, because it must never be thrown away itself: if that happens
// between finding its rows gone and telling it, Node up to 24 tells no registry anything any more
const lost = new FinalizationRegistry(({ T, place }) => T.lose(place));
// What a row knows about itself: its table, its place in the list of links in use, and its number as of the last look.
// Only `tableOf`, `number` and `forget` can see it, and no page can reach those
let tableOf, number, forget;
class Held {
  #T;
  #place;
  #n = -1;
  #seen = -1;
  constructor(T, place) {
    this.#T = T;
    this.#place = place;
  }
  static #_ =
    ((tableOf = v => (typeof v === 'object' && v !== null && #T in v ? v.#T : null)),
    (number = v => {
      const now = v.#T.now;
      if (v.#seen !== now.moves && v.#place >= 0) {
        v.#n = now.where(v.#place);
        v.#seen = now.moves;
      }
      return v.#n;
    }),
    // The row is gone and never comes back, so another one can have its place
    (forget = v => {
      v.#place = v.#n = -1;
    }));
}

export async function start({
  print = line => console.log(line),
  seed,
  args = [],
  input = '',
  files = new Map(),
  workers = 0,
} = {}) {
  if (!(files instanceof Map)) throw new TypeError('start: `files` needs a Map from file names to texts');
  if (seed !== undefined && !Number.isSafeInteger(seed)) throw new TypeError('start: `seed` needs a whole number');
  if (!Number.isSafeInteger(workers) || workers < 0)
    throw new TypeError('start: `workers` needs a whole number that is not negative');
  const [runtime, program] = await (modules ??= Promise.all(
    [RUNTIME, PROGRAM].map(s => WebAssembly.compile(bytes(s))),
  ));
  let rt,
    stopped = null,
    view = null,
    rest = '',
    opened = null;
  const lines = [],
    utf8 = new TextEncoder(),
    dec = new TextDecoder('utf-8', { ignoreBOM: true }),
    out = new TextDecoder('utf-8', { ignoreBOM: true }),
    words = utf8.encode(args.map(a => a + '\0').join('')),
    typed = utf8.encode(input);
  const mem = () => (view?.buffer === rt.memory.buffer ? view : (view = new DataView(rt.memory.buffer))),
    at = (p, n) => new Uint8Array(rt.memory.buffer, p, n),
    chars = (p, n) => dec.decode(at(p, n));
  const host = {
    write(p, n) {
      const l = (rest + out.decode(at(p, n), { stream: true })).split('\n');
      rest = l.pop();
      for (const x of l) lines.push(x);
    },
    clock: () => performance.now() / 1000,
    input_len: () => typed.length,
    input_read(p) {
      at(p, typed.length).set(typed);
    },
    args_len: () => words.length,
    args_read(p) {
      at(p, words.length).set(words);
    },
    file_open(p, n) {
      const f = files.get(chars(p, n));
      opened = f === undefined ? null : utf8.encode(f);
      return opened ? opened.length : -1;
    },
    file_read(p) {
      at(p, opened.length).set(opened);
      opened = null;
    },
    file_write(p, n, t, m, append) {
      const f = chars(p, n);
      files.set(f, (append ? (files.get(f) ?? '') : '') + chars(t, m));
      return 1;
    },
    trap(code, where, a, b) {
      const line = where & 0xffffff,
        file = FILES[where >> 24];
      throw Object.assign(
        new Stopped(
          `${code === 4 ? chars(Number(a) + 8, Number(b)) : (WHY[code]?.(a, b) ?? 'the program stopped')} (line ${line} of ${file})`,
        ),
        { line, file },
      );
    },
  };
  rt = (await WebAssembly.instantiate(runtime, { host })).exports;
  const data = bytes(DATA),
    db = data.length ? rt.rt_alloc(BigInt(data.length)) : 0;
  if (data.length) at(db, data.length).set(data);
  if (TRIALS && workers > 1 && !((crew = Crew.hire(workers, crew)) && (await crew.up)))
    console.warn(
      'start: there are no workers, because ' +
        (typeof SharedArrayBuffer === 'function'
          ? 'they could not be started'
          : 'this page is not cross-origin isolated') +
        '. The program does everything on one thread',
    );
  const P = (
    await WebAssembly.instantiate(program, {
      rt,
      env: {
        db,
        split:
          TRIALS && workers > 1 && crew
            ? Crew.split(
                () => crew,
                TRIALS,
                { runtime, program, db },
                () => ({ rt, P }),
                workers,
              )
            : () => -1073741824,
      },
    })
  ).exports;

  // Everything that runs the program goes through here. `read` turns the answer into a JavaScript value. That comes
  // first, because `print` may call the program again, and then rows move
  const alive = () => {
    if (stopped) throw new Stopped(`this world stopped earlier, so it takes no more calls: ${stopped.message}`);
  };
  const why = e =>
    e instanceof Stopped || !(e instanceof RangeError || /recursion|stack/i.test(e?.message))
      ? e
      : new Stopped('too much recursion: a function kept calling itself');
  const said = () => {
      rt.rt_flush();
      if (lines.length) for (const l of lines.splice(0)) print(l);
    },
    moved = () => {
      now.moves++;
      for (const T of tables) T.old = true;
    };
  const run = (f, read) => {
    alive();
    let r,
      bad = null;
    try {
      r = f();
    } catch (e) {
      bad = stopped = why(e);
    }
    if (read && !bad)
      try {
        r = read(r);
      } catch (e) {
        bad = e;
      }
    said();
    if (bad) throw bad;
    return r;
  };

  // ---- rows. JavaScript never sees a row number: it holds a place in the list of links in use, and every `commit` repairs that list.
  // This works because JavaScript only runs while the program doesn't, so its places are always at the bottom of the
  // list.
  const NONE = 0xffffffffn,
    where = place => Number(rt.rt_root_get(place)) | 0,
    now = { moves: 0, where }; // rows move only when a function commits, so until the next one a row's number stays true
  const makeTable = t => {
    const T = {
        name: t.name,
        kind: t.kind,
        live: new Map(),
        at: new Map(),
        free: [],
        old: false,
        now,
        Row: { [t.name]: class extends Held {} }[t.name],
      },
      me = T.Row.prototype;
    T.lose = place => {
      const n = where(place);
      if (T.at.get(n) === T.live.get(place)) T.at.delete(n);
      T.live.delete(place);
      rt.rt_root_set(place, NONE);
      T.free.push(place);
    };
    const see = (name, get) =>
      Object.defineProperty(me, name, {
        get,
        set() {
          throw new TypeError(
            `JavaScript can't change \`${name}\` of ${a_(t.name)}. Let a function of the program do it`,
          );
        },
        enumerable: true,
        configurable: true,
      });
    me[Symbol.toStringTag] = t.name;
    me[Symbol.for('nodejs.util.inspect.custom')] = function (depth, options, inspect) {
      return this.gone
        ? `${t.name} (gone)`
        : depth < 0 || !t.fields.length
          ? `[${t.name}]`
          : `${t.name} ${inspect(Object.fromEntries(t.fields.map(f => [f[0], this[f[0]]])), { ...options, depth: depth - 1 })}`;
    };
    see(
      'toJSON',
      () =>
        function () {
          if (t.links.length || t.hidden.length)
            throw new TypeError(
              `${a_(t.name)} can't become JSON, because ${t.links.length ? `\`${t.links[0]}\` leads to other rows` : 'its table is private to the program'}. Let a function of the program return a struct with what you need`,
            );
          return Object.fromEntries(t.fields.map(f => [f[0], this[f[0]]]));
        },
    );
    see('gone', function () {
      return number(this) < 0;
    });
    for (const [name, door, read, done] of t.fields)
      see(name, function () {
        const r = number(this);
        if (r < 0) throw new Gone(`this ${t.name} is gone, so it has no \`${name}\` any more. Look at \`.gone\` first`);
        alive();
        const v = P[door](r);
        try {
          return read(v);
        } finally {
          if (done) P[done](v);
        }
      });
    for (const name of t.hidden)
      see(name, () => {
        throw new TypeError(
          `\`${t.name}\` is private to the program, so JavaScript can't read \`${name}\`. Write \`pub\` in front of the table to allow it`,
        );
      });
    return T;
  };
  const row = (i, n) => {
    if ((n |= 0) < 0) return null;
    const T = tables[i];
    if (T.old) {
      T.at.clear();
      for (const [place, ref] of T.live) {
        const r = where(place);
        if (r >= 0) T.at.set(r, ref);
        else {
          // Without this, every commit would go through all rows that were ever here, until the garbage is collected
          T.live.delete(place);
          const x = ref.deref();
          if (x) {
            forget(x);
            lost.unregister(x);
            T.free.push(place);
          }
        }
      }
      T.old = false;
    } // a commit moved rows. Of two objects for one row, the newer one comes later, and the older one is garbage
    const same = T.at.get(n)?.deref();
    if (same) return same;
    let place = T.free.pop();
    if (place === undefined) {
      place = rt.rt_root_count();
      rt.rt_root_push(T.kind, BigInt(n));
    } else rt.rt_root_set(place, BigInt(n));
    const x = new T.Row(T, place),
      ref = new WeakRef(x);
    T.live.set(place, ref);
    T.at.set(n, ref);
    lost.register(x, { T, place }, x);
    return Object.preventExtensions(x); // what a page hangs on a row would vanish with the object, so it isn't allowed
  };
  const text = p => (p ? chars(p + 8, mem().getInt32(p + 4, true)) : ''),
    int = v => {
      const n = Number(v);
      if (!Number.isSafeInteger(n)) throw new RangeError(`${v} is too large for a JavaScript number`);
      return n;
    };
  const long = a => {
    const V = mem(),
      n = V.getInt32(a + 4, true) * 4294967296 + V.getUint32(a, true);
    return Number.isSafeInteger(n) ? n : int(V.getBigInt64(a, true));
  };

  // ---- from JavaScript to the program. A value that doesn't fit is an error, and nothing is converted silently.
  // `at` says where in the value we are. The lists, structs and enums around it put their own part in front, and the
  // door makes the error (see `inside` and `world`).
  const made = [],
    block = n => {
      const p = rt.rt_alloc(BigInt(n));
      made.push(p, n);
      return p;
    },
    misfit = (at, text, Kind = TypeError) => {
      throw { at, text, Kind };
    },
    wrong = (at, want, v) => misfit(at, ` needs ${want}, but got ${shown(v)}`);
  const shown = v =>
    v === null
      ? 'null'
      : Array.isArray(v)
        ? 'a list'
        : typeof v === 'function'
          ? 'a function'
          : typeof v === 'object'
            ? tableOf(v)
              ? a_(tableOf(v).name) + (tables.includes(tableOf(v)) ? '' : ' of another world')
              : 'an object'
            : typeof v === 'string'
              ? JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v)
              : typeof v === 'bigint'
                ? `${v}n`
                : String(v);
  const tools = {
    mem,
    text,
    int,
    long,
    row,
    wrong,
    inside(x, at) {
      if (x?.Kind) x.at = at + x.at;
      return x;
    },
    toInt: (v, at) =>
      (typeof v === 'number' && Number.isSafeInteger(v)) || (typeof v === 'bigint' && BigInt.asIntN(64, v) === v)
        ? BigInt(v)
        : wrong(at, 'a whole number', v),
    toWhole: (v, at) =>
      Number.isSafeInteger(v) || (typeof v === 'bigint' && BigInt.asIntN(64, v) === v)
        ? v
        : wrong(at, 'a whole number', v),
    // the same as setBigInt64, in two halves
    put(V, a, v) {
      if (typeof v === 'bigint') V.setBigInt64(a, v, true);
      else {
        V.setInt32(a, v, true);
        V.setInt32(a + 4, Math.floor(v / 4294967296), true);
      }
    },
    toI32: (v, at) => (typeof v === 'number' && v === (v | 0) ? v : wrong(at, 'a whole number of at most 32 bits', v)),
    toByte: (v, at) => (typeof v === 'number' && v === (v & 255) ? v : wrong(at, 'a whole number from 0 to 255', v)),
    toFloat: (v, at) => (typeof v === 'number' ? v : wrong(at, 'a number', v)),
    toBool: (v, at) => (v === true ? 1 : v === false ? 0 : wrong(at, 'true or false', v)),
    toText(v, at_) {
      if (typeof v !== 'string') wrong(at_, 'text', v);
      const n = v.length;
      if (!n) return 0;
      let p,
        k = 0,
        b;
      if (n < 64) {
        while (k < n && v.charCodeAt(k) < 128) k++;
        if (k === n) {
          p = block(8 + n);
          const V = mem();
          V.setInt32(p, 1, true);
          V.setInt32(p + 4, n, true);
          for (k = 0; k < n; k++) V.setUint8(p + 8 + k, v.charCodeAt(k));
          return p;
        }
      } // most texts are short and simple
      if (/\p{Surrogate}/u.test(v)) wrong(at_, 'text without broken characters', v);
      b = utf8.encode(v);
      p = block(8 + b.length);
      mem().setInt32(p, 1, true);
      mem().setInt32(p + 4, b.length, true);
      at(p + 8, b.length).set(b);
      return p;
    },
    toRow(i, v, at) {
      const T = tableOf(v);
      if (!T || T !== tables[i]) wrong(at, a_(tables[i].name), v);
      const n = number(v);
      return n < 0 ? misfit(at, `: this ${T.name} is gone`, Gone) : n;
    },
    lost: (i, v) => tableOf(v) === tables[i] && number(v) < 0, // a row that is gone counts as none, as it would in a table
    shape: (v, want) => (typeof v === 'object' && v && !Array.isArray(v) ? v : wrong('', want, v)),
    odd: (v, k, name) =>
      tableOf(v) ? misfit('', `: ${name} is not the same as ${shown(v)}`) : misfit('', `: ${name} has no \`${k}\``),
    many: (v, at) =>
      Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView)) ? v.length : wrong(at, 'a list', v),
    list(n, stride) {
      const p = block(8 + n * stride),
        V = mem();
      V.setInt32(p, n, true);
      V.setInt32(p + 4, n, true);
      return p;
    },
    // for the short way
    ready: () => !stopped && !taking,
    place: (i, v) => (tableOf(v) === tables[i] ? number(v) : -1),
    moved,
    said,
    fell(e, commits) {
      stopped = why(e);
      if (commits) moved();
      said();
      throw stopped;
    },
  };
  const { rows, doors } = border(tools),
    tables = rows.map(makeTable),
    world = Object.create(null);
  let taking = false;
  for (const d of doors) {
    const slow = (...given) => {
      alive();
      if (given.length > d.count)
        throw new TypeError(`\`${d.name}\` takes ${d.count} value${d.count === 1 ? '' : 's'}, but got ${given.length}`);
      if (taking) throw new TypeError(`${d.name}: a value called the program while it was being handed over`);
      let L;
      taking = true;
      try {
        L = d.take(given);
      } catch (x) {
        for (let k = 0; k < made.length; k += 2) rt.rt_free(made[k], BigInt(made[k + 1]));
        throw x?.Kind ? new x.Kind(`${d.name}: ${x.at}${x.text}`) : x;
      } finally {
        made.length = 0;
        taking = false;
      }
      return run(
        () => {
          try {
            return P[d.door](...L);
          } finally {
            if (d.commits) moved();
          }
        },
        d.read &&
          (v => {
            try {
              return d.read(v);
            } finally {
              if (d.done) P[d.done](...[v].flat());
            }
          }),
      );
    };
    world[d.name] = d.quick ? d.quick(P, slow) : slow;
  }
  for (const [name, why] of LEFT_OUT)
    world[name] = () => {
      throw new TypeError(`JavaScript can't call \`${name}\`: ${why}`);
    };
  if (seed !== undefined) rt.rt_seed(BigInt(seed));
  run(() => P.main());
  return Object.freeze(world);
}
