<p align="center">
  <a href="https://reverbdesigns.github.io/Relva/rota/"><img src="assets/rota.png" width="800" alt="A weekly rota as a rack of coloured cards. Priya is ill on Friday. A card is held over Mina, and the page shows what the week would cost then. Everybody else has a higher price and a reason in red."></a>
</p>

<p align="center"><b><a href="https://reverbdesigns.github.io/Relva/rota/">Try it: lift a card, and see what every change would cost before it happens</a></b></p>

# Relva

**Code that can change its mind.**

[![tests](https://github.com/ReverbDesigns/Relva/actions/workflows/tests.yml/badge.svg)](https://github.com/ReverbDesigns/Relva/actions/workflows/tests.yml)

Relva is a programming language with undo built in. Lasting data lives in tables, like a small database inside the program, and a *link* names a row. That makes three things simple that are hard to get right by hand:

* **Asking what if.** A question makes the change for real, reads the answer, and takes everything back. It runs the same code as the real change, so there is no second version of the rules that could be wrong. That includes what a deletion would take along.
* **All of it, or none of it.** One `reject` undoes a whole block: values, links, lists, rows added and deleted, and text it printed.
* **Using all processors.** A question can go to every row at once. A parallel loop runs only if the compiler can prove that the answer doesn't depend on the timing.

Under all three lies one promise: nothing can point at something that is gone. Delete a row, and one `commit` repairs every link to it in the whole program. There is no garbage collector and no borrow checker.

**[Open the playground](https://reverbdesigns.github.io/Relva/)**. The whole compiler runs in your browser, on a phone too. The pond there is [a 101-line Relva program](examples/koi.rv), and you can feed the fish.

<p align="center">
  <a href="https://reverbdesigns.github.io/Relva/"><img src="assets/pond.gif" width="560" alt="Copper and white koi chasing crumbs in a green pond, drawn by a Relva program"></a>
</p>

In the playground, choose **Trace a rollback** and press **Play**. Watch a rider switch trains, a new rider appear and a station closure mark a train for deletion. Step back and forth across `reject` to see what comes back. Or press **Debug** on your own program. [How the debugger works](docs/debugger.md).

## What if?

```rust relva
table Flight { number: int key, late: int = 0, cost: int = 0, next: Flight? = none }
let last = new Flight(3)
let second = new Flight(2, next: last)
let first_out = new Flight(1, next: second)

fn delay(f: Flight, minutes: int) {
  f.late = minutes
  if let n = f.next { if minutes > 30 { delay(n, minutes - 30) } }   // each break makes up for 30 minutes
}
pure fn minutes_lost(f: Flight, minutes: int) -> int = attempt {
  delay(f, minutes)
  reject sum(f.late for f in Flight)
}

print(minutes_lost(first_out, 80), [f.late for f in Flight])
par for f in Flight { f.cost = minutes_lost(f, 80) }
print([f.cost for f in Flight])
```

```text prints
150 [0, 0, 0]
[80, 130, 150]
```

An `attempt` that ends in `reject` and a value is a question. This one really delays the flight and the ones behind it, until the breaks have made up for it. Then it adds up the minutes and takes it all back. `pure` promises that nothing stays changed, and the compiler checks it. `par for` asks about every flight at once, on several processors: each worker has a world of its own to try things in.

The question and the real change call the same function, so there is only one set of rules to get right. [The bakery's rota](https://reverbdesigns.github.io/Relva/rota/) at the top is a small page built on that. Lift a card, and everybody shows what giving them the shift would cost and which rule it would break. Nothing has changed until you let go. Ask "Why not?", and it shows the shifts behind a broken rule and the changes that would make the move possible, each with its price. No rule has an explanation written for it: the program takes shifts away and looks whether the rule is still broken. Everything it knows about rotas is [142 lines of Relva](examples/rota/rota.rv).

[Dress Rehearsal](https://reverbdesigns.github.io/Relva/rehearsal/) does the same for a made-up cloud company whose agents want to delete customers, take rights away and move data. Each plan is carried out, checked against the rules and taken back, and approving it calls the same function once more ([the source](examples/rehearsal)).

[`bench/whatif`](bench/whatif) asks such questions about a larger airline, 50,000 with a late flight and 5,000 with a cancelled one, in Relva and in three kinds of JavaScript. It checks that they all give the same answers. In short, for one question:

* **`attempt` takes about as long as careful undo by hand in JavaScript.** For a late flight, it takes 42 ns in a browser, and undo by hand 50. If bookings move too, it is 400 and 480. In Node, undo by hand is slightly ahead with the first, and Relva by a quarter with the second. That isn't true of every program: an outside evaluation moved two bookings among 100,000, and `attempt` took about twice as long as undo by hand ([field note 39](FIELD-NOTES.md)).
* **Copying everything first, which is the hardest to get wrong in JavaScript, costs about 720,000 ns.** That is so slow that it gets only the first 200 questions of each kind.
* **SQLite in memory, with `savepoint` and `rollback to`, takes about 4,500 ns for a late flight** where a native Relva program takes 18. For a few questions that is plenty ([the comparison](bench/peers/README.md#and-sqlite)).
* **Four processors answer more than three times as fast.** 240,000 questions about 4,000 teams took about 230 ms on one, and 60 on four, with the same answer. Called from JavaScript, that is 320 and 90.
* **A slip of one line spoiled the data without a word** in 13 of 59 cases in JavaScript with undo by hand, and in none of 36 in Relva. A wrong answer is still possible in both: with 11 of the other slips in JavaScript and 6 in Relva, the data stayed right and the answer didn't.

`node bench/whatif/run.mjs` repeats the test in Node in a few seconds.

## All of it, or none of it

`reject` undoes the whole `attempt`, including rows it added and deleted, and text it printed. Taking a change back costs what was changed, however large the tables are. If the block tries a `commit`, that may have to search tables for links to the rows that go, unless [`back` lists](docs/guide.md#what-it-costs) show where they are.

```rust relva
table Account { owner: text, cents: int }
let ann = new Account("Ann", 100_00)
let bob = new Account("Bob", 20_00)

attempt {
  ann.cents -= 150_00
  bob.cents += 150_00
  if ann.cents < 0 { reject }
} else {
  print("not enough money")
}
print(ann.cents, bob.cents)
```

```text prints
not enough money
10000 2000
```

## Delete anything

```rust relva
table City { name: text key }
table Road { from: City, to: City }
table Person { name: text, home: City? }

let oslo = new City("Oslo")
let voss = new City("Voss")
new Road(oslo, voss)
new Person("Ada", home: oslo)

delete oslo
commit

print(len(Road), "roads")
for p in Person {
  print(p.name, p.home?.name ?? "has no home")
}
```

```text prints
0 roads
Ada has no home
```

One rule decides what happens to a dead link:

> It empties the smallest optional or list entry that holds it. If there is none, the row goes too.

A road cannot exist without both of its cities, so it goes. A person's `home` may be empty, so Ada stays.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/delete-dark.svg">
    <img src="assets/delete-light.svg" width="560" alt="Oslo is deleted. The three roads that need Oslo go with it. Ada, who lived there, stays without a home.">
  </picture>
</p>

## Several files, one set of links

`pub` shares a name, and `use` brings it in. Everything else stays private to its file. The compiler still sees the whole program, so one `commit` repairs links in every file.

```rust relva
// main.rv
use Reader, leave from "readers.rv"
table Book { title: text, reader: Reader? }

let ada = new Reader("Ada")
new Book("Dune", ada)
leave(ada)

for b in Book { print(b.title, b.reader?.name ?? "is on the shelf") }

// readers.rv
pub table Reader { name: text }
pub fn leave(r: Reader) {
  delete r
  commit
}
```

```text prints
Dune is on the shelf
```

`readers.rv` has never heard of books, and the book still comes back.

## In a web page

`relva build game.rv --js` makes a module that a page, or Node, can load. JavaScript calls the functions marked `pub`, and the rows it holds stay right as well.

```rust relva
pub table Player { name: text }
table Drone { target: Player? }

pub fn join(name: text) -> Player = new Player(name)
pub fn send_drone(p: Player) { new Drone(p) }
pub fn leave(p: Player) { delete p; commit }
pub fn idle_drones() -> int = count(d for d in Drone where d.target == none)
```

```js
import { start } from './game.js'

const game = await start()
const ada = game.join('Ada')
game.send_drone(ada)

game.leave(ada)
console.log(ada.gone, game.idle_drones())
```

```text prints
true 1
```

`leave` never mentions the drones, and nothing told JavaScript. One `commit` took care of both.

**C and C++ can do the same**, for example inside a game engine: `relva build game.rv --lib` writes a library and `game.h`. [The guide](docs/guide.md#from-c-and-c) shows how.

## Mistakes that do not compile

After a `commit`, a link you held in a variable may be empty. The compiler makes you look before you use it.

```rust relva refused
table Monster { name: text, health: int }

let dragon = new Monster("Dragon", 100)
dragon.health -= 100
if dragon.health <= 0 { delete dragon }
commit

print(dragon.name)
```

```text says
error: `dragon` may have been deleted by a `commit`
  --> line 8:14
 8 | print(dragon.name)
   |              ^
   = try: check it first: `if let dragon = dragon { ... }`, or insist with `dragon!.name`
```

A parallel loop runs only if the compiler can prove that no worker changes what another one uses.

```rust relva refused
table Cell { heat: float, next: Cell? }

par for c in Cell {
  if let n = c.next { n.heat += 1.0 }
}
```

```text says
error: this loop can't run in parallel: it changes `Cell.heat` on rows other than `c`
  --> line 3:1
 3 | par for c in Cell {
   | ^
   = try: two workers could write the same row: change only `c`, or use a plain `for`
```

A table can also promise that its history stays. If it is a `lasting table`, no deletion compiles that could take one of its rows along, not even through other tables. You can still ask what would be without them, because an `attempt` that ends in `reject` puts everything back.

Also refused: using a value that may be missing, forgetting a case in a `match`, breaking a `pure fn` promise, and a `commit` in the middle of a loop over a table, unless an `attempt` takes it back.

## A short tour

**Links go both ways.** A `back` field lists every row that links here, always up to date.

```rust relva
table Star {
  name: text
  planets: back Planet.sun
}
table Planet { name: text, sun: Star }

let sol = new Star("Sol")
new Planet("Earth", sol)
new Planet("Mars", sol)
print([p.name for p in sol.planets])
```

```text prints
["Earth", "Mars"]
```

**Ask questions of your data.** The same words work on tables and lists.

```rust relva
table Sale { who: text, amount: int }
new Sale("Ann", 40)
new Sale("Bob", 95)
new Sale("Ann", 30)

let hers = [s.amount for s in Sale
  where s.who == "Ann"]
let best = argmax(s.amount for s in Sale)

print(sum(hers), best?.who)
for s in Sale order by s.amount desc {
  print(s.who, s.amount)
}
```

```text prints
70 Bob
Bob 95
Ann 40
Ann 30
```

**One of several shapes.** Structs of numbers add and scale without extra code, and functions without types work for any type that fits.

```rust relva
struct V { x: float, y: float }
enum Shape {
  Circle(r: float)
  Box(size: V)
}

fn area(s: Shape) -> float = match s {
  Circle(r) => 3.14159 * r * r
  Box(size) => size.x * size.y
}
fn largest(xs) {
  var best = xs[0]
  for x in xs where x > best { best = x }
  return best
}

let all = [Circle(1.0), Box(V(1, 2) * 1.5)]
print(largest([area(s) for s in all]))
print(largest(["pear", "zebra"]))
```

```text prints
4.5
zebra
```

The [guide](docs/guide.md) has the whole language on one page, the safety argument, and what it costs. [Inside the compiler](docs/compiler.md) shows how it works, and where each promise is kept.

## Speed

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/speed-dark.svg">
    <img src="assets/speed-light.svg" width="480" alt="Seven tests against Rust. The numbers are in the table below.">
  </picture>
</p>

Shorter is faster, and each test has its own scale. Against Rust written the usual safe way, Relva was faster in four of the seven tests, level in one and slower in two. Against Rust tuned by hand, partly with `unsafe`, it was level or ahead in three of five, a sixth slower at trees, and 2.4 times slower at counting words.

**[Next to Bevy, Flecs, Odin and SQLite](bench/peers/README.md)**, the game world and the what-if questions have a page of their own. In the game world, Relva is in the fastest group, but not first, and on a processor from AMD the safe Rust version was a quarter faster. At what-if questions, Bevy and Flecs are 2.5 to 6 times as fast once somebody tunes them and writes the undo by hand, and Odin is ahead too. The first versions for Bevy and Flecs, also with undo by hand, took about 2 to 10 times as long as Relva. `attempt` is for everybody who would rather not write that code.

It is quick because the compiler sees every use of every field, and no program can observe where a field is kept. So fields that are used together are stored together, and fields that loops scan alone get an array of their own.

<details>
<summary>Method, memory and size of the source</summary>

<br>

Relva 0.21 on December 31, 2026. Best of 41 runs, taken in turns, on a four-core Intel Xeon server at 2.1 GHz. rustc 1.97 (`opt-level=3`, `target-cpu=native`, one codegen unit) and gcc 13 (`-O3 -march=native`), standard library only. Size counts words and symbols in the source.

<!-- results -->
| | Relva | Safe Rust | Tuned Rust | Size, Relva / safe Rust |
|---|---|---|---|---|
| Move a million particles | 174 ms, 44 MB | 335 ms, 44 MB | 174 ms, 44 MB | 150 / 342 |
| Build and walk trees | 178 ms, 35 MB | 728 ms, 66 MB | 152 ms, 18 MB | 148 / 235 |
| Rank a million web pages | 1,095 ms, 93 MB | 1,852 ms, 147 MB | 1,505 ms, 86 MB | 230 / 376 |
| A game world | 323 ms, 13 MB | 423 ms, 16 MB | 387 ms, 13 MB | 391 / 1,096 |
| Count three million words | 78 ms, 34 MB | 64 ms, 21 MB | 32 ms, 21 MB | 154 / 263 |
| Primes below 50 million | 242 ms, 49 MB | 225 ms, 50 MB | not written | 95 / 142 |
| Orbits of five planets | 226 ms, 10 MB | 150 ms, 10 MB | not written | 476 / 801 |
| All seven | | | | 1,644 / 3,255 |
<!-- /results -->

Relva loses at orbits because it follows links where Rust uses a small fixed array, and at words because it copies each word before looking it up. No tuned version was written for the last two tests.

The server is shared, so times vary, and small differences mean little. With the median of the 41 runs in place of the best one, every test ends the same way. Both numbers are in [`bench/results.json`](bench/results.json).

Until version 0.21 this table came from December 22, from an older Relva on another Xeon. There, web pages were level with safe Rust, and trees were 5.2 times as fast. The December version takes 1,345 ms for the web pages on the processor used now, so that lead is partly the processor's. The rest is Relva, which needs 19% less time for them than in December. The other six tests take about as long as before.

`python3 bench/measure.py 41` repeats the measurement.

</details>

## Run it on your computer

You need [Node](https://nodejs.org) 20 or newer. With `gcc`, on Linux, Windows or a Mac, programs become fast native ones. Without it, they run as WebAssembly. On Windows, `winget install BrechtSanders.WinLibs.POSIX.UCRT` brings a `gcc` that fits, and on a Mac `xcode-select --install` does.

To use it in a project of your own, save `print("It works")` as `hello.rv`, and the program from [In a web page](#in-a-web-page) as `game.rv`:

```sh
npm install --save-dev relva
npx relva run hello.rv
npx relva build game.rv --js
npx relva build game.rv --lib
```

The last two make files for JavaScript and for C. For Node, `npx relva build game.rv --js -o game.mjs` is the safe choice. Import it from `./game.mjs`, and give your own file the ending `.mjs` too, such as `main.mjs`. Node takes both as modules then, whatever `package.json` says.

If you'd rather use Python, `pip` brings the same compiler. It needs Python 3.9 or newer, and Node all the same:

```sh
python3 -m venv .venv
. .venv/bin/activate
pip install relva
relva run hello.rv
```

On Windows, the second line is `.venv\Scripts\activate`. `relva` then takes everything that stands after `npx relva` here, and `relva.run("run", "hello.rv")` does the same [from a Python program](python/README.md). Python can't call single functions of a Relva program yet, as JavaScript and C can.

To look around and try the examples:

```sh
git clone https://github.com/ReverbDesigns/Relva
cd Relva
node bin/relva.js run examples/cities.rv
node bin/relva.js build examples/maze.rv
./maze
node bin/relva.js run examples/library/main.rv -- lend "Dune" Ada
node bin/relva.js effects examples/library/main.rv
node bin/relva.js build examples/drones/drones.rv --js -o examples/drones/drones.js
node bin/relva.js build examples/rota/rota.rv --js -o examples/rota/rota.js
node bin/relva.js build examples/rehearsal/engine.rv --js -o examples/rehearsal/engine.js
python3 -m http.server
```

The last four lines are for the three web pages. Then open http://localhost:8000/examples/rota/, http://localhost:8000/examples/rehearsal/ or http://localhost:8000/examples/drones/.

`effects` shows what every function can touch, and what its deletions take along. You never write this down, and the compiler checks its promises against it:

```
leave(text)
  reads    Reader.name
  deletes  Reader
  empties  Book.reader
  commits
```

### In your editor

The extension for VS Code in [`editors/vscode`](editors/vscode) colours `.rv` files and shows every mistake while you type. This makes it and installs it:

```sh
cd editors/vscode
npm install
npm run build
code --install-extension relva-*.vsix
```

Other editors can start `npx relva lsp`, which is the same language server.

## How far to trust it

This is version 0.21, an early version. Please don't build anything important on it yet. If you have an older version, please update. Older ones have [bugs](CHANGELOG.md) that can give wrong answers without any error.

What has been checked:

<!-- checks -->
* 368 test programs run four ways each, one of them as native code under memory detectors, and 414 more must be refused.
* 20,000 programs with one to three changed words got an error with a line, or ran and leaked nothing.
* 4,000 random programs printed 120,772 lines, and all of them matched a separate model of the rules.
* 1,555 random parallel loops, 448 of them with trials in an `attempt`, gave the same answers on 1, 2, 3 and 4 processors, and row by row.
* 1,500 random programs called from JavaScript gave 360,000 values back unchanged, and kept every row right.
* 100 random programs called from C gave the same 35,315 answers and errors as from JavaScript, also under memory detectors.
* `sin`, `exp`, `pow` and their relatives gave the same bits as native code and as WebAssembly, for 4,259,233 values.
* Every code block on this page is run by the tests.
<!-- /checks -->

That is good evidence, not a proof. Rust's rules have been studied for years, and these have not.

What it can't do yet:

* It has no packages, and functions can't be stored in variables. It has no network of its own either, but JavaScript can bring one.
* File access is basic: whole text files, with no way to ask why one could not be opened.
* Deleting one row at a time from a very large table is slow, because each `commit` looks at every link that could point at it. Deleting many together is cheap, and so is only asking what a deletion would take along, if the tables have `back` lists.
* Native programs have been tried on 64-bit Linux and Windows with processors from Intel and AMD, and on Macs with processors from Apple and Intel. In a browser, in a C library and on a Mac, the rows of a `par for` take turns, unless the loop [tries things with `attempt`](docs/guide.md#what-if).

If you find a program that compiles and then crashes, that is a bug worth reporting.

## Where the ideas come from

Most of the parts aren't new. Databases have cleaned up after a delete for decades. In [Loglan '82](https://github.com/loglan/loglan), `kill` empties every reference to an object, and in [NetLogo](https://docs.netlogo.org/dictionary.html#die) a dead agent becomes `nobody` in every variable. In [Verse](https://dev.epicgames.com/documentation/fortnite/speculative-execution), the language of Epic Games for Fortnite, an expression that fails takes back what it changed. Haskell has [transactions over memory](https://hackage.haskell.org/package/stm). [SETL](https://doi.org/10.1145/567752.567771) picked data structures from the way a program used them, in 1979.

The closest relative is [Lyric](https://github.com/waywardgeek/lyric) by Bill Cox, one of the people behind Google's [Rune](https://github.com/google/rune). It is older than Relva, and its compiler is written in Lyric. It declares which objects own which, keeps both ends of a link right, and refuses a variable whose object may be gone. Lyric is the more general language, with interfaces that span several classes, for example. Relva repairs that variable instead, and is more about changing such data: undo, questions that take everything back, and parallel loops that are proven safe.

The [Flecs](https://github.com/SanderMertens/flecs) game library cleans up links on delete. [Hylo](https://github.com/hylo-lang/hylo) builds on plain values, [Vale](https://vale.dev) checks old references as a program runs, and [Dex](https://github.com/google-research/dex-lang) keeps parallel loops safe through its types.

We only came across [Rel](https://arxiv.org/abs/2504.10323), by RelationalAI, when Relva was already out. It also does away with a second language for the data, but from the other side: a program is a set of rules that a database engine works out. There, a change that breaks a constraint is taken back as a whole, where Relva repairs the links.

We haven't found another language that puts all of this together. If you know of one, please open an issue.

## Who made it

Relva was created by [Jordan Bell](https://github.com/ReverbDesigns), with assistance from Claude Opus (Anthropic) and Astra (OpenAI).

The Rust programs it is compared with were written for this project too, not by outside experts, so corrections to them are especially welcome.

Up to version 0.07 the language was called Verdigris.

## License

[MIT](LICENSE). Use it, change it and share it, as long as the license stays with it.
