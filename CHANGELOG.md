# What changed

Versions count in hundredths now, because 0.6 sounded closer to finished than it is. What was called 0.1 to 0.6 is 0.01 to 0.06 here. Older commits and branches keep the old names. npm allows no zero in front of a number, so there 0.06 is written 0.0.6, and 0.19 is 0.1.9. From 0.20 on both are the same: 0.20.0 there is 0.20 here.

## After 0.21

* **A function that can never return is refused.** If every way through a function calls it again, as in `fn f(n: int) -> int = f(n + 1)`, the compiler says so, and also for functions that always call each other. Before, such a program stopped with "too much recursion" in the browser, but a native one could go on for ever without a word, because the C compiler had made a loop of it.
* **The guide says more.** It now answers what somebody who knows only the guide would have to guess: where a `commit` may stand in a loop, what a second `let` with the same name does, which defaults there are, how `_ =>` works, and what happens to negative places, numbers that are too big, and letters beyond A to Z. A new part shows what had no place in it at all, such as keys with several parts, `match` with conditions, slices without an end, and `t.raise(4)` for `raise(t, 4)`. The language is the same.
* **The speed numbers are new.** They came from December 22 and an older Relva. Measured again with 0.21, on another processor, Relva is ahead of safe Rust in four of the seven tests, level in one and behind in two. The fourth is web pages, where Relva needs 19% less time than in December. Part of that lead comes from the processor. Trees went the other way: 4.1 times as fast as safe Rust, and no longer 5.2.

## 0.21

* **A crash is fixed: a default value that deletes rows counts where it is used.** With `table B { k: int, m: int = (if true { clear A; 3 } else { 4 }) }`, `new B(1)` deletes all rows of `A`. Relva overlooked that. If nothing else in the program deleted such rows, the compiler stopped with "rows of A go for good, and nobody knew". The same went for a function that the default value calls, and for a struct. Now such rows have to be checked after a `commit`, as after any other deletion, and those of a `lasting` table can't go.
* **A `commit` that takes only a few rows is two to three times as fast in large tables.** It used to go from one `back` list to the next to correct the row numbers in them. Now the rows that go leave their own lists, and one pass over the memory of all lists does the rest. Deleting one of 10,000 nodes with six links took 196 µs and takes 75 µs, one of 100,000 took 3.1 ms and takes 1.1 ms. In WebAssembly it is a fifth to a third less. If more than twelve rows of a table go at once, or the lists are very long, everything is as before.
* **A read past the end is fixed, in native programs.** Copying a list like `[Mark(), Mark()]`, where `struct Mark { }` has no fields, read one byte for each entry beyond the list. Nothing ever used these bytes, so no answer was wrong.
* **Starting and dropping many worlds from JavaScript no longer keeps rows alive.** Node up to version 24 stops telling programs about forgotten objects, for good, if a registry for them is thrown away at the wrong moment, and each table of each world had one. Now there is one for all worlds, and it stays.
* **A default value may use one from further down.** `table A { b: B = new B(1) }` works even if `B` comes later and has a default value of its own. One that needs itself is refused.
* **Leaving in the middle of a line leaks nothing.** In `s = t(i) + (if i == 1 { continue } else { "x" })`, the text of `t(i)` was never released. The same went for `break`, `return` and `reject`, and for lists and arguments. A long loop could use more and more memory. No answer was wrong.
* **A loop over a `back` list can't lose its place in `where`.** If a function in the `where` gave the next row another parent, the loop ended early without a word. Now this is refused, as it already was in the body.
* **A loop over a `back` list visits the rows that were there when it began,** as a loop over a table always did. `for k in p.kids { new K(k.k + 1, p) }` never ended, because it also went through the new rows. Now they wait for the next loop. In a list, a sum, `any` or `first`, a function in `where` can give the next row another parent. That used to end the walk early, and now every row gets its turn. Loops that do none of this are compiled as before. **This can change what a program prints,** if it relied on meeting the new rows.
* **Fewer false messages.** After a mistake in one part of an `if` whose other part leaves, Relva also complained about lines further down that are right. The same went for a mistake in front of an `if` or `match`, if a part of it deletes rows and leaves the loop. And if a line in a question had a mistake, Relva could also claim that a `lasting` table loses rows there for good.
* **A missing `}` is found before a `pure fn` too.** The message pointed to `fn` a few lines later, and not to the `{` that is still open.
* **In VS Code, `and`, `or` and `not` have the colour of a keyword,** and the braces around a value in a text stand out from the text.
* **A new example, [`examples/rehearsal`](examples/rehearsal):** the agents of a made-up cloud company propose plans, and a web page shows what each one would take along and which rules it would break. It finds the smallest repair, the best order and the step behind a problem. Everything it shows was really done and taken back, by the function that also does it for good.

## 0.20.1

