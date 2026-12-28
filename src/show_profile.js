// Relva: where a program spends its time. This is what `relva profile` prints. The program itself wrote down where it was
// every few milliseconds, see runtime/profile.h, and gcc knows which line of the program each place in it belongs to.
import { spawnSync } from 'node:child_process';
import { fileAt, lineCol } from './syntax.js';
import { walk } from './show_steps.js';

const LOOK = 0x4c4f4f4bn;

// What the program wrote: the looks, each a list of places from the inside out, how much work there was, and how many
// looks found no room any more
export function readLooks(bytes) {
  const at = new BigUint64Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 3),
    end = Math.min(Number(at[0]), at.length),
    looks = [];
  for (let i = 4; i < end; i++) {
    if (at[i] >> 32n !== LOOK) continue; // the program ended while a thread was writing this one
    const n = Number(at[i] & 0xffffffffn);
    looks.push(at.slice(i + 1, i + 1 + n));
    i += n;
  }
  return { looks, begin: at[1], seconds: Number(at[2]) / 1e9, lost: Number(at[3]) };
}

// The functions around each place, from the inside out, with their line. gcc puts small functions into others, so one
// place can be in several
export function whereabouts(program, bytes, places, begin) {
  const moves = bytes.readUInt16LE(16) === 3, // the system chose where to put the program, and addr2line doesn't know that
    of = p => '0x' + (moves ? p - begin : p).toString(16),
    r = spawnSync('addr2line', ['-e', program, '-a', '-f', '-i'], {
      input: places.map(of).join('\n') + '\n',
      encoding: 'utf8',
      maxBuffer: 1 << 30,
    });
  if (r.error || r.status) return null;
  const found = new Map();
  let k = -1,
    now;
  const lines = r.stdout.split('\n');
  for (let i = 0; i < lines.length - 1;) {
    if (/^0x[0-9a-f]+$/.test(lines[i])) {
      found.set(places[++k], (now = []));
      i++;
    } else {
      const [, file, line] = lines[i + 1].match(/^(.*):(\d+|\?)/) ?? [];
      now.push({ name: lines[i], file, line: Number(line) || 0 });
      i += 2;
    }
  }
  return found;
}

// The looks, counted by line and by function of the program
export function countLooks(looks, found, prog, files) {
  const by = new Map(),
    functions = new Map(),
    within = new Map(), // file and line -> the function that is written there
    add = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
  const nameOf = f => (f.inst.decl.top ? 'the main program' : f.inst.decl.name),
    key = pos => {
      const i = fileAt(files, pos);
      return `${i}:${lineCol(files[i].text, pos - files[i].base).line}`;
    };
  for (const f of prog.funcs)
    if (f.user) {
      const put = k => within.has(k) || within.set(k, nameOf(f));
      put(key(f.inst.decl.pos));
      walk(f.body, s => prog.origin.has(s) && put(key(prog.origin.get(s))));
    }
  const called = new Map(prog.funcs.filter(f => f.user).map(f => [f.name, nameOf(f)]));
  let elsewhere = 0;
  for (const look of looks) {
    let what = '',
      line = null,
      name = '';
    for (const place of look) {
      const around = found.get(place) ?? [];
      if (!around.length || around[0].name === '??') {
        what = 'the system';
        continue;
      }
      for (const f of around) {
        const own = f.file?.match(/^\/relva\/(\d+)$/);
        if (own) {
          line = `${own[1]}:${f.line}`;
          name = f.name.replace(/\..*$/, '').replace(/\$kid$/, '');
          break;
        }
        what = work(f.name) ?? what;
      }
      if (line) break;
    }
    if (!line) {
      elsewhere++;
      continue;
    }
    const l = by.get(line) ?? by.set(line, { looks: 0, what: new Map() }).get(line);
    l.looks++;
    if (what) add(l.what, what);
    add(functions, called.get(name) ?? within.get(line) ?? 'the main program');
  }
  const most = m => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return {
    total: looks.length,
    elsewhere,
    lines: [...by]
      .map(([k, { looks, what }]) => {
        const [file, line] = k.split(':').map(Number);
        return { file, line, looks, what: most(what) };
      })
      .sort((a, b) => b.looks - a.looks || a.file - b.file || a.line - b.line),
    functions: most(functions),
  };
}

