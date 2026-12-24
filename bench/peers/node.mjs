// Preserve the repository's own JS / Wasm harness as a separate comparison.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {race}=await import(pathToFileURL(resolve(process.argv[2],'bench/whatif/race.js')));
const module=await import('./.work/air.mjs');
console.log(JSON.stringify(await race(module,{rounds:21})));
