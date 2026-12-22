// What the four kinds of random programs share. Each returns the source, what it has to print, and `stop` if it has to end with a bad index or an empty optional.
export class TooBig extends Error {} // the program would take too long or grow too much: another one is made
export class Stopped extends Error {} // here the program has to stop
export function dice(seed, mul) { let s = (seed * mul) >>> 0 || 1; const R = n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; return { R, pick: a => a[R(a.length)], chance: p => R(100) < p }; }
