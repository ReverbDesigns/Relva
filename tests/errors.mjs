// How good are the errors? What people write who know another language gets an error that says how it is done here, and what
// it says has to work. After a change of one word, the first error has to be in the line of the change, or name it. After
// several changes, as many as possible show up at once, and nothing is said about lines that nobody has changed.
// node tests/errors.mjs [first seed] [how many changes] [show the worst n]
import fs from 'node:fs';
import { check, compile, few, formatError, lineCol } from '../src/relva.js';
import { parse } from '../src/syntax.js';
import { instantiate, Stop } from '../src/host.js';
import { change } from './random/changes.mjs';
import { dice } from './random/common.mjs';
import { originals } from './broken.mjs';

const LIST = 'let xs = [3, 1, 2]\n',
  DOG = 'table Dog { name: text, age: int = 0 }\nlet d = new Dog("Rex")\n',
  POINT = 'struct Point { x: int, y: int }\n';
// what somebody writes, words from the error or its hint, and how it is done
const HABITS = [
  // and in 0.19: `?.` reads, it can't store
  ['table A { n: int }\nlet m = first(A)\nm.n = 1', '`?.` only reads', 'table A { n: int }\nlet m = first(A)\nif let a = m { a.n = 1 }'],
  ['table A { n: int }\nlet m = first(A)\nm?.n += 1', 'nothing can be stored there', 'table A { n: int }\nnew A(1)\nlet m = first(A)\nm!.n += 1'],
  ['struct V { n: int }\nvar v: V? = V(1)\nv.n = 2', 'change a copy, and store that', 'struct V { n: int }\nvar v: V? = V(1)\nif let a = v { var b = a; b.n = 2; v = b }'],
  // hints that sent an outside tester the wrong way in 0.16
  ['let a: int? = 3\nif a is not None { print(a!) }', '`!=` in place of `is not`', 'let a: int? = 3\nif a != none { print(a!) }'],
  ['struct S { int score; }', '`score: int`', 'struct S { score: int }'],
  ['struct S { double mean; }', '`mean: float`', 'struct S { mean: float }'],
  ['struct S { const char* name; }', '`name: text`', 'struct S { name: text }'],
  ['let xs = {20.0, 21.5}', 'square brackets', 'let xs = [20.0, 21.5]'],
  ['let xs = {"a", "b"}', 'square brackets', 'let xs = ["a", "b"]'],
  ['let xs = {"a": 1}', '`Word["a"]`', 'table Word { spelling: text key, count: int }\nnew Word("a", 1)\nprint(Word["a"])'],
  ['let p = {x: 1, y: 2}', '`Point(x: 1, y: 2)`', POINT + 'let p = Point(x: 1, y: 2)'],
  ['let q = vec![1, 2]', 'square brackets', 'let q = [1, 2]'],
  ['let q = vec![]', 'needs its type', 'var q: [int] = []'],
  ['let n = 2\nprintf("%d items\\n", n)', 'inside the text', 'let n = 2\nprint("{n} items")'],
  ['match 1 { 1 => println!("a"), _ => print("b") }', 'use `print(...)`', 'match 1 {\n  1 => print("a"),\n  _ => print("b"),\n}'],
  ['let a: int? = 3\nmatch a { Some(x) => print(x), None => print("no") }', '`none => ...`', 'let a: int? = 3\nmatch a { none => print("no"), x => print(x) }'],
  ['fn f() -> int? { return Some(3) }', 'leave it out', 'fn f() -> int? { return 3 }'],
  ['let a: int? = 3\nprint(a.unwrap())', '`x ?? 0`', 'let a: int? = 3\nprint(a ?? 0, a!)'],
  ['struct A { n: int }\nvar a: A? = A(1)\na!.n = 2', 'change a copy', 'struct A { n: int }\nvar a: A? = A(1)\nvar b = a!\nb.n = 1\na = b'],
  ['const row = [1]\nfn add(mut xs: [int]) { xs.push(1) }\nadd(mut row)', 'make it a `var`', 'fn add(mut xs: [int]) { xs.push(1) }\nvar row = [1]\nadd(mut row)'],
  ['fn n() -> int = xs.len\nconst xs = []', 'A list that grows is a `var`', 'fn n(xs: [int]) -> int = xs.len\nvar xs: [int] = []\nprint(n(xs))'],
  ['for i, _ in [1, 2] { print(i) }', '`for i in 0..xs.len { ... }`', LIST + 'for i in 0..xs.len { print(i) }'],
  ['const char* grade(int s) { return "A" }', '`fn grade(a: int) -> text { ... }`', 'fn grade(a: int) -> text { return "A" }'],
  ['const name: text = "x"', '`const name = ...`', 'const name = "x"'],
  [LIST + 'print([x for x in xs if x > 1])', 'says `where`', LIST + 'print([x for x in xs where x > 1])'],
  ['print(Math.floor(2.5))', '`floor(...)`', 'print(floor(2.5))'],
  ['struct B { n: int }\nfn take(b *B) { b.n = 1 }', '`mut b: B`', 'struct B { n: int }\nfn take(mut b: B) { b.n = 1 }'],
  ['struct B { n: int }\nfn take(b: *B) { b.n = 1 }', 'there are no pointers', 'struct B { n: int }\nfn take(mut b: B) { b.n = 1 }'],
  ['def go(self):', 'stands outside', 'struct T { a: int }\nfn go(t: T) -> int { return 1 }'],
  ['import "fmt"', 'needs no such line', 'print(1)'],
  ['if 3 > 2 { status = "big" }', 'in front of the block', 'var status = "small"\nif 3 > 2 { status = "big" }\nprint(status)'],
  // functions
  ['function add(a: int) -> int { return a }', 'begins with `fn`', 'fn add(a: int) -> int { return a }'],
  ['def add(a): return a', 'begins with `fn`', 'fn add(a) { return a }'],
  ['func add(a: int) -> int { return a }', 'begins with `fn`', 'fn add(a: int, b: int) -> int { return a + b }'],
  ['fn f(a: int): int { return a }', '`-> int`', 'fn f(a: int) -> int { return a }'],
  ['fn f(a: int) int { return a }', '`-> int`', 'fn f(a: int) -> int { return a }'],
  ['fn f(int a) { }', '`a: int`', 'fn f(a: int) { }'],
  ['fn f(a: int = 5) { }', 'say it in every call', 'fn f(a: int) { }\nf(5)'],
  ['fn main { print(1) }', '`fn main()`', 'fn main() { print(1) }'],
  ['fn f(a: int) -> int { if a > 1 { a }; return 1 }', '`return` in front', 'fn f(a: int) -> int { if a > 1 { return a }; return 1 }'],
  ['fn f() { }\nlet x = f()', '`fn f(...) -> int`', 'fn f() -> int { return 1 }\nlet x = f()'],
  ['int add(int a, int b) { return a + b }', '`fn add(a: int) -> int { ... }`', 'fn add(a: int) -> int { return a }'],
  ['int main(void) {', '`fn main() { ... }`', 'fn main() { print(1) }'],
  ['fn add(a):', 'between `{` and `}`', 'fn add(a) { return a }'],
  ['package main', 'leave this line out', 'print(1)'],
  ['#include <stdio.h>', 'Leave this line out', 'print(1)'],
  ['#define SIZE 10', '`const size = 10`', 'const size = 10\nprint(size)'],
  ['fn f(a: &int) { }', 'leave out the `&`', 'fn f(mut a: int) { a += 1 }\nvar x = 1\nf(mut x)'],
  ['fn f(a: int) { }\nlet x = 1\nf(&x)', 'there are no references', 'fn f(mut a: int) { a += 1 }\nvar x = 1\nf(mut x)'],
  ['fn f(a []int) { }', '`a: [int]`', 'fn f(a: [int]) { }'],
  ['fn f() { return 1, 2 }', 'gives back one value', 'struct P { a: int, b: int }\nfn f() -> P { return P(1, 2) }\nfn g() -> [int] { return [1, 2] }'],
  ['fn f() { const a = 1 }', 'begins with `let`', 'const b = 1\nfn f() { let a = b }'],
  ['let f = lambda x: x + 1', 'functions without a name', 'fn f(x) = x + 1\nprint(f(1))'],
  ['let f = (x) => x + 1', 'functions without a name', 'fn twice(n) = n * 2\nprint(twice(1))'],
  ['let f = fn(x) { x }', 'needs a name', 'fn f(x) = x\nprint(f(1))'],
  [LIST + 'xs.forEach(x => print(x))', '`for x in xs { ... }`', LIST + 'for x in xs { print(x) }'],
  // values with parts, and rows
  ['class Dog { name: text }', 'use `table`', 'table Dog { name: text }'],
  ['impl Dog { fn bark() { } }', '`fn bark(d: Dog)`', DOG + 'fn bark(d: Dog) { print(d.name) }\nd.bark()'],
  ['struct Dog { fn bark(self) { } }', '`fn bark(d: Dog) { ... }`', DOG + 'fn bark(d: Dog) { print(d.name) }\nd.bark()'],
  ['struct Dog { def bark(self): }', '`fn bark(d: Dog) { ... }`'],
  ['struct Dog { bark() { } }', '`fn bark(d: Dog) { ... }`'],
  ['struct Dog { def __init__(self, name): }', '`Dog(...)` makes one', 'struct Dog { name: text }\nlet d = Dog("Rex")'],
  ['table Dog { constructor(name) { } }', '`new Dog(...)` makes one', 'table Dog { name: text }\nlet d = new Dog("Rex")'],
  ['struct P { int x }', 'a name and a type', 'struct P { x: int }'],
  [POINT + 'let p = Point { x: 1, y: 2 }', '`Point(...)`', POINT + 'let p = Point(x: 1, y: 2)'],
  [POINT + 'let ps = [Point { x: 1, y: 2 }]', '`Point(...)`', POINT + 'let ps = [Point(x: 1, y: 2)]'],
  ['enum Shape { Dot, Box(w: int) }\nlet s = Shape::Box(1)', 'leave out what stands in front', 'enum Shape { Dot, Box(w: int) }\nlet s = Box(1)'],
  [POINT + 'let p = Point(x = 1, y = 2)', '`x: ...`', POINT + 'let p = Point(x: 1, y: 2)'],
  [POINT + 'let p = new Point(1, 2)', 'made without `new`', POINT + 'let p = Point(1, 2)'],
  [DOG + 'let e = Dog("Ada")', '`new Dog(...)`', DOG + 'let e = new Dog("Ada")'],
  [DOG + 'let e = Dog.new("Ada")', '`new Dog(...)`', DOG + 'let e = new Dog("Ada")'],
  [DOG + 'let e = new Dog{name: "Ada"}', '`new Dog(...)`', DOG + 'let e = new Dog(name: "Ada")'],
  [DOG + 'Dog.push("Ada")', '`new Dog(...)`', DOG + 'new Dog("Ada")'],
  [DOG + 'Dog.add("Ada")', '`new` for a table', DOG + 'new Dog("Ada")'],
  [DOG + 'remove d', 'use `delete`', DOG + 'delete d'],
  [DOG + 'd.delete()', '`delete d`', DOG + 'delete d'],
  [DOG + 'for x in Dog.all { print(x) }', '`for x in Dog { print(x) }`', DOG + 'for x in Dog { print(x) }'],
  [DOG + 'fn grow(p: Dog) { self.age += 1 }', '`p.grow()`', DOG + 'fn grow(p: Dog) { p.age += 1 }\nd.grow()'],
  ['let m = {"a": 1}', 'a `table` with a `key`', 'table M { k: text key, n: int }\nnew M("a", 1)\nprint(M["a"]?.n ?? 0)'],
  ['let t = (1, 2)', 'a list `[1, 2]`', 'let t = [1, 2]'],
  // variables and types
  ['int x = 5', 'begins with `let`', 'let x = 5'],
  ['int x;', 'begins with `let`', 'let x = 5'],
  [POINT + 'Point ps[2] = { }', '`let ps = ...`', POINT + 'let ps = [Point(1, 2)]'],
  ['x = 5', 'or with `var` if it changes later', 'var x = 5\nx = 6'],
  ['x += 5', '`var x = ...`', 'var x = 5\nx += 6'],
  ['words = "a b"', '`var words = ...`', 'var words = "a b".words()\nwords = []'],
  ['if true { let x = 1 }\nprint(x)', 'in front of the block', 'var x = 0\nif true { x = 1 }\nprint(x)'],
  ['let mut x = 5', 'begins with `var`', 'var x = 5'],
  ['let x int = 5', '`x: int = ...`', 'let x: int = 5'],
  ['let a, b = 1, 2', 'a line of its own', 'let a = 1\nlet b = 2'],
  ['let x := 5', '`let n = 1`', 'let x = 5'],
  ['let x: Int = 5', '`int`', 'let x: int = 5'],
  ['let x: String = "a"', '`text`', 'let x: text = "a"'],
  ['let x: int[] = [1]', '`[int]`', 'let x: [int] = [1]'],
  ['let x: List<int> = [1]', '`[int]`', 'let x: [int] = [1]'],
  ['let x: [int; 2] = [1, 2]', '`[int]`', 'let x: [int] = [1, 2]'],
  ['let xs = vec![0; 10]', '`[0; 10]`', 'let xs = [0; 10]\nprint(xs.len, [1, 2])'],
  [POINT + 'let ps = vec![Point { x: 1, y: 2 }]', 'a list stands alone', POINT + 'let ps = [Point(x: 1, y: 2)]'],
  ['let xs = []int{1, 2}', 'no type in front of it', 'let xs = [1, 2]'],
  ['let xs = Vec::new()', '`var xs: [int] = []`', 'var xs: [int] = []\nxs.push(1)'],
  ['let s = String::from("a")', 'nothing around it', 'let s = "a"'],
  ['let n = 1\nlet x = (float)n / 2.0', '`float(n)`', 'let n = 1\nlet x = float(n) / 2.0\nprint(int(x))'],
  ['let x: int? = null', 'use `none`', 'let x: int? = none'],
  ['let x: int? = None', 'use `none`', 'let x: int? = none'],
  ['let x = True', 'use `true`', 'let x = true'],
  ['print(2.0 * pi)', '`const pi = 3.141592653589793`', 'const pi = 3.141592653589793\nprint(2.0 * pi)'],
  ['import math', '`use name from "file.rv"`'],
  // numbers and signs
  ['let x = .5', '`0.5`', 'let x = 0.5'],
  ['let x = 1.\nprint(x)', '`1.0`', 'let x = 1.0\nprint(x)'],
  ['let x = 1,000', '`1_000`', 'let x = 1_000'],
  ['let 2nd = 1', 'begins with a letter', 'let second = 1'],
  ['print(1 === 1)', '`==`', 'print(1 == 1)'],
  ['print(1 <> 2)', '`!=`', 'print(1 != 2)'],
  ['print(1 !== 2)', '`!=`', 'print(1 != 2)'],
  ['print(2 ** 3)', '`pow(2.0, 3.0)`', 'print(pow(2.0, 3.0))'],
  ['print(1 = 1)', 'compare with `==`', 'print(1 == 1)'],
  ['var n = 1\nn++', '`n += 1`', 'var n = 1\nn += 1'],
  ['var n = 1\nn--', '`n -= 1`', 'var n = 1\nn -= 1'],
  ['print("a" ++ "b")', 'one `+`', 'print("a" + "b", [1] + [2])'],
  // conditions and loops
  ['if 1 = 1 { print(1) }', 'compare with `==`', 'if 1 == 1 { print(1) }'],
  ['if 1 is 1 { print(1) }', 'compare with `==`', 'if 1 == 1 { print(1) }'],
  [LIST + 'if 5 not in xs { print(1) }', '`not (x in xs)`', LIST + 'if not (5 in xs) { print(1) }'],
  ['if true: print(1)', 'between `{` and `}`', 'if true { print(1) }'],
  ['if (true) print(1)', 'between `{` and `}`', 'if (true) { print(1) }'],
  ['let n = 1\nif n { print(1) }', '`!= 0`', 'let n = 1\nif n != 0 { print(1) }'],
  ['let n: int? = 1\nif n { print(1) }', '`!= none`', 'let n: int? = 1\nif n != none { print(1) }'],
  ['let x = true ? 1 : 2', '`if ready { 1 } else { 2 }`', 'let ready = true\nlet x = if ready { 1 } else { 2 }'],
  ['let x = 1 if true else 2', '`if ready { 1 } else { 2 }`', 'let x = if true { 1 } else { 2 }'],
  ['if false { } elif true { }', '`else if`', 'if false { } else if true { }'],
  ['for (var i = 0; i < 10; i++) { }', '`for i in 0..10 { ... }`', 'for i in 0..10 { print(i) }'],
  ['for (var i = 9; i >= 0; i--) { }', '`for i in 0..10 order by i desc { ... }`', 'for i in 0..10 order by i desc { print(i) }'],
  ['for i = 0 to 10 { }', '`for i in 0..10 { ... }`', 'for i in 0..10 { }'],
  ['for _, x := range xs { }', '`for i, x in xs { ... }`', LIST + 'for i, x in xs { print(i, x) }'],
  [LIST + 'for i, x in enumerate(xs) { }', '`for i, x in xs { ... }`', LIST + 'for i, x in xs { print(i, x) }'],
  ['for i in range(10) { }', '`0..n`', 'let n = 10\nfor i in 0..n { }'],
  ['for i in 10 { }', '`0..n`', 'for i in 0..10 { }'],
  [LIST + 'for x of xs { }', '`for x in xs { ... }`', LIST + 'for x in xs { }'],
  [LIST + 'foreach x in xs { }', '`for x in xs { ... }`', LIST + 'for x in xs { }'],
  ['do { print(1) } while true', '`while true { ... }`', 'while true { print(1); break }'],
  ['switch 1 { case 1: print(1) }', 'use `match`', 'let n = 1\nmatch n { 1 => print("one"), _ => print("more") }'],
  ['match 1 { case 1 => print(1), _ => print(2) }', 'leave out the `case`', 'match 1 { 1 => print(1), _ => print(2) }'],
  ['match 1 { 1: print(1) }', '`1 => print("one")`', 'match 1 { 1 => print("one"), _ => print(2) }'],
  ['try { print(1) } catch { print(2) }', '`attempt { ... }`', 'attempt { print(1); reject } else { print(2) }'],
  ['attempt { reject } catch { print(2) }', '`attempt { ... } else { ... }`', 'attempt { reject } else { print(2) }'],
  ['throw "bad"', '`fail("...")`', 'fail("bad")'],
  ['exit(1)', '`fail("...")`', 'fail("bad")'],
  // text and printing
  ['println("a")', '`print(...)`', 'print("a")'],
  ['println!("a")', '`print(...)`', 'print("a")'],
  ['console.log("a")', '`print(...)`', 'print("a")'],
  ['print "a"', '`print(...)`', 'print("a")'],
  ['echo "a"', '`print(...)`', 'print("a")'],
  ['Print("a")', '`print`', 'print("a")'],
  ["print('hello')", 'between two `"`', 'print("hello")'],
  ['let x = 1\nprint(f"{x}")', 'nothing in front of it', 'let x = 1\nprint("{x}")'],
  ['print(`a`)', 'between two `"`', 'print("a")'],
  ['let n = 1\nprint(`n is ${n}`)', 'needs no `$`: `"{n}"`', 'let n = 1\nprint("n is {n}")'],
  ['let n = 1\nprintln!("{}", n)', '`"{name}: {n}"`', 'let name = "Ada", n = 1'.replace(', ', '\nlet ') + '\nprint("{name}: {n}", "\\{")'],
  ['let x = 1\nprint("a" + x)', '`"{value}"`', 'let value = 1\nprint("a" + "{value}")'],
  ['let x = 1\nprint(str(x), x.toString())', '`"{x}"`', 'let x = 1\nprint("{x}")'],
  ['print(parseInt("5"))', '`.to_int()`', 'print("5".to_int() ?? 0)'],
  ['print(int("5"))', '`.to_int()`', 'print("5".to_int() ?? 0)'],
  ['print(parseFloat("5"))', '`.to_float()`', 'print("5".to_float() ?? 0.0)'],
  ['print("a".toUpperCase())', '`.upper()`', 'print("a".upper())'],
  ['print("A".toLowerCase())', '`.lower()`', 'print("A".lower())'],
  ['print(" a".strip())', '`.trim()`', 'print(" a".trim())'],
  ['print("ab".startsWith("a"))', '`.starts_with(...)`', 'print("ab".starts_with("a"))'],
  ['print("ab".endsWith("a"))', '`.ends_with(...)`', 'print("ab".ends_with("b"))'],
  ['print("abcd".substring(0, 3))', '`x[0..3]`', 'let x = "abcd"\nprint(x[0..3])'],
  ['let name = input("name? ")', 'print the question first', 'print("name?")\nfn ask() -> text { return input() }'],
  // lists
  [LIST + 'print(xs.length)', 'use `.len`', LIST + 'print(xs.len)'],
  [LIST + 'print(xs.size())', 'use `.len`', LIST + 'print(xs.len)'],
  ['var xs = [1]\nxs.append(2)', '`.push(...)`', 'var xs = [1]\nxs.push(2)'],
  ['var xs = [1]\nxs.unshift(2)', '`.insert(0, ...)`', 'var xs = [1]\nxs.insert(0, 2)'],
  ['var xs = [1]\nxs.shift()', '`.remove(0)`', 'var xs = [1]\nxs.remove(0)'],
  ['var xs = [1]\nxs.pop(0)', 'takes nothing, but got 1', 'var xs = [1]\nxs.remove(0)'],
  ['let xs = [1]\nxs.push(2)', '`var xs = ...`', 'var xs = [1]\nxs.push(2)'],
  [LIST + 'print(xs.includes(1))', '`.contains(...)`', LIST + 'print(xs.contains(1))'],
  [LIST + 'print(xs.indexOf(1))', '`first(i for i in 0..xs.len where xs[i] == x)`', LIST + 'let x = 1\nprint(first(i for i in 0..xs.len where xs[i] == x) ?? -1, "abc".find("b") ?? -1)'],
  [LIST + 'print(xs.map(f))', '`[f(x) for x in xs]`', LIST + 'fn f(n) = n + 1\nprint([f(x) for x in xs])'],
  [LIST + 'print(xs.filter(f))', '`[x for x in xs where ...]`', LIST + 'print([x for x in xs where x > 1])'],
  [LIST + 'print(xs.reduce(f))', 'use `sum`', LIST + 'print(sum(x for x in xs), min(x for x in xs), max(x for x in xs))'],
  [LIST + 'print(sorted(xs))', '`[x for x in xs order by x]`', 'var xs = [2, 1]\nprint([x for x in xs order by x])\nxs.sort()'],
  [LIST + 'print(xs.isEmpty())', '`x.len == 0`', 'let x = [1]\nprint(x.len == 0)'],
  [LIST + 'print(xs[0:2])', '`x[0..3]`', LIST + 'print(xs[0..2])'],
  [LIST + 'print(xs(0))', '`xs[0]`', LIST + 'print(xs[0])'],
  [LIST + 'print(mean(xs))', '`sum(...)`', LIST + 'print(sum(x for x in xs) / count(x for x in xs))'],
  // numbers by chance, and the clock
  ['print(random())', '`rand_int(6)`', 'print(rand(), rand_int(6))'],
  ['print(randint(6))', '`rand_int(6)`', 'print(rand(), rand_int(6))'],
  ['print(now())', '`clock()`', 'print(clock())'],
  ['print(log(2.0))', '`ln(...)`', 'print(ln(2.0))'],
  // brackets
  ['print("a"))', 'closes nothing', 'print("a")'],
  ['if true { print(1) }}', 'closes nothing', 'if true { print(1) }'],
];
// a name of their own comes before a word from another language
const OWN = [
  ['fn sizes(xs) = xs.len\nprint(size([1]))', 'did you mean `sizes`?'],
  ['table Maps { n: int }\nlet m: Map? = none', 'did you mean `Maps`?'],
  ['let nul = 1\nprint(nil)', 'use `none`'],
];

