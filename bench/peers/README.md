# Relva next to Bevy, Flecs, Odin and Rust

The same work, written for two game libraries (Bevy ECS 0.20.1 and Flecs 4.2.0), for Odin and for Rust, all on one core. All of them have to give the same answers.

* **In the game world, Relva is in the fastest group, but not first.** It takes 2.0 to 2.3 ms for a frame with 200,000 units, about as long as Rust tuned by hand. A tuned Flecs version has the lower middle value on both processors we tried.
* **Relva is not "four times faster than an ECS".** Our first versions for Bevy and Flecs looked like it. A second copy of the positions, kept next to the library, closed the gap to Flecs, and left Bevy at about twice Relva's time.
* **At what-if questions, tuned code with undo by hand is faster than `attempt`.** Bevy and Flecs are 2.5 to 6 times as fast as Relva then, and Odin 1.4 to 4 times.
* **Before that tuning, Relva was ahead.** The first versions for Bevy and Flecs had undo by hand too, and took about 2 to 10 times as long as Relva. So it isn't the undo alone that makes the tuned ones fast. It takes somebody who knows the library and the question well.

## A game world

[`world.rv`](../world.rv): 200,000 units chase each other for 200 frames. 188,670 of them die and are replaced, and everyone who chased them has to notice. The middle of 12 rounds on AMD and 11 on Intel, in ms for a frame:

| | AMD EPYC 9V74 | Relva quicker in | Intel Xeon, 2.1 GHz | Relva quicker in |
|---|---:|---:|---:|---:|
| **Relva** | **2.25** | | **2.00** | |
| Flecs, tuned, with a copy of the positions | 1.95 | 4 of 12 | 1.84 | 6 of 11 |
| Rust, the usual safe way | 1.66 | 1 of 12 | 2.45 | 10 of 11 |
| Rust, tuned | 2.29 | 5 of 12 | 2.33 | 10 of 11 |
| Rust, tuned, memory used again | 2.30 | 8 of 12 | 2.21 | 10 of 11 |
| Odin `#soa`, links repaired by hand | 2.57 | 8 of 12 | not measured | |
| Bevy, tuned, with a copy of the positions | 4.51 | 12 of 12 | 3.51 | 11 of 11 |
| Bevy, new units in one go, faster loops | 6.59 | 12 of 12 | 3.60 | 11 of 11 |
| Bevy, new units in one go | 9.39 | 12 of 12 | 4.61 | 11 of 11 |
| Bevy, as first written | 8.54 | 12 of 12 | 4.64 | 11 of 11 |
| Flecs, new units in one go | 6.53 | 12 of 12 | 4.15 | 11 of 11 |
| Flecs, as first written | 8.24 | 12 of 12 | 4.39 | 11 of 11 |

These versions don't all do the same about dead units. Relva, Odin and tuned Rust repair every link once a frame. Safe Rust, Bevy and Flecs leave old links alone and check each one when it is used. A program sees the same either way. The copies of the positions cost memory, and code that has to keep them right.

## What if?

The questions of [`bench/whatif`](../whatif/README.md), as native programs. Each one changes the data, reads off the answer and takes everything back. The middle of 12 rounds on each processor:

| | | Relva | Flecs, tuned | Bevy, tuned | Flecs, first version | Bevy, first version |
|---|---|---:|---:|---:|---:|---:|
| A late flight | Intel, 2.1 GHz | 15.3 ns | 5.6 ns | 5.6 ns | 68 ns | 130 ns |
| | AMD | 17.1 ns | 6.2 ns | 6.0 ns | 70 ns | 163 ns |
| A cancelled flight | Intel, 2.1 GHz | 161 ns | 51 ns | 57 ns | 303 ns | 559 ns |
| | AMD | 150 ns | 34 ns | 56 ns | 310 ns | 667 ns |
| 240,000 questions about teams | Intel, 2.1 GHz | 214 ms | 34 ms | 44 ms | 887 ms | 1,320 ms |
| | AMD | 205 ms | 38 ms | 53 ms | 993 ms | 1,203 ms |

The times are for the whole question, not for the undo alone. All but Relva use undo code written for exactly these questions.

