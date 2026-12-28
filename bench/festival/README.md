# Where the festival planner spends its time

`tests/festival` holds a planner for a festival: stages, slots, acts, crew and soundchecks. These questions about it are of the what-if kind: what if this act moves, or this stage closes? Here they run with many acts, to see what is slow in a program that wasn't written to be fast.

```
node bench/festival/run.mjs                                             the times below, in under a minute
relva profile bench/festival/ask.rv -- close 2000 8 6000                which lines take the time
```

`ask.rv` builds the same festival as `seedLarge` in `tests/festival/data.mjs`. For more stages it adds slots and crew along with them. Every version gives the same answers, and with 2,000 acts so do the rules in plain JavaScript.

## The times

Microseconds for one question, natively, the middle one of 5 runs, on a virtual machine with 4 cores. Expect them to differ by a tenth from run to run. Only `all-moves` uses more than one core.

| Question | Acts | Stages | As it is | One sort key | Only what changed |
| --- | ---: | ---: | ---: | ---: | ---: |
| `only-close`: delete a stage, `commit`, take it back | 2,000 | 8 | 2.5 | | |
| `summary`: all rules, nothing tried | 2,000 | 8 | 188 | | |
| `move`: one act to another slot | 2,000 | 8 | 389 | 220 | 22 |
| `close`: a stage closes | 2,000 | 8 | 404 | 227 | 66 |
| `all-moves`: one act to each of 80 slots, in `par for` | 2,000 | 8 | 5,777 | 3,412 | 1,024 |
| `move` | 16,000 | 64 | 3,053 | 1,736 | 51 |
| `close` | 16,000 | 64 | 3,181 | 1,829 | 177 |
| `close`, with 200 acts in a slot | 16,000 | 8 | 6,034 | 4,700 | 852 |

As WebAssembly in Node, `close` with 2,000 acts takes 0.87 ms and `move` 0.85 ms.

## What takes the time

* **Not the deletion.** Closing a stage takes its 10 slots and 10 soundchecks along and empties the slot of 240 acts. With the `commit` and taking all of it back, that is 2.5 of about 400 microseconds.
* **The rules, for everybody, twice.** Each question works out `summary()` before and after the change, for all stages and all of the crew. One moved act touches at most two stages and two of the crew. In `relva profile`, `crew_issues` and `stage_clash_count` have 92% of the time.
* **Sorting is about half of it.** `order by s.start, s.end, s.id` sorts once for each key, so three times. With the three keys as one number, the whole question takes about 40% less, and 22% less where 200 acts share a slot.

## What could help

1. **One sort for several keys,** in the compiler or the runtime. The program stays as it is, and every `order by` with more than one key could gain. "One sort key" shows about how much, but by hand it is only right while the numbers are small enough. Copying halves that are in order already, in place of merging them, was a change of one line in `rt_sort_perm`. It saved only 4 to 11%.
2. **Results that are kept for each row,** and worked out again only where a trial has changed what they read. By hand that is "Only what changed": 6 to 60 times as fast. But then every function that changes a table has to say which rows it touches, and one that forgets gives a wrong answer. The compiler knows what each function reads. Whether it can do this safely is open.
3. **Not sums that trials share,** the branch `shared-sums`. One sum of this program qualifies, `count(a for a in Act where a.slot == none)`, and it takes less than 1% of the time. The difference was within the noise.

A `commit` can't be tried in `par for` yet. So "what does it cost to close each of the stages" runs on one core, although each answer stands alone. The compiler suggests `cascade()` and `doomed(...)` instead, but then `summary()` would need a second version that leaves out the rows that go.
