# Field notes

Problems met while using Relva 0.03 for real programs: a simulation of 230,000 linked beads, a search that plays moves out inside `attempt`, a two-player game that guesses ahead and takes the guess back, and a small drawing program that is changed at random. Each note says what I tried, what happened and what I expected.

Two things that also came up are not listed, because 0.04 was already about them: a `reject` now takes back what the block printed, and JavaScript can call a program. A test that looks at the state halfway through a rejected attempt has to use `assert`, not `print`.

What held up: 20,778 of the test programs and examples with one to three random mistakes in them, and 60,000 copies of the drawing program with one. The compiler threw an exception four times, always the one in note 4. No program that compiled crashed, and none gave a different result on the runtime that never reuses freed memory. The compiler also gave an answer, and never an exception, for 45,789 programs that stop in the middle, as they do while someone is typing.

## Wrong answers without a message

`par for` is only allowed "if the compiler can prove that is safe". These three programs compiled, and their answers depended on the number of cores or on timing.

### 1. A `par for` could ask whether other rows are doomed while it deletes rows

**Status:** fixed in 0.04. The loop is refused, also when a function does the asking.

**Tried:** `par for b in Bead { if let a = b.ahead { if doomed(a) { delete b } } }`, on a chain of 400,000 beads whose first one is doomed.

**Happened:** 400,000 or 200,000 on two cores, different from one run to the next, and 100,000 on four. The same loop with an ordinary field in place of the mark is refused.

**Expected:** "this loop can't run in parallel".

### 2. A `par for` lost what a function adds to a shared variable

**Status:** fixed in 0.04. The loop is refused.

**Tried:** `fn add(mut t: int, x: int) { t += x }`, and `par for p in P { add(mut total, p.x) }`.

**Happened:** `total` stays 0 in a native program, on any number of cores. In WebAssembly, where the loop runs row by row, it is 4,999,950,000.

**Expected:** "workers can't share `total`", as for `total = total + p.x`.

### 3. The `where` of a `par for` could read the sum it is adding to

**Status:** fixed in 0.04. The loop is refused.

**Tried:** `par for p in P where p.x > top * 2 { top += 1 }`.

**Happened:** 50,000 on one core, 75,000 on two and 87,500 on four.

**Expected:** "workers can't read `top` while they are adding to it", as in the body of the loop.

## Crashes

### 4. The compiler throws on a `back` field whose other end has an unknown type

**Status:** fixed in 0.04.

**Tried:** `table Team { players: back Player.team }` with a typing mistake in `table Player { team: Taem }`.

**Happened:** `TypeError: Cannot read properties of undefined (reading 'k')`, with no line and no message about the program.

**Expected:** "there is no type called `Taem`".

## The same answer everywhere

A game that runs on two computers and only sends moves needs both to get the same numbers, down to the last bit.

### 5. Plain arithmetic gives different numbers natively and in WebAssembly

**Status:** fixed in 0.04. `nbody` takes about 12% longer without the fused instruction; on the other six benchmarks the difference is lost in the noise. The time for `nbody` in the README was measured with it, so it needs measuring again.

**Tried:** `var x = 0.4`, then 200 times `x = 3.9 * x - 3.9 * x * x`.

**Happened:** after 80 steps the native program has 0.5778 and the WebAssembly one 0.9617. `gcc -march=native` fuses `a * b + c` into one instruction that rounds once instead of twice. A computer without that instruction gives yet another answer. The tests never saw it, because they print few floats.

**Expected:** the same numbers from both.

### 6. The maths functions differ in the last digit

**Status:** fixed in 0.04. `sin`, `cos`, `tan`, `exp`, `ln`, `pow` and `atan2` are now our own, in `runtime/maths.c`, compiled the same way for both. `tests/maths.mjs` compares hundreds of thousands of values bit for bit, and measures the error against a library with twice the digits: it is always less than 0.9 of the last digit.

**Tried:** printing `sin(x)` for 20,000 values of `x`, natively and as WebAssembly, and the same for the other functions.

**Happened:** natively they come from the C library, and in WebAssembly from the `Math` object of the browser or Node. With note 5 out of the way, this many of the 20,000 lines still differ: `atan2` 119, `ln` 380, `cos` 657, `sin` 688, `tan` 719, `exp` 1,825, `pow` 1,880. Two browsers can differ in the same way. `sqrt` and plain arithmetic are exact.

**Expected:** the same digits everywhere. That would take versions of the seven functions in `runtime/rt.c`, compiled the same way for both.

### 7. A sum of floats in a `par for` depends on the number of cores

**Status:** fixed in 0.04. Blocks of 4,096 rows are added up on their own and then joined in order, natively and in WebAssembly. A plain `for` adds row by row, so it can still differ from a `par for` in the last digits.

**Tried:** `par for p in P { total += p.x }` over 300,000 rows.

**Happened:** five different answers with 1, 2, 3, 4 and 8 threads, from 1143872.39999835 to 1143872.400000148. Each thread adds up its own share, and the shares depend on the number of threads. Whole numbers are not affected.

**Expected:** one answer. The language refuses other parallel loops because "the answer would depend on timing".

### 8. `rand()` goes on after a `reject`

**Status:** fixed in 0.04. The numbers go on after a `reject`, on purpose: in `while not placed { attempt { ... } }` another try would otherwise meet the same bad luck for ever. The guide says so now. For a guess about the future, `let here = seed()` notes where the numbers are, and `seed(here)` goes back there.

**Tried:** guessing a few turns of a game ahead inside `attempt`, with `rand()` in the rules, and then `reject`.

**Happened:** rows and variables come back, but the random numbers don't: `seed(5)`, a rejected attempt that calls `rand()`, then `rand()` gives another number than without the attempt. The two players' games drift apart. I kept my own generator in a row instead.

**Expected:** "all of the block happens, or none of it", as the guide says, or a line in the guide about the exception.

## Messages that lead nowhere

### 9. The advice for `+=` on a small number column goes in a circle

**Status:** fixed in 0.04. When the place is a whole number and the rest isn't, the advice is to write it out: `n = int(float(n) * ...)`.

**Tried:** `b.x += rand()`, where `x` is an `f32`.

**Happened:** "numbers never convert silently: write `float(...)`". So I wrote `b.x += float(rand())`, and got the same message again. It is the same for `t.n += len(xs)` with an `i32`, and for `n *= 0.5` with an `int`.

**Expected:** "write `f32(...)`".

### 10. A plain number is blamed for a missing conversion

**Status:** fixed in 0.04.

**Tried:** `b.x = rand() * 0.5`, where `x` is an `f32`.

