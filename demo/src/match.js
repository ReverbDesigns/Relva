// A real second player. Two people who have this page open run the same program, each in their own browser.
// All that crosses between them is the text the program writes itself: who steered how. The page carries it.
import { Duel } from './duel.js';

const SHAPE = /^(\d{1,9}) (\d{1,9}) ([012]{0,400})\n$/, QUIET = 1500, whole = v => Number.isSafeInteger(v); // SHAPE is what the program writes. Nothing else is let in

export class Match extends Duel {
  // `me` is my side of the board, `post` hands a message over to the page of the other player
  constructor(rt, build, src, me, post) { super(rt, build, src, [me]); this.me = me; this.post = post; this.delay = this.loss = 0; this.box = []; this.owed = 0; this.ahead = 0; this.lag = 0; this.came = performance.now(); this.went = 0; this.last = null; this.beats = 0; }
  num(k) { return Number(this.p[this.me].get('Game.' + k)); }
  send(me, text) { this.out = text; return true; }
  take() { const now = performance.now(), t = this.box.filter(m => m.at <= now); this.box = this.box.filter(m => m.at > now); t.forEach(m => this.pace(m)); return t.map(m => m.line).join('') || null; }
  // Each side knows how far it has to guess. Half the difference is how much one is ahead of the other, half the sum is how long a message takes.
  pace({ heard, theirs }) { const L = this.num('now') - Math.max(this.num('heard'), theirs), R = theirs - heard, k = this.met ? .12 : 1; this.met = true; this.ahead += ((L - R) / 2 - this.ahead) * k; this.lag += (Math.max(0, (L + R) / 2) - this.lag) * k * .5; }
  note(me, s) { super.note(me, s); if (me === this.me) this.last = s.trim().split('\n').at(-1).split(' ').map(Number); for (const m of this.sums) while (m.size > 60) m.delete(m.keys().next().value); }

  // What the other page sent. A message holds every move I have not confirmed yet, so a lost one doesn't matter.
  hear(d) {
    if (this.down || d?.beat === this.beat) return; this.beat = d?.beat; const m = typeof d?.line === 'string' && SHAPE.exec(d.line); if (!m || Math.random() < this.loss) return; const now = performance.now(), heard = +m[1], theirs = +m[2] + m[3].length, mine = this.num('now');
    if (heard > mine || theirs > mine + 900) return; this.came = now; this.box.push({ line: d.line, heard, theirs, at: now + this.delay }); if (this.box.length > 60) this.box.shift();
    if (Array.isArray(d.sum) && d.sum.every(whole) && d.sum[0] !== this.told) { this.told = d.sum[0]; super.note(1 - this.me, `${d.sum[0]} ${d.sum[1]}`); }
  }
  get quiet() { return performance.now() - this.came > QUIET; }
  // One sixtieth of a second. Whoever is ahead goes a little slower, whoever is behind a little faster, so both stay at the same turn.
  step() {
    this.owed += this.quiet ? 0 : Math.max(0, Math.min(8, 1 - Math.sign(this.ahead) * Math.max(0, Math.abs(this.ahead) - 1) * .015)); let n = Math.min(12, Math.floor(this.owed)); this.owed -= Math.floor(this.owed); const t0 = performance.now(), idle = !n;
    while (n--) super.step(); if (!idle) this.ms = performance.now() - t0; else if (t0 - this.went < 200) return; // even a page that waits says so now and then, or both would wait for ever
    if (this.out && !this.down) { this.went = t0; this.post({ line: this.out, sum: this.last, beat: ++this.beats }); }
  }
}

// Finds a second player among the people who have the page open right now. Whoever is looking says so. They all sort the same list the same way, and neighbours play.
export class Lobby {
  constructor(room, { found, moved, lost }) { this.room = room; this.call = { found, moved, lost }; this.state = 'off'; this.n = 0; this.off = [room.onPeers(() => this.look()), room.onConnection?.(() => this.look())]; this.clock = setInterval(() => this.look(), 500); }
  static read(p) { const d = p.presence?.wires; return d && typeof d === 'object' && whole(d.at) && whole(d.n) && (d.with === null || typeof d.with === 'string') ? d : null; }
  say(patch) { this.mine = patch && { ...this.mine, ...patch }; this.room.presence({ wires: this.mine }).catch(() => {}); }
  start() { this.state = 'looking'; this.mine = null; this.say({ at: Date.now(), n: ++this.n, with: null, busy: false }); this.look(); }
  stop() { this.state = 'off'; this.other = null; this.say(null); }
  look() {
    if (this.state === 'off') return; const all = this.room.peers(), me = all.find(p => p.sameTab), of = Lobby.read; if (!me) return; const chosen = all.find(p => p.peer === this.mine.with), its = chosen && of(chosen);
    if (this.state === 'playing') { if (its && its.with === me.peer && its.n === this.its) { this.gone = 0; this.call.moved(its); } else if (!this.gone) this.gone = performance.now(); else if (performance.now() - this.gone > 2500) { this.stop(); this.call.lost(); } return; }
    if (its?.with === me.peer) { this.state = 'playing'; this.its = its.n; this.gone = 0; this.say({ busy: true }); this.call.found(me.peer < chosen.peer ? 0 : 1); return; }
    const free = all.filter(p => p === me || (of(p) && !of(p).busy)).map(p => ({ peer: p.peer, at: p === me ? this.mine.at : of(p).at })).sort((a, b) => a.at - b.at || (a.peer < b.peer ? -1 : 1)), next = free[free.findIndex(p => p.peer === me.peer) ^ 1]?.peer ?? null;
    if (next !== this.mine.with) { this.say({ with: next }); if (next) queueMicrotask(() => this.look()); }
  }
}