// What a function that isn't the program's own does for the line that called it, or null if its name says nothing
export function work(name) {
  const n = name.replace(/\.(constprop|part|isra|cold|_omp_fn|lto_priv).*$/, '').replace(/\$(u|kid)$|\$kid$/, ''),
    [, table, rest] = n.match(/^tb\$([^$]+)\$(.*)$/) ?? [];
  if (table) {
    if (rest.startsWith('new')) return `new ${table}`;
    if (rest.startsWith('grow')) return `room for more rows of ${table}`;
    if (rest.startsWith('$')) return `the back list ${table}.${rest.slice(1).split('$')[0]}`;
    if (/\$(link|cut|set)$/.test(rest)) return `the back list that ${table}.${rest.split('$')[0]} is in`;
    return `the keys of ${table}`;
  }
  for (const [is, what] of WORK) if (is.test(n)) return what;
  return null;
}
const WORK = [
  [/^relva_commit|^relva_hide|^rt_(compact|renumber|holes|marked)/, 'commit'],
  [/^relva_cascade/, 'cascade'],
  [/^relva_doomed/, 'doomed'],
  [/^undo\$/, 'undo of an attempt'],
  [/^sum\$/, 'sums that trials share'],
  [/^relva_fini/, 'the end of the program'],
  [/^rt_flush/, 'print'],
  [/^rt_(sort|sort_perm)/, 'sorting'],
  [/^rt_(put|text|sb|join|cut|pad|hidden)/, 'text'],
  [/^list_|^rt_(list|unlist|next_cap)/, 'lists'],
  [/^rt_(alloc|free|scratch|refill|get|room)/, 'memory'],
  [/^rt_(kid|split)/, 'sharing out a par for'],
  [/^rt_(sin|cos|tan|atan2|exp|ln|pow|rand|seed|mod|div|mul_ov|f2i)/, 'maths'],
  [/^rt_root/, 'the links that wait for a commit'],
  [/^rt_(hold|unhold)/, 'undo of an attempt'],
  [/^rt_(draw|touch|screen)/, 'drawing'],
  [/^rt_(trap|fail)/, 'an error'],
  [/^rt_(file|input|args|ok)/, 'files and input'],
];

const LINES = 12;
export function profileText({ total, elsewhere, lines, functions }, { seconds, lost }, files) {
  if (!total) return 'The program was done before anybody could look. Give it more to do.';
  const share = n => `${Math.round((n / total) * 100)}%`.padStart(4),
    out = [
      `${seconds.toFixed(2)} seconds of work. A look every few milliseconds, ${total} in all, found the program here:`,
      '',
    ],
    shown = lines.filter((l, i) => i < LINES && l.looks / total >= 0.005),
    where = l => `${files.length > 1 ? files[l.file].name.split(/[\\/]/).pop() + ', ' : ''}line ${l.line}`,
    wide = Math.max(...shown.map(l => where(l).length));
  for (const l of shown) {
    const text = files[l.file].text.split('\n')[l.line - 1].trim();
    out.push(`${share(l.looks)}  ${where(l).padEnd(wide)}  ${text.length > 90 ? text.slice(0, 87) + '...' : text}`);
    const parts = l.what.filter(([w, n]) => n / total >= 0.01 && n / l.looks >= 0.1 && w !== text).slice(0, 3);
    if (parts.length)
      out.push(`${' '.repeat(wide + 8)}of that ${parts.map(([w, n]) => `${share(n).trim()} ${w}`).join(', ')}`);
  }
  const rest = total - elsewhere - shown.reduce((a, l) => a + l.looks, 0);
  if (rest) out.push(`${share(rest)}  other lines`);
  if (elsewhere) out.push(`${share(elsewhere)}  outside its lines, such as threads that wait`);
  if (functions.length > 1) {
    out.push('', 'By function, without what it calls:', '');
    for (const [name, n] of functions.slice(0, LINES)) if (n / total >= 0.005) out.push(`${share(n)}  ${name}`);
  }
  if (total < 100)
    out.push(
      '',
      `That is little to go by: with ${total} looks, the shares can be far off. Give the program more to do.`,
    );
  if (lost) out.push('', `The program ran on after that. ${lost} more looks found no room.`);
  return out.join('\n');
}