* **A wrong answer is fixed.** If a list, a text or a struct was used for the last time in the `where` of a `for` loop, the first round could take it away, and to all later rounds it was empty. With `var v: [int]? = [1, 2]`, the loop `for i in 0..3 where len(v!) == 2 { print(i) }` printed 0, but not 1 and 2. It also happened if `where` put a list into a struct, as in `W(v, 1)`. All versions up to 0.20 have this mistake. In those, using the variable once more after the loop avoids it, and so does asking the question with `if` in the body.

## 0.20

* **A crash is fixed: a row counted as there, although nothing had brought it back.** After `delete d` and `commit`, `let q = ready() and (if true { d = new A(4); true } else { ... })` only gives `d` a new row if `ready()` says yes. Relva took it for certain, let you use `d` without a check, and the program could read memory that wasn't its own. The same went for `or`, `??`, the message of an `assert`, everything inside a list, a sum or an `order by`, and for an `if let ... and` whose first condition commits. It also happened where the program runs the parts of a line in another order than they stand, as in `l[...] += d.n` or `f(b: ..., a: d.n)`. All of these now need a check. A `return` in such a place no longer counts as the end of the function either.
* **A loop may give a variable a new row in every round.** `for i in 0..3 { let k = d.n; delete d; commit; d = new A(k + 5) }` was refused, although `d` is there whenever a round begins. Now `d` can be used directly, in the loop and after it, if every way through a round leaves a new row in it.
* **A function that commits can change a number in a row.** `pay(mut fund.cash)` was refused if `pay` runs a `commit`, even if nothing ever deletes a fund. Now it works for numbers, `bool`, and structs and enums of them. For a text, a list or a link, the message now gives the real reason.
* **`order by` with several keys is faster.** Each key after the first one sorts only the rows that are equal so far. Before, each key sorted the whole list. With three keys, random lists take about a fifth to a half less time. The order stays the same.
* **A row that can't be gone needs no written type.** After a `commit`, `let q = x`, `[x, y]`, `if c { x } else { y }` and `first(A) ?? x` asked for a check or a type, even if nothing deletes such rows. Now they just work. Older checks stay allowed.
* **The hint for a `lasting` table names only the first one on the way,** and says what to do if the row still has to say which one: keep its name as text.
* **The guide lists everything that is built in:** what lists, texts and numbers can do, luck, and drawing in the playground. A test compares the list with the compiler. The page links to the guide now, and says how to install Relva.
* **The two examples that are meant to be refused say so.** The playground answers them with "Caught before it ran", and their names begin with "Caught". "The compiler refused this" looked as if something had broken.
* **Relva has a logo.** The line comes back to where it started, as after a `reject`. The pages show it in the browser's tab.
* **One mistake inside an `if` or `match` gives one message.** It was often followed by one that said nothing, such as "I can't add up `never`".
* **The hint for `m.n = 1` no longer suggests `?.`** if `m` may be `none`, because `?.` only reads.
* **Clearer first steps with Node and Python.** The README starts with a program that prints something. If you build with `-o game.mjs`, it and `relva build` say that your own file needs the ending `.mjs` too.

## 0.19

* **A function can no longer write to a list that is gone.** `f(mut s.l[1])` was accepted if `f` runs a `commit` that takes `s` away, as long as the row in the list itself stays. The program then wrote to memory that wasn't its own any more. Now it is refused, as `f(mut l[1])` already was. This was so in 0.18 and before.
* **A row that a function handed back can be deleted right away.** After `f(mut d)`, `delete d` asked for a check first, although `d` is surely there.
* **You can ask what would be without rows that last.** `attempt { delete customer; commit; reject revenue() }` was refused if payments need their customer and are `lasting`. But an `attempt` that always ends in `reject` puts every row back. So now it is fine, also in functions that only such questions call.
* **Questions no longer ask for checks elsewhere.** If rows of a table only go in an `attempt` that always ends in `reject`, you can use them after a `commit` without a check everywhere else. Inside the question, the check is still needed.
* **Start over can be undone in the playground.** It used to throw your changes away without asking. Now the button turns into Undo until you type or open another program.
* **Closing the debugger stops the program.** One that never ended kept running in the background.
* **With very large text on a narrow phone,** the prices behind "Why not?" no longer cover the shifts, and field names stay inside their box.

## 0.18