**Happened:** "I can't use `*` between `float` and `f32`", though the line has no `f32` in it. The 0.5 had quietly become one, because of the column on the left.

**Expected:** "expected `f32`, found `float`", with the advice to write `f32(...)`.

### 11. No advice when a struct meets the wrong kind of number

**Status:** fixed in 0.04, for `min` and `max` as well.

**Tried:** `V(1, 0) * rand()`, where `V` is made of `f32` fields, and `V(1, 2) * n` with a whole number `n`.

**Happened:** "I can't use `*` between `V` and `float`", and nothing else. It looks as if a struct could not be scaled at all.

**Expected:** the advice that two plain numbers get: "write `f32(...)`".

### 12. `argmin` doesn't say how it wants to be asked

**Status:** fixed in 0.04, and the guide says it too.

**Tried:** `argmin(s for s in Scrap by distance(s))`, and then `argmin(s for s in Scrap)`.

**Happened:** "expected `,` or `)` here, found `by`", and "`argmin` needs a number to compare".

**Expected:** a hint that the thing to compare goes in front, `argmin(distance(s) for s in Scrap)`, and that the answer is still the row.

### 13. Habits from other languages get puzzling answers

**Status:** fixed in 0.04, together with `n--`, `#` and `null`. Words such as `def`, `class` and `switch` still get "expected a new line before ...".

**Tried:** `a && b`, `a || b`, `elif`, `n++` and `/* a note */`.

**Happened:** `&&` says "there are no references in Relva". The others say that a value or a new line was expected.

**Expected:** how it is written here, as `!a` already does: "use `not` to negate".

### 14. Only the first mistake in a function is shown

**Status:** fixed in 0.04. After a mistake the compiler goes on with the next statement. A name that the broken statement would have made is unknown from there on, and lines that only use it stay out of the list.

**Tried:** a program with three unrelated mistakes, one after the other.

**Happened:** one message per run. The top level of a program counts as one function, so a small program shows its mistakes one at a time.

**Expected:** all three, at least when a later line doesn't use what an earlier one failed to make.

## Things I wanted to write

### 15. `first` doesn't work on a table

**Status:** fixed in 0.04. `last` still only works on lists.

**Tried:** a table with a single row for the state of a game, and `first(Game)!` to get at it. Then `first(folder.files)` on a list of back-links.

**Happened:** "`first` doesn't work on `the table Game`". `len(Game)` and `count(Game)` do. Every program I wrote ended up with a made-up `id: int key` so that `Game[0]!` works.

**Expected:** the first row, or `none`.

### 16. `doomed` refuses a link that can be empty

**Status:** fixed in 0.04.

**Tried:** `count(b for b in Bead where doomed(b.ahead))`, to see how many beads just lost the one ahead.

**Happened:** "`doomed` needs a row". I had to write `where if let a = b.ahead { doomed(a) } else { false }`.

**Expected:** an empty link is not doomed, so the answer is `false`.

### 17. A `match` can't stand on one line

**Status:** fixed in 0.04.

**Tried:** `match n { 1 => "one", 2 => "two", _ => "many" }`

**Happened:** "start each `match` arm on a new line". The commas are accepted and then not enough.

**Expected:** a comma separates arms as well as a new line does.

### 18. `sin` and its relatives refuse an `f32`

**Status:** fixed in 0.04, for `cos`, `tan`, `exp`, `ln`, `pow` and `atan2` as well.

**Tried:** `b.x = sin(b.angle) * 2.0`, with `f32` columns.

**Happened:** "`sin` needs a `float`, but this is `f32`", and it takes two conversions: `f32(sin(float(b.angle)) * 2.0)`. `sqrt`, `floor`, `ceil`, `round`, `abs`, `min`, `max` and `clamp` take an `f32` as it is.

**Expected:** an `f32` in, an `f32` out.

### 19. A rejected `attempt` can't give an answer

**Status:** fixed, as proposed at the end of this note.

**Tried:** asking "what would happen if": play a move inside `attempt`, look at the result, take the move back.

**Happened:** `reject` takes back the variables too, so the answer has to come out through which branch ran. Even a yes or no takes two blocks, one inside the other:

```
fn survives(s: Swallow, turn: float) -> bool {
  var safe = false
  attempt {
    attempt {
      fly(s, turn)
      if not doomed(s) { reject }    // yes: take it back, and say so
    } else { safe = true }
    if not safe { reject }           // no: take that back as well
  }
  return safe
}
```

A number, such as how good a move is, can't come out at all. Looking ahead is what `attempt` is best at in a game, and there the answer is the whole point.

**Expected:** a way to take everything back except one value, for example `let safe = attempt { fly(s, turn); reject not doomed(s) }`.

**Seen again with note 26 fixed:** the game for two compiles in 0.04, but this search still doesn't, because it also draws each future it tries. A block may draw only if it always ends in `reject`, and to get its answer out this one has to be able to succeed. A form that always takes everything back and hands out one value would fall under the rule of note 26 as it stands, so the search could draw as well. Until then it can look ahead twice: once to draw, and once for the answer.

**Seen again in 0.04:** [`bench/whatif`](bench/whatif) asks an airline what would happen if a flight left late. The answer people want is a number, the minutes lost, and it can't come out. So the program can only ask whether they are more than 200, with one block inside another. Its test leaves out one line at a time, and 4 of 48 slips spoil the data without a word. All 4 are in that double block. With the form proposed below there is no such block, and no way to forget its last `reject`: now it is none of 36.

**Proposal:** `reject` may carry a value, and then the `attempt` is an expression with that value.

```
let safe = attempt { fly(s, turn); reject not doomed(s) }

fn worth(m: Move) -> int = attempt {
  play(m)
  if lost() { reject -1000 }
  reject count(s for s in Stone where s.mine)
}
```

1. Every way through such a block has to end in a `reject` with a value, and all these values need the same type. So it is a look ahead that never succeeds. It needs no `else`, and it may draw.
2. The value is worked out before anything is taken back, and then it is copied out. Numbers, texts, lists, structs and enums can come out.
3. A link can come out only if the block adds no rows to that table. Otherwise the row might be one that is about to vanish. The compiler knows which tables a block adds rows to, also through the functions it calls.
4. A `reject` with a value in an `attempt` that nobody asks for a value is refused, and so is one without a value where one is needed.

**What was built:** exactly this. The form may stand wherever a value can, also in the middle of a line and inside another `attempt`. The search from note 26 compiles again with it, and draws. Without the drawing, it takes the same path in 400 frames as with the two blocks. The random programs about `attempt` use it too: as a number, a text, a list or a row that may be missing. While preparing it I found notes 30 and 31.

### 20. `where` can't open something that may be `none`

