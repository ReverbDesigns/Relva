# The Relva guide

The whole language, why a program cannot touch freed memory, and what that costs. `node tests/docs.mjs` runs every program here and compares what it prints.

[Two kinds of data](#two-kinds-of-data) · [Delete and commit](#delete-and-commit) · [The language](#the-language) · [Several files](#several-files) · [Reading and writing files](#reading-and-writing-files) · [From JavaScript](#from-javascript) · [From C and C++](#from-c-and-c) · [Why it is safe](#why-a-program-cannot-touch-freed-memory) · [What stops a program](#what-stops-a-running-program) · [What it costs](#what-it-costs) · [Inside the compiler](#inside-the-compiler)

## Two kinds of data

**Values** are numbers, text, structs, enums, optionals and lists. A value is always a copy. Text and lists are shared behind the scenes for as long as nobody can tell, and freed when the last copy goes.

**Rows in tables** hold everything that lasts, is shared, or points in circles. The only pointer in the language is a *link*, which names a row.

No expression gives you a memory address. The compiler knows every table, so it knows every place a link can be, and it can look after links the way a database looks after foreign keys.

## Delete and commit

* `delete x` marks a row. The row can still be read until the next `commit`.
* `commit` removes all marked rows at once and repairs every link to them, wherever it is kept: in columns, in lists, inside enums, and in the local variables of every function that is still running.

A dead link empties the smallest optional or list entry that holds it. If there is none, the row goes too, and the rule is applied again until nothing changes.

```rust relva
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

A `?` decides whether something goes or stays, so it is worth seeing before you delete. `relva effects` shows it:

```rust relva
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

After a `commit`, or a call that may commit, a link in a variable counts as possibly empty. `if let`, `??`, `?.` and `!` all deal with that. If nothing in the whole program can delete a row of that table, not even along with another one, the row is surely still there, and you can go on using it. What only goes in a [question](#rows-that-are-never-deleted) doesn't count, because it comes back. In a loop, a variable can be used directly if every way through a round leaves a new row in it. The same goes for a new name, as in `let q = x`, and for a list such as `[x, y]`. There is one exception: a list of such names, written after a `commit`, can count as `[A?]`, above all if only a question can take the rows away. To hand it on as an `[A]`, write the type: `let rows: [A] = [x, y]`. The type also decides what a later `commit` does: an `[A]` loses the entry of a row that goes, and an `[A?]` keeps it as `none`.

`commit` is refused where a row number could be in use: inside a loop over a table, a `back` list or a list with links in it, inside `par`, and in the middle of an expression. In a `while`, or a loop over numbers or texts, it is fine. Inside an `attempt` it works if the block always ends in `reject`. Then it is [only tried](#a-commit-that-is-only-tried).

### Rows that are never deleted

Some rows say what has happened: payments, shipments, entries in a log. They shouldn't disappear because something else does. Mark their table as `lasting`, and the compiler refuses every `delete` and `clear` in the whole program that could take one of its rows along:

```rust relva refused
table Shelf { code: text }
lasting table Pick { source: Shelf, units: int }

fn retire(s: Shelf) {
  delete s
  commit
}
```

```text says
error: deleting rows of `Shelf` would take rows of `Pick` along, but `Pick` is `lasting`
  --> line 5:10
 5 |   delete s
   |          ^
   = try: `Pick.source` needs its `Shelf`. With `source: Shelf?` the row stays, and `source` becomes `none`. If it still has to say which one, keep its name as text
   = see: `Pick` is in line 2
```

Now it is your decision. With `source: Shelf?` the pick stays and only loses its shelf. Or it keeps the shelf's code as text. Or the shelf isn't deleted at all.

The fields of such a row can still change. A row that was added in an `attempt` goes when the attempt is taken back, because then it was never there.

You can still ask what would be without them. An `attempt` that always ends in `reject` puts every row back, so in such a question, rows of a `lasting` table may go too:

```rust relva
table Customer { name: text }
lasting table Payment { from: Customer, cents: int }

fn revenue() -> int = sum(p.cents for p in Payment)

fn revenue_without(c: Customer) -> int = attempt {
  delete c
  commit
  reject revenue()
}

let ann = new Customer("Ann")
let bob = new Customer("Bob")
new Payment(ann, 500)
new Payment(bob, 700)
print(revenue_without(bob), revenue())
```

```text prints
500 1200
```

This also holds for functions that only such questions call. If the main program calls one as well, or JavaScript can, it is refused as before. And after a `commit` inside the question, a payment has to be checked like any other row, because there it may be missing.

## All or nothing

An `attempt` tries something. If it gets to its end, all of it happened. If it meets a `reject`, none of it did, and the `else` block runs.

```rust relva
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

### What if?

A `reject` can carry an answer. Then the `attempt` is a value: everything it did is taken back, and only the answer comes out.

```rust relva
table Task { name: text key, days: int, after: Task? = none }
let dig = new Task("dig", 5)
let build = new Task("build", 20, dig)
let paint = new Task("paint", 4, build)

fn ready(t: Task) -> int = t.days + (if let a = t.after { ready(a) } else { 0 })

fn ready_if(late: Task, days: int) -> int = attempt {
  late.days += days
  reject ready(Task["paint"]!)
}
print(ready(paint), ready_if(dig, 3), ready(paint))
```

```text prints
29 32 29
```

* **Every way through the block has to end in a `reject` with a value**, and all of them need the same type. The compiler checks both. So such a block needs no `else`, and it may draw.
* **It can stand wherever a value can**: after `let`, in a condition, in a list, as the last line of a function. Inside another `attempt` as well, so a function can try a move, and then every reply to it.
* **The compiler knows what is only tried.** A question can be a `pure fn`, which promises to change nothing. `relva effects` then says `tries    Task.days (and takes it back)`.
* **The answer can be anything you can keep in a variable.** A row can be the answer only if the block adds no rows to its table. Otherwise it might be one that is about to vanish, and the compiler refuses it.

Many questions at once, one for each row, on all processors:

```rust relva
table Team { name: text, hours: int, extra: int = 0, jobs: back Job.team }
table Job { team: Team, hours: int }
fn load(t: Team) -> int = sum(j.hours for j in t.jobs)
fn quote(t: Team, hours: int) -> int = attempt { new Job(t, hours); reject max(0, load(t) - t.hours) }

for i in 0..1000 { let t = new Team("team {i}", 30 + i % 12); new Job(t, 28) }
var all = 0
par for t in Team {
  t.extra = quote(t, 8)
  all += t.extra
}
print(all, len(Job))
```

```text prints
1761 1000
```

* **Every worker has a world of its own**, so a trial may change anything in it: other rows, links, new rows and deletions. What stays is what a `par for` may always change: numbers, bools and links in its own row, and sums.
* **The answer is the same on any number of processors**, and if a trial stops the program, it stops at the same row with the same message.
* **It pays off when the questions take a few milliseconds in all.** The program measures its first rows, and starts more workers only if that saves time. It does so natively, on Linux, Windows and Macs, and with `relva run --wasm`. In [JavaScript](#from-javascript) and in [a C library](#from-c-and-c) you say how many threads it may use, because there the program is a guest.
* **Each worker needs memory of its own** for what its trials can change. Natively that is a copy of those columns, and as WebAssembly a copy of everything.

### What would go along?

Before a deletion, people want to know what else will disappear. Deleting marks a row, `cascade()` marks every row that would go with it, and `doomed()` counts, table by table, the rows that are marked and the links that would be emptied. Inside a question, that is a preview:

```rust relva
table Customer { name: text key }
table Order { by: Customer, total: int }
table Parcel { order: Order }
table Review { by: Customer?, stars: int }

pure fn if_deleted(c: Customer) -> [Doomed] = attempt { delete c; cascade(); reject doomed() }

pure fn worth(c: Customer) -> int = attempt {
  delete c
  cascade()
  reject sum(o.total for o in Order where doomed(o))
}

let ada = new Customer("Ada")
let bob = new Customer("Bob")
new Parcel(new Order(ada, 40))
new Order(ada, 25)
new Order(bob, 10)
new Review(ada, 5)

for d in if_deleted(ada) {
  print(if d.rows > 0 { "{d.name}: {d.rows} deleted" } else { "{d.name}: {d.emptied} emptied" })
}
print("worth {worth(ada)}")
print(len(Customer), len(Order), len(Parcel))
```

```text prints
Customer: 1 deleted
Order: 2 deleted
Parcel: 1 deleted
Review.by: 1 emptied
worth 65
2 3 1
```

The preview can't disagree with the deletion, because both use the same code. A table that is added later shows up in the list by itself, whether its rows need an `Order` or only point at one.

* **`doomed()` is a list of `Doomed`**, a struct that comes with the language. For a table, `name` is its name and `rows` says how many of its rows are marked, the ones you deleted yourself too. For a field, `name` looks like `Review.by`, and `emptied` says in how many of the rows that stay it would lose a link, also one in a list. What would lose nothing isn't in the list. The tables come in the order in which they are declared, each one followed by its own fields.
* **Without `cascade()`** it only counts what is marked so far.
* **For more than numbers, ask the rows.** `doomed(o)` is true for a marked one, as in `worth`.
* **`cascade()` is more than a question.** It says how many rows it marked. Outside an `attempt` those marks stay, and the rows go at the next `commit`, even if you change their links after it. Without it, only the `commit` decides who goes along.
* **It empties no links.** Ada's review stays, without a name. But until the `commit`, `review.by` still shows her, and `doomed(review.by)` is true.
* **Marked rows still show everywhere until the `commit`:** in loops, sums and lists made from a table, in `len(T)`, `first(T)` and `T[key]`, and behind every link, in lists, `back` lists and enums too. So a question about what would be left has to leave them out itself: `sum(o.total for o in Order where not doomed(o))`. Nothing tells you if you forget one. Or [try the `commit` too](#a-commit-that-is-only-tried): then they are gone.
* **It can run where a `commit` can't:** inside every `attempt`, inside a loop over a table, and in the middle of an expression. In a `par for` it has to be inside an `attempt`.

### A commit that is only tried

`cascade()` says what would go. To see what the world would look like without it, try the `commit` as well. So a question can call the same function that does it for real:

```rust relva
table Property { address: text, price: int }
table Lease { of: Property, rent: int }

fn income() -> int = sum(l.rent for l in Lease)
fn sell(p: Property) { delete p; commit }
pure fn income_if_sold(p: Property) -> int = attempt { sell(p); reject income() }

let elm = new Property("12 Elm St", 300)
new Lease(elm, 20)
let oak = new Property("1 Oak Ave", 200)
new Lease(oak, 5)

for p in Property { print("without {p.address}: {income_if_sold(p)}") }
print(income(), len(Property))

sell(elm)
print(income(), len(Property))
```

```text prints
without 12 Elm St: 5
without 1 Oak Ave: 20
25 2
5 1
```

* **What you try is what you get.** After the `commit`, everything in the block is as after a real one: the rows are gone, links to them are empty, and their keys are free again. `reject` brings all of it back.
* **The block has to end in `reject`, on every way through it.** An `attempt` that may succeed can't commit yet. Ask first, and then do it: `if attempt { delete x; commit; reject good() } { delete x; commit }`.
* **It may run in a loop over a table**, as above, because no row moves. Loops inside the block follow the usual rule.
* **A variable may be empty afterwards**, as after every `commit`: `delete a; commit; reject a?.n ?? 0`. After the block, `a` is what it was.
* **A `par for` can't do it yet.** There, use `cascade()`, and leave out what is `doomed(...)`.
* **The answer is that of the real change,** as long as the code doesn't ask for something that moves on in between: the time, or a random number.

## The language

| | |
|---|---|
| `let x = 1`, `var x = 1`, `const x = 1` | fixed, changeable, and the same everywhere: a function sees a `const`, and it can't depend on luck, the time, input, files or tables. A second `let x` is a new variable, which hides the first one until its block ends |
| `int float bool text byte i32 f32`, `T?`, `[T]` | types; numbers never convert by themselves, so write `float(n)` |
| `struct V { x: float, y: float }` | a value; `+ - * /` work on structs of numbers |
| `enum Shape { Circle(r: float), Dot }` | one of several shapes, taken apart with `match`. It has to name every case, or end with `_ =>` for all the others |
| `table T { a: int, b: U?, c: int = 0 }` | rows; `new T(1)` adds one. What you leave out gets its default. Without one, an optional field starts as `none` and a list empty, and everything else has to be given. A default can use constants and functions, but no other field. Structs can have them too |
| `id: int key` | fast lookup: `T[5]` gives a `T?`. A key never changes, so a link in it can only be a `U?` if no `commit` ever takes a row of `U`, not even one that is only tried |
| `kids: back Person.parent` | every row that links here, always up to date, with the newest link last. A loop over `p.kids`, a list or a sum visits the rows that were there when it began, even if some are added or deleted meanwhile. A `for` can't change `parent`, because that would change the list it walks. Loop over a copy: `for k in [k for k in p.kids] { k.parent = none }` |
| `delete x`, `commit`, `clear T`, `doomed(x)` | mark a row, remove all marked rows, mark a whole table, ask whether a row is marked. In an `attempt` that always ends in `reject`, a `commit` is only tried |
| `cascade()`, `doomed()` | mark every row that the next `commit` would take along; list how many rows of each table are marked, and in how many of the others a link to them would be emptied |
| `if let`, `let ... else`, `while let`, `??`, `?.`, `!` | dealing with what may be missing |
| `for x in T where ... order by ... desc` | loops over tables, lists, ranges and back links. `where let y = x.next` takes only those that have one, and names it |
| `for i in 0..10 order by i desc` | from 9 down to 0; `0..=10` starts at 10, and `where i % 2 == 0` takes every second number. If the end lies before the start, there are no rounds, and a range like `3..1` is refused |
| `[x.a for x in T where ...]` | the same, as a list |
| `sum count min max any all first argmin argmax` | the same, as one answer; `argmin(x.a for x in T)` is the row with the smallest `a` |
| `first(T)`, `len(T)` | the first row of a table, or `none`, and how many rows it has |
| `fn f(a: int) -> int { }`, `fn f(a: int) -> int = a + 1` | functions; leave the types out and it works for any type that fits. A call can name its values, as in `f(a: 1)`, and it has to give all of them: there are no defaults here |
| `fn f(mut a: int)`, called as `f(mut x)` | the function may change your variable, and both sides say so. A field or a place in a list works as well: `f(mut p.n)`, `f(mut xs[0])` |
| `lasting table T { ... }` | [none of its rows is ever deleted](#rows-that-are-never-deleted), and the compiler checks it. With other files it is `pub lasting table` |
| `pure fn` | promises to change nothing, and the compiler checks it. What it only tries and takes back is fine |
| `par for x in T { }` | runs on all processors, if the compiler can prove that is safe; the answer is the same on any number of them. It may [ask what if](#what-if) for every row. Its rows can't add to one list. Keep each answer in a field of the row, and collect them after the loop |
| `attempt { ... reject ... } else { ... }` | all of the block happens, or none of it |
| `let x = attempt { ... reject value }` | none of the block happens, and `x` is the answer to "what if?" |
| `"{name} is {x:.2}"` | text with values in it, here with two decimals. [More](#a-longer-example) about width and zeros |
| `use area from "shapes.rv"`, `pub fn` | bring in a name from another file, share one |
| `read_file write_file append_file args` | files, and the words the program was started with |

### More ways to write it

| | |
|---|---|
| `row: int key, no: int key` | a key of several parts, looked up with all of them: `Seat[3, 12]`. Only the whole has to be unique |
| `x in xs`, `xs[1..]`, `xs[..2]`, `[0; 8]` | whether a list has it, all from place 1, the first two, and a list of eight zeros. Slices work for texts too |
| `if a { 1 } else if b { 2 } else { 3 }` | a value as well. The last line of each block is its value, and there can be others before it |
| `fn f(a: int) -> int { let b = a * 2; b + 1 }` | so is the last line of a function that says what it returns |
| `match n { 1 => "one", 2 \| 3 => "few", x if x < 0 => "below", _ => "many" }` | works for numbers and texts too, with several values for one line, and with a condition |
| `match x { some(v) => v, none => 0 }` | takes an optional apart |
| `Done => { print("done"); n = 0 }` | a case can have a whole block, and a `match` that gives no value can stand alone |
| `enum Op { Push(int), Stop }`, `Op.Stop` | what a case holds needs no name. If two enums have a case of the same name, put the enum before it |
| `t.raise(4)` | the same as `raise(t, 4)`, for every function. If the first value is `mut`, the dot form doesn't say so again |
| `text(x)` | any value as text, as `print` would show it |
| `6 & 3`, `6 \| 3`, `6 ^ 3`, `~6`, `1 << 4`, `n >> 1` | the bits of whole numbers. All of them but `~` work like `+=` too, as in `n <<= 1` |
| `fn main() { }` | can stand in place of lines outside of functions. A file has one or the other |

`- ~` bind most tightly, then `* / % & << >>`, then `+ - | ^`, then `??`, then `== != < <= > >= in`, then `not`, `and` and `or`. So `a ?? 1 + 2` falls back to 3, and brackets make it plain.

```rust relva
table Seat { row: int key, no: int key, who: [text] }
enum Op { Push(int), Stop }

fn raise(s: Seat, name: text) { s.who.push(name) }
fn word(n: int) -> text = match n { 1 => "one", 2 | 3 => "few", x if x < 0 => "below", _ => "many" }
fn twice(n: int) -> int { let m = n; m * 2 }

let s = new Seat(3, 12)
s.raise("Ada")
print(Seat[3, 12]!.who, "Ada" in s.who, Seat[12, 3] == none)
print([word(n) for n in [1, 3, -1, 9]], 4.twice(), [0; 3], "hello"[..2])
let op = Push(5)
let size = if s.who.len > 1 { "full" } else if s.who.len > 0 { let n = s.who.len; "{n} there" } else { "empty" }
match op { Push(n) => { print("push", n, size) }, Stop => print("stop") }
let missing: int? = none
print(6 & 3, 6 | 3, 6 ^ 3, ~6, 1 + 2 << 1, missing ?? 1 + 2, text(1.5) + "!")
```

```text prints
["Ada"] true true
["one", "few", "below", "many"] 8 [0, 0, 0] he
push 5 1 there
2 7 5 -7 5 3 1.5!
```

### What is built in

`and`, `or` and `not` join conditions. `while c { }` repeats as long as `c` is true, `break` leaves a loop, and `continue` goes on with the next round.

| | |
|---|---|
| `xs.push(x)`, `xs.insert(0, x)`, `xs.extend(ys)` | add to a list: at the end, before a place, or a whole list. `xs + ys` makes a new one |
| `xs.pop()`, `xs.remove(0)`, `xs.clear()` | take out the last one (`none` if the list is empty), the one at a place, or all |
| `xs.sort()`, `xs.reverse()`, `xs.swap(0, 1)` | change the order in place. For rows and structs, `[x for x in xs order by x.n]` makes a sorted list |
| `xs[0]`, `xs[1..3]`, `len(xs)`, `xs.contains(x)`, `xs.first()`, `xs.last()` | read a list. The first and the last may be missing |
| `xs.join(", ")` | one text from many |
| `t.trim()`, `t.lower()`, `t.upper()`, `t.replace("a", "b")`, `t.repeat(3)` | a new text. No text changes in place, and `+` puts two together |
| `t.split(",")`, `t.lines()`, `t.words()`, `t.chars()` | a list of texts |
| `t.contains("a")`, `t.starts_with("a")`, `t.ends_with("a")`, `t.find("a")`, `t[0..3]` | look into a text. `find` gives the place, or `none`. Places and `len(t)` count bytes, and `t.chars()` gives the letters |
| `t.to_int()`, `t.to_float()` | a number, or `none` if the text isn't one |
| `abs min max clamp(x, low, high) floor ceil round sqrt pow exp ln sin cos tan atan2` | numbers. The first four take either kind, and the others give a `float`, or an `f32` for an `f32`. `pow(x, y)` and `atan2(y, x)` take two |
| `dot(a, b)` | the dot product of two structs of numbers |
| `rand()`, `rand_int(6)` | luck: from 0.0 up to 1.0, or from 0 to 5. The numbers are the same in every run. `seed(2)` picks others, and `seed(int(clock() * 1000000.0))` new ones each time |
| `print(a, b)`, `input()`, `clock()` | write a line with both, read a line that was typed (`""` at the end), and the time in seconds, to measure with |
| `assert(c, "why")`, `fail("why")` | stop the program with a message, if `c` is false or always |

This program uses the ones for lists and text:

```rust relva
var xs = [3, 1, 2]
xs.push(5)
xs.insert(0, 7)
print(xs, xs.pop(), xs.remove(0))
xs.sort()
print(xs, xs[1..3], xs.contains(9), xs.last() ?? 0)

let line = "  Ada, 36 "
let parts = line.trim().split(", ")
print(parts, parts[1].to_int() ?? 0, parts.join(" is "))
```

```text prints
[7, 3, 1, 2, 5] 5 7
[1, 2, 3] [2, 3] false 3
["Ada", "36"] 36 Ada is 36
```

The playground can draw too, on a screen that is `screen_w()` wide and `screen_h()` high. If the program has a `fn frame(t: float)`, it is called for every picture, with the seconds since the start. Colours are written as `0xFF8800`. `touching()` says whether a finger or the mouse button is down, at `touch_x()` and `touch_y()`.

| | |
|---|---|
| `draw_clear(color)`, `draw_fade(0.9)` | paint over everything, or let the last picture fade: 0.9 keeps nine tenths of its light |
| `draw_dot(x, y, color)`, `draw_circle(x, y, r, color)` | a small dot, a filled circle |
| `draw_glow(x, y, r, color, 0.5)`, `draw_ring(x, y, r, color, 0.5)` | a soft light, a ring. The last number says how strong it is, from 0 to 1 |
| `draw_line(x1, y1, x2, y2, color)` | a line |

### A longer example

With keys, optionals and formatting:

```rust relva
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

Behind the `:` stands how a value should look. A number is the least width, `<` puts the spaces behind the value instead of in front, a `0` in front of the width fills a number up with zeros, and `.2` means two decimals:

```rust relva
let price = 4.5
print("{9:02}:{5:02} | {price:6.2} | {price:06.2} | {"tea":<5} | {"tea":5} |")
```

```text prints
09:05 |   4.50 | 004.50 | tea   |   tea |
```

`where` takes the same conditions as `if`. So it can skip what is missing, and name what it finds:

```rust relva
table Team { name: text }
table Player { name: text, team: Team?, points: int }

let red = new Team("red")
new Player("Ann", red, 7)
new Player("Bob", none, 9)
new Player("Cat", red, 12)
for p in Player where let t = p.team and p.points > 5 order by p.points desc { print("{p.name} plays for {t.name}") }
print([t.name for p in Player where let t = p.team])
```

```text prints
Cat plays for red
Ann plays for red
["red", "red"]
```

A loop with `order by` asks every row before the first round, and the name keeps what was found then.

Parallel loops, with a shared total:

```rust relva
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

```rust relva refused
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

### The exact rules

A few things that other languages do differently:

* **Whole numbers:** `/` rounds down, and `%` has the sign of the number behind it.
* **The right side comes first.** In `a[i] = f(mut i)`, the place is looked up after the call, with the new `i`. And `i += f(mut i)` adds to the new `i`.
* **`len` of a text counts bytes,** and so does the number in `s[0]`. Text is UTF-8, where `é` takes two. `s.chars()` is a list of the characters. A width such as `{name:8}` counts characters. In a text, `\n` and `\t` are a new line and a tab, `\{` is a plain bracket, and `\u{e9}` is the `é`.
* **What counts as a space:** the space, the tab and the two line ends `\n` and `\r`. `words()`, `trim()`, `to_int()` and `to_float()` go by that. A no-break space is a character like any other.
* **`to_int()` and `to_float()` ignore spaces around the number.** If there is anything else, or the number is too big for an `int`, the answer is `none`.
* **`print` shows a `float` with as few digits as it takes to tell it from every other one.** There is an exponent only from `1e21` on, and below 0.000001.
* **A fixed number of decimals rounds the exact middle away from zero,** and shows no minus in front of a zero.
* **Places count from the start.** A negative one stops the program, and so does a slice that reaches past the end or runs backwards.
* **From a `float` to a whole number,** the fraction is cut off, and what is too big or too small becomes the nearest number that fits. From one whole number to a smaller type, it wraps around: `byte(300)` is 44, and `byte(300.0)` is 255.
* **`lower()` and `upper()` change only the letters from A to Z.** `split("")` leaves the text in one piece, and `replace("", x)` changes nothing. `repeat` of a negative number stops the program, and so does `rand_int(0)`.
* **`order by` needs a number, a text or a `bool`,** and `sort()` a list of numbers or texts. For something that may be missing, say where it goes: `order by x.n ?? 0`. Equal ones keep their order.
* **`print` shows a row as its table and its place,** such as `City#0`. The place can change with a `commit`, so it is no name to keep.

```rust relva
fn next(mut i: int) -> int { i += 1; return i }
var i = 0
var a = [0, 0]
a[i] = next(mut i)
i += next(mut i)
print(-3 / 2, -3 % 2, a, i)
print(len("é"), len("é".chars()), "[{"é":3}]", " 12 ".to_int(), "1 2".to_int())
print(1e20, 1e21, 0.000001, 1e-7, 0.1 + 0.2, "{1.25:.1} {-0.04:.1}")
```

```text prints
-2 1 [0, 1] 4
2 1 [  é] 12 none
100000000000000000000.0 1e+21 0.000001 1e-7 0.30000000000000004 1.3 0.0
```

```rust relva
struct Size { w: int, h: int = 1 }
enum Mark { Star, Note(text: text), Gone }
table City { name: text, rank: int? }

fn show(m: Mark) -> text = match m { Note(t) => t, _ => "-" }

let ulm = new City("Ulm", 2)
let bonn = new City("Bonn")
let rank = 7
let rank = "no. {rank}"
print(ulm, bonn.rank, Size(3), show(Note("new")), show(Gone), rank)
print([c.name for c in City order by c.rank ?? 9 desc])
print(int(-2.9), byte(300), byte(300.0), "ÀB".lower(), "abc".split(""), "ab".replace("", "x"))
```

```text prints
City#0 none Size(w: 3, h: 1) new - no. 7
["Bonn", "Ulm"]
-2 44 255 Àb ["abc"] ab
```

## Several files

```rust relva
// main.rv
use Shape, area, unit as size from "shapes.rv"

let shapes: [Shape] = [Circle(1.0), Square(2.0)]
for s in shapes { print("{area(s):.2} {size}") }

// shapes.rv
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
* **Paths start from the folder of the file they are written in**, use `/`, and end in `.rv`.
* **Files may use each other in circles**, because the whole program is compiled as one. That is also why `commit` still sees every link, in every file.
* **Only the file you run has statements outside functions.** Using a file never runs anything.
* **A private table is private by name only.** A function may still hand out one of its rows, and whoever holds a row can read, change or delete it.

## Reading and writing files

```rust relva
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
| `args() -> [text]` | `relva run file.rv -- a b` gives `["a", "b"]` |

* **A failure is hard to miss.** Reading gives a `text?`, and a write whose answer goes nowhere does not compile.
* **A failed write leaves the old file alone.** The new one is finished next to it and then swapped in. That is not possible for symbolic and hard links, for devices, or in a folder where the program can't make files. Those are written directly.
* **No writing inside `attempt`.** Its promise is all or nothing, and a file on disk can't be rolled back. The compiler looks through every function you call.
* **`pure fn` and `par for` can't touch files**, and `relva effects` lists every function that does.

In the playground, files live in memory and vanish when the program ends. **Copy link** makes a link that holds the whole program, so whoever opens it sees the same one. Nothing is uploaded, and it only runs when they press Run.

```rust relva refused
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

## From JavaScript

`relva build game.rv --js` writes `game.js`, a module for web pages and Node, and `game.d.ts`, which describes it to editors and TypeScript. JavaScript can call every function of `game.rv` that is marked `pub`, except one that changes a variable of its caller (`mut`).

Node wants to know that the file is a module. Write `"type": "module"` into your `package.json`, or give the file another ending: `relva build game.rv --js -o game.mjs`. The file that imports it needs `.mjs` too then. Some versions of `npm init -y` write `"type": "commonjs"`, and then Node refuses `game.js`. Web pages take both.

```rust relva
pub table Player { name: text, x: float = 0.0 }
table Shot { by: Player }
struct Spot { x: float, y: float }

pub fn join(name: text) -> Player = new Player(name)
pub fn shoot(p: Player) { new Shot(p) }
pub fn leave(p: Player) { delete p; commit }
pub fn shots() -> [Spot] = [Spot(s.by.x, 0.0) for s in Shot]
```

```js
import { start } from './game.js'

const game = await start()
const ada = game.join('Ada')
const bob = game.join('Bob')
game.shoot(ada)
game.shoot(bob)

game.leave(ada)
console.log(ada.gone, bob.gone, bob.name)
console.log(game.shots())
try { game.shoot(ada) } catch (e) { console.log(e.message) }
```

```text prints
true false Bob
[ { x: 0, y: 0 } ]
shoot: `p`: this Player is gone
```

* **A row that JavaScript holds is a link like any other.** A `commit` repairs it, or its `gone` becomes true. With 100,000 rows held, that takes about 30 ms after each `commit`, so hold on to a few rows, and to keys for the rest. Using a row that is gone is an error. Only where a function takes a `Player?`, it counts as `none`.
* **Everything else is copied.** Lists become arrays and structs become objects. `none` becomes `null`. An enum without values becomes text, as in `'Red'`, and one with values an object, as in `{ kind: 'Circle', r: 3 }`.
* **Nothing is converted silently.** A value that doesn't fit is an error that says where: ``place: `spots`[3].x needs a number, but got "7"``. So is an `int` that is too large for a JavaScript number. If a function returns such a number, the error comes after the function has run, and what it changed stays changed.
* **Only the program changes its rows.** JavaScript can read the fields if the table is `pub`. To remember something about a row, use a `Map` with the row as the key.
* **Each `start()` makes a world of its own.** It takes options: `print` is a function that gets every line, `files` is a `Map` from names to texts, and there are `seed`, `args` and `input`.
* **`start({ workers: 4 })` lets a `par for` that [asks what if](#what-if) use four threads.** Without it, its rows take turns. All worlds of a file share these threads. The call still gives its answer when it returns, so the page waits that long. In a browser the page has to be cross-origin isolated, or it gets no memory that threads can share: its server sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Without that, a line in the console says so, and the rows take turns.
* **If the program stops with an error, that world is over.** The call throws `Stopped`, and so does every later one. Other worlds go on. So look before you add something that a person typed: `if Player[name] != none { return none }` stands before `new Player(name)` if the name is a `key`, because a second row with the same key stops the program. [What else stops it](#what-stops-a-running-program) is a short list.
* **Calls go one way.** The program can't call JavaScript. Let a function return what the page needs to know. What `draw_...` draws isn't shown either.

A call with plain values takes a few hundredths of a microsecond, and handing over 10,000 positions as a list about a tenth of a millisecond. The file starts at about 100 KB, or 40 KB as a server sends it. A page has to come from a web server, because browsers don't load modules from a folder. Node before 20.19 wants another name for a module: add `-o game.mjs`. [`examples/drones`](../examples/drones) is a small page to start from. [`examples/rota`](../examples/rota) is one that asks "what if?" about every person while you hold a card.

## From C and C++

`relva build game.rv --lib` writes `libgame.a`, a library, and `game.h`, which describes it. C and C++ can call every function of `game.rv` that is marked `pub`, except one that changes a variable of its caller (`mut`). So a game engine can bring the window, the controls and the sound, while the program looks after the world.

```rust relva
pub table Player { name: text, x: float = 0.0 }
table Shot { by: Player }
struct Spot { x: float, y: float }

pub fn join(name: text) -> Player = new Player(name)
pub fn shoot(p: Player) { new Shot(p) }
pub fn leave(p: Player) { delete p; commit }
pub fn shots() -> [Spot] = [Spot(s.by.x, 0.0) for s in Shot]
```

```c
#include <stdio.h>
#include "game.h"

static void oops(const char *message, void *user) { printf("%s: %s\n", (char *)user, message); }

int main(void) {
  game_world *w = game_world_start(&(game_world_options){ .error = oops, .user = "room 1" });
  game_Player *ada = game_join(w, "Ada");
  game_Player *bob = game_join(w, "Bob");
  game_shoot(w, ada);
  game_shoot(w, bob);

  game_leave(w, ada);
  printf("%d %d %s\n", game_Player_gone(ada), game_Player_gone(bob), game_Player_name(bob));

  game_Spot_list shots = game_shots(w);
  for (size_t i = 0; i < shots.count; i++) printf("%g %g\n", shots.items[i].x, shots.items[i].y);

  game_shoot(w, ada);
  game_world_end(w);
}
```

```text prints
1 0 Bob
0 0
room 1: shoot: `p`: this Player is gone
```

`gcc main.c libgame.a -lm` puts the two together.

* **A row is a pointer that nobody follows.** Keep it, compare it and pass it on for as long as you like. A `commit` keeps it right, or `game_Player_gone` becomes true and stays true. There is nothing to free, and no old pointer can ever mean another row. `NULL` stands for `none` where a function takes a `Player?`.
* **Texts and lists that a call gives you stay until `game_world_tidy(w)`.** It lets go of all of them at once, so a game calls it at the end of every frame. Whatever you pass in is copied and stays yours.
* **The header shows every type.** An `int` is an `int64_t`, a `float` a `double`, and a text a `const char *` in UTF-8. Nobody checks that a text you pass really is UTF-8: its bytes are taken as they are. A list has `items` and a `count`, and an optional number has `has` and a `value`. An enum with values has a `kind` and one part for each case: `if (s.kind == game_Shape_Circle) use(s.Circle.r)`.
* **What you pass is checked.** A row that is gone, a `NULL` in place of a text, or an enum with an unknown number goes to `error` with a message that says where, as in ``place: `spots`[3].name needs a text, but got NULL``. The call gives back zeros, nothing has happened, and the world goes on. Only where a function takes a `Player?`, a row that is gone counts as `none`, as `NULL` does.
* **If the program stops with an error, its world is over, but yours isn't.** `error` gets the message, all other worlds go on, and `game_world_start` gives you a new one. Without an `error` function, every mistake shows its message and ends everything, as a failed `assert` does. A C++ program may throw an exception out of it.
* **There can be up to 4,095 worlds at a time**, such as one for every match on a server. If the tables of a program have 20 columns in all, Linux has room for about 1,600. In a library, a table can hold 268 million rows, and C can hold on to 67 million of them per world. Each has its own rows, and a row that ends up in the wrong world is an error. A row knows its world, so reading a field needs only the row. All worlds of a library together take calls from one thread at a time.
* **A world is a pointer that nobody follows either.** After `game_world_end(w)` it is recognized as ended, and so are all its rows. `error` and `print` get what you put into `user`, so they know whose world it is.
* **It starts no threads unless you allow it.** After `game_world_threads(w, 4)`, a `par for` that [asks what if](#what-if) may use four of them. They end before the call does. The rows of any other `par for` take turns. A Linux from before 2022 needs `-pthread` at the end of the line above.
* **`-o libgame.so` makes a shared library**, for engines and languages that load one while they run. On Windows that is `-o game.dll`, and it comes with `game.lib` for programs made with Visual C++. On a Mac it is `-o libgame.dylib`.
* **`--paranoid` turns on gcc's detectors for memory and undefined behaviour**, in your part too if you add `-fsanitize=address,undefined`. Then a text used after `game_world_tidy` is found at once. `gcc` for Windows has no memory detectors. There `--paranoid` checks only numbers, and that all memory is given back.

A library needs `gcc`, on Linux, Windows or a Mac. It runs on every computer of the same kind. What `draw_...` draws isn't shown, `args()` is empty, and a function that changes a variable of its caller is left out, as the build tells you.

A call takes 5 to 10 ns, reading a field 2 to 3 ns, and handing over 10,000 positions as a list about a hundredth of a millisecond. A change from one world to another takes about 40 ns in a program with one table, 80 ns with twenty and 230 ns with sixty, because the places of all columns change with it. So do everything for one world before you go on to the next.

## Why a program cannot touch freed memory

1. **There is nothing to misuse.** No expression names a memory address. Values are copied, and a link is a typed row number.
2. **Rows are freed in one place**, `commit`. After `delete`, a row is still there.
3. **`commit` sees everything.** The compiler lists every column, list, enum and live variable that can hold a link. `commit` first works out all the rows that must go, then repairs every link, then closes the gaps and renumbers.
4. **You must look again.** After a `commit`, each link variable counts as possibly empty, unless nothing in the program can delete such a row.
5. **No surprise in the middle.** `commit` is refused wherever a row number could be in use.
6. **Parallel loops** are accepted only if each turn changes nothing but its own row, reads no changing column of another row, and touches shared totals only with `+=`. A total of `float`s is the same on any number of processors, but its last digits can differ from those of a plain `for`. It can't read the clock or draw random numbers either, because then the answer would depend on the timing.
7. **What can't be known early** stops the program with a clear message.

This is an argument, not a mathematical proof. You also have to trust the compiler (about 12,000 lines of JavaScript, most of them short), the runtime (about 1,000 lines of C, and 200 more for a C library), and `gcc` or your browser.

## What stops a running program

An index outside a list, a whole number divided by zero, `!` on nothing, two rows with one key, running out of memory, and runaway recursion. The program prints what it had printed so far, says what went wrong, and on which line, and ends with exit code 101. If that line isn't in the main file, it names the file too.

Calls inside each other need room. A native program and `relva run --wasm` have enough for some hundred thousand, a browser for some thousand. A function that calls itself on every way through it can never return, so the compiler refuses it, and the same goes for functions that always call each other. What should go on for ever is a `while true { ... }`. One gap is left: in `fn f(n: int) -> int = if n == 0 { 0 } else { f(n + 1) }` there is a way out, but `f(1)` won't find it for ages. The C compiler can turn such a function into a loop, and then a native program goes on and on instead of stopping with an error.

A `float` behaves the same everywhere: a program prints the same digits as a native program, in a browser and in Node, on any number of processors.

Whole numbers wrap around when they get too large, unless you compile with `--checked`. That matches Rust's release and debug builds. With `--checked`, a `par for` that adds up whole numbers uses one processor. So it stops at the same number as a plain `for`, or not at all.

Not caught: rows you no longer need but never delete. They stay, as in a database.

## What it costs

* **A `commit` looks at every link that could point at a deleted row**, in every table that can hold one. It also goes through each table that loses rows, even if nothing links to them. Deleting one row costs almost as much as deleting many, so delete many and commit once, such as once per frame, per request or per batch.
* **`cascade()` costs what it finds, if there are `back` lists to follow.** That is so when each link that takes a row along, such as `team: Team` in `Job`, has one, such as `jobs: back Job.team`. Without them it looks at every row that could go along, so asking it once for each row of a large table takes long. The same goes for `doomed()` and the links that would be emptied.
* **A `commit` that is only tried** closes no gaps, so it costs less than a real one. It looks for links to the rows that go. If each link to them has a `back` list, those with a `?` as well, it finds them there, and then the size of the tables hardly matters: with a million rows such a trial takes less than 0.01 ms, natively. Without the lists it goes through whole columns, about 3 ms. Links in lists, structs and enums can't have a `back` list, so a table that holds such links is always gone through.
* **Rows that go along are found in a few passes over the tables.** When that isn't enough, as with a long chain of rows that need each other, the program lists once who needs whom and follows the list. So the time depends on the number of rows, and not on how deep a chain is. If the chain is stored from its end to its beginning, it takes about three times as long.
* **Taking a change back costs what was changed.** Just before the first change to a cell, the program saves the 64 bytes around it, and `reject` puts them back. A list that changes is saved whole, except a list in a variable that the block only adds to. A loop that changes a whole table saves the whole column. The first `attempt` after a table has grown also makes room for its notes, which takes a few milliseconds for a million rows, once.
* **Tables stay dense and in order.** Closing the gaps moves the rows after the first deleted one.
* **Links are 32 bits**, and a table holds at most two billion rows.
* **`for p in Player where p.team == red` looks at every player.** With a field `players: back Player.team` in `Team`, it only visits those that link there. The compiler does that by itself, also in `any`, `count`, `sum` and lists, and the answer stays the same. So a rule can be written as a plain question, and one field makes it fast. In a test with 17,748 rows, asking whether somebody may read a file took 10 millionths of a second and takes 0.08 with four such fields. `relva effects` and your editor say where one would help.
  * If the program links rows anew, as in `p.team = blue`, a list has another order than its table. Then only questions whose answer is the same in any order follow it: `any`, `all`, `count` and sums of whole numbers. With `--checked`, such a sum looks at every row, because it may get too large on its way in one order and not in another. `for p in red.players` always follows it, in the order in which the rows were linked.
  * Sums of floats over a table and a `par for` still look at every row, because the order shows in their last digits. `for p in red.players` is the way there too.
  * If a list holds more than an eighth of the table, a small question may be faster if it looks at every row, so it does that. If the program links rows anew, the limit is a sixteenth, because then the rows of a list may lie in any order.
* **`T[5]` is fastest when the numbers go up by one** from row to row, from any first number. Then the row is found without the index. A few deletions don't change that, but many scattered ones do. Otherwise the index finds it, which takes longer in large tables.
* **Lists and text are copied when changed while shared.** A list with one owner is changed in place.

What you get for it: links half the size of a pointer, no counting or checking when a link is followed, and fields laid out by how the program uses them.

### Where the fields lie

You never say how a table is kept in memory. The compiler decides it, from what the program does with it:

```rust relva
table Star { name: text, x: float, y: float }
table Ship { x: float, y: float, fuel: float, goal: Star }

fn fly(dt: float) {
  for s in Ship {
    s.x += (s.goal.x - s.x) * dt
    s.y += (s.goal.y - s.y) * dt
  }
}

let sun = new Star("Sun", 10.0, 20.0)
for i in 0..3 { new Ship(0.0, 0.0, 5.0, sun) }
fly(0.5)
print(sum(s.x for s in Ship))
```

```text prints
15.0
```

`relva layout file.rv` shows what it decided, and why:

```text layout
Star: 24 bytes for each row
  x  y      16 bytes  side by side: `fly` (line 5) needs them for one row at a time
  name      8 bytes   by itself: nothing uses it after `new`

Ship: 28 bytes for each row
  x         8 bytes   by itself: only loops over the whole table use it
  y         8 bytes   by itself: only loops over the whole table use it
  fuel      8 bytes   by itself: nothing uses it after `new`
  goal      4 bytes   by itself: only loops over the whole table use it
```

`fly` goes through the ships from first to last, so each field of `Ship` is a column by itself: the loop loads what it needs and nothing else. It gets to a star through a link, so to one row at a time. There `x` and `y` lie side by side, and the processor fetches both at once.

If a field is used in both ways, the compiler weighs them, and counts the inside of a loop as ten turns. That is a guess. It can make a program slower or faster, but it never changes what the program does. The numbers are those of a native program. A text or a list counts with its address, which takes 8 bytes, or 4 in WebAssembly (`relva layout file.rv --js`, for a file with a `pub fn`). What is in it lies elsewhere. If a file has `pub fn`s, they count as well, as in `--js` and `--lib`, while `relva run` leaves out those that the program itself never calls.

### Where the time goes

`relva profile file.rv` runs a program and then shows which of its lines took the time. This is [a program that builds large trees](../bench/trees.rv) and throws them away:

```text
0.23 seconds of work. A look every few milliseconds, 56 in all, found the program here:

 64%  line 7  for i in 0..10 { total += size(build(20)); clear Node; commit }
              of that 64% commit
 20%  line 4  fn size(n: Node) -> int { var c = 1; if let l = n.left { c += size(l) }; if let r = n.r...
 16%  line 3  fn build(depth: int) -> Node { if depth == 0 { return new Node() }; return new Node(bui...
              of that 5% new Node
```

* **It is the fast program that you see,** not one with counters in it. A timer looks about 250 times a second where the program is, and that hardly slows it down.
* **What the compiler added counts for the line that needed it:** a `commit`, room for more rows, a copy of a list, the undo of an `attempt`. All threads of a `par for` count too.
* **Give it a second or more of work.** With few looks, the shares can be far off, and it says so.
* Words for the program go after `--`, as with `relva run`. What the program prints is not mixed with the report, which goes to the error output.
* It needs gcc, and works on Linux only so far.

## Programs that are kept

Making a native program takes gcc up to a few seconds, and longer for a very long one. So `relva run` and `relva build` keep the last 50, and one that hasn't changed starts at once. If the program, a file it uses, an option, Relva, gcc or the processor is another one, it is made anew.

They are in `~/.cache/relva` on Linux, in `~/Library/Caches/relva` on a Mac and in `%LOCALAPPDATA%\relva` on Windows. You can delete that folder at any time. The variable `RELVA_CACHE` names another one, and if it is empty, nothing is kept.

Whoever can put a program there decides what `relva run` starts. So the folder is used only if it belongs to you and nobody else can write to it.

## Inside the compiler

[A page of its own](compiler.md) follows one line of a program through all steps, and shows where in the code each promise is kept.

| | |
|---|---|
| `src/syntax.js` | text to syntax tree |
| `src/types.js`, `src/check.js`, `src/endless.js` | types, safety rules, what each function touches |
| `src/habits.js` | how to say it here, for words and signs from other languages. It is only used for hints |
| `src/layout.js`, `src/show_layout.js` | which fields sit side by side in memory, and `relva layout`, which says why |
| `src/show_profile.js`, `runtime/profile.h` | `relva profile`: the program notes where it is, and this finds the lines |
| `src/follow.js` | questions over a table that follow a `back` list, and where one would help |
| `src/lower.js`, `src/show_steps.js` | tables, links, `commit` and `attempt` as simple steps, and `relva steps`, which prints them |
| `src/emit_c.js`, `src/emit_wasm.js` | simple steps to C or WebAssembly |
| `src/split.js`, `src/crew.js`, `runtime/split.h` | the workers of a `par for` that tries things: what they need, as WebAssembly, and natively |
| `runtime/rt.c` | memory, text, numbers, sorting, drawing; `build-runtime.sh` makes the WebAssembly version with clang |
| `web/` | the playground and the pictures; `node web/build.mjs` writes `docs/index.html` |
| `src/host.js`, `src/run.js`, `src/disk.js` | running WebAssembly, in Node with a large stack and real files |
| `src/kept.js` | the native programs that `relva run` keeps |
| `src/emit_js.js`, `src/glue.js` | the module for JavaScript: what is made to measure for a program, and what is the same for all |
| `src/emit_lib.js`, `runtime/lib.c` | the same two halves for C and C++ |
| `runtime/maths.c` | `sin`, `cos`, `tan`, `exp`, `ln`, `pow` and `atan2`; the tables come from `runtime/tables.py` |
| `bin/relva.js` | `run`, `build`, `check`, `effects`, `layout`, `profile`, `steps`, `c`, with `--wasm`, `--js`, `--checked` and `-o` |

`npm test` runs all of these but the two that need Windows, and the last, which is `npm run fuzz`:

| | |
|---|---|
| `tests/run.mjs` | every program in `tests/*.txt`, four ways: as WebAssembly, with overflow checks, as native code, and as native code under memory detectors |
| `tests/disk.mjs` | the `relva` command with real files, full disks, links and deep recursion |
| `tests/kept.mjs` | a kept program starts without gcc, and any change makes it anew |
| `tests/still.mjs` | constant lists that lie in the program stay as they are, whatever random programs do with copies of them, also as a library called from JavaScript and C |
| `tests/cost.mjs` | costs follow the size of a change and not the size of the tables, and a busy loop is as fast in the main program as in a function |
| `tests/lsp.mjs` | the language server, as an editor talks to it; every test program that has to be refused shows the same mistakes as `relva check` |
| `tests/layout.mjs` | `relva layout`: the C that was made has the same groups, and the reasons are true |
| `tests/steps.mjs` | `relva steps`: every step is shown, and it calls the same functions as the C |
| `tests/profile.mjs` | `relva profile`: programs with known shares, threads, errors, and the C stays the same |
| `tests/docs.mjs` | every program in the README, in this guide and in [Inside the compiler](compiler.md): it does what the text says |
| `tests/console.mjs`, `tests/visualc.mjs` | only on Windows: letters in a real console, and a library called from programs made with Visual C++ |
| `tests/maths.mjs` | `sin` and the others: how far they are off, special values, and the same bits natively and as WebAssembly |
| `tests/js.mjs` | programs called from JavaScript: values of random types there and back, and rows that stay right through thousands of deletions |
| `tests/share.mjs` | programs that travel in a link of the playground: there and back, thousands of damaged links, and small links that unpack to something huge |
| `tests/festival.mjs` | a festival planner, called from JavaScript: thousands of random changes give the same answers as the same rules in plain JavaScript, and every preview says what the real change then does |
| `tests/lib.mjs` | programs called from C and C++, also under memory detectors, and random ones that have to give the same answers and errors as in JavaScript |
| `tests/ways.mjs` | random programs with questions inside questions and values that several functions hand on, asked from JavaScript, from C and on the command line, and compared with a model |
| `tests/last.mjs` | about 4,500 small programs that use a variable for the last time in a loop, each compared with a twin that uses it again |
| `tests/rounds.mjs` | which rows are there in a loop: 3,000 random programs with loops in loops, `break`, `continue`, `return` and commits. A model follows every way through them, and the compiler has to refuse exactly the lines that use a row that may be gone |
| `tests/walks.mjs` | random loops over `back` lists that add, delete and move rows meanwhile, each compared with a twin that puts the rows into a list first |
| `tests/moved.mjs` | random low-level code, before and after the step that moves busy loops into functions of their own |
| `tests/checked.mjs` | with `--checked`, no whole number gets too large without a word: every operation at the edge of its type, and sums in a `par for` on 1 to 4 processors, compared with exact numbers |
| `tests/parallel.mjs` | random parallel loops, on 1 to 4 threads and row by row, natively and as WebAssembly, and under a detector for data races |
| `tests/along.mjs` | random questions about what a deletion would take along, asked by every row of a `par for`, compared with a separate model, and under detectors |
| `tests/trials.mjs` | what you try is what you get: random changes with a `commit` in an `attempt` and then for real, and nothing is left behind after `reject` |
| `tests/follow.mjs` | random questions over tables, with and without the step that follows `back` lists: the same output, and the same mistakes in the same lines |
| `tests/sort.mjs` | `order by` with one to four keys of all types, with many equal values and NaN, also in an `attempt` and in `par for`: the order that a model gives |
| `tests/broken.mjs` | programs with one to three changed words: a clear error, or a program that runs, stops with a message of its own and leaks nothing. The debugger, `relva effects`, `relva layout` and the language server get them too |
| `tests/errors.mjs` | how good the errors are: what people write who know another language, and how often the first error is in the line that was changed. After several mistakes, how many show up at once, and that nothing is said about lines that are right. Ten programs in the style of other languages, in `tests/foreign` |
| `tests/fuzz.mjs` | random programs, compared with a separate model of the rules |

The random programs of the last one come in four kinds, made in `tests/random`: tables with links, nested `attempt` blocks, values that are read and changed in the same statement, and loops over list positions, many of which have to stop at a bad index. Each one runs twice, the second time on a version of the runtime that overwrites freed memory and never uses it again. Every fiftieth of each kind also runs under the memory detectors.