* **A table can promise that its rows stay.** Write `lasting table Payment { ... }`, and the compiler refuses every `delete` that could take a payment along, also through other tables. It names the link that leads there.
* **A value that a function had to hand back counts as there.** After `f(mut d)`, you no longer have to check `d`, even if `f` runs a `commit`. You still can, so older programs stay right.
* **A constant list costs nothing to use.** A `const` with a list was built again at every use. With 10,000 numbers, looking one of them up took 5 microseconds, and now it takes a nanosecond. Such a list lies in the program the way a text does. The same goes for a list of fixed values anywhere else, such as `let days = ["Mo", "Tu"]` in a function, and for values like `byte(65)`. Whoever changes one still gets a copy.
* **A constant really stays the same.** `const r = rand()` was worked out anew at every use, so `print(r, r)` showed two numbers. Now Relva refuses constants that depend on random numbers, the time, input, files or tables, or that print something, and says what to write instead. `"a b c".split(" ")` and functions that only calculate are still fine.
* **Long lists in a program work in WebAssembly.** One with 60,000 numbers didn't start at all, and in the playground the browser complained about "local count too large". Now 200,000 are no problem.
* **The compiler keeps up with very long programs.** For every line it wanted to name, it counted the lines from the beginning, and it compared each type with all the others. 8,000 functions took 12 seconds, and now they take less than one.
* **Trying what happens without a team is quick, however many members the others have.** With optional links, such as `team: Team?`, a tried `commit` and `doomed()` follow the `back` lists only if few rows go. They counted the teams for that and not their members, so taking away one of eight teams went through all players. With a million of them it took 0.6 ms, and now it takes 0.00005 ms. `doomed()` also finds a row at the end of a large table at once.
* **Fewer correct programs are refused.** After a `commit`, you no longer have to check a row whose table never loses any. `print(shop.name)` just works if nothing in the program can delete a shop, not even along with something else. And a function can change two different fields of one struct, as in `settle(mut s.debit, mut s.credit)`.
* **A wrong answer is gone.** `f(mut q, q.b)` could lose the row in `q.b`, and even crash as a native program, if `f` runs a `commit`. This was so in 0.17 and before.
* **A part of a struct can go to a function that commits.** After `f(mut q.n)`, `q` counted as still there even if the `commit` in `f` had just deleted it, and the program read memory that wasn't its own. Now it is gone, as it should be. An entry of a list, as in `f(mut l[1].n)`, is refused if the commit could take it out of the list. This was so in 0.17 and before.
* **One mistake leads to fewer others.** After a mistake in a line that commits, the lines after it no longer get a false message about `none`.
* **The playground works better with a keyboard and with large text.** Esc in the editor goes on to Run, and Esc closes the debugger. The focus no longer gets lost when you delete something in the drawing or open an example. Long lines in an error wrap, and with large text on a phone nothing is cut off any more.
* **An error in a very long line shows only what is around it.** With a list of a thousand numbers, the message used to print them all.

## 0.17

* **The playground can put your program into a link.** **Copy link** copies it, and whoever opens it sees the same program. There is no account, and nothing is uploaded: the program is packed into the link itself. A shared program has a place of its own, so it never replaces what you have written, and it only runs when you press Run. If you change it, your changes are still there after a reload. A link has room for about 400 lines.
* **Two tabs with the playground keep the work of both.** The one where you typed last used to write over what you had changed in the other.
* **JavaScript can add and delete rows for as long as it likes.** After a commit, the next row that a call returned went through every row that JavaScript had ever held, until the garbage was collected. With 30,000 rows that had come and gone, adding and deleting one took about a millisecond. Now it stays at one or two microseconds. Rows that JavaScript still holds cost what they did, about a tenth of a microsecond each.
* **A world that has stopped says so first,** also if the next call gets a wrong value.
* **The guide says more about the borders to JavaScript and C:** when a number is too large to be returned, what the function changed stays changed. In C, a deleted row counts as `none` where a function takes a `Player?`, and nobody checks that a text is UTF-8.
* **Hints that sent people the wrong way.** An outside tester brought twenty programs from Python, JavaScript, Rust, Go and C, and noted every hint that didn't help. `is not None` led to `== not None`, `printf("%d items", n)` to a `print` that shows `%d`, and `int score;` in a struct to a field called `int`. These and about twenty others, such as `Some(x)`, `vec![1, 2]`, `.unwrap()`, `{1, 2}` for a list and `Math.floor(x)`, now say what to write. Two errors that only followed from an earlier one are gone. Before these changes, the ten programs that had taken 11.2 tries on average until they worked in 0.14 took 6.3 in 0.16, and ten new ones took 6.1. The tester was an AI, so these numbers compare versions and say little about people.

## 0.16

* **You see several mistakes at once, also in a program that can't be read.** A missing bracket or a `&&` used to end everything, so you had to mend one mistake to see the next. Ten small programs in the style of Python, JavaScript, Rust, Go and C showed 10 errors on the first try, one each. Now they show 156, in 145 lines, and every one of these lines had to change. The first error is the same as before. An error that may only follow from another one isn't shown: with two or three mistakes in a program, fewer than 1 in 1,000 errors is about a line that is right. `relva check` stops after 20 and says how many more there are, the playground after 5 and marks the lines of the others, and an editor shows 100. If every mistake is a sign from another language, such as `&&` or `#`, the types are checked too.
* **Better answers for people who come from Python, JavaScript, Rust, Go or C.** Ten small programs in the style of those languages were turned into Relva with nothing but the errors to go by, and some of the errors led the wrong way. Now a text between backticks gets the hint that a value needs no `$`, `int f(int a)` and `Student s;` are told how a function and a variable begin, a function inside of a `struct` is told to stand outside, and `package main` and `#include` are told that they can go.
* **A variable that ends with its block is reported as such.** If you make `x` inside of an `if` and use it behind that, the error says where it was made, and to make it in front of the block.
* **After a line that stops too early, the hint isn't about the next line.** `let b = a +` with a function below it was told that a function needs a name. And an `elif` without an `if` in front of it was told to put brackets around its condition.
* **Two more texts don't break the compiler:** `pub pure` without a function behind it, and a `struct` where the file ends after `fn`.
* **With very large text on a narrow phone,** nothing sticks out of the playground or the bakery any more.

