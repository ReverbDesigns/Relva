# Inside the compiler

This page is for people who want to check the compiler, or change it. [The guide](guide.md) explains the language itself.

It follows one line of a program through all steps, says where each promise of the language is kept, and explains the short names in the code. The examples on this page, and the function names in it, are checked by `node tests/docs.mjs`.

## The way of a program

```
program.rv
   │  syntax.js      text → syntax tree
   │  check.js       syntax tree → typed tree, or messages with a line and a hint
   │                   names and types · what may be gone after a `commit`
   │                   what each function touches · which loops may run in parallel
   │  endless.js     functions that can never return
   │  follow.js      questions over a table that can follow a `back` list
   │  layout.js      which fields sit side by side in memory
   │  lower.js       typed tree → steps: tables, links, `commit`, `attempt`
   ├─ emit_c.js      steps → C, which gcc or clang builds together with runtime/rt.c
   └─ emit_wasm.js   steps → WebAssembly, which runs next to runtime/rt.wasm
```

`src/relva.js` calls them in this order: `check()` goes as far as the typed tree, and `compile()` goes all the way.

Two ideas explain most of what you will read:

* **Every value is a flat row of numbers.** A `struct` with two floats is two floats, and a link is the number of a row. These numbers are called *leaves*, and `leaves()` in `src/types.js` lists them for a type. No value has an address, so there is no step that works out who points where.
* **Everything hard happens before the two emitters.** They translate simple steps and know nothing of tables or trials. So a rule of the language has to be right in one place only, and both kinds of programs follow it.

## One line, all the way

```rust relva
table Flock { name: text, speed: f32 }
table Bird { x: f32, flock: Flock }
fn fly(dt: f32) { for b in Bird { b.x += b.flock.speed * dt } }

let f = new Flock("swifts", 20.0)
new Bird(1.0, f)
fly(0.5)
print(sum(b.x for b in Bird))
delete f
commit
print(len(Bird))
```

```text prints
11.0
0
```

**`check.js`** finds the type of every part and what the function touches. It sees that each turn of the loop changes only its own bird, and that no turn reads what another one changes. `relva effects` shows a part of that:

```text effects
fly(f32)
  reads    Bird.flock, Flock.speed
  changes  Bird.x
```

**`layout.js`** decides which fields go side by side. `planLayout()` counts for every two fields how often some code needs both of them for one row, and how often only one. Here no two fields are ever needed together, so each gets a column by itself. `relva layout` shows it, with the reasons:

```text layout
Flock: 13 bytes for each row
  name      8 bytes  by itself: nothing uses it after `new`
  speed     4 bytes  by itself: needed for one row at a time, but never together with another field
            1 byte   whether it was deleted

Bird: 9 bytes for each row
  x         4 bytes  by itself: only loops over the whole table use it
  flock     4 bytes  by itself: only loops over the whole table use it
            1 byte   whether it was deleted
```

**`lower.js`** turns the loop into simple steps. `relva steps file.rv fly` shows them:

```text steps
f0_fly(dt: f32)   # line 3: fn fly(dt: f32) { for b in Bird { b.x += b.flock.speed * dt } }
  v1: i32 = n$Bird
  for b: row in 0..v1   # in any order
    v3: row = b
    v4: row = Bird$flock[v3]
    v5: row = v4
    v6: f32 = Flock$speed[v5]
    v7: f32 = v6 * dt
    v8: row = b
    v9: f32 = Bird$x[v8]
    v10: f32 = v9 + v7
    v11: f32 = v10
    Bird$x[v8] = v11
  return
```

Every step does one thing with a few numbers. `Bird$x[v8]` is the column of the field `x` at the row in `v8`. That some of them only copy a number doesn't matter, because gcc and the browser remove such copies. In memory, a step is a plain object. This is the last one of the loop:

```json steps
{"s":"cst","c":"Bird$x","i":{"k":"l","t":"r","id":8},"e":{"k":"l","t":"f32","id":11}}
```

**`emit_c.js`** writes the same steps as C, and leaves it to gcc to make them fast:

```c made
  #pragma GCC ivdep
  for (i64 ix2 = 0u; ix2 < (i64)l1; ix2++) {
    l3 = (u32)(ix2);
    l4 = COL(Bird$flock)[(i64)l3];
    l5 = l4;
    l6 = COL(Flock$speed)[(i64)l5];
    l7 = (l6 * l0);
    l8 = (u32)(ix2);
    l9 = COL(Bird$x)[(i64)l8];
    l10 = (l9 + l7);
    l11 = l10;
    COL(Bird$x)[(i64)l8] = l11;
  }
```

