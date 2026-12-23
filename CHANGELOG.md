# What changed

## 0.4 (not finished)

* **An `attempt` takes back what it printed.** The text now waits until the block has succeeded. Before, it stayed on the screen even after a `reject`, although the documents promised all or nothing. If your program prints inside an `attempt` to say why it was rejected, move that to the `else` block.
* **Drawing and `input()` are refused inside an `attempt`**, as writing files already was, because they can't be taken back either.
* **Your own functions may be called `join`, `find`, `swap`, `clear`** or like any other built-in function that is written after a dot. `join("Ada")` is yours, and `names.join(", ")` is still the built-in one.

## 0.3

**Please update if you have 0.1 or 0.2.** Their compiler had three bugs that break the promises this language makes. None of them shows an error. The rules were right, but the compiler didn't always follow them.

* **Values could change in rows you kept.** When a table had exactly two one-byte fields that the compiler stored side by side, a `commit` could mix up their values between rows. One-byte fields are `bool`, `byte` and enums without values. A bill marked "late" could turn into one marked "paid".
* **A program could read memory that was already freed**, and print whatever was in it. It happened when one statement read a list, a text or a struct and also changed the same one, as in `f(a.xs, mut a.xs)`, `a.o![g(a)]` where `g` empties `a.o`, or `for x in o! { o = none }`.
* **A loop could read past the end of a list** when the expression it loops over made that list shorter, as in `for i in 0..cut(mut xs) { print(xs[i]) }`. It should have stopped with an error.

What is better:

* **Deleting a long chain of rows that need each other is fast in any order.** It used to take one pass over the tables per link of the chain. Deleting 40,000 rows in the worst order took about two seconds, and now takes a few milliseconds.
* **An `attempt` costs what it changes.** It used to copy every column it might change, and a `reject` rebuilt the whole key index of a table that had gained rows. 10,000 payments between a million accounts took 13 seconds, and now take about five milliseconds. The price is that an `attempt` that changes a whole table takes up to half as long again.
* **`vg effects` shows what a deletion takes along**: tables that lose rows too under `with it`, and links that become empty under `empties`.
* **A function that returns nothing can call itself.** That used to be refused.
* **Corrections to the documents:** what a `commit` and an `attempt` cost, how many rows fit in a table (two billion, not four), and the number of lines the random programs printed, which counted lines of source.
* **More tests.** There are now four kinds of random programs instead of one: links, `attempt`, values that are read and changed in the same statement, and loops over list positions. They catch the bugs above in version 0.2. Each program also runs on a second version of the runtime that overwrites freed memory and never uses it again, so that reading something too late shows. A new test puts limits on what things may cost.

## 0.2

Programs in several files with `use` and `pub`, and `read_file`, `write_file`, `append_file` and `args`.

## 0.1

The first version.