const runtime = new WebAssembly.Module(fs.readFileSync(new URL('../runtime/rt.wasm', import.meta.url)));
let bad = 0;
const say = (what, src, more) => {
  bad++;
  console.log(`FAIL ${what}\n${src.replace(/^/gm, '    ')}\n${more}\n`);
};
// a program that breaks off anywhere in a habit still gets an answer. A hint may look at words that are no longer there
for (const [wrong] of HABITS)
  for (let i = 0; i < wrong.length; i++)
    try {
      check(wrong.slice(0, i));
    } catch (e) {
      bad++;
      console.log(`FAIL the compiler crashes at the end of ${JSON.stringify(wrong.slice(0, i))}: ${e.message}`);
    }
for (const [wrong, words, right] of [...HABITS, ...OWN]) {
  const c = check(wrong),
    e = c.errors[0];
  if (c.ok) say('this has to be refused', wrong, '');
  else if (![e.message, e.hint ?? ''].some(s => s.includes(words))) say(`the error should say ${words}`, wrong, formatError(wrong, e));
  else if (lineCol(wrong, e.pos).line !== wrong.split('\n').length && !/^fn f\(\) \{ \}|^let x = 1\./.test(wrong)) say('the error is in another line', wrong, formatError(wrong, e));
  if (!right) continue;
  const r = compile(right);
  if (!r.ok) {
    say('the right way is refused', right, formatError(right, r.errors[0]));
    continue;
  }
  try {
    instantiate(runtime, r.bytes, r.data, { write() {} }).main();
  } catch (x) {
    if (!(x instanceof Stop) || !right.startsWith('fail(')) say('the right way stops', right, x.message);
  }
}
console.log(
  `${HABITS.length + OWN.length} habits from other languages: ${bad ? `${bad} problems` : 'every error says how it is done here, and that works'}`,
);

