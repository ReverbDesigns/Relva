# The Verdigris guide

The whole language, why a program cannot touch freed memory, and what that costs. Every code block here is run by `node tests/docs.mjs`.

[Two kinds of data](#two-kinds-of-data) · [Delete and commit](#delete-and-commit) · [The language](#the-language) · [Several files](#several-files) · [Reading and writing files](#reading-and-writing-files) · [Why it is safe](#why-a-program-cannot-touch-freed-memory) · [What stops a program](#what-stops-a-running-program) · [What it costs](#what-it-costs) · [Inside the compiler](#inside-the-compiler)

## Two kinds of data

**Values** are numbers, text, structs, enums, optionals and lists. A value is always a copy. Text and lists are shared behind the scenes for as long as nobody can tell, and freed when the last copy goes.

**Rows in tables** hold everything that lasts, is shared, or points in circles. The only pointer in the language is a *link*, which names a row.

No expression gives you a memory address. The compiler knows every table, so it knows every place a link can be, and it can look after links the way a database looks after foreign keys.

## Delete and commit

* `delete x` marks a row. The row can still be read until the next `commit`.
* `commit` removes all marked rows at once and repairs every link to them, wherever it is kept: in columns, in lists, inside enums, and in the local variables of every function that is still running.

A dead link empties the smallest optional or list entry that holds it. If there is none, the row goes too, and the rule is applied again until nothing changes.

```rust verdigris
table Team { name: text }
table Person { name: text, team: Team, friends: [Person], boss: Person? }

let red = new Team("Red")
let blue = new Team("Blue")
let ann = new Person("Ann", red, [], none)
let bob = new Person("Bob", blue, [ann], ann)
let cat = new Person("Cat", blue, [ann, bob], bob)

delete red
commit

for p in Person {
  print(p.name, [f.name for f in p.friends], p.boss?.name ?? "no boss")
}
```

```text prints
Bob [] no boss
Cat ["Bob"] Bob
```

Ann needs her team, so she goes with it. She disappears from both lists of friends, and Bob no longer has a boss.

A `?` decides whether something goes or stays, so it is worth seeing before you delete. `vg effects` shows it:

```rust verdigris
table Property { address: text key }
table Lease { property: Property, tenant: text }
table Receipt { lease: Lease?, paid: int }

fn sell(p: Property) {
  delete p
  commit
}

let elm = new Property("12 Elm St")
let ada = new Lease(elm, "Ada")
new Receipt(ada, 1500)
sell(elm)
print(len(Lease), "leases,", len(Receipt), "receipt")
```

```text prints
0 leases, 1 receipt
```

```text effects
sell(Property)
  deletes  Property
  with it  Lease
  empties  Receipt.lease
  commits
```

A lease needs its property, so it goes too. A receipt may exist without a lease, so it stays. Had the field been `lease: Lease`, then `Receipt` would be listed under `with it`, and the record of the payment would be gone.

After a `commit`, or a call that may commit, a link in a variable counts as possibly empty. `if let`, `??`, `?.` and `!` all deal with that.

`commit` is refused where a row number could be in use: inside a loop over a table, inside `attempt` and `par`, and in the middle of an expression.

## All or nothing

An `attempt` tries something. If it gets to its end, all of it happened. If it meets a `reject`, none of it did, and the `else` block runs.

```rust verdigris
table Purse { coins: int }
let mine = new Purse(100)

attempt {
  mine.coins -= 150
  print("Paid 150, {mine.coins} left")
  if mine.coins < 0 { reject }
} else {
  print("Not enough, still {mine.coins}")
}
```

```text prints
Not enough, still 100
```

* **A `reject` takes back everything the block changed:** rows, links, your variables, and the text it printed. Printed text waits until the outermost `attempt` has succeeded. If the program stops with an error halfway, you see that text after all.
* **What can't be taken back isn't allowed inside:** writing files, drawing and `input()`. The compiler looks through every function you call.
* **A look ahead may draw.** That is a block that always ends in `reject`: `attempt { step(); step(); show(); reject }` shows the world two steps from now, and the world itself stays where it is.
* **Random numbers move on**, even after a `reject`. Otherwise another try would always meet the same bad luck. For a look ahead that has to come true, `let here = seed()` notes where the numbers are, and `seed(here)` goes back there.
* **To say why something was rejected, use the `else` block**, because the text from the rejected block is gone.

## The language

| | |
|---|---|
| `let x = 1`, `var x = 1`, `const x = 1` | fixed, changeable, known when compiling |
| `int float bool text byte i32 f32`, `T?`, `[T]` | types; numbers never convert by themselves, so write `float(n)` |
| `struct V { x: float, y: float }` | a value; `+ - * /` work on structs of numbers |
| `enum Shape { Circle(r: float), Dot }` | one of several shapes, taken apart with `match` |
| `table T { a: int, b: U? }` | rows; `new T(1)` adds one |
| `id: int key` | fast lookup: `T[5]` gives a `T?` |
| `kids: back Person.parent` | every row that links here, always up to date |
| `delete x`, `commit`, `clear T`, `doomed(x)` | mark a row, remove all marked rows, mark a whole table, ask whether a row is marked |
| `if let`, `let ... else`, `while let`, `??`, `?.`, `!` | dealing with what may be missing |
| `for x in T where ... order by ... desc` | loops over tables, lists, ranges and back links |
| `[x.a for x in T where ...]` | the same, as a list |
| `sum count min max any all first argmin argmax` | the same, as one answer; `argmin(x.a for x in T)` is the row with the smallest `a` |
| `first(T)`, `len(T)` | the first row of a table, or `none`, and how many rows it has |
| `fn f(a: int) -> int { }`, `fn f(a: int) -> int = a + 1` | functions; leave the types out and it works for any type that fits |
| `fn f(mut a: int)`, called as `f(mut x)` | the function may change your variable, and both sides say so |
| `pure fn` | promises to touch nothing, and the compiler checks it |
| `par for x in T { }` | runs on all processors, if the compiler can prove that is safe; the answer is the same on any number of them |
| `attempt { ... reject ... } else { ... }` | all of the block happens, or none of it |
| `"{name} is {x:.2}"` | text with values in it |
| `use area from "shapes.vg"`, `pub fn` | bring in a name from another file, share one |
| `read_file write_file append_file args` | files, and the words the program was started with |

A longer example, with keys, optionals and formatting:

```rust verdigris
table Word { spelling: text key, count: int = 0 }

for w in "to be or not to be".words() {
  let word = Word[w] ?? new Word(w)
  word.count += 1
}
for w in Word where w.count > 1 order by w.spelling { print("{w.spelling:<4}{w.count}") }
print("share of 'to': {float(Word["to"]?.count ?? 0) / 6:.2}")
```

```text prints
be  2
to  2
share of 'to': 0.33
```

Parallel loops, with a shared total:

```rust verdigris
table Cell { heat: float }
for i in 0..100_000 { new Cell(float(i % 8)) }

var total = 0.0
par for c in Cell {
  c.heat *= 0.5
  total += c.heat
}
print(total)
```

```text prints
175000.0
```

A promise the compiler checks:

```rust verdigris refused
table Log { line: text }
pure fn double(n: int) -> int { new Log("doubling"); return n * 2 }
print(double(2))
```

```text says
error: `double` is marked `pure`, but it adds to `Log`
  --> line 2:9
 2 | pure fn double(n: int) -> int { new Log("doubling"); return n * 2 }
   |         ^
```

## Several files

```rust verdigris
// main.vg
use Shape, area, unit as size from "shapes.vg"

let shapes: [Shape] = [Circle(1.0), Square(2.0)]
for s in shapes { print("{area(s):.2} {size}") }

// shapes.vg
pub enum Shape { Circle(r: float), Square(side: float) }
pub const unit = "cm2"
const pi = 3.14159

pub fn area(s: Shape) -> float {
  return match s {
    Circle(r) => pi * r * r
    Square(a) => a * a
  }
}
```

```text prints
3.14 cm2
4.00 cm2
```

* **`pub` shares, everything else is private.** Two files can each have their own `Item` or `helper` without a clash.
* **You name what you use**, so every name in a file is either made there or listed at a `use`. `as` gives it another name. An enum brings its variants along.
* **Paths start from the folder of the file they are written in**, use `/`, and end in `.vg`.
* **Files may use each other in circles**, because the whole program is compiled as one. That is also why `commit` still sees every link, in every file.
* **Only the file you run has statements outside functions.** Using a file never runs anything.
* **A private table is private by name only.** A function may still hand out one of its rows, and whoever holds a row can read, change or delete it.

## Reading and writing files

```rust verdigris
table Score { name: text key, points: int }

fn save(path: text) -> bool = write_file(path, ["{s.name},{s.points}" for s in Score].join("\n"))

fn load(path: text) {
  for line in (read_file(path) ?? "").lines() {
    let parts = line.split(",")
    new Score(parts[0], parts[1].to_int() ?? 0)
  }
}

new Score("Ada", 7)
new Score("Bo", 5)
if not save("scores.csv") { fail("I can't save the scores") }

clear Score
commit
load("scores.csv")
print([s.name for s in Score], sum(s.points for s in Score))
```

```text prints
["Ada", "Bo"] 12
```

| | |
|---|---|
| `read_file(path) -> text?` | the whole file, or `none` if it can't be read |
| `write_file(path, text) -> bool` | replaces the file, and says whether that worked |
| `append_file(path, text) -> bool` | adds to the end |
| `args() -> [text]` | `vg run file.vg -- a b` gives `["a", "b"]` |

* **A failure can't be missed.** Reading gives a `text?`, and a write whose answer is ignored does not compile.
* **A failed write leaves the old file alone.** The new one is finished next to it and then swapped in. That is not possible for symbolic and hard links, for devices, or in a folder where the program can't make files. Those are written directly.
* **No writing inside `attempt`.** Its promise is all or nothing, and a file on disk can't be rolled back. The compiler looks through every function you call.
* **`pure fn` and `par for` can't touch files**, and `vg effects` lists every function that does.

In the playground, files live in memory and vanish when the program ends.

```rust verdigris refused
fn save(n: int) { if not write_file("n.txt", "{n}") { fail("disk") } }
var n = 1
attempt { n = 2; save(n) }
```

```text says
error: `save` writes a file, so it can't run inside `attempt`
  --> line 3:18
 3 | attempt { n = 2; save(n) }
   |                  ^
   = try: a file on disk can't be rolled back: write it after the block
```

## Why a program cannot touch freed memory

1. **There is nothing to misuse.** No expression names a memory address. Values are copied, and a link is a typed row number.
2. **Rows are freed in one place**, `commit`. After `delete`, a row is still there.
3. **`commit` sees everything.** The compiler lists every column, list, enum and live variable that can hold a link. `commit` first works out all the rows that must go, then repairs every link, then closes the gaps and renumbers.
4. **You must look again.** After a `commit`, each link variable counts as possibly empty.
5. **No surprise in the middle.** `commit` is refused wherever a row number could be in use.
6. **Parallel loops** are accepted only if each turn changes nothing but its own row, reads no changing column of another row, and touches shared totals only with `+=`.
7. **What can't be known early** stops the program with a clear message.

This is an argument, not a mathematical proof. You also have to trust the compiler (about 2,900 dense lines of JavaScript), the runtime (about 570 lines of C), and `gcc` or your browser.

## What stops a running program

An index outside a list, division by zero, `!` on nothing, two rows with one key, running out of memory, and runaway recursion. The program prints what it had printed so far, says what went wrong, and on which line of which file, and ends with exit code 101.

Calls inside each other need room. A native program and `vg run --wasm` have enough for some hundred thousand, a browser for some thousand.

Whole numbers wrap around when they get too large, unless you compile with `--checked`. That matches Rust's release and debug builds.

Not caught: rows you no longer need but never delete. They stay, as in a database.

## What it costs

* **A `commit` looks at every link that could point at a deleted row**, in every table that can hold one. Deleting one row costs almost as much as deleting many, so delete many and commit once, such as once per frame, per request or per batch.
* **Rows that go along are found in a few passes over the tables.** When that isn't enough, as with a long chain of rows that need each other, the program lists once who needs whom and follows the list. So the time depends on the number of rows, and hardly on how deep a chain is or in which order it is stored.
* **An `attempt` costs what it changes.** Just before the first change to a cell, the program saves the 64 bytes around it, and `reject` puts them back. A list that changes is saved whole, except a list in a variable that the block only adds to. A loop that changes a whole table saves the whole column.
* **Tables stay dense and in order.** Closing the gaps moves the rows after the first deleted one.
* **Links are 32 bits**, and a table holds at most two billion rows.
* **Lists and text are copied when changed while shared.** A list with one owner is changed in place.

What you get for it: links half the size of a pointer, no counting or checking when a link is followed, and fields laid out by how the program uses them.

## Inside the compiler

| | |
|---|---|
| `src/syntax.js` | text to syntax tree |
| `src/types.js`, `src/check.js` | types, safety rules, what each function touches |
| `src/layout.js` | which fields sit side by side in memory |
| `src/lower.js` | tables, links, `commit` and `attempt` as simple steps |
| `src/emit_c.js`, `src/emit_wasm.js` | simple steps to C or WebAssembly |
| `runtime/rt.c` | memory, text, numbers, sorting, drawing; `build-runtime.sh` makes the WebAssembly version with clang |
| `web/` | the playground and the pictures; `node web/build.mjs` writes `docs/index.html` |
| `src/host.js`, `src/run.js`, `src/disk.js` | running WebAssembly, in Node with a large stack and real files |
| `bin/vg.js` | `run`, `build`, `check`, `effects`, `c`, with `--wasm`, `--checked` and `-o` |

Tests: `node tests/run.mjs` runs every program in `tests/*.txt` as WebAssembly, with overflow checks, as native code, and as native code under memory detectors. `node tests/disk.mjs` tries the `vg` command with real files, full disks, links and deep recursion, and `node tests/cost.mjs` checks that costs follow the size of a change and not the size of the tables, and that a busy loop is as fast in the main program as in a function. `node tests/fuzz.mjs 1 1000 50` makes a thousand random programs and compares what they print with a separate model of the rules. There are four kinds, made in `tests/random`: tables with links, nested `attempt` blocks, values that are read and changed in the same statement, and loops over list positions, many of which have to stop at a bad index. Each one runs twice, the second time on a version of the runtime that overwrites freed memory and never uses it again. Every fiftieth of each kind also runs under the memory detectors.
