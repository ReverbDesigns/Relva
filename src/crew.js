// Relva: workers for a program that runs as WebAssembly, for its loops that try things (see split.js). A worker is a
// second instance of the program on a thread of its own.
// Before a loop it gets a copy of the whole memory. So it finds everything where the program left it, and it may change
// anything, because nobody else sees that memory.
// The thread that runs the program waits in the meantime, and then takes over the rows in their order. If a worker
// stops with an error, the program does those rows itself, and says what is wrong.
// The threads need memory that they share. A browser gives it only to a page that is cross-origin isolated. Without it
// the program does all the rows itself, with the same answers.

// What a worker runs, as text, so that a program fits into one file. `C` is shared: the piece that comes next, how many
// workers are through, whether one of them stopped, and for each piece whether it is done
const WORKER = `
const node = typeof process === 'object' && typeof require === 'function', port = node ? require('node:worker_threads').parentPort : self; let own = 0, rt, P, memory, clock = 0, since = 0;
const stop = () => { throw new Error('a worker does without this'); }, host = { clock: () => clock + (performance.now() - since) / 1000 }; for (const f of ['write', 'trap', 'input_len', 'input_read', 'args_len', 'args_read', 'file_open', 'file_read', 'file_write']) host[f] = stop;
function work({ C, shared, back, key, runtime, program, db, globals, size, time, k, take, first, n, chunk, row }) {
  clock = time; since = performance.now();
  if (own !== key || memory.buffer.byteLength > 2 * size + 33554432) { // memory never gets smaller, so a worker that needed much more than the program begins again
    own = 0; rt = new WebAssembly.Instance(runtime, { host }).exports; memory = rt.memory; P = new WebAssembly.Instance(program, { rt, env: { db, split: () => -1073741824 } }).exports; own = key;
  }
  const more = size - memory.buffer.byteLength; if (more > 0) memory.grow(more / 65536); new Uint8Array(memory.buffer).set(new Uint8Array(shared, 0, size)); globals.forEach((v, i) => { P['g' + i].value = v; });
  const out = row ? rt.rt_alloc(BigInt(chunk * row)) : 0, to = new Uint8Array(back);
  for (let j; !Atomics.load(C, 2) && (j = Atomics.add(C, 0, 1)) * chunk < n - first;) {
    const lo = first + j * chunk, hi = Math.min(lo + chunk, n); P['kid$' + k](take, lo, hi, out); to.set(new Uint8Array(memory.buffer, out, (hi - lo) * row), j * chunk * row); Atomics.store(C, 3 + j, 1);
  }
}
const go = job => { if (job.here) { Atomics.store(job.here, job.at, 1); port.postMessage(0); return; } try { work(job); } catch { own = 0; Atomics.store(job.C, 2, 1); } Atomics.add(job.C, 1, 1); Atomics.notify(job.C, 1); };
if (node) port.on('message', go); else onmessage = e => go(e.data);
`;
const now = () => performance.now() / 1000;
let keys = 0;

// Starts workers until there are `count`, or gives null if there can't be any here. They are of use as soon as they are
// up. `up` is a promise for that, because in a browser this takes until the page has a moment.
// All worlds of a program can use the same crew: only one of them runs at a time
export function hire(count, crew) {
  count = Math.min(count, 64);
  if (!(count > 1) || typeof SharedArrayBuffer !== 'function') return null;
  if (!crew) {
    const threads = globalThis.process?.getBuiltinModule?.('node:worker_threads'),
      url = threads ? null : URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })),
      here = new Int32Array(new SharedArrayBuffer(256)),
      all = [];
    crew = {
      here,
      all,
      shared: null,
      always: false,
      up: Promise.resolve(true),
      start: at =>
        new Promise((yes, no) => {
          // `at`: its place in the crew
          Atomics.store(here, at, 0);
          const w = (all[at] = threads ? new threads.Worker(WORKER, { eval: true }) : new Worker(url)),
            lost = () => {
              if (all[at] === w) Atomics.store(here, at, 0);
              no(new Error('no worker'));
            };
          if (threads) {
            w.on('message', () => {
              w.unref();
              yes();
            });
            w.on('error', lost);
          } else {
            w.onmessage = yes;
            w.onerror = lost;
          }
          w.postMessage({ here, at });
        }),
    };
  }
  for (let i = crew.all.length; i < count; i++) {
    const one = crew.start(i);
    crew.up = Promise.all([crew.up, one]).then(
      ([a]) => a,
      () => false,
    );
  }
  return crew;
}
// waits until C[i] isn't v any more, but not much longer than `ms`. The main thread of a page may not sleep, so it
// looks again and again
const wait = (C, i, v, ms) => {
  try {
    Atomics.wait(C, i, v, ms);
  } catch {
    const end = performance.now() + ms;
    while (Atomics.load(C, i) === v && performance.now() < end);
  }
};

