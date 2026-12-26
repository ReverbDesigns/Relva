// Relva: runs a compiled program next to the shared runtime, in a browser or in Node.
export class Stop extends Error {}
// Without a real disk, files last as long as the program does.
export function memoryFiles() {
  const m = new Map();
  return {
    read: p => m.get(p) ?? null,
    write: (p, b, append) => {
      const o = append && m.get(p);
      if (o) {
        const r = new Uint8Array(o.length + b.length);
        r.set(o);
        r.set(b, o.length);
        b = r;
      }
      m.set(p, b);
      return true;
    },
  };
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
// `split`: makes what a program asks before a step of a loop that tries things. It comes from crew.js. Without it, the
// program does all the rows itself
export function instantiate(
  rtModule,
  bytes,
  data,
  { write, trace, split, input = '', args = [], files = memoryFiles(), clock = () => performance.now() / 1000 },
) {
  let rt,
    opened = null;
  const dec = new TextDecoder(),
    inp = new TextEncoder().encode(input),
    argb = new TextEncoder().encode(args.map(a => a + '\0').join('')),
    text = (p, n) => new TextDecoder().decode(mem().slice(p, p + n)),
    mem = () => new Uint8Array(rt.exports.memory.buffer);
  rt = new WebAssembly.Instance(rtModule, {
    host: {
      write: (p, n) => write(dec.decode(mem().slice(p, p + n), { stream: true })),
      clock,
      input_len: () => inp.length,
      input_read: p => {
        mem().set(inp, p);
      },
      args_len: () => argb.length,
      args_read: p => {
        mem().set(argb, p);
      },
      file_open: (p, n) => {
        const f = text(p, n);
        opened = f.includes('\0') ? null : files.read(f);
        return opened ? opened.length : -1;
      },
      file_read: p => {
        mem().set(opened, p);
        opened = null;
      },
      file_write: (p, n, t, m, append) => {
        const f = text(p, n);
        return !f.includes('\0') && files.write(f, mem().slice(t, t + m), !!append) ? 1 : 0;
      },
      trap: (code, line, a, b) => {
        const e = new Stop(
          code === 4
            ? dec.decode(mem().slice(Number(a) + 8, Number(a) + 8 + Number(b)))
            : WHY[code]
              ? WHY[code](a, b)
              : 'stopped',
        );
        e.line = line & 0xffffff;
        e.file = line >> 24;
        throw e;
      },
    },
  });
  const x = rt.exports,
    db = data.length ? x.rt_alloc(BigInt(data.length)) : 0;
  if (data.length) mem().set(data, db);
  const live0 = data.length ? 1 : 0;
  const program = new WebAssembly.Module(bytes),
    prog = new WebAssembly.Instance(program, {
      rt: x,
      env: {
        db,
        rt_trace: (id, ...parts) => trace(id, prog.exports, x.memory.buffer, parts),
        split: split?.({ runtime: rtModule, program, db }, () => ({ rt: x, P: prog.exports })) ?? (() => -1073741824),
      },
    });
  const run = f => {
    try {
      return f();
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (e instanceof RangeError || /stack|recursion/i.test(e.message))
        throw Object.assign(new Stop('too much recursion: a function kept calling itself'), { line: 0 });
      throw e;
    } finally {
      x.rt_flush();
    }
  };
  return {
    main: () => run(() => prog.exports.main()),
    frame: prog.exports.frame && (t => run(() => prog.exports.frame(t))),
    fini:
      prog.exports.fini &&
      (() => {
        prog.exports.fini();
        return Number(x.rt_blocks()) - live0;
      }),
    screen: (w, h) => x.rt_screen(w, h),
    pixels: (p, w, h) => new Uint8ClampedArray(x.memory.buffer, p, w * h * 4),
    touch: (a, b, d) => x.rt_touch(a, b, d ? 1 : 0),
    memory: () => x.memory.buffer.byteLength,
  };
}