**Status:** built after 0.09, as proposed, and with what the answer below asks for. The tests are in `tests/15-loops.txt`, and the random programs use it too.

**Tried:** `for j in Joint where let a = j.ahead and a.n > 3 { ... }`

**Happened:** "expected a value here, found `let`". `if` and `while` allow it.

**Expected:** the same conditions as in an `if`.

**Proposal:** after `where`, allow what `if` allows: conditions joined by `and`, where each is a question or a `let name = something that may be none`. The name is known in `order by`, in the body, and in what a list or a sum collects.

```
for j in Joint where let a = j.ahead and a.n > 3 order by a.n { print(a.n) }
let owners = [o.name for p in Pet where let o = p.owner]
```

Today `let` after `where` is always an error, so no program would change its meaning. `for x in xs where C { B }` means the same as `for x in xs { if C { B } }`, and the checker already knows everything about the second form, also inside a `par for`. As in an `if`, `let` would not be allowed under `or` and `not`.

**Answer: yes, with one addition.** With `order by`, all rows are asked first, and only then does the first round run. So the name has to keep what was found when its row was asked, even if an earlier round changes `j.ahead` in the meantime. The same is true of `where` today: in the program below, the second round still runs, although its row has no `ahead` any more. A test should hold on to both.

```
table J { n: int, ahead: J? }
let a = new J(1, none)
let b = new J(2, a)
new J(3, b)
for j in J where j.ahead != none order by j.n desc { print(j.n, j.ahead?.n); for k in J { k.ahead = none } }   // 3 2, then 2 none
```

### 21. What a deletion takes along can't be seen before the `commit`

**Status:** built after 0.08, as `cascade()`, the way the answer below asks for. The tests are in `tests/14-cascade.txt`, and the random programs use it too. In a `par for` it is refused only if its marks would stay: in a question that takes them back, each row can ask what it would take along. `doomed()` without a row exists as well now, and it is a question this time: it changes nothing, and lists how many rows of each table are marked and in how many rows each field would lose a link.

**Tried:** `delete body`, and then `doomed(arm)` for a row that needs that body.

**Happened:** `false`. The arm only goes at the `commit`. Inside an `attempt` there is no `commit`, so a guess about the future still has arms without a body.

**Expected:** a way to ask, or a way to mark everything that will go.

**Proposal:** `doomed()` without a row. It works out everything the next `commit` would remove, marks it, and gives the number of marked rows. From then on `doomed(arm)` is true.

```
attempt {
  delete body
  let n = doomed()
  // look only at what is left
  reject
}
```

A `commit` starts with this work anyway, so only its first step has to become a function of its own. No row moves and none is removed, so it can be allowed inside an `attempt`, where `reject` takes the marks back, and inside loops over tables. In a `par for` it has to be refused.

`doomed(arm)` should not find out by itself. It would have to search all tables again after each `delete`, and a loop that asks and deletes would pay for a `commit` in every round.

**Answer: change it. The work is right, but it isn't a question.** `doomed()` would mark rows for good, so asking would change what happens later:

```
delete body
doomed()              // the arm is marked now
arm.body = other      // without the line above, this saves the arm. With it, the arm goes anyway
commit
```

I ran both by hand, with a loop that deletes every arm whose body is doomed in place of `doomed()`: the arm stays without that loop and goes with it. So give it the name of something that is done. My choice is `cascade()`, which is what SQL calls it. It gives the number of rows that it marked, everything else stays as proposed, and `relva effects` should name what it can delete. A program that has a function called `cascade` would have to rename it, so the change log should say so.

The guide should also say what it does not do: `arm.boss` still shows a boss who is marked, because links are only emptied at the `commit`. A look at "only what is left" has to ask `doomed(...)` for optional links too.

### 22. Counting in steps

**Status:** built after 0.09, except for part 2. Counting down takes no list and no time to sort, and `5..1` is refused with advice. The advice after `step`, `downto`, `reversed` and `range` is still open. The tests are in `tests/15-loops.txt`. `by` is left for later, because `where` does the same: `for i in 3..100 where i % 7 == 3` for steps of 7, and `for i in 1..=5 order by i desc` for 5, 4, 3, 2, 1.

**Tried:** `for i in 0..10 step 2`, and counting down from 5 to 1.

**Happened:** "expected `{` here, found `step`". `5..1` is empty, without a word.

**Expected:** some way to do both, or a hint to use `while`.

**Proposal**, in three parts that don't need each other:

1. **Counting down needs no new word**, only a faster way to do it. `order by i desc` collects the numbers in a list and sorts them: 298 ms for three million rounds, where a `while` takes 20. If a loop over a range is ordered by its own variable and by nothing else, the compiler can simply count down.
2. **Steps:** `for i in 3..100 by 7`. `by` is a word of the language already, and right after a range it is always an error today, so no program would change its meaning. A step has to be at least 1: a smaller constant is refused, and a smaller number that comes up while the program runs stops it. `order by i desc` gives the same numbers backwards. If the compiler counts the rounds and works out `i` from that, nothing can overflow at the end of the range, and `par for` works as it does now.
3. **A range of two constants that is always empty**, like `5..1`, is surely a mistake. Refuse it, and say "to count down, write `for i in 1..=5 order by i desc`". The same advice helps after `step`, `downto`, `reversed` and `range(5, 0, -1)`, which people will bring from other languages.

**Answers:**

1. **Counting down without the list: yes, but only if there is no `where`,** or if nothing in the loop can change what the `where` reads. Today all numbers are asked before the first round. This prints `5 4 3 2 1 0`, and a plain count from the top would print `5 3 1`:

   ```
   var ok = [true; 6]
   for i in 0..6 where ok[i] order by i desc { print(i); if i > 0 { ok[i - 1] = false } }
   ```

2. **`by`: yes,** as proposed. Count the rounds without a sign: from the smallest number to the largest there are more rounds than an `int` can hold. Note 35 shows how easily the end of a range goes wrong.
3. **Refusing an empty range: yes, for two numbers written in place, where the first is larger.** `0..0` is an honest empty range, and `0..rows` should stay possible while someone sets `let rows = 0` to try something. The advice after `step`, `downto`, `reversed` and `range` is good in any case.

### 23. `break` is refused in a loop inside a `par for`

**Status:** fixed in 0.04.

**Tried:** `par for p in P { for i in 0..10 { if i > p.x { break }; p.n += 1 } }`

**Happened:** "`break` can't be used in a `par for`: other workers would already be past that point". This `break` only leaves the small loop, and no other worker is in there.

**Expected:** it compiles.

## Speed

### 24. A busy loop at the top level runs 2.4 to 3.8 times slower than it could as WebAssembly