`ivdep` tells gcc that the turns don't get in each other's way. It may say so because `check.js` has worked it out. `relva c file.rv` prints the C of any program.

Deleting the flock takes the bird along, because `flock: Flock` has no `?`. Nothing in the program says how. That is `genCommit()`, further down.

## Where each promise is kept

| The language promises | Refused or worked out in | Carried out in | Tested by |
|---|---|---|---|
| After a `commit`, you look before you use a link | `check.js`: `findCommits()`, `onCommit()` | | `03-refused.txt` |
| A row that nothing in the program deletes needs no check | `check.js`: `insist()`, `settleDeletions()`, and a second look in `checkFiles()` | | `17-handed-over.txt`, `18-without-types.txt`, `stays.mjs` |
| In a loop, a row needs no check if every round brings one back | `check.js`: `begins()`, `ends()`, and a further look in `checkFiles()` | | `19-loops.txt`, `stays.mjs`, `rounds.mjs` |
| A deleted row takes along what needs it, and every link is repaired | `check.js`: `dies()`, `takesAlong()` | `lower.js`: `genCascade()`, `genCommit()`, `repair()` | `02-tables.txt`, `14-cascade.txt`, `fuzz.mjs` |
| No row of a `lasting` table is ever deleted, except in a question that takes it back | `check.js`: `settleDeletions()`, `happening()`, `mustLast()` | | `03-refused.txt`, `17-handed-over.txt`, `stays.mjs` |
| A loop over a `back` list visits the rows that were there when it began | | `lower.js`: `gen()`, `copied()` | `24-loops-over-back-lists.txt`, `walks.mjs` |
| A function that can never return is refused | `endless.js`: `endless()`, called by `returns()` in `check.js` | | `01-basics.txt`, `03-refused.txt` |
| `reject` takes back every change | `check.js`: `eAttempt()`, `sReject()` | `lower.js`: `undoOf()`, `touch()`, `tryOut()` | `08-undo.txt`, `fuzz.mjs`, `trials.mjs` |
| A `commit` that is only tried shows what a real one would | `check.js`: `sCommit()` | `lower.js`: `genHide()`, `purge()` | `16-trial-commits.txt`, `trials.mjs` |
| A `par for` gives the same answer on any number of cores | `check.js`: `independent()` | `lower.js`: `sFor()`, `apart()`; `split.js` | `parallel.mjs`, `along.mjs` |
| A question gives the same answer, whether it asks every row or follows a `back` list | `follow.js`: `followLinks()`, `calm()`, `still()` | `lower.js`: `gen()` | `follow.mjs` |
| Text and lists are freed exactly once | | `lower.js`: `take()`, `hold()`, `park()`, `release()`, `drop()` | `run.mjs`, under memory detectors |
| Where a field sits in memory never shows | | `layout.js`: `planLayout()` | `run.mjs`, `fuzz.mjs` |

The files that end in `.txt` hold small programs with their expected output or message, and `tests/run.mjs` runs them all.

## After a mistake

The checker goes on with the next statement after a mistake, in `recover()` in `check.js`. `lex()` and the parser do that too, so that a program from another language gets most of its errors at once:

* `lex()` notes the mistake and goes on as if the right thing had been written, such as `and` for `&&`. If nobody can tell what was meant, it marks the mistake as `vague`, and the parser says nothing about that line.
* In the parser, `carry()` does one statement, field or arm of a `match`. After a mistake, `skip()` looks for the place where the next one begins. A block on the way is read as well. `note()` keeps the mistake, unless it may only follow from another one: it says one thing about each line, and nothing about a bracket without its other half if a mistake may have hidden that.
* What the parser returns then has holes. So `check()` in `relva.js` asks the checker only if the sign that was meant is certain for every mistake.

The first error is always the one where the parser would have had to stop. The others are in the order of the lines. `tests/errors.mjs` measures how many mistakes show up at once, and how many errors are about lines that are right.

## The two large files

Both are one class each, and `// ----` starts a new part.

**`src/check.js`** begins with `run()`: it collects the names of all files, then the fields, then the functions. A method for a statement is called `s` and its kind, such as `sAssign()`, and one for an expression `e` and its kind, such as `eCall()`.

1. Declarations, functions, and which variables are visible where
2. Blocks and statements
3. Expressions. `fit()` makes a value match the type that is expected
4. Calls, and the functions that come with the language, in `builtin()`
5. Effects. `effects()` goes through all functions until nothing new turns up. `independent()` uses the result for `par for`, and `contracts()` for keys and functions marked `pure`

