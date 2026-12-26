// Relva: real files, for programs that run in Node. The playground doesn't use this.
import fs from 'node:fs';
import path from 'node:path';
const tryTo = (f, no) => {
  try {
    return f();
  } catch {
    return no;
  }
};

export const diskFiles = {
  read: p => tryTo(() => fs.readFileSync(p), null),
  write: (p, bytes, append) =>
    tryTo(() => {
      const old = fs.lstatSync(p, { throwIfNoEntry: false });
      if (append) fs.appendFileSync(p, bytes);
      else if (
        !old ||
        (old.isFile() &&
          old.nlink === 1 &&
          tryTo(() => {
            fs.accessSync(p, fs.constants.W_OK);
            return true;
          }, false))
      ) {
        // finish the new file next to the old one, then swap them
        const t = `${p}.${process.pid}.tmp`,
          h = tryTo(() => fs.openSync(t, 'wx'), null);
        if (h === null) {
          fs.writeFileSync(p, bytes);
          return true;
        }
        try {
          if (old) fs.fchmodSync(h, old.mode & 0o7777);
          fs.writeFileSync(h, bytes);
          fs.closeSync(h);
          fs.renameSync(t, p);
        } catch (e) {
          fs.rmSync(t, { force: true });
          throw e;
        }
      } else fs.writeFileSync(p, bytes);
      return true;
    }, false),
};

// finds the files a program uses; two spellings of one file count as the same file
export function fileLoader(main) {
  const home = path.dirname(main),
    load = p => tryTo(() => fs.readFileSync(path.join(home, p), 'utf8'), null);
  load.real = p =>
    tryTo(
      () =>
        path
          .relative(fs.realpathSync(home), fs.realpathSync(path.join(home, p)))
          .split(path.sep)
          .join('/'),
      p,
    );
  return load;
}
