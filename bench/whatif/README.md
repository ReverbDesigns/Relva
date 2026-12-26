# What does "what if" cost?

Planning tools and games ask the same kind of question all day: what would happen if? Change something, look at what follows, and take it back. Here an airline asks it about flights that leave late, and about flights that are cancelled.

The same questions as native programs, next to Bevy, Flecs and Odin, are in [`bench/peers`](../peers/README.md).

```sh
node bench/whatif/run.mjs          # speed, in Node
node bench/whatif/mistakes.mjs     # what a slip of one line does
```

For your browser, run the first line once, then `python3 -m http.server` in the folder of the repository, and open `http://localhost:8000/bench/whatif/`.

Five versions get the same questions, in turns: 50,000 flights that leave late, and 5,000 that are cancelled. Copying everything is so slow that it gets only the first 200 of each. The run stops if one of them gives another answer to any question, or if the day isn't as it was afterwards.

* **Only calculates** ([plain.js](plain.js)): works the answer out without changing anything. That is the fastest way, and a second copy of the rules, which somebody has to keep right.
* **Undo by hand** ([byhand.js](byhand.js)): changes the real day, notes every change, and puts it back.
* **Copies everything** ([plain.js](plain.js)): changes a `structuredClone` of the day and throws it away.
* **Relva** ([airline.rv](airline.rv)): changes the real day inside an `attempt`. All the questions in one call, and one call for each.

All of them know for each city which flights go there, so nobody has to search through all flights for a free seat.

## Speed

The middle of three runs for one question, each of 21 rounds:

| | Late, Node 22 | Late, Chrome 159 | Cancelled, Node 22 | Cancelled, Chrome 159 |
|---|---|---|---|---|
| JavaScript, only calculates | 27 ns | 24 ns | 326 ns | 240 ns |
| JavaScript, undo by hand | 56 ns | 50 ns | 606 ns | 480 ns |
| JavaScript, copies everything | 784 µs | 722 µs | 783 µs | 722 µs |
| Relva, one call for all | 64 ns | 58 ns | 458 ns | 420 ns |
| Relva, one call for each | 64 ns | 42 ns | 441 ns | 400 ns |

Measured on a shared cloud server with an Intel Xeon at 2.6 GHz, all of it in the same hour, because the times can vary by a third from one hour to another. So small differences mean nothing: read it as "about as long as undo by hand". On the same server, the compiler of 0.09 needed 510 to 526 ns for a cancelled flight in Node, with one call for each. Since then, `back` lists are arrays ([field note 50](../../FIELD-NOTES.md)). Version 0.04 needed 184 ns for a late flight and 786 ns for a cancelled one, in Node on another server.

* **Working the answer out directly is always fastest.** If a question is as simple as the first one, do that.
* **Undo is not what costs time.** Inside the program, a question about a late flight takes about 27 ns with `attempt` and 22 ns with undo by hand. The rest is the border between JavaScript and the program. In 0.04 a call cost about 90 ns, even if it did nothing. Now it is about 15 ([field note 28](../../FIELD-NOTES.md)).
* **The undo by hand is a careful one.** It notes that a booking went onto the end of a list and takes it off again. With a copy of the list in its notes, as is common, cancelling took it 840 ns on an earlier server, and 443 without.
* **Copying is what `attempt` replaces**, because it is the way that is hardest to get wrong. It pays for everything that stays the same: here 240 flights and 1,440 bookings, for every question.

## Mistakes

`mistakes.mjs` makes every slip of one line, one after the other, and asks 144 questions each time. A slip leaves out a line. In `byhand.js` there is one more kind: writing `f.late = late` or `list.push(b)`, as everywhere else in JavaScript, where it has to be `set(f, 'late', late)` or `add(list, b)`.

| | Undo by hand | Relva |
|---|---|---|
| Slips | 59 | 36 |
| Refused before it runs | 14 | 22 |
| Stops with an error, or never ends | 13 | 2 |
| Wrong answers, but the day is as before | 11 | 6 |
| **The day is spoiled, and nothing says so** | **13** | **0** |
| No difference here | 8 | 6 |

In JavaScript, 7 of the 13 are in the rules themselves, so every new rule brings new ones. With version 0.04 of Relva it was 4 of 48. All 4 were in the double block that a yes or no needed to get out of a rejected `attempt`. Now `reject` can carry the answer, and that block is gone ([field note 19](../../FIELD-NOTES.md)).

## What this doesn't show

* The JavaScript was written by the makers of Relva too. If you can make it better, please open an issue or a pull request.
* Leaving out lines is not how people really make mistakes. It is only a way to try all of one kind without choosing.
* Types would catch some of the JavaScript slips, but not the 13: each of those is correct TypeScript as well.
* It is one small problem, not proof that a large program gets easier.

## Many questions on several cores

[`teams.rv`](teams.rv) asks 240,000 questions about 4,000 teams and 200,000 jobs. Each one books a job, hands some of the team's other jobs to other teams, reads off what that would cost, and takes it all back. `par for` in place of `for` is the only difference.

| Threads | Native | From C, as a library | From JavaScript, in Node | `relva run --wasm` |
|---|---:|---:|---:|---:|
| 1 | 227 ms | 221 ms | 323 ms | 336 ms |
| 2 | 119 ms | 122 ms | 182 ms | 225 ms |
| 3 | 79 ms | | | 167 ms |
| 4 | 60 ms | 62 ms | 93 ms | 152 ms |

Each is the middle of five or six runs. `relva run --wasm` starts its threads only once a loop turns out to be long, and they take about 30 ms to get ready. JavaScript starts them earlier, with `start({ workers: 4 })`.

Before `back` lists were arrays, it took 1,115 ms on one core of this server.

`OMP_NUM_THREADS=1 relva run bench/whatif/teams.rv` sets the number of threads. The answer is the same every time.