**Status:** fixed in 0.04, for browsers as well. In WebAssembly, a loop in code that runs once is now a function of its own, which is called for 1 round, then for 2, 4, 8 and so on, so the fast code gets its chance early. In Chromium `nbody` went from 2,240 to 524 ms, `particles` from 1,626 to 498 and `sieve` from 1,718 to 961; in Node the gain is as large. `tests/cost.mjs` compares such a loop with the same loop in a function.

**Tried:** the benchmarks with `relva run --wasm`, which is also what happens on a computer without `gcc`.

**Happened:** `nbody` takes 1,275 ms instead of 334, `particles` 1,055 instead of 291, `sieve` 995 instead of 407. Node and Chrome first compile quickly and swap in the fast code later, but only at the next call of a function. The main program is called once. The same loop inside a function ran in 308 ms instead of 1,142.

**Expected:** the fast code from the start. In Node, `v8.setFlagsFromString('--no-liftoff')` before the program is compiled does that. In a browser, the compiler would have to put the body of a busy top-level loop into a function of its own. No program in `tests/*.txt` can show this, because the clock stands still there.

### 25. A function that calls itself 10,000 deep stops in WebAssembly

**Status:** fixed in 0.04 for `relva run --wasm`. A program with recursion now runs on a thread with a stack of 256 MB, which has room for millions of calls. Other programs start as before. In a browser the size of the stack can't be changed, so there the limit stays; the guide now says so.

**Tried:** a depth-first walk along a chain of 20,000 rows.

**Happened:** "too much recursion: a function kept calling itself". 8,000 deep works and 10,000 doesn't, while the native program has no trouble with 100,000. The fast code of note 24 needs less room and gets to 20,000.

**Expected:** a deeper stack, or a message that says the program may be right and the walk is too deep for WebAssembly.

## Met on the way to 0.04

### 26. A guess about the future can't be drawn any more

**Status:** fixed in 0.04. A block that always ends in `reject` may draw now. A block that may also succeed still can't, because the picture of a rejected try would stay on the screen. Printed text stays held back in both, so a block that only looks ahead prints nothing.

**Tried:** what a game for two does to hide a slow line. Each frame starts from the state both sides agree on, plays ahead with the moves that are still on their way, draws the result, and takes everything back:

```
attempt { for i in 0..12 { step() }; show(); reject }
```

**Happened:** 0.03 draws it. The first draft of 0.04 said "`show` draws, so it can't run inside `attempt`" and "draw it after the block". But after the block the guess is gone, and nothing can be handed out of a rejected `attempt` (note 19). A search that draws every future it tries has the same trouble.

**Expected:** drawing stays possible in a block that can only end in `reject`. Such a block is a look ahead, so there is no "all or nothing" to break, and the guide can say that a picture stays. Otherwise note 19 has to come first, with an answer that can hold a list of what to draw.

### 27. A text over several lines only says that a quote is missing

**Status:** fixed in 0.04. The message now says how to write it.

**Tried:** the holes of a music box as a small picture, eight lines between one pair of quotes:

```
const strip = "
o...o...
..o...o.
"
```

**Happened:** "this text is missing its closing quote", although the quote is there, eight lines further down. Nothing said that a text has to end on the line where it starts.

**Expected:** the message says so, and shows `\n`. For a picture like this one, a list of texts reads better than one long text, and a list may run over several lines.

## Calling a program from JavaScript, 0.04

### 28. Small questions cost more at the border than in the program

**Status:** fixed, with the four things below.

**Tried:** 50,000 what-if questions from JavaScript, one call for each, as in [`bench/whatif`](bench/whatif). Somebody else measured such a program too and found it 4.6 times as slow as undo by hand in JavaScript.

**Happened:** 193 ns for one question, against 55 ns by hand in JavaScript. Only about 46 ns of that is the program, `attempt` included. An empty call costs about 90 ns. All 50,000 in one list cost 97 ns each, because every whole number in the list becomes a `BigInt` on its way.

**Expected:** a call with ordinary values costs little more than what it does.

**What was done:** four things, and none changes what a program means. Together they brought 193 ns down to 57, and an empty call from 88 to 15. The tests of the border pass with them, with 1,500 random programs.

1. Rows move only when a function commits. So JavaScript can remember the number of a row until the next commit, instead of asking the runtime at every use.
2. What a row knows about itself can stand in private fields of its class instead of a `WeakMap`.
3. For a function that takes and gives only plain values and rows, the compiler writes a second door that takes whole numbers as floats, and JavaScript code for this one function that checks each value on the spot. Whatever doesn't fit goes the way of today, which knows what to say.
4. Whole numbers go into a list as two halves of 32 bits.

### 29. Nothing said how to use it in a project

**Status:** fixed.

**Tried:** to use Relva in an empty project, as somebody would who has just found it.

**Happened:** the README only said how to clone the repository. `npm install github:ReverbDesigns/verdigris-lang` worked, but it brought 5.2 MB: the tests, the pictures and the website as well.

**Expected:** three lines in the README, and only what is needed. It is 0.6 MB now, and `tests/install.mjs` installs it into an empty project and uses it there.

## Met on the way to answers out of a rejected `attempt`

### 30. What stands inside a text escapes two checks

**Status:** fixed.

**Tried:**

```
print("{if n == 0 { attempt { n = 1; if not append_file("log.txt", "x") { fail("no") }; reject }; 1 } else { 2 }}")
```

**Happened:** it compiles, and it writes the file, although the block is rejected. The rules for whole functions looked at every expression except the ones in the `{}` of a text. The rule that a function may not change `T.n` both directly and through `mut` was skipped there too, so `print("{f(mut t.n)}")` was accepted where `let x = f(mut t.n)` was refused.

**Expected:** the same rules inside a text as outside.

### 31. A list stays empty after a `reject`

**Status:** fixed.

**Tried:**

```
var xs = [1, 2, 3]
attempt {
  xs.push(4)
  let ys = [if xs.len == 4 { xs.clear(); 1 } else { 0 }; 2]
  reject
}
print(xs)
```

**Happened:** `[]`. The value in `[value; n]` had a name in the compiler's tree that most of its passes skip, because the same name usually holds a variable. So the pass that asks how a block changes a list saw only the `push`, and thought that cutting the list back to its old length would undo everything.

**Expected:** `[1, 2, 3]`. The value has a name of its own now, so no pass can miss it.

## From a review of the speed

An outside review measured `field-fixes` and made four suggestions. One was note 19. These are the other three.

### 32. A lookup by number always went through the index

**Status:** fixed.

**Tried:** `Unit[id]` in a table whose numbers go up by one from row to row.

