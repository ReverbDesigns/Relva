// The snippets of "The language on one page". The build runs each one and prints its real output under it.
export const TOUR = [
  { t: 'Values are copies', d: 'Nothing is shared behind your back. A struct of numbers can be added and scaled without extra code.', c: `struct V { x: float, y: float }

var a = V(1, 2)
let b = a      // a copy
a.x = 10
print(a, b)
print(a + b * 2)` },
  { t: 'Links go both ways', d: 'A `back` field lists every row that links here. Nobody has to keep it up to date.', c: `table Star {
  name: text
  planets: back Planet.sun
}
table Planet { name: text, sun: Star }

let sol = new Star("Sol")
new Planet("Earth", sol)
new Planet("Mars", sol)
print([p.name for p in sol.planets])` },
  { t: 'Missing is a case, not a crash', d: 'A `?` marks what may be missing. The compiler makes you say what happens then.', c: `fn half(n: int) -> int? {
  if n % 2 == 1 { return none }
  return n / 2
}
if let h = half(10) { print(h) }
print(half(7) ?? 0)` },
  { t: 'One of several shapes', d: 'Leave a case out of a `match` and the program does not compile.', c: `enum Shape {
  Circle(r: float)
  Box(w: float, h: float)
}

fn area(s: Shape) -> float = match s {
  Circle(r) => 3.14159 * r * r
  Box(w, h) => w * h
}
let all = [Circle(1.0), Box(2.0, 3.0)]
print([area(s) for s in all])` },
  { t: 'Ask questions of your data', d: 'Filter, sort, total and pick the best in one line, over tables and lists alike.', c: `table Sale { who: text, amount: int }
new Sale("Ann", 40)
new Sale("Bob", 95)
new Sale("Ann", 30)

let hers = [s.amount for s in Sale
  where s.who == "Ann"]
let best = argmax(s.amount for s in Sale)
print(sum(hers), best?.who)
for s in Sale order by s.amount desc {
  print(s.who, s.amount)
}` },
  { t: 'Look rows up by key', d: 'A `key` field makes a fast lookup. It gives back a maybe, since the row may not exist.', c: `table User { id: text key, name: text }
new User("a7", "Ann")
new User("b2", "Bob")

print(User["b2"]?.name ?? "nobody")
print(User["z9"]?.name ?? "nobody")` },
  { t: 'Changes are announced', d: 'A function can change your variable only if both sides say `mut`.', c: `fn add_tax(mut price: float) {
  price *= 1.25
}

var price = 100.0
add_tax(mut price)
print(price)` },
  { t: 'Leave the types out', d: 'A function without types works for every type its body makes sense for.', c: `fn largest(xs) {
  var best = xs[0]
  for x in xs where x > best { best = x }
  return best
}
print(largest([3, 9, 2]))
print(largest(["pear", "zebra"]))` },
  { t: 'Ask what if', d: 'This really books the hours, reads the answer, and takes everything back. `pure` promises that nothing stays changed.', c: `table Team { name: text, hours: int }
fn book(t: Team, n: int) {
  t.hours += n
}
pure fn over(t: Team, n: int) -> int =
  attempt {
    book(t, n)
    reject max(0, t.hours - 40)
  }

let red = new Team("Red", 36)
print(over(red, 9), red.hours)` },
  { t: 'Parallel, once proven safe', d: '`par for` is refused unless the compiler can show that no worker changes what another one uses.', c: `table Cell { heat: float }
for i in 0..100_000 {
  new Cell(float(i % 8))
}

var total = 0.0
par for c in Cell {
  c.heat *= 0.5
  total += c.heat
}
print(total)` },
];