// What a program asks before each step of such a loop. `trials`: for each loop, how many bytes a row hands back.
// `crew(left)` gives the workers, if there are any, for work that would take `left` seconds.
// `world()` gives the two instances, which don't exist yet when this is made. `most`: how many workers this world may
// use
const ALONE = -(2 ** 30); // as an answer: do all the rest yourself
export function split(crew, trials, { runtime, program, db }, world, most = 64) {
  const key = ++keys,
    open = [],
    pace = trials.map(() => 0);
  let depth = 0; // the loops that aren't through yet, one inside the other. `pace`: how long a row of each loop took last time
  return (k, at, n, take) => {
    if (at >= n) {
      if (n) {
        const s = open[--depth];
        if (s.bytes) world().rt.rt_free(s.out, BigInt(s.bytes));
        else pace[k] = (now() - s.began) / n;
      }
      return 0;
    }
    const t = now();
    if (!at) {
      const s = (open[depth++] ??= {});
      s.began = s.t = t;
      s.at = s.bytes = 0;
      s.done = null;
    }
    const s = open[depth - 1],
      { rt, P } = world(),
      row = trials[k],
      tell = j => {
        if (!s.done[j]) return ALONE;
        new DataView(rt.memory.buffer).setInt32(take, s.out + j * s.chunk * row, true);
        return Math.min(s.first + (j + 1) * s.chunk, n);
      };
    if (s.done) return tell(++s.piece);
    // Are the rows that are left worth it? The latest ones tell how long a row takes. A copy takes up to a nanosecond
    // for each byte, and has to pay off twice over
    if (!at && pace[k]) {
      const rows = Math.floor(1e-4 / pace[k]);
      if (rows > 1) return rows >= n ? ALONE : -rows;
    } // most loops are over before it could be worth anything
    const took = t - s.t,
      left = at ? (took / (at - s.at)) * (n - at) : 0,
      copy = rt.memory.buffer.byteLength * 1e-9;
    s.t = t;
    s.at = at;
    const all = crew(left);
    if (!all) return 0;
    const team = all.all
        .slice(0, most)
        .filter((_, i) => Atomics.load(all.here, i))
        .slice(0, n - at),
      workers = team.length;
    if (
      workers < 2 ||
      (!all.always && (at < 2 || took < 3e-5 + copy / 20 || (left * (workers - 1)) / workers < 5e-4 + copy * 2))
    )
      return 0;
    const chunk = Math.max(1, Math.floor((n - at) / (workers * 16))),
      pieces = Math.ceil((n - at) / chunk),
      bytes = Math.max(8, (n - at) * row),
      out = rt.rt_alloc(BigInt(bytes)),
      size = rt.memory.buffer.byteLength,
      C = new Int32Array(new SharedArrayBuffer(12 + pieces * 4));
    let back;
    s.out = out;
    s.bytes = bytes;
    try {
      back = new SharedArrayBuffer(bytes);
      if (!all.shared || all.shared.byteLength < size) {
        all.shared = null;
        all.shared = new SharedArrayBuffer(Math.ceil(size * 1.25));
      }
    } catch {
      return ALONE;
    } // no memory for the copies
    new Uint8Array(all.shared).set(new Uint8Array(rt.memory.buffer));
    const globals = [];
    for (let i = 0; 'g' + i in P; i++) globals.push(P['g' + i].value);
    const job = {
      C,
      shared: all.shared,
      back,
      key,
      runtime,
      program,
      db,
      globals,
      size,
      time: rt.rt_clock(),
      k,
      take,
      first: at,
      n,
      chunk,
      row,
    };
    for (const w of team) w.postMessage(job);
    for (let v; (v = Atomics.load(C, 1)) < workers && !Atomics.load(C, 2);) wait(C, 1, v, 100);
    if (Atomics.load(C, 2)) {
      // Somebody stopped. Another one may be in a row that never ends, and that the program itself never gets to. So
      // whoever isn't through soon has to go
      const end = now() + 0.02;
      for (let v; (v = Atomics.load(C, 1)) < workers && now() < end;) wait(C, 1, v, 5);
      if (Atomics.load(C, 1) < workers) {
        all.shared = null;
        for (const w of team) {
          const i = all.all.indexOf(w);
          w.terminate();
          all.start(i).catch(() => {});
        }
      }
    }
    new Uint8Array(rt.memory.buffer).set(new Uint8Array(back), out);
    pace[k] = left / (n - at);
    s.done = Array.from(C.subarray(3));
    s.piece = 0;
    s.first = at;
    s.chunk = chunk;
    return tell(0);
  };
}