**Happened:** every lookup worked out a hash and searched the index. With a million rows that took 50 to 180 ns in a native program, depending on where the index lay in memory, and 110 ns as WebAssembly.

**Expected:** no search. Now the first key tells which row it has to be, and one look shows whether it is. That takes 20 and 46 ns. If the guess is wrong, the index is asked as before, and the lookup takes one or two nanoseconds longer than it did. That is the price for numbers in no order. After a deletion the rows move up, so only those before the gap are found this way.

### 33. Saving a block of cells took longer than copying it

**Status:** fixed.

**Tried:** a step of a whole table inside an `attempt`, as a game does when it guesses ahead.

**Happened:** as WebAssembly, the step took 5.9 ns for each row in place of 1.3. The cells of a block were copied in a loop, and each block had a call and a check for room of its own.

**Expected:** little more than the copying. Full blocks now go over in a straight line, and before a loop over a whole table the room for all of them is made at once: 3.8 ns.

The review also tried to save single cells in place of blocks. That was faster for a few changes and three times slower for many, so it stays at blocks.

### 34. A search doesn't use the back-links that would answer it

**Status:** open. This is only a proposal.

**Tried:** `first(p for p in Player where p.team == red)`, with `players: back Player.team` in `Team`.

**Happened:** it looks at every player. `red.players` has the answer ready.

**Why it can't simply be switched:** the two have different orders. A table keeps its rows in the order in which they were made, and a back-link lists them in the order in which they were linked:

```
let ann = new Player("Ann", red)
let bob = new Player("Bob", red)
ann.team = blue
ann.team = red
print(first(p for p in Player where p.team == red)!.name)   // Ann
print(first(p for p in red.players)!.name)                  // Bob
```

**Proposal:** switch only where the order can't be seen: `count`, `any`, `all`, and sums of whole numbers. Everywhere else, `relva check` could point to the back-link and say that the order may differ. The guide now says which of the two looks at every row, and the airline in [`bench/whatif`](bench/whatif) uses the back-link.

## Calling a program from C and C++

`relva build game.rv --lib` writes a library and a header. It uses the doors that `border` in `src/lower.js` makes for JavaScript, so what may cross is still decided in one place. New: `src/emit_lib.js` and `runtime/lib.c`, and `RELVA_LIB` in `runtime/rt.c`.

### 35. A loop up to the largest number never runs

**Status:** fixed.

**Tried:**

```
let top = 9223372036854775807
var k = 0
for i in top - 2..=top { k += 1 }
print(k)
```

**Happened:** `0`, without a word, natively and as WebAssembly, and with `--checked` too. The end of a range with `..=` became the end plus one, and that wrapped around to the smallest number.

**Expected:** `3`. Such a loop now runs up to and with its end, and asks whether it is there before it counts on. As WebAssembly it also became about a third faster.

### 36. The reasons for leaving a function out all speak of JavaScript

**Status:** fixed.

**Tried:** `relva build` with `--lib` for a program with `pub fn f(mut n: int)`.

**Happened:** "it changes `n` for its caller, and JavaScript has no variable that Relva could change". C does have such variables. A pointer could do it one day.

**Expected:** reasons that fit whoever asks. `check(src, { js: 'C' })` now writes them for C, and `then` may stay there, because C has no promises.

## From an outside evaluation, and from an example with a rota

### 37. One deletion made every later lookup by number slower

**Status:** fixed. An outside evaluation of 0.05 found it.

**Tried:** 100,000 rows with the numbers 0 to 99,999. Delete number 1, `commit`, then find each remaining row by its number.

**Happened:** it took about 10% longer than in 0.04, and over four times as long as without the deletion. Since 0.05, the row is guessed: the number minus the first number (note 32). Behind the gap, every guess was off by one, so each lookup looked in the wrong place first and asked the index afterwards.

**Expected:** a deletion that moves all rows by the same distance shouldn't matter.

Now the guess is made anew whenever the index is: a look at up to 64 rows shows which distance between number and row is the most common. If fewer than one row in eight has it, no guess is made. Rows that an `attempt` adds don't change the guess, because they may go again.

### 38. An `attempt` in a `par for` is refused for a reason that isn't true

**Status:** fixed. First the message, and then the loop itself: it runs now.

**Tried:** `par for t in Team { total += quote(t) }`, where `quote` is an `attempt` that gives back a whole number.

**Happened:** "it builds text or lists". It builds neither.

**Expected:** the true reason. All trials change the same data, so only one can run at a time. The message now says that, and names the function that has the `attempt` in it.

**What was missing:** asking a thousand questions at once is what a planner would want, and what several processors are for.

**How it worked at first:** in a native program each worker was a copy of the whole process, so every trial had a world of its own, and the ordinary compiled code ran in it. Only the numbers, bools and links in each worker's own rows and the parts of each sum come back. In [`bench/whatif/teams.rv`](bench/whatif/teams.rv), 240,000 questions took 1.0 to 1.4 seconds on one core and 0.36 to 0.38 on four. A loop that is too short for that costs about 5 ns more for each row.