// ---- one word changed: is the first error in that line, or does it at least name it?
const [first = 1, many = 4000, show = 0] = process.argv.slice(2).map(Number),
  all = originals().filter(p => p.good && p.src.length < 20000),
  share = (a, b) => (100 * a) / b;
function places(what, rough, floor) {
  let refused = 0,
    on = 0,
    named = 0,
    unread = 0,
    twice = 0;
  const worst = new Map();
  for (let seed = first; seed < first + many; seed++) {
    const { R, pick } = dice(seed, 2654435761),
      p = pick(all),
      c = change(p.src, R, 1, { rough, lines: 0 });
    if (c?.changes.length !== 1) continue;
    const r = check(c.src, { load: p.load });
    if (r.ok) continue;
    refused++;
    // without a `ck`, the parser has refused it. There was one change, so there is one mistake
    if (!r.ck) unread++;
    if (!r.ck && r.errors.length > 1 && ++twice <= show) console.log(`\nseed ${seed}\n${r.errors.map(e => formatError(c.src, e)).join('\n')}`);
    const e = r.errors[0],
      line = lineCol(c.src, c.changes[0].pos).line;
    if (!e.file && lineCol(c.src, e.pos).line === line) on++;
    else if (!e.file && new RegExp(`\\bline ${line}\\b(?! of)`).test(e.also ?? '')) named++;
    else {
      const k = e.message.replace(/`[^`]*`/g, '`…`');
      worst.set(k, [...(worst.get(k) ?? []), `seed ${seed}, line ${line}: ${c.src.split('\n')[line - 1].trim()}\n${formatError(c.src, e)}`]);
    }
  }
  const a = share(on, refused),
    b = share(on + named, refused);
  console.log(
    `${refused} programs with ${what}: the first error is in the line of the change in ${a.toFixed(1)}%, and in it or names it in ${b.toFixed(1)}%. ${unread} of them can't be read, and ${twice} of those get more than one error`,
  );
  if (twice > unread / 100) {
    bad++;
    console.log('FAIL that has to be less than 1%');
  }
  for (const [k, xs] of [...worst].sort((x, y) => y[1].length - x[1].length).slice(0, show))
    console.log(`\n${xs.length} times: ${k}\n${xs[0]}`);
  if (a < floor[0] || b < floor[1]) {
    bad++;
    console.log(`FAIL it was at least ${floor[0]}% and ${floor[1]}% before`);
  }
}
// a new test program changes all the dice, and with 2,600 programs that alone moves the first share by about 0.6 points
places('one word changed for another of its kind', 0, [88, 96]);
places('one word left out, doubled or changed for anything', 100, [96, 98]);

// ---- several mistakes at once
const lineOf = (src, e) => (e.file ? -1 : lineCol(src, e.pos).line),
  names = (e, line) => new RegExp(`\\bline ${line}\\b(?! of)`).test(e.also ?? '');
// The first error is the one where the parser would have to stop, if it couldn't go on
const isFirst = (src, { message, hint, pos }) => {
  try {
    parse(src);
    return true;
  } catch (e) {
    return e.message === message && e.hint === hint && e.pos === pos;
  }
};
function several(what, rough, count, floor) {
  let programs = 0,
    shown = 0,
    errors = 0,
    wrong = 0;
  const long = all.filter(p => p.src.split('\n').length > 5);
  for (let seed = first; seed < first + many / 2; seed++) {
    const { R, pick } = dice(seed + 777777 * count, 2654435761),
      p = pick(long),
      cs = [];
    // each of them is refused by itself, and they are in different lines
    for (let i = 0; i < 14 && cs.length < count; i++) {
      const c = change(p.src, R, 1, { rough, lines: 0 }),
        x = c?.changes.length === 1 && c.changes[0];
      if (!x || /\n/.test(x.to + x.from)) continue;
      const line = lineOf(p.src, x),
        r = check(c.src, { load: p.load });
      if (r.ok || cs.some(y => y.line === line)) continue;
      cs.push({ ...x, line, lines: [line, ...r.errors.map(e => lineOf(c.src, e))] });
    }
    if (cs.length < count) continue;
    let src = p.src;
    for (const c of cs.sort((a, b) => b.pos - a.pos)) src = src.slice(0, c.pos) + c.to + src.slice(c.end);
    const r = check(src, { load: p.load });
    if (r.ok) continue;
    if (!isFirst(src, r.errors[0])) say('something else comes first', src, r.errors.map(e => formatError(src, e)).join('\n'));
    programs++;
    errors += r.errors.length;
    shown += cs.filter(c => r.errors.some(e => c.lines.includes(lineOf(src, e)) || names(e, c.line))).length;
    for (const e of r.errors.slice(1))
      if (!cs.some(c => c.lines.includes(lineOf(src, e)) || names(e, c.line))) {
        if (++wrong <= show) console.log(`\nseed ${seed}, lines ${cs.map(c => c.line)}\n${r.errors.map(e => formatError(src, e)).join('\n')}`);
      }
  }
  const a = share(shown, programs * count),
    b = share(wrong, errors);
  console.log(
    `${programs} programs with ${count} mistakes, ${what}: ${a.toFixed(1)}% of the mistakes show up at once, and ${b.toFixed(2)}% of the errors are about a line that is right`,
  );
  if (a < floor[0] || b > floor[1]) {
    bad++;
    console.log(`FAIL it has to be at least ${floor[0]}%, and at most ${floor[1]}%`);
  }
}
several('words changed for others of their kind', 0, 2, [73, 0.3]);
several('words left out, doubled or changed for anything', 100, 2, [82.5, 0.4]);
several('words left out, doubled or changed for anything', 100, 3, [78.5, 0.4]);

// ---- programs in the style of other languages. A « marks the lines that can't be read
let marked = 0,
  told = 0,
  programs = 0;
for (const part of fs.readFileSync(new URL('foreign/programs.txt', import.meta.url), 'utf8').split(/^=== /m).slice(1)) {
  const [name, ...ls] = part.trimEnd().split('\n'),
    src = ls.map(l => l.replace(/ *«$/, '')).join('\n') + '\n',
    want = new Set(ls.flatMap((l, i) => (l.endsWith('«') ? [i + 1] : []))),
    es = check(src).errors,
    got = new Set(es.map(e => lineOf(src, e)));
  if (!isFirst(src, es[0])) say(`${name}: something else comes first`, src, formatError(src, es[0]));
  programs++;
  marked += want.size;
  told += [...want].filter(l => got.has(l)).length;
  for (const e of es) if (!want.has(lineOf(src, e))) say(`${name}: this line is right`, src, formatError(src, e));
}
console.log(`${programs} programs in the style of other languages: ${told} of the ${marked} lines that can't be read get an error at once`);
if (told < marked) say('it was all of them before', '', '');

// ---- a line that is right stays right behind a mistake, whatever it chooses its values with
function stays(src, right) {
  const others = compile(src).errors.filter(e => !/nobody/.test(e.message));
  if (others.length) say('a right line behind a mistake', src, others.map(e => formatError(src, e)).join('\n'));
  const alone = compile(right);
  if (!alone.ok) say('this should be right', right, formatError(right, alone.errors[0]));
}
const TOP = 'enum E { No, At(r: int) }\nlet e = At(5)\nconst a = 3\n';
const RIGHT = [
  'print((match e { No => 1, At(r) => r }) % 2)',
  'if (match a { 1 => 2, _ => 3 }) > 2 { print(1) }',
  'let q = match a { 1 => [1], _ => [2] }\nprint(q[0])',
  'let q = match e { No => "a", At(r) => "b" }\nprint(q.len)',
  'print((if a > 1 { 2 } else { 3 }) % 2)',
  'fn f() -> int { return (if a > 1 { 2 } else { return 4 }) % 2 }\nprint(f())',
  'fn f() -> int { nobody()\nlet x = (if a > 1 { 2 } else { return 4 }) % 2\nreturn x }\nprint(f())',
  'fn f() -> int { nobody()\nreturn (match a { 1 => 2, _ => { return 4 } }) % 2 }\nprint(f())',
];
for (const line of RIGHT) stays(TOP + 'print(nobody)\n' + line + '\n', TOP + line.replace('nobody()\n', '') + '\n');
// A broken statement may hold a `commit`. Then whoever asks behind it whether a row is still there is right, and so is
// whoever doesn't ask because there can't have been one
const ROWS = `table A { n: int }
let a = new A(1)
fn f(x: int) -> int { commit; return x }
fn never() { clear A }
`;
const BROKEN = [
  ['f(nobody)\nif let b = a { print(b.n) }', 'f(2)\nif let b = a { print(b.n) }'],
  ['let q = f(nobody)\nprint(a?.n ?? 0)', 'let q = f(2)\nprint(a?.n ?? 0)'],
  ['let q = f(nobody)\nprint(a!.n)', 'let q = f(2)\nprint(a!.n)'],
  ['if a.n > 1 { print(nobody)\ncommit }\nif let b = a { print(b.n) }', 'if a.n > 1 { commit }\nif let b = a { print(b.n) }'],
  ['if a.n > 1 { commit\nprint(nobody) }\nif let b = a { print(b.n) }', 'if a.n > 1 { commit }\nif let b = a { print(b.n) }'],
  ['for i in 0..nobody { commit }\nif let b = a { print(b.n) }', 'for i in 0..2 { commit }\nif let b = a { print(b.n) }'],
  ['match nobody { 1 => { commit }, _ => {} }\nprint(a?.n ?? 0)', 'match 1 { 1 => { commit }, _ => {} }\nprint(a?.n ?? 0)'],
  ['print(nobody)\nprint(a.n)', 'print(a.n)'],
  ['let q = attempt { let y = f(2)\nreject nobody }\nprint(a.n)', 'let q = attempt { let y = f(2)\nreject y }\nprint(a.n)'],
  ['fn g(x: A) -> int { if nobody { commit\nreturn 1 }\nreturn x.n }\nlet q = g(a)', 'fn g(x: A) -> int { if len(A) > 1 { commit\nreturn 1 }\nreturn x.n }\nlet q = g(a)'],
];
for (const [broken, right] of BROKEN) stays(ROWS + broken + '\n', ROWS + right + '\n');

// ---- thousands of mistakes, and nobody has to wait. This counts computing time, so it doesn't matter what else is running
const LONG = {
  'signs from elsewhere': i => `x${i}++`,
  functions: i => `function f${i}(a) {\n  return a && b\n}`,
  'brackets that are never closed': i => `print(max(1, ${i})`,
  'blocks that are never closed': i => `fn f${i}() {\n  if a {\n  print(1)`,
  'brackets that close nothing': i => `print(${i}) }`,
  'values where no value can be': i => `let a = { b: 1, c: { d: ${i}`,
  'texts without an end': i => `print("hello ${i})`,
  'names that nobody knows': i => `print(name_${i})`,
  'mistakes in texts': () => 'print("{a b} {c d}")',
  'mistakes in one line': i => `a b;${i % 5000 ? '' : '\n'}`,
};
for (const [what, line] of Object.entries(LONG)) {
  const src = Array.from({ length: 10_000 }, (_, i) => line(i)).join(what.endsWith('one line') ? '' : '\n'),
    t = process.cpuUsage(),
    { errors } = check(src),
    [some, more] = few(errors, 20);
  some.map(e => formatError(src, e));
  const used = process.cpuUsage(t),
    ms = (used.user + used.system) / 1000;
  if (ms > 5000) say(`10,000 ${what} take ${ms.toFixed(0)} ms of computing time`, src.slice(0, 200), '');
  if (errors.length > 21 ? some.length !== 20 || more !== `and ${errors.length - 20} more mistakes` : some !== errors || more)
    say(`10,000 ${what}: wrong end`, '', `${some.length} of ${errors.length}, ${more}`);
}
console.log(`${Object.keys(LONG).length} files with 10,000 mistakes each are done in time`);
process.exit(bad ? 1 : 0);
