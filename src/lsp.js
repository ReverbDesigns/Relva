// Relva: a language server. An editor starts `relva lsp`, sends every change of an open file, and gets back all
// mistakes in it.
// The messages are JSON over standard input and output, as in https://microsoft.github.io/language-server-protocol/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, few } from './relva.js';
import { fileLoader } from './disk.js';

// The part of the text that gets the squiggle. The compiler knows where a mistake begins; it ends with the word,
// number, text or sign there
const PIECE = /[A-Za-z_]\w*|\d\w*(?:\.\d\w*)?|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|[-+*/%<>=!?&|^.]+|[^]/y;
export function spot(text, pos) {
  let from = Math.max(0, Math.min(pos, text.length));
  while (from && !/\S/.test(text[from] || '')) from--; // at the end of a line or file, show the last thing before it
  PIECE.lastIndex = from;
  const to = from + (PIECE.exec(text)?.[0].length ?? 0);
  let line = 0,
    start = 0;
  for (let i = text.indexOf('\n'); i >= 0 && i < from; i = text.indexOf('\n', i + 1)) {
    line++;
    start = i + 1;
  }
  return { start: { line, character: from - start }, end: { line, character: to - start } };
}

export function serve(input = process.stdin, output = process.stdout, exit = code => process.exit(code)) {
  const open = new Map(),
    shown = new Map();
  let closing = false,
    timer = null; // the open files by address: { text, version, path }, and what the editor shows for each address
  const send = m => {
    const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }));
    output.write(`Content-Length: ${b.length}\r\n\r\n`);
    output.write(b);
  };
  const real = p => {
      try {
        return fs.realpathSync(p);
      } catch {
        return path.resolve(p);
      }
    },
    pathOf = uri => {
      try {
        return uri.startsWith('file:') ? real(fileURLToPath(uri)) : null;
      } catch {
        return null;
      }
    };

  // What is open in the editor counts, not what is on the disk
  const loader = main => {
    const disk = fileLoader(main),
      load = p => {
        const at = real(path.join(path.dirname(main), p));
        for (const d of open.values()) if (d.path === at) return d.text;
        return disk(p);
      };
    load.real = disk.real;
    return load;
  };
  // Two files may use each other. If the other one has statements outside functions and uses this one, then that one is
  // the program, and this file is a part of it
  function program(at, text) {
    const r = check(text, { name: at, load: loader(at) });
    for (const f of r.files.slice(1))
      if (f.ast?.top.length) {
        const p = real(f.name),
          q = check(f.text, { name: p, load: loader(p) });
        if (q.files.slice(1).some(x => real(x.name) === at)) return q;
      }
    return r;
  }
  // Each open file is checked as if it were the program. That finds mistakes in the files it uses too, so one mistake
  // may turn up more than once
  function look() {
    timer = null;
    const found = new Map([...open.keys()].map(uri => [uri, new Map()]));
    for (const [uri, d] of open) {
      let r;
      try {
        r = d.path ? program(d.path, d.text) : check(d.text, { name: 'untitled.rv', load: () => null });
      } catch (e) {
        send({
          method: 'window/logMessage',
          params: {
            type: 1,
            message: `The Relva compiler broke down while it checked ${d.path || uri}. That is a mistake in Relva, not in your program.\n${e.stack}`,
          },
        });
        continue;
      }
      const [first, more] = few(r.errors, 100);
      if (more) first.at(-1).message += ` (${more} after this)`;
      for (const e of [...first, ...(r.hints ?? [])]) {
        let at = uri,
          text = d.text;
        if (e.file) {
          const p = real(e.file.name);
          text = e.file.text;
          at = [...open].find(([, o]) => o.path === p)?.[0] ?? pathToFileURL(p).href;
        }
        const x = {
          range: spot(text, e.pos ?? 0),
          severity: e.table ? 4 : 1, // a mistake, or only a hint
          source: 'relva',
          message: e.message + (e.hint ? `\n${e.table ? '' : 'try: '}${e.hint}` : '') + (e.also ? `\n${e.also}` : ''),
        };
        if (!found.has(at)) found.set(at, new Map());
        found.get(at).set(JSON.stringify(x), x);
      }
    }
    for (const uri of shown.keys()) if (!found.has(uri)) found.set(uri, new Map()); // closed or mended meanwhile
    for (const [uri, xs] of found) {
      const d = open.get(uri),
        now = [...xs.keys()].join('\n');
      if (!d && shown.get(uri) === now) continue; // an open file always gets an answer, because the editor moves the old squiggles while somebody types
      send({
        method: 'textDocument/publishDiagnostics',
        params: { uri, ...(d ? { version: d.version } : {}), diagnostics: [...xs.values()] },
      });
      if (d || now) shown.set(uri, now);
      else shown.delete(uri);
    }
  }
  // several keys in a row are one change
  const soon = () => {
    timer ??= setTimeout(look, 40);
  };

  const answers = {
    initialize: () => ({
      capabilities: { textDocumentSync: { openClose: true, change: 1 } },
      serverInfo: { name: 'relva' },
    }), // 1: the editor sends the whole text each time
    shutdown: () => {
      closing = true;
      return null;
    },
  };
  const news = {
    'textDocument/didOpen': ({ textDocument: d }) => {
      open.set(d.uri, { text: d.text, version: d.version, path: pathOf(d.uri) });
      soon();
    },
    'textDocument/didChange': ({ textDocument: d, contentChanges: c }) => {
      const o = open.get(d.uri);
      if (o && c.length) {
        o.text = c[c.length - 1].text;
        o.version = d.version;
        soon();
      }
    },
    'textDocument/didClose': ({ textDocument: d }) => {
      open.delete(d.uri);
      soon();
    },
    'workspace/didChangeWatchedFiles': soon,
    exit: () => exit(closing ? 0 : 1),
  };
  function take(m) {
    if (m.id === undefined) return news[m.method]?.(m.params);
    if (!m.method) return; // an answer to something this server never asked
    if (Object.hasOwn(answers, m.method)) send({ id: m.id, result: answers[m.method](m.params) });
    else send({ id: m.id, error: { code: -32601, message: `Relva's language server doesn't know ${m.method}` } });
  }

  let rest = Buffer.alloc(0);
  input.on('data', part => {
    rest = Buffer.concat([rest, part]);
    for (;;) {
      const head = rest.indexOf('\r\n\r\n');
      if (head < 0) return;
      const n = /Content-Length: *(\d+)/i.exec(rest.toString('latin1', 0, head)),
        from = head + 4;
      if (!n) {
        rest = rest.subarray(from);
        continue;
      }
      const to = from + Number(n[1]);
      if (rest.length < to) return;
      const body = rest.toString('utf8', from, to);
      rest = rest.subarray(to);
      let m;
      try {
        m = JSON.parse(body);
      } catch {
        send({ id: null, error: { code: -32700, message: 'this is not JSON' } });
        continue;
      }
      take(m);
    }
  });
  input.on('end', () => {
    if (timer) {
      clearTimeout(timer);
      look();
    }
    exit(closing ? 0 : 1);
  }); // the editor is gone
}