The times on AMD are newer than those on Intel. In between, `attempt` learned to take the first row out of a `back` list without copying the list. Measured before and after on the same AMD processor, that saves 6% for a cancelled flight and 10% for the teams, and on an Intel Xeon at 2.6 GHz 8% and 10%. A late flight stays the same.

**What the tuned versions do:** they go straight to the library's arrays and don't look up each entity again. Before the clock starts, they note which flights leave later and which jobs will move. They keep the hours of each team as a running total. And their undo knows what it has to put back: a delay always goes back to zero, for example. If they also keep one spare job, and don't add one for each question, the teams take 17 ms in Flecs and 23 in Bevy on Intel, and 19 and 26 on AMD.

**What Relva gains from the same ideas,** on Intel:

| | Relva | With the shortcuts |
|---|---:|---:|
| A late flight, added up on the way | 15.3 ns | 13.2 ns |
| A cancelled flight, where the search for a seat goes on where it stopped | 161 ns | 181 ns |
| 240,000 questions about teams, with a running total | 214 ms | 85 ms |

* **For the teams, most of the time wasn't undo.** It was adding up the same hours again and again. [The running total](teams-tuned.rv) changes eight lines, and `attempt` takes it back like everything else.
* **For the flights, the shortcuts tried here gain little.** Adding up on the way makes a late flight a bit faster. But making the list of later flights inside the question [costs more](air-tuned.rv) than the shorter search saves. The tuned versions make theirs before the clock starts.
* **What remains is more than undo.** Even with these shortcuts, Relva takes two to three and a half times as long as the tuned versions. For a cancelled flight, `relva profile` finds about a third of the time where a booking moves from one `back` list to another, and nearly as much in the search for a seat. Taking the changes back is about a sixth. In return there is no undo code to write, and none to get wrong. The tuned Flecs version of the team questions is about 130 lines longer than the first one.

Odin was measured separately, on an Intel Xeon at 2.6 GHz, next to Relva on the same machine: 9.0 and 18.8 ns for a late flight, 47 and 190 ns for a cancelled one, and 176 and 249 ms for the teams.

On average, a cancelled flight writes 404 bytes of undo notes in 8 pieces, and 209 of them are for `back` lists.

### And SQLite?

A database can ask what if as well: `savepoint`, change something, look, `rollback to`. These are the same questions in [`sqlite.c`](sqlite.c), with SQLite 3.54.1 in memory. The middle of 5 rounds on the Intel Xeon at 2.6 GHz:

| | Relva | SQLite | |
|---|---:|---:|---:|
| A late flight | 18 ns | 4,500 ns | about 250 times |
| A cancelled flight | 182 ns | 34,200 ns | about 190 times |
| 240,000 questions about teams | 0.23 s | 15.6 s | about 70 times |

* **For a few questions, SQLite is fast enough.** It answers more than 400 questions about cancelled flights in the time of one picture at 60 a second. The difference counts when a program asks thousands.
* **The rules needn't be written twice there either.** The same C function could end with `release` and keep its changes. But a rollback takes back only what is in the database, and not the variables, lists and output of the program around it.
* **SQLite does far more than this**: files that survive a crash, any query you think of later, several programs at once. None of that is measured here.
* **We tried to make it fast.** It is built with the options that its makers recommend for speed, every statement is prepared once, and one transaction stays open around all questions. Pages of 512 bytes were quicker than 1,024 or 4,096, and an index that holds all a query needs was quicker than a smaller one. The late flight as one recursive statement took 19,200 ns, so the table has the version with a statement for each step.

Nobody from SQLite has looked at this version. Corrections are very welcome.

```sh
python3 bench/peers/sqlite.py    # about three minutes, and needs Node, Python, gcc and curl
```

### Before the lists were arrays

`back` lists were chains once, and are arrays now ([field note 50](../../FIELD-NOTES.md)). On the Intel Xeon at 2.6 GHz, that took the teams from 1,115 to 249 ms. These are the same questions with the older lists, and with the first versions for Bevy and Flecs:

| | | Relva | Flecs | Bevy | Odin |
|---|---|---:|---:|---:|---:|
| A late flight | AMD | 22.7 ns | 88.8 ns | 202 ns | 13.5 ns |
| | Intel, 2.1 GHz | 16.9 ns | 67.3 ns | 131 ns | not measured |
| A cancelled flight | AMD | 310 ns | 394 ns | 771 ns | 45.5 ns |
| | Intel, 2.1 GHz | 255 ns | 307 ns | 559 ns | not measured |
| 240,000 questions about teams | AMD | 643 ms | 1,147 ms | 1,432 ms | 164 ms |
| | Intel, 2.1 GHz | 1,244 ms | 916 ms | 1,376 ms | not measured |

Times from different processors can't be compared with each other.

On average, a cancelled flight wrote 953 bytes of undo notes in 15 pieces, and 82.8% of that belonged to the hidden links of `back` lists. Smaller pieces looked 12% faster in a first run. In 40 direct comparisons that didn't hold up, so nothing was changed.

## How it is checked

* After the last frame, all versions of the game world have the same 200,000 units, down to the last bit of every position and speed. That holds across both processors too: [AMD](fairness/results/row-results.csv), [Intel](results/intel/row-results.csv).
* All 55,000 answers about flights are the same, and agree with a calculation in JavaScript. Afterwards the day is as it was before. The costs of the teams agree with a calculation in Python. SQLite has to pass the same checks. A rollback hides what a question did, so there we also compare the data just before it, for every flight.
* [`check_trials.py`](fairness/check_trials.py) looks at the tuned versions after every single question. All flights and bookings, and every team that took part, are as they were, and all 240,000 costs are right one by one.
* Every run is a new process on one fixed core. The order changes from round to round, and the first round doesn't count.

## What this doesn't show

* **Nobody from Bevy, Flecs or Odin has looked at these versions.** They were written for this comparison. If you can make one faster, please open an issue or a pull request.
* **These questions suit tuning.** The timetable never changes, and neither do the skills. The 50,000 delays are 720 different ones, over and over, and only 800 of the 4,000 teams hand any jobs over. What a tuned version notes down before the clock starts would have to be kept right in a program where such things change.
* **Making a deletion final isn't measured,** and neither is what a library tells its observers. The tuned Bevy version doesn't tell them about the values that it puts back.
* It is one kind of game loop on one core, without drawing, physics or a network. The libraries can spread work over many cores, and so can Relva. None of that is measured here.
* The servers are shared, and times vary by a quarter and more. Small differences mean nothing.

## Run it

On Linux, with Node, Python, gcc and Rust 1.95 or newer. Odin (dev-2026-12a) is left out if it isn't there. The first build downloads Flecs and Bevy.

```sh
bash bench/peers/build.sh
python3 bench/peers/fairness/run_world.py    # the game world, all versions, about 3 minutes
python3 bench/peers/run.py                   # the what-if questions, and the first versions of the game world, about 2 minutes
python3 bench/peers/fairness/check_trials.py # looks at the data after every question of the tuned versions
python3 bench/peers/fairness/check_rows.py   # compares every unit
python3 bench/peers/fairness/log_counts.py   # counts the undo notes
python3 bench/peers/fairness/block_probe.py  # other sizes of these notes, only with 401f684 or older
```

`--cpu 3` chooses the core. New results go to `local-results` and `.work`. The last two scripts look into the C code that Relva makes, and stop with an error if a newer compiler makes it differently.

The measurements behind these tables are in [`results`](results) and [`fairness/results`](fairness/results) for AMD, and in [`results/intel`](results/intel). The game world on AMD was measured with commit 2df198a and its what-if questions with 4a8a4d9 and 4067929; on Intel it was 5b4e194. The compiler makes the same code for the game world and the flights in 4a8a4d9 and 4067929. The what-if questions are in [`results/intel-tuned`](results/intel-tuned), measured with bb76f36, and in [`results/amd-tuned`](results/amd-tuned), measured with b5e2288 and the same tuned versions. The AMD times in the table are newer, from [`results/amd-c3759db`](results/amd-c3759db). Those with Odin are in [`results/intel-arrays`](results/intel-arrays), measured with d0df16e. The new lists change nothing in the code for the game world. SQLite is in [`results/intel-sqlite`](results/intel-sqlite), measured with 5b1d497.