## 0.15

* **Taking the first row out of a `back` list is faster inside an `attempt`.** The whole list was copied for it, if it was a short one. Now it begins one place later. That helps questions that empty a list from its start, such as "what if this flight is cancelled?". Rows from the middle take about as long as before, and so do lists with room for 64 rows or more.
* **Whatever you type, you get a clear error, or a program that runs.** A new test changes one to three words in programs that work, and runs what comes out. These broke the compiler before, or kept it busy for ever: a key that contains itself, a key with nothing in it, tables that need each other and never get a row, more than about 500 blocks inside each other, a function that calls itself with ever new types, and a type called `toString`.
* **An error is in the line where the mistake is, more often than before.** A bracket that is never closed is shown itself, and not the place where that got noticed. A line that stops too early says so at its end. And if the mistake may be somewhere else, the error says where: "see: `total` is in line 3". That shows in the terminal, in the playground and in your editor. In a test that changes one word of a program for another of its kind, 90% of the errors were in the line of the change. Now 97% are in it or name it. If a word is left out, doubled or changed for anything, 97% are in the right line, and not 93%.
* **Words from other languages get an answer in Relva.** `function`, `null`, `xs.length`, `x++`, `f"{x}"`, `cond ? a : b`, `for (i = 0; ...)`, `switch` and about a hundred more: the error says how it is done here, and a test makes sure that this works.
* **The guide says how it is, where other languages differ:** [rounding, the order of an assignment, the length of a text, and how a `float` is printed](docs/guide.md#the-exact-rules).
* **Suggestions fit better.** Two letters that have changed places count as one slip, and a short word isn't taken for another short one. If a name is missing and there is exactly one that nothing uses, you have probably renamed it, and the error asks for that.
* **A few things that made no sense are refused now:** `1e+` and `1e400`, hexadecimal numbers with more than 64 bits, `12abc`, half a character as `\u{D800}`, and a name that is given twice to parameters, in a pattern or in a loop, such as `fn f(a: int, a: int)`. The first of the two could never be reached.
* **A `par for` that adds up a `byte` can't leave its type any more.** In a native program, `255 + 1` could come out of the loop as 256, and on more than one processor it depended on the number of them. It is 0, as everywhere else. WebAssembly had it right.
* **`--checked` is exact in a `par for` with an `attempt` as well.** If such a loop added to the same total twice, each row was added up by itself first. So the program could stop although the total was fine, or miss that it got too large. Whole numbers go to the total one after the other now, on one processor. Without `--checked`, nothing changes.
* **The playground and the bakery follow the text size that is set in the browser.** They ignored it. The links under the pond wrap on a small screen, and none is out of sight. The list of steps in the debugger can be read in Safari's light mode, where it was white on white. And the debugger says so when it stops recording and the program goes on.

## 0.14

* **`relva layout file.rv` shows how the tables lie in memory, and why:** which fields are side by side, which are by themselves, how many bytes a row takes, and which line of the program was the reason. [An example](docs/guide.md#where-the-fields-lie).
* **`relva steps file.rv` prints the simple steps that a program is made of,** with the line of the program above them and the names of its variables. `relva steps file.rv relva_commit` shows one function, also one that the compiler wrote. [An example](docs/compiler.md#one-line-all-the-way).
* **`relva profile file.rv` runs a program and shows which lines take the time,** and how much of it went to a `commit`, to lists or to the undo of an `attempt`. It watches the usual fast program, on Linux so far. [More in the guide](docs/guide.md#where-the-time-goes).
* **`"{minutes:02}"` fills a number up with zeros,** as in many other languages. Before, it filled up with spaces and said nothing. With text, or together with `<`, it is refused.
* **`relva --help` and `relva --version` work.** And `relva build --js` says so when Node wouldn't load the file, because `package.json` calls it `commonjs`.
* **A fairer comparison with Bevy and Flecs, and Relva loses more of it.** [`bench/peers`](bench/peers/README.md) has tuned versions of both for the what-if questions now. With undo written by hand, they are 2.5 to 6 times as fast as `attempt`. The README used to say that only Odin was ahead.
* **A question over a table follows links if it can.** `any(m.user == u and m.of == g for m in Member)` asked every row of `Member`. With a field `members: back Member.user` in `User`, it now asks only the rows that link to `u`, with the same answer. That goes for `count`, `sum`, lists and `for` loops too. In a test with 17,748 rows, four such fields made the question who may read a file 120 times faster. [When it does that, and when not](docs/guide.md#what-it-costs).
* **`relva effects` and the editor say where such a field would help.** It is only a hint: the program is right without it.
* **`relva run` starts a program it knows at once.** Before, gcc made every native program anew each time, which took 1 to 3 seconds. Now the last 50 programs are kept, and one that hasn't changed starts in about a tenth of a second. A change of the program, of a file it uses, of Relva, of gcc or of the processor makes it anew. [Where they are kept](docs/guide.md#programs-that-are-kept).
* **A `commit` that is only tried costs what it changes, however large the tables are.** It looked through each table from the start to find the few rows that go. Now the undo log of the `attempt` says where they are. With a million rows and a `back` list for every link, trying to delete one took 0.09 to 0.18 ms, and now takes about 0.006 ms. Small tables take as long as before.
* **`--checked` misses no whole number that gets too large.** Two cases slipped through, both without an error. In a native program, a `par for` that added up whole numbers could print a wrong sum, or stop although the sum was fine, depending on the number of processors. One processor adds them up now, from the first row to the last. And the smallest number divided by -1 stayed as it was. Without `--checked`, nothing changes: numbers still wrap around.
* **A `par for` can't read the clock.** `clock()` in it gave an answer that depended on the timing, which such a loop promises not to do. Call it before the loop. If a program of yours did that, the compiler says so now.
* **In a trial, a row shows the number that it will have.** After a `commit` that was only tried, `"{lease}"` gave `Lease#10` where the real change gives `Lease#9`. So code that looked at that text could answer differently in a trial.
* **The bakery's rota shows every shift, also on the day that is asked about.** A price used to cover the shift that somebody already had, so "has 2 shifts on Friday" looked wrong. Two shifts on one day now lie on top of each other and stay readable. While you drag a card to the edge of the window, the page moves along, and Undo brings the question back.
* **The playground shows all its examples at once,** and on a phone you can see that there are more. It says which keys run a program and leave the editor. After eight seconds it points out that a program is still running.
* **The documents promise only what holds.** An outside check went through 741 statements in the README, the guide and the benchmarks. Several said too much, such as that every code block is run, or that an `attempt` always costs only what it changes.

## 0.13

* **Fast native programs on a Mac,** with processors from Apple and from Intel, and libraries for C and C++ too. Before, `relva run` and `relva build` stopped there with `unsupported option '-fopenmp'`, because `gcc` on a Mac is Apple's clang. If Apple's tools are missing, `relva run` uses WebAssembly and says how to get them.
* **A `par for` that tries things in an `attempt` uses all cores of a Mac.** The rows of any other `par for` take turns there, because Apple's compiler has no OpenMP. The answers are the same.
* **The compiler's source is laid out for reading:** one statement per line instead of several, about 14,600 lines in place of 4,600. Only the layout is new. Every program compiles to the same bytes as before, and just as fast.
* **[Inside the compiler](docs/compiler.md)** follows one line of a program through all steps, and shows where in the code each promise is kept. The tests check its examples and the names in it.

## 0.12

* **What you try is what you get.** A `commit` can run inside an `attempt` now, if the block always ends in `reject`. So a question can call the same function that does it for real: `attempt { sell(p); reject income() }`. Everything in the block is as after a real `commit`: the rows are gone, links to them are empty, and their keys are free again. `reject` brings all of it back. Before, only `cascade()` worked there, and it leaves the rows in every loop, sum, list and link. [How it works](https://github.com/ReverbDesigns/Relva/blob/main/docs/guide.md#a-commit-that-is-only-tried).
* **Such a trial runs in a loop over a table too,** because no row moves. An `attempt` that may succeed can't commit yet, and neither can a trial in a `par for`. Both get a message that says what to write.

## 0.11

* **Asking what a deletion would take along no longer depends on the size of the tables.** `cascade()` and `doomed()` follow `back` lists where there are some. With a million rows, `attempt { delete a; cascade(); reject }` took 2.8 ms, and takes 0.03 ms now. Without `back` lists nothing changes.
* **A `commit` of few rows is faster in large tables with a key.** The index is corrected and not built anew. With a million rows, taking one out of a table that nothing links to took 16 ms, and takes 2 ms now. In a browser the gain is smaller.
* **Watch an `attempt` in the playground.** Press **Debug** to record a program, then step through it in both directions. New rows are green, changed fields amber and deleted rows red, and a row that goes along says why. At `reject` you see everything come back. [How it works](https://github.com/ReverbDesigns/Relva/blob/main/docs/debugger.md).
* **Asking "what if?" on several cores works everywhere now.** A `par for` that tries things in an `attempt` used more than one core only in native programs on Linux. Now it does on Windows as well, in JavaScript with `start({ workers: 4 })`, in a C library after `game_world_threads(w, 4)`, and with `relva run --wasm`. With four threads, 240,000 questions take 62 ms and not 221 when a C program asks them, and 93 ms and not 323 from JavaScript. The answers are the same on any number of threads. A browser needs a page that is cross-origin isolated for it. [The guide](docs/guide.md#what-if) has the details.
* **Native programs no longer copy themselves for that.** The workers are threads now, and copy only the columns that a trial can change. In very large worlds this takes more memory than before: with 2 million rows and four workers, 520 MB and not 132.
* **Moving a row between many `back` lists is fast again.** 0.10 went through all lists each time it ran out of room. With a million places on a map and 200 units, 100,000 moves took 560 ms, and take 9 ms now, as in 0.09.
* **One long `attempt` no longer piles up memory.** 16 million rows that moved from one `back` list to another inside a single `attempt` took 124 MB, and take 13 MB now.
* **An empty list in one half of an `if` learns its type from the other half.** `let tags = if let p = to { [t for t in p.tags] } else { [] }` needed a variable with a type before. It works for `else if` and the arms of a `match` too.
* **Choosing between two `back` lists no longer crashes the compiler.** `len(if c { a.jobs } else { b.jobs })` stopped it with an exception, and so did a loop, `sum` or `first` over such a choice, a `match`, and a function that returns a `back` list. Now each of them gets a message with its line, and the message says what to write: `(if c { a } else { b }).jobs`.
* **A mistake inside a block that is a default value,** as in `id: int = attempt { ... }`, gets its message now. It made the compiler itself break down.
* **Two files that use each other** show no false mistakes in an editor any more. `relva lsp` now knows which of the two is the program.

## 0.10

* **`where let`.** `for u in Unit where let t = u.target { ... }` takes only the units that have a target, and names it. It works in lists, sums and `delete ... for` as well, together with other conditions, as in `where let t = u.target and t.hp > 0`.
* **Counting down is as fast as counting up.** `for i in 0..n order by i desc` collected and sorted all the numbers first. Now it just counts, unless its `where` reads something that the loop could change.
* **`for i in 5..1` is refused.** It used to do nothing, without a word. The message shows how to count down. A range that is empty only because of a variable, such as `1..n`, still does nothing.
* **A key can't lose its link any more.** With `k: Other? key`, deleting two rows of `Other` left two rows with the key `none`, and lookups found only one of them. Such a key is refused now if the program ever deletes rows of that table for good. Trying it in an `attempt` that takes it back is fine. `Other key`, without the `?`, is fine: there the row goes along.
* **A function can end with an `attempt`** whose block always rejects and whose `else` always returns. The compiler used to say that the function can reach its end.
* **A loop over a very wide range is as fast as any other** in a browser. From `-5e18` to `5e18` are more numbers than an `int` can count, and such a loop in the main program never got its fast code.
* **`for _ in 0..3 order by ...`** works. It was refused by mistake.
* **Mistakes show while you type.** `relva lsp` is a language server for any editor that can talk to one, such as Neovim, Helix or Zed. It shows every mistake with its hint, also in the other files a program uses, and counts what is not saved yet.
* **An extension for VS Code** in `editors/vscode` colours `.rv` files and has that server inside, so there is nothing else to install.
* **`back` lists are much faster to read.** The rows of a list, such as `t.jobs`, lie side by side now, and no longer in a chain. On an Intel Xeon, 240,000 questions about 4,000 teams take 251 ms on one core and not 1,115, and a question about a cancelled flight about a third less. Changing the lists costs more than before: giving a row to another list takes about 130 ns and not 22 if the lists have 50 rows, and a new row in a list 41 ns and not 18. Reading such a list once makes up for several changes. [Field note 50](FIELD-NOTES.md) has all the numbers.
* **Compared with Bevy, Flecs and Odin.** [`bench/peers`](bench/peers/README.md) has the results on three processors, also where Relva loses, and everything to repeat them.

## 0.09

* **See what a deletion would take along, before it happens.** `attempt { delete c; cascade(); reject doomed() }` is a complete preview, and nothing is deleted. `cascade()` marks every row that the next `commit` would remove, and `doomed()` lists how many rows of each table are marked, and which fields would lose links to them. A program with a function of its own called `cascade` has to rename it. One with a type called `Doomed` keeps it.
* **Relva is on npm:** `npm install --save-dev relva`. From now on a new version on `main` goes there by itself, once all tests pass.
* **New addresses.** The code is at [github.com/ReverbDesigns/Relva](https://github.com/ReverbDesigns/Relva) and the playground at [reverbdesigns.github.io/Relva](https://reverbdesigns.github.io/Relva/). The playground's old address no longer works.

## 0.08

* **The language is called Relva now.** Up to 0.07 it was called Verdigris. The command `vg` is now `relva`, and files ended in `.vg` where they end in `.rv` now. Nothing else about the language is different.
* **One C library can hold many worlds.** Every call from C names its world now, as in `game_join(world, "Ada")`, so programs that call a library have to be changed. Rows know their world. Each world has its own data, errors, texts and random numbers, and if one stops, the others go on. There can be up to 4,095 at a time. [The guide](docs/guide.md#from-c-and-c) shows the new calls.
* **Windows.** Native programs and C libraries work there with `gcc` from MinGW-w64, and the tests run on Windows too. `-o game.dll` makes a library that programs made with Visual C++ can use as well. The rows of a `par for` that tries things take turns there.
* **Much faster on processors from AMD.** All columns began at the same place in their ranges of memory, and those processors are slow with that. On an AMD EPYC 7763, `bench/particles.rv` takes 72 ms and not 826, and `bench/nbody.rv` 363 ms and not 588. On an Intel Xeon, `bench/graph.rv` became a fifth faster as well.
* **Making a program can't destroy its source.** `relva build game.txt` wrote the finished program over `game.txt`, because it only knew to take away its own ending. It refuses such a name now.

## 0.07

* **A `par for` can ask what if.** `par for t in Team { t.bid = quote(t, 8) }` was refused, because `quote` changes the data and takes it back. Now every worker of a native program has a world of its own for that. On four cores, 240,000 questions about 4,000 teams took a third of the time, with the same answer. The loop may also build text and lists now.
* **What if comes first.** The README and the playground now open with it, and there is a new example, [`examples/whatif.rv`](examples/whatif.rv).
* **The compiler knows what a function only tries.** A question such as `quote`, which really books a job and takes it back, can be a `pure fn` now. `relva effects` lists what it tries on a line of its own. Before, both spoke as if the job stayed.

## 0.06

* **C and C++ can call a program.** `relva build game.rv --lib` writes a library and a header for everything marked `pub`. A row in C is a pointer that is never followed: every `commit` keeps it right, or it says that the row is gone, however old it is. A mistake or a stop comes back as a message and never ends the program around it, unless you leave it unheard. [The guide](docs/guide.md#from-c-and-c) shows how. Linux only so far, and the calls may still change.
* **A loop up to the largest number runs.** `for i in top - 2..=top`, where `top` is the largest `int`, ran no round at all and said nothing. The end plus one had wrapped around to the smallest number.
* **One early deletion no longer makes `T[5]` slower.** Every row behind the gap moves by one, and 0.05 then looked in the wrong place first, each time. Finding rows took about 10% longer than in 0.04. Now it takes about a third of that. With many scattered gaps, the index is asked straight away.
* **An `attempt` in a `par for` is refused with the true reason.** It said that the loop builds text or lists.
* **A constant in capitals gets better advice.** For `MAX_SPEED`, the compiler suggested `mAX_SPEED`. Now it suggests `max_speed`.
* **A new example, [`examples/rota`](examples/rota):** the weekly rota of an invented bakery, as a web page. It shows what a change would cost, and which rule it would break, before anything changes.

## 0.05

**Please update.** Two bugs in earlier versions broke the promise that a `reject` takes everything back, without any error:

* **A list could stay changed** (0.03 and 0.04). If a block added to a list and also emptied it inside the value of `[value; n]`, the list stayed empty afterwards.
* **A file could be written inside an `attempt`** (0.02 to 0.04), if that happened inside a text, as in `print("{...}")`. The compiler didn't look there. It refuses that now.

What is new:

* **An `attempt` can answer a question.** `let lost = attempt { delay(f, 80); reject minutes_lost(f) }` changes the real data, works the answer out, and takes everything back. Only the answer comes out: a number, a text, a list, or anything else you can keep in a variable. Before, not even a yes or no came out without two blocks inside each other. [The guide](docs/guide.md#what-if) has the rules.
* **An `attempt` can stand in an arm of a `match`** without braces around it.
* **Calls from JavaScript with plain values cost much less.** An empty call took about 90 ns and takes about 15 now, and a short question is answered about three times as fast. Build your module again to get this.
* **`T[5]` no longer needs the index when the numbers go up by one** from row to row. With a million rows, that takes about 20 ns in a native program. Before, it took 50 to 180.
* **An `attempt` costs less.** Taking back a step of a whole table costs about half as much extra in WebAssembly, and a small change about a tenth less.
* **Install it with one line:** `npm install --save-dev github:ReverbDesigns/verdigris-lang`. It brings 0.6 MB, no longer 5.2.
* **A benchmark that anyone can repeat:** [`bench/whatif`](bench/whatif) asks 50,000 times what would happen if, in Relva and in three kinds of JavaScript.

One correction: the README and the page said that no other language repairs every link, makes you look again afterwards, or undoes a whole block. Loglan '82 and NetLogo, Lyric, and Verse do. The closest relative is Lyric, not Rune.

## 0.04

**Please update if you have an older version and use `par for`.** The compiler accepted three kinds of parallel loops that it should have refused, in 0.01, 0.02 and 0.03. As native programs they gave wrong answers without any error:

* **A loop that hands a shared variable to a function**, as in `par for p in P { add(mut total, p.x) }`. What the function added was lost.
* **A loop whose `where` reads the sum it is adding to**, as in `par for p in P where total < 1000 { total += p.x }`. The answer depended on the number of processors.
* **A loop that deletes rows and also asks whether other rows are `doomed`.** That was a matter of luck.

They are refused now, with a message that says why.

What is new:

* **JavaScript can call a program.** `relva build game.rv --js` makes a module for web pages and Node, with a description for TypeScript. A row that JavaScript holds stays right after every `commit`, or says that it is gone. [The guide](docs/guide.md#from-javascript) shows how, and `examples/drones` is a page to start from.
* **An `attempt` takes back what it printed.** The text now waits until the block has succeeded. Before, it stayed on the screen even after a `reject`, although the documents promised all or nothing. If your program prints inside an `attempt` to say why it was rejected, move that to the `else` block.
* **An `attempt` can't read the input, and draws only when it looks ahead.** `input()` can't be taken back, so it is refused, as writing files already was. Drawing is refused too, except in a block that always ends in `reject`.
* **The same digits everywhere.** A program prints the same numbers as a native program, in a browser and in Node, on any number of processors. `sin`, `cos`, `tan`, `exp`, `ln`, `pow` and `atan2` are our own now, and `a * b + c` is rounded twice on every computer. Some results differ from 0.03 in the last digit. It has a price: programs that calculate a lot with floats can be up to a sixth slower, and a good C library is a little more precise in the last digit.
* **`seed()` without a number** gives the place where the random numbers are, and `seed(here)` goes back to it.
* **Your own functions may be called `join`, `find`, `swap`, `clear`** or like any other built-in function that is written after a dot. `join("Ada")` is yours, and `names.join(", ")` is still the built-in one.
* **Smaller additions:** `first` works on tables and back links, `doomed` takes a link that may be empty, a `match` can stand on one line, `sin` and its relatives take an `f32`, and a loop inside a `par for` may use `break`.

What is better:

* **All mistakes in a function are shown**, not only the first. Many messages say more clearly what to write instead, also for words from other languages.
* **Busy loops outside functions are two to four times faster as WebAssembly**, so in the playground too.
* **`relva run --wasm` has room for hundreds of thousands of calls inside each other**, as native programs do.
* **More tests:** random parallel loops on 1 to 4 threads, random programs called from JavaScript, random code whose loops the compiler moves, and hundreds of thousands of values of `sin` and the others, compared bit for bit.

One correction: earlier versions of the README said that Relva was faster than ordinary safe Rust in four of the seven speed tests. Measured again with more runs, it is three, with two level and two slower.

Most of this comes from [field notes](FIELD-NOTES.md): what went wrong while real programs were written with 0.03.

## 0.03

**Please update if you have 0.01 or 0.02.** Their compiler had three bugs that break the promises this language makes. None of them shows an error. The rules were right, but the compiler didn't always follow them.

* **Values could change in rows you kept.** When a table had exactly two one-byte fields that the compiler stored side by side, a `commit` could mix up their values between rows. One-byte fields are `bool`, `byte` and enums without values. A bill marked "late" could turn into one marked "paid".
* **A program could read memory that was already freed**, and print whatever was in it. It happened when one statement read a list, a text or a struct and also changed the same one, as in `f(a.xs, mut a.xs)`, `a.o![g(a)]` where `g` empties `a.o`, or `for x in o! { o = none }`.
* **A loop could read past the end of a list** when the expression it loops over made that list shorter, as in `for i in 0..cut(mut xs) { print(xs[i]) }`. It should have stopped with an error.

What is better:

* **Deleting a long chain of rows that need each other is fast in any order.** It used to take one pass over the tables per link of the chain. Deleting 40,000 rows in the worst order took about two seconds, and now takes a few milliseconds.
* **An `attempt` costs what it changes.** It used to copy every column it might change, and a `reject` rebuilt the whole key index of a table that had gained rows. 10,000 payments between a million accounts took 13 seconds, and now take about five milliseconds. The price is that an `attempt` that changes a whole table takes up to half as long again.
* **`relva effects` shows what a deletion takes along**: tables that lose rows too under `with it`, and links that become empty under `empties`.
* **A function that returns nothing can call itself.** That used to be refused.
* **Corrections to the documents:** what a `commit` and an `attempt` cost, how many rows fit in a table (two billion, not four), and the number of lines the random programs printed, which counted lines of source.
* **More tests.** There are now four kinds of random programs instead of one: links, `attempt`, values that are read and changed in the same statement, and loops over list positions. They catch the bugs above in version 0.02. Each program also runs on a second version of the runtime that overwrites freed memory and never uses it again, so that reading something too late shows. A new test puts limits on what things may cost.

## 0.02

Programs in several files with `use` and `pub`, and `read_file`, `write_file`, `append_file` and `args`.

## 0.01

The first version.
