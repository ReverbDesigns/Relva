# What does "what if" cost?

Planning tools and games ask the same kind of question all day: what would happen if? Change something, look at what follows, and take it back. Here an airline asks it about flights that leave late, and about flights that are cancelled.

```sh
node bench/whatif/run.mjs          # speed, in Node
node bench/whatif/mistakes.mjs     # what a slip of one line does
```

For your browser, run the first line once, then `python3 -m http.server` in the folder of the repository, and open `http://localhost:8000/bench/whatif/`.

Five versions get the same questions, in turns. The run stops if one of them gives another answer, or if the day isn't as it was afterwards.

* **Only calculates** ([plain.js](plain.js)): works the answer out without changing anything. That is the fastest way, and a second copy of the rules, which somebody has to keep right.
* **Undo by hand** ([byhand.js](byhand.js)): changes the real day, notes every change, and puts it back.
* **Copies everything** ([plain.js](plain.js)): changes a `structuredClone` of the day and throws it away.
* **Verdigris** ([airline.vg](airline.vg)): changes the real day inside an `attempt`. All the questions in one call, and one call for each.

All of them know for each city which flights go there, so nobody has to search through all flights for a free seat.

## Speed

The middle of 21 to 25 rounds for one question:

| | Late, Node 22 | Late, Chromium 159 | Cancelled, Node 22 | Cancelled, Chromium 159 |
|---|---|---|---|---|
| JavaScript, only calculates | 24 ns | 22 ns | 256 ns | 220 ns |
| JavaScript, undo by hand | 48 ns | 38 ns | 993 ns | 780 ns |
| JavaScript, copies everything | 588 µs | 560 µs | 590 µs | 567 µs |
| Verdigris, one call for all | 51 ns | 50 ns | 462 ns | 400 ns |
| Verdigris, one call for each | 47 ns | 36 ns | 429 ns | 400 ns |
| Verdigris 0.4, one call for each | 184 ns | 182 ns | 786 ns | 780 ns |

Measured on a shared cloud server with an Intel Xeon at 2.1 GHz. All of it in the same hour, because the times vary by a third from run to run. So small differences mean nothing.

* **Working the answer out directly is always fastest.** If a question is as simple as the first one, do that.
* **Undo is not what costs time.** Inside the program, a question about a late flight takes about 27 ns with `attempt` and 22 ns with undo by hand. The rest is the border between JavaScript and the program. In 0.4 a call cost about 90 ns, even if it did nothing. Now it is about 15 ([field note 28](../../FIELD-NOTES.md)).
* **Cancelling is faster than with undo by hand**, because moving a booking changes a few links in Verdigris. The JavaScript here copies the list of bookings for its notes.
* **Copying is what `attempt` replaces**, because it is the way that can't go wrong. It pays for everything that stays the same: here 240 flights and 1,440 bookings, for every question.

## Mistakes

`mistakes.mjs` makes every slip of one line, one after the other, and asks 144 questions each time. A slip leaves out a line. In `byhand.js` there is one more kind: writing `f.late = late`, as everywhere else in JavaScript, where it has to be `set(f, 'late', late)`.

| | Undo by hand | Verdigris |
|---|---|---|
| Slips | 56 | 36 |
| Refused before it runs | 13 | 22 |
| Stops with an error, or never ends | 13 | 2 |
| Wrong answers, but the day is as before | 11 | 6 |
| **The day is spoiled, and nothing says so** | **11** | **0** |
| No difference here | 8 | 6 |

In JavaScript, 7 of the 11 are in the rules themselves, so every new rule brings new ones. With version 0.4 of Verdigris it was 4 of 48. All 4 were in the double block that a yes or no needed to get out of a rejected `attempt`. Now `reject` can carry the answer, and that block is gone ([field note 19](../../FIELD-NOTES.md)).

## What this doesn't show

* The JavaScript was written by the makers of Verdigris too. If you can make it better, please open an issue or a pull request.
* Leaving out lines is not how people really make mistakes. It is only a way to try all of one kind without choosing.
* Types would catch some of the JavaScript slips, but not the 11: each of those is correct TypeScript as well.
* It is one small problem, not proof that a large program gets easier.