**`src/lower.js`** begins with `run()` too: it lays out the tables, then translates the main program and every function that something calls. It uses the same `s` and `e` names.

1. Tables, their columns, and `back` lists
2. Building blocks: `set()`, `iff()`, `forN()` and others each add one step
3. Text and lists, and who has to free them
4. What JavaScript and C may call, in `border()`
5. Functions and statements
6. `attempt`
7. Loops, conditions, places that can be changed, expressions, lists, printing, built-in functions
8. The functions that each table gets, in `tableFns()`: adding a row, finding a key, keeping `back` lists right
9. `cascade()`, `doomed()` and `commit`

### What a `commit` does

`genCommit()` writes one function for the whole program, `relva_commit`:

1. A row that needs a deleted row goes too.
2. List the holes, and work out the new number of every row.
3. Repair the links in all columns.
4. Repair the links in the variables of running functions.
5. Close the holes. The rows that stay keep their order.
6. Correct the `back` lists.
7. Correct the key indexes.

It knows every place that can hold a link, because the types say so. This is why no search through memory is needed.

### What an `attempt` does

Just before the first change to a cell, `touch()` saves the 64 bytes around it (a text or a list by itself). Each such block is saved once per `attempt`. `reject` puts the blocks back and takes the new rows off the end of their tables. So the price is that of the changes, however large the tables are. A function that is called inside an `attempt` exists twice in the finished program: as it is, and with `$u` at the end of its name, where it saves before it writes.

## Short names

In the typed tree, `h` is the kind of an expression, `s` of a statement, `p` of a pattern, and `t` the type. In the steps:

| | |
|---|---|
| `s` | the kind of a step: `set` a variable, `cst` to store in a column, `st` in memory, `call`, `if`, `for`, `loop`, `br` to leave a block |
| `k` | the kind of a value: `c` a constant, `l` a variable, `g` a global one, `col` a cell of a column, `ld` read from memory, `b` and `u` calculate with two values or one |
| `t` | the type of a number: `i32`, `i64`, `f32`, `f64`, `r` a row, `p` an address inside the runtime |
| `w` | how it is kept in memory, such as `u8` for a `bool` |

In `lower.js`, `C`, `I`, `L`, `B`, `U`, `CO` and `G` at the top of the file build such values. In the finished program, names tell what they belong to:

| | |
|---|---|
| `Bird$x` | the column of the field `x` |
| `Bird$$dead` | 1 for a row that was deleted and waits for the `commit`, 2 for one that a trial hides |
| `n$Bird`, `cap$Bird`, `nd$Bird` | how many rows there are, how many have room, and how many wait to go |
| `ho$Bird`, `rm$Bird` | during a `commit`: the holes, and the new number of each row |
| `tb$Bird$new` | a function made for this table |

## The other files

* **Running a program:** `host.js` puts a WebAssembly program next to the runtime, `run.js` and `disk.js` do it in Node with real files, and `crew.js` is a worker of a `par for` that tries things.
* **Calling a program:** `emit_js.js` and `glue.js` write the module for JavaScript, `emit_lib.js` and `runtime/lib.c` the library for C.
* **Watching a program:** `trace_lower.js` and `trace.js` serve the debugger in the playground. Without it, a finished program contains nothing of them. See [the debugger](debugger.md).
* **Asking the compiler:** `show_layout.js` says what `layout.js` decided, for `relva layout`, and `show_steps.js` prints what `lower.js` made, for `relva steps`. For `relva profile`, `emit_c.js` writes above each line of the C which line of the program it comes from, `runtime/profile.h` notes where the program is, and `show_profile.js` brings the two together. `describeEffects()` in `check.js` does it for `relva effects`.
* **Editors:** `lsp.js` answers with the same messages as `relva check`.

## Changing something

A new expression usually needs four places: `syntax.js` reads it, an `e` method in `check.js` gives it a type and refuses what makes no sense, `collect()` in `check.js` notes what it touches, and an `e` method in `lower.js` turns it into steps. The emitters rarely change.

* Add programs to `tests/*.txt`: one that works, and one for each new message.
* Node needs nothing installed to run the compiler. The layout of the source is made by a tool: `npx prettier@3.10.3 --write src bin/relva.js`. `src/runtime.js` is made by `build-runtime.sh`, so edit `runtime/rt.c` instead.
* `node web/build.mjs` puts the changed compiler into the playground.
* `npm test` runs everything, and `npm run fuzz` compares random programs with a second, simple model of the language.