**After 0.10:** it also works as WebAssembly, on Windows and in a C library. [Note 52](#52-questions-on-several-cores-worked-only-on-linux) has the details.

### 39. A few changes in large tables cost about twice as much as undo by hand

**Status:** open. An outside evaluation of 0.05 found it.

**Tried:** 100,000 bookings on 10,000 flights. Each question moves two bookings to another flight, looks whether they fit, and takes it back.

**Happened:** 1.7 to 2.2 times as long as undo by hand in JavaScript. Here it was 70 to 80 ns against about 40.

**Why:** five numbers change, and each sits in a block of its own. A block has 64 bytes, and all of it is saved and put back, which takes about 10 ns. Everything else in the `attempt` takes 4 ns together.

**Tried since:** blocks of 8 bytes. This question took 15% less time, and a trial that changes a whole table took 2.3 times as long. So the blocks stay as they are.

**Idea:** the compiler knows which columns are only ever changed in single rows. Those could have smaller blocks.

### 40. A constant in capitals gets strange advice

**Status:** fixed.

**Tried:** `const DAYS = [...]`, as in many other languages.

**Happened:** "try `dAYS`". Only the first letter had become small.

**Expected:** `days`.

### 41. An empty list doesn't learn its type from the other half of an `if`

**Status:** fixed. The tests are in `tests/01-basics.txt` and `tests/03-refused.txt`.

**Tried:** `let before = if let p = to { [x.what for x in problems(p)] } else { [] }`.

**Happened:** "I cannot tell what this empty list holds". The other half says it: a list of texts. A function that returns `[text]` has no such trouble, because the type is known before.

**Expected:** if one half is only `[]`, it takes the type of the other half. The same goes for the arms of a `match`.

**Now:** it does, also in `else if`, in a `match`, and in an `if` inside another one. If every branch is empty, or the other one holds no list, there is a message as before.

## From a comparison with Lyric

An outside comparison named three things that set Relva apart: transactions, trying things out, and work on several processors. It asked for them to be efficient, to combine, and to be checked before the program runs.

### 43. `pure` and `relva effects` don't know that a trial leaves nothing behind

**Status:** fixed.

**Tried:** `pure fn quote(t: Team, hours: int) -> int = attempt { book(t, hours); reject ... }`.

**Happened:** "`quote` is marked `pure`, but it adds to `Job`". `relva effects` listed the job as added, too.

**Expected:** nothing is left of it, and the compiler can know that. An `attempt` with an answer always ends in `reject`. One that may succeed still counts as a change.

## Several worlds in one C library

### 42. A C library had one world at a time

**Status:** fixed. An outside evaluation asked for it, because `start()` in JavaScript gives as many worlds as you like.

**Before:** `game_world_start` ended the world before it. For a second one next to it, the program had to be built again under another name. That was no help to a server with a room for every match, or to an editor that shows a preview while the game runs.

**Now:** every call names its world, as `world.join("Ada")` does in JavaScript.

```c
game_world *w = game_world_start(NULL);
game_Player *ada = game_join(w, "Ada");
game_leave(w, ada);
game_Player_gone(ada);        // a row knows its world
game_world_end(w);
```

This changes every call from C. A call that chooses the current world would have left the others as they were, but a forgotten one would have sent `game_tick` to the wrong room without a word.

**How:** tables and counters keep their fixed addresses. When a call names another world than the last one, the state of the old one is put aside and that of the new one put in place, about 35 ns. Programs with one world pay nothing. A world and a row are numbers for C: 26 bits for the turn, 12 for the world, 26 for the place.

**Left for later, if somebody needs it:** worlds on several threads at once. Then all state has to hang on one pointer. I tried that with the seven speed programs. Five didn't change, ranking web pages took 7% longer, and the game world 8 to 12%. The calls in C would stay the same.

## From trying Relva on Windows

### 44. Loops over several columns were slow on processors from AMD

**Status:** fixed. It has nothing to do with Windows, but that is where it came up: `bench/particles.rv` took longer as a native program than as WebAssembly.

**Happened:** every column got its own range of addresses, and all of them began at the same place within it. So the fields of one row had addresses that differ only in their highest bits. Processors from AMD sort their fast memory by the lower ones, and each field pushed the last one out.

**Now:** each column begins a few pages and a line further along than the one before.

| | AMD EPYC 7763, before | after | Intel Xeon 2.3 GHz, before | after |
|---|---|---|---|---|
| `particles` | 826 ms | 72 ms | 168 ms | 167 ms |
| `nbody` | 588 ms | 363 ms | 239 ms | 242 ms |
| `graph` | 1,323 ms | 982 ms | 1,220 ms | 963 ms |

### 45. `tests/parallel.mjs` can't clean up on Windows

**Status:** fixed. The Windows job in `.github/workflows/tests.yml` no longer changes the line itself.

**Happened:** `gcc -o p0` makes `p0.exe` on Windows, so `fs.rmSync(f)` stops the test because there is no `p0`.

**Expected:** `fs.rmSync(f, { force: true })`. The folder with everything in it is removed at the end anyway.

### 46. Two rows with the same key

**Status:** fixed. An outside review of the code found it. The tests are in `tests/02-tables.txt`.

**Tried:** `table T { k: Other? key }`, two rows with different keys, and then `delete` for both rows of `Other`.

**Happened:** the `commit` emptied both links, so both rows had the key `none`. `T[none]` found only the first one, and nothing was said. The same happened with an `Other?` inside a struct or an enum.

**Expected:** a key never changes, and no two rows share one.

**Now:** the compiler refuses such a key if the program ever deletes rows of `Other`, or if they can go along with something else. Programs that never do keep working, and so do those that only try it in an `attempt` that always takes it back.

### 47. A function that ends with an `attempt`

**Status:** fixed. The same review found it. The tests are in `tests/08-undo.txt`.

**Tried:** `fn f() -> int { attempt { ...; reject } else { return 1 } }`.

**Happened:** "`f` promises `int` but can reach the end without returning one", although the block always rejects and `else` always returns.

**Now:** the program goes on after an `attempt` only if one of its two blocks reaches its end. A line that can never run after it is an error, as it is after an `if`.

### 48. A very wide loop never got its fast code

**Status:** fixed. The same review found it. The test is in `tests/cost.mjs`.

**Tried:** `for i in -5_000_000_000_000_000_000..5_000_000_000_000_000_000 { ... }` with a `break`, in the main program, as WebAssembly.

**Happened:** the answer was right, but 600 million rounds took 1,500 ms instead of 900. Such a loop runs in pieces that grow, so that the browser can swap in fast code between two of them. The number of rounds left was more than an `int` can hold, looked negative, and so the first piece was the whole loop.

**Now:** that number is compared without a sign.

### 49. An `omp ordered` without a loop around it

**Status:** fixed. The same review found it. `tests/parallel.mjs` checks the C code for it.

**Happened:** a `par for` with trials copies the process and uses no OpenMP, but the C code had an `#pragma omp ordered` where the first process adds up the sums. gcc ignores that there. The rules of OpenMP don't allow it.

**Looked at as well:** the process was copied after OpenMP had started its threads, and a trial can run a `par for` of its own. OpenMP doesn't promise that this works. With gcc it did. Since note 52 no process is copied any more.

## From a comparison with Bevy, Flecs and Odin

### 50. `back` lists are slow to read, and fill most of the undo notes

**Status:** fixed, at a price for programs that mostly change such lists. The tests are in `tests/02-tables.txt` and `tests/cost.mjs`. Two outside benchmarks of 4067929 and 2df198a led to it. They are in [`bench/peers`](bench/peers/README.md).

**Tried:** 4,000 teams with 50 jobs each. Every question adds up the hours of about eleven teams, `sum(j.hours for j in t.jobs)`, and the jobs of a team are far apart in the table.

**Happened:** 240,000 questions took 1,244 ms on an Intel server, and 916 ms with Flecs. The same steps written by hand in C took about 140 ms.

**Why:** a `back` list was a chain. Each row knew only the next one, so the processor had to wait for one row before it could ask for the next. Adding up took roughly four fifths of the time here, and undo was the smaller part. With the jobs of each team side by side in the table, a similar run took 350 to 620 ms.

**Also:** when a flight is cancelled, 82.8% of the undo notes (789 of 953 bytes) were for these chains: next, previous, first, last and count. Each was saved in a block of 64 bytes. Smaller blocks were no faster in 40 direct comparisons.

**Now:** the rows of each list lie side by side, as an array of row numbers. An `attempt` saves where a list begins and how long it is, and hardly ever its rows. So a cancelled flight takes 404 bytes of undo notes, and 209 of them are for the lists.

* **In a list with room for fewer than 64 rows,** the rows behind one that leaves move up.
* **With room for 64 or more,** a row that leaves makes a hole, and each row knows its place. Without that, taking a row out of a list of 100,000 took 3,600 ns. The holes are closed when half of the list is holes.

As native programs on one core of an Intel Xeon at 2.6 GHz, the middle of 9 rounds:

| | Chain | Now |
|---|---:|---:|
| A question about a team | 4,647 ns | 1,045 ns |
| A question about a cancelled flight | 288 ns | 196 ns |
| A question about a late flight | 18 ns | 18 ns |
| Reading, for each row of a list of 50 | 74 ns | 1.9 ns |
| Reading, for each row of a list of 100,000 | 3.2 ns | 0.8 ns |
| Giving a row to another list, 50 rows each | 22 ns | 130 ns |
| The same with 1,000 rows each | 21 ns | 57 ns |
| The same with 100,000 rows each | 116 ns | 102 ns |
| The same as a trial, 50 rows each | 302 ns | 305 ns |
| A new row in a list, a million in a row | 18 ns | 41 ns |
| A `commit` after many deletions | 1.33 ms | 1.62 ms |

How long a chain takes to read depends on where its rows are in memory. For 50 rows it was between 21 and 77 ns from run to run.

**After 0.10:** closing the gaps goes through all rows that have such a list. That now happens only if at least as many places may be gaps, or few rows in very many lists are slow to move: 100,000 moves of 200 rows among a million lists took 560 ms, and take 9 ms. Gaps are also closed while an `attempt` runs, among the lists that were placed since it began. Before, 16 million moves in one `attempt` took 124 MB, and take 13 MB.

**After 0.14:** inside an `attempt`, taking a row out of a short list from before the `attempt` copied the list. For the first row that isn't needed, because the list can begin one place later. The place before it, which says how much room a list has, then still belongs to the row that left. So room is a negative number there now, and a row number means "none": the next row that is added copies the list. As native programs on one core of an Intel Xeon at 2.3 GHz, a cancelled flight takes 121 ns and not 137, and the questions about teams 152 ms and not 172, because both empty their lists from the start. As WebAssembly it is 270 ns and not 305, and 207 ms and not 253. A row from the middle takes about as long as before. Smaller undo notes changed nothing here either.

A list that has lost its first row that way has no room, so the next row that is added copies it. There it matters that a short list stays short, up to 59 rows as outside an `attempt`. In a long one, the place of every row has to be saved. When the limit was 48 rows, taking the first of 56 out and putting it back took 130 ns. Now it takes 24, and 32 before all this.

**Tried as well:** holes in lists with room for 32. Giving a row to another list of 50 then took less than half as long, but a question about a team 12% longer.

### 51. `len` of an `if` with two `back` lists

**Status:** fixed. It came up while testing note 50, and is older than that. The tests are in `tests/03-refused.txt` and `tests/02-tables.txt`.

**Tried:** `len(if len(T) > 1 { a.js } else { b.js })`, where `js` is a `back` list.

**Happened:** the compiler stopped with an exception, "Cannot read properties of undefined (reading 'link')", and didn't say what is wrong with the program. It was not only `len`: `for`, `sum`, `first` and `contains` did the same, `match` did it as well as `if`, and so did a function that ends in `= t.js`.

**Why:** a `back` list is a place in the data and not a value, so the compiler has to know whose list it is. Behind an `if` it no longer did.

**Now:** a branch can't give a `back` list or a whole table, and a function can't return one. The message shows the way around it: choose the row first, as in `(if len(T) > 1 { a } else { b }).js`.

### 52. Questions on several cores worked only on Linux

**Status:** fixed. The tests are in `tests/parallel.mjs`, `tests/js.mjs` and `tests/lib.mjs`, and `tests/run.mjs` runs every such loop with workers too.

**Tried:** a `par for` that asks "what if?" about every row, in a browser, in a C library, and on Windows.

**Happened:** the answers were right, but the rows took turns on one core, without a word. Those are the places that programs like this are made for.

**Why:** a worker was a copy of the whole process, made with `fork()`. Windows and WebAssembly have nothing like it, and a library must not do that to the program it is a guest in. It was also on thin ice next to OpenMP (note 49).

**Now, natively:** workers are threads. The compiler works out which columns and key indexes a trial can change, and each worker copies those. It reads everything else where it is. The functions that a trial calls exist twice, once for the program and once for a worker's world. Texts and lists of the program are only lent to a worker: it neither counts nor frees them. In a library, threads start only after `game_world_threads(w, 4)`, and they end before the call does.

**Now, as WebAssembly:** each worker is a second instance of the program on a thread of its own, and gets a copy of the whole memory. `start({ workers: 4 })` starts them. A browser allows that only for pages that are cross-origin isolated, and others get a message in the console.

**What stayed the same:** the answer never depends on the number of threads. If a trial stops the program, the first thread does those rows again, one by one, so the message and the line are the same as in a plain `for`.

| 240,000 questions on an Intel Xeon | 1 thread | 4 threads before | 4 threads now |
|---|---:|---:|---:|
| Native, on Linux | 227 ms | 62 ms | 60 ms |
| From C, as a library | 221 ms | 221 ms | 62 ms |
| From JavaScript, in Node | 323 ms | 323 ms | 93 ms |
| Native, for Windows, tried with Wine | 242 ms | 243 ms | 90 ms |

**The price:** `fork()` copied only the memory that a worker really changed. A thread copies whole columns. With 2 million rows, four workers took the peak from 132 to 520 MB. In return a round took 250 ms and not 300. If the copies would cost more than they save, or need more than half of the memory that is free, there are fewer workers or none.

**Still open:** the playground has no workers, because GitHub Pages can't send the two headers that a page needs for them.

### 53. A small deletion costs as much as the whole table

**Status:** better, not solved. The tests are in `tests/14-cascade.txt` and `tests/cost.mjs`.

**Happened:** taking one row out of a table of a million with a key took 16 ms, and 45 ms with links from other tables. Only asking, with `attempt { delete a; cascade(); reject }`, took 2.8 ms.

**Why:** most of it was the key index, which was built anew after each `commit`. `cascade()` went through every row that could go along.

**Now:** `cascade()` follows the `back` lists of the rows that go, if each link that takes rows along has one. After it has seen an eighth of all rows it goes through the tables as before, because then that is faster. If fewer than one row in 16 goes, and no key holds a link to rows that move, the index is corrected in place.

As native programs, one row deleted, with a key:

| Rows | Only asked | | `commit`, no links | | `commit`, with links and two tables that go along | |
|---:|---:|---:|---:|---:|---:|---:|
| | before | now | before | now | before | now |
| 1,000 | 2.4 µs | 0.1 µs | 2.0 µs | 0.5 µs | 9.6 µs | 6.2 µs |
| 10,000 | 39 µs | 0.5 µs | 23 µs | 10 µs | 93 µs | 67 µs |
| 100,000 | 240 µs | 6 µs | 730 µs | 150 µs | 1.7 ms | 0.8 ms |
| 1,000,000 | 2.8 ms | 0.03 ms | 16 ms | 2.1 ms | 45 ms | 20 ms |

With up to 20,000 rows and a `commit` in each frame that takes 1 or 2% of them, nothing changes much.

**What is left:** a `commit` still closes the gaps. So every row behind a deleted one gets a new number, and every link to those rows is corrected. Leaving gaps for a while would avoid that. But then every loop has to skip them, and the order of rows, the debugger and the calls from JavaScript and C rely on tables without gaps.

### 54. A trial can give another answer than the deletion itself

**Status:** solved for an `attempt` that always ends in `reject`. The tests are in `tests/16-trial-commits.txt`, and `tests/trials.mjs` makes random ones.

**Tried:** `fn income_if_sold(p: Property) -> int = attempt { delete p; cascade(); reject income() }`, to know the rent without a building.

**Happened:** 20, and 0 after really selling it. `cascade()` only marks rows, and until the `commit` everything still shows them. In a program that makes failing test programs smaller, one forgotten `doomed(...)` lost the bug in 49 of 113 cases, without any error.

**Expected:** `attempt { sell(p); reject income() }`, with the same `sell` that does it for real. It was refused, because `sell` commits.

**Now:** a `commit` works in there. No row moves. The rows that go get a second mark, and code that runs in a trial leaves them out. Every link that is emptied is written down like any other change, so `reject` takes it back.

**Still open:** an `attempt` that may succeed after a `commit`, and trials with a `commit` in a `par for`. Both are refused with a message.

**Good to know:** in a loop that deletes for real, the marked rows show until the `commit` after it, as always. So `for v in Var { if attempt { drop(v); reject ok() } { delete v } }` can meet a row that is on its way out. To commit after each one, go through a list whose entries may become empty: `let vs: [Var?] = [v for v in Var]`, and then `for i in 0..len(vs) { if let v = vs[i] { ... drop(v) } }`.

### 55. On a Mac, no native program could be made

**Status:** fixed. Four of the test machines in `.github/workflows/tests.yml` are Macs now, three with processors from Apple and one from Intel.

**Tried:** `relva run cities.rv` with 0.12, on a Mac with Apple's tools.

**Happened:** `clang: error: unsupported option '-fopenmp'`, and that was all. It didn't fall back to WebAssembly either, because it had found a `gcc`.

**Why:** `gcc` on a Mac is another name for Apple's clang, which has no OpenMP. Behind that were three more:

* The runtime asked for memory in pieces of 4 KB. Apple's processors have pieces of 16 KB, and refuse anything in between. So do some Linux systems for ARM.
* A worker or a library that stops with an error jumps back to where it began. It marked that place with `_setjmp` and went there with `longjmp`. On Linux these fit together. On a Mac, `longjmp` also brings back which signals the thread waits for, and nobody had noted them. The memory detectors noticed.
* Without Apple's tools there is still a `gcc`, but all it does is open a window that offers them.

**Now:** native programs and libraries work, and all test programs give the same answers as on Linux and Windows, down to the last bit of `sin` and `pow`. A `par for` that tries things has workers of its own, which don't need OpenMP. Without the tools, `relva run` says so and uses WebAssembly.

**Measured** on GitHub's Mac, a virtual one with three cores of an M1: 240,000 questions from `bench/whatif/teams.rv` took 229 ms on one core, 129 ms on two and 67 ms on three. Five small programs from `bench` ran 1.5 to 2.6 times as fast as in WebAssembly.

**Still open:** the rows of any other `par for` take turns on a Mac.

### 56. `--checked` could miss a sum that got too large

**Status:** solved. The tests are in `tests/checked.mjs`.

**Tried:** an outside check of every promise in the documents, with programs written for it. This one stood out:

`var s = 9223372036854775807; par for r in R { s += r.n }`, with a 1 in the only row, and `--checked`.

**Happened:** as a native program, -9223372036854775808 and no error, even with one processor. In WebAssembly it stopped, as it should. With more than 8,192 rows, the answer depended on the number of processors. A sum that never gets too large from the first row to the last could stop as well, because a worker didn't know what came before its rows.

**Why:** OpenMP adds up a part for each processor and puts the parts together itself, and nothing checked that last step. But checking it alone wouldn't be enough: which number gets too large first depends on where the parts begin.

**Now:** with `--checked`, one processor adds up whole numbers, from the first row to the last. That costs time, but only where somebody asked for the check. Sums of `float`s still use all of them.

**Also found there:** the smallest whole number divided by -1 has no answer in its type, and `--checked` didn't say so. `clock()` in a `par for` let the timing into the answer. And a row could show another number in a trial than after the real change.

### 57. A sum of `byte`s could leave its type

**Status:** solved. The tests are in `tests/checked.mjs`.

```
table R {}
new R()
var s = byte(255)
par for r in R { s += byte(1) }
print(s)
```

**Happened:** 256 as a native program, and 0 in WebAssembly. With more than 8,192 rows, the answer depended on the number of processors. An audit of 0.14 found it.

**Why:** the same step as in note 56. OpenMP adds the parts together itself, in 32 bits, and nothing cut the result down to 8. For `i32` and `int`, the edge of the type is the edge of the number in C too, so they were right.

**Now:** the total is cut down to a `byte` after the loop. The tests add up all three types with 1 to 20,000 rows on 1 to 4 processors, and compare with JavaScript's BigInt.

**Also found there:** note 56 left a gap. A `par for` with an `attempt` in it adds up each row by itself and then adds that to the total. If a row adds twice, `--checked` looked at the wrong number. With a total of -1, a row that added the largest `int` and then 1 made the program stop, though the total is exactly the largest `int`. The other way round, a total that got too large on the way was missed. With `--checked`, whole numbers go straight to the total now, on one processor.
