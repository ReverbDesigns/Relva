// What does it cost to ask "what if"?   node bench/whatif/run.mjs [rounds]
import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import os from 'node:os'; import { race, table } from './race.js';
const here = f => fileURLToPath(new URL(f, import.meta.url)); execFileSync(process.execPath, [here('../../bin/relva.js'), 'build', here('airline.rv'), '--js', '-o', here('airline.js')]);
console.log(`Node ${process.versions.node}, V8 ${process.versions.v8}, ${os.cpus()[0]?.model ?? 'unknown processor'}, ${os.platform()} ${os.arch()}\n`);
console.log(table(await race(await import('./airline.js'), { rounds: Number(process.argv[2]) || 21 })), '\n\nEvery version gave the same answers, and afterwards the day was as before.');
