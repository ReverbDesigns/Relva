// Relva: words that people bring along from other languages, and how to say it here. This is only for hints, and it is
// asked only after something went wrong. A program may use all of these names for something of its own.
const words = rows => new Map(rows.flatMap(([names, hint]) => names.split(' ').map(n => [n, hint])));

export const TYPE_HINTS = words([
  ['f64 double Float Double real', '`float`'],
  ['i64 u64 u32 usize integer long short Int Integer', '`int`'],
  ['number Number', '`int` or `float`'],
  ['u8', '`byte`'],
  ['char', '`byte`, or `text` for more than one letter'],
  ['boolean Boolean Bool', '`bool`'],
  ['string String str Str Text', '`text`'],
  ['list array vector List Array Vec Vector', '`[int]` for a list of `int`'],
  ['Map HashMap Dictionary Dict dict map Set set', 'a `table` with a `key`, which finds its rows by a value'],
  ['Option Optional Maybe', '`int?` for an `int` that may be missing'],
  ['void Void None unit', 'leave out the `->` if a function gives nothing back'],
  ['any Any object Object auto', 'leave the type out, and the function works for every type that fits'],
]);

const BOTH = [
  ['length size', 'use `.len`'],
  ['append push_back', 'use `.push(...)` for a list, and `new` for a table'],
  ['includes has', 'use `.contains(...)`'],
  ['substring substr slice', 'write `x[0..3]` for the part from 0 up to 3, without 3'],
  ['sorted sort_by sortBy', 'write `[x for x in xs order by x]`, or use `.sort()` to change the list itself'],
  ['map', 'write `[f(x) for x in xs]`'],
  ['filter', 'write `[x for x in xs where ...]`'],
  ['reduce fold', 'use `sum`, `min`, `max` or a loop'],
  ['to_string toString to_text str string String', 'write `"{x}"`'],
  ['parse_int parseInt atoi toInt Int', 'use `.to_int()`, which can fail'],
  ['parse_float parseFloat atof toFloat Number', 'use `.to_float()`, which can fail'],
  [
    'index_of indexOf index findIndex',
    'use `.find(...)` in a text, and `first(i for i in 0..xs.len where xs[i] == x)` in a list',
  ],
  ['is_empty isEmpty empty', 'write `x.len == 0`'],
  ['concat', 'join them with `+`'],
  ['format', 'write the values into a text: `"{x:.2}"` has two decimals'],
  ['toUpperCase to_upper toUpper upcase uppercase', 'use `.upper()`'],
  ['toLowerCase to_lower toLower downcase lowercase', 'use `.lower()`'],
];
export const CALL_HINTS = words([
  ...BOTH,
  ['println puts echo say write writeln', 'use `print(...)`'],
  ['printf', 'use `print(...)`. The values stand inside the text: `print("{n} of {total}, {x:.2}")`'],
  ['Some Just', 'leave it out: where `int?` is expected, an `int` fits too'],
  ['Ok Err', 'a function that may have no answer gives back `int?`: the value, or `none`'],
  ['log', 'use `ln(...)` for the natural logarithm, and `print(...)` to show something'],
  ['range', 'write `0..n`'],
  ['enumerate', 'write `for i, x in xs { ... }`'],
  [
    'random randint randrange rand_range random_int randInt',
    'use `rand()` for a number from 0.0 to 1.0, or `rand_int(6)` for 0 to 5',
  ],
  ['exit quit die panic abort error raise throw', 'use `fail("...")`, which stops the program with a message'],
  ['avg average mean', 'divide the `sum(...)` by the `count(...)`'],
  ['mod', 'write `a % b`'],
  ['now time millis', 'use `clock()`'],
  ['open readFile read', 'use `read_file(...)`'],
]);
export const METHOD_HINTS = words([
  ...BOTH,
  ['add', 'use `.push(...)` for a list, and `new` for a table'],
  ['log error info', 'use `print(...)`'],
  ['random', 'use `rand()` for a number from 0.0 to 1.0, or `rand_int(6)` for 0 to 5'],
  [
    'unwrap expect unwrap_or getOrElse',
    'write `x ?? 0` for another value if there is none, or `x!` if there is always one',
  ],
  ['forEach for_each each', 'write a loop: `for x in xs { ... }`'],
  ['strip', 'use `.trim()`'],
  ['startsWith startswith', 'use `.starts_with(...)`'],
  ['endsWith endswith', 'use `.ends_with(...)`'],
  ['prepend unshift push_front', 'use `.insert(0, ...)`'],
  ['shift pop_front popleft', 'use `.remove(0)`'],
  ['equals', 'compare with `==`'],
]);
const LIST = 'a list stands in square brackets: `[1, 2]`. An empty one needs its type: `var xs: [int] = []`';
export const VALUE_HINTS = words([
  ['null nil undefined NULL nullptr Null Nil None', 'use `none`'],
  ['True TRUE', 'use `true`'],
  ['False FALSE', 'use `false`'],
  ['self this', 'a function works with what it is given: `fn grow(p: Plant)`, called as `p.grow()`'],
  ['pi PI Pi', 'make one: `const pi = 3.141592653589793`'],
  ['Math math', 'the functions stand alone: `sqrt(x)`'],
  ['vec', LIST],
]);

// the first word of a line that goes on in a way that can't be
const STARTS = words([
  ['function def func fun proc sub', 'a function begins with `fn`: `fn add(a: int, b: int) -> int { ... }`'],
  [
    'class record interface type typedef data',
    'use `table` for rows that others can link to, and `struct` for a plain value',
  ],
  ['package module namespace', 'leave this line out: a file needs no name of its own'],
  [
    'import include require using from',
    'what the language has needs no such line. A name from another file comes with `use name from "file.rv"`',
  ],
  ['switch case', 'use `match`: `match n { 1 => print("one"), _ => print("more") }`'],
  ['foreach', 'a loop is `for x in xs { ... }`'],
  ['do loop forever repeat', 'use `while true { ... }`, with a `break` in it'],
  ['until unless', 'use `while not ...` or `if not ...`'],
  ['try', 'there are no exceptions. `attempt { ... }` does all of a block, or none of it'],
  [
    'catch except rescue finally',
    '`attempt { ... } else { ... }` goes on in the second block if the first one says `reject`',
  ],
  ['impl trait extends', 'a function belongs to no type: `fn bark(d: Dog)` can be called as `d.bark()`'],
  ['throw raise', '`fail("...")` stops the program with a message, and `reject` takes back an `attempt`'],
  ['elif elsif elseif', 'use `else if`'],
  ['remove free del destroy drop', 'use `delete`'],
  ['public export private static', 'write `pub fn` for a function that other files may use'],
]);
const IS = 'compare with `==`, and with `!=` in place of `is not`';
// what comes after a value, and can't
export function inside(last, t) {
  if (t.k === '{' && last.k === 'id' && /^[A-Z]/.test(last.v))
    return `a value is made with round brackets: \`${last.v}(...)\``;
  if (t.k === '=') return 'compare with `==`';
  if (t.k === 'id' && t.v === 'is') return IS;
  if (t.k === 'if') return 'a list that leaves some out says `where`: `[x for x in xs where x > 1]`';
  if (last.k === 'id' && t.k === 'str' && t.pos === last.end)
    return 'a text needs nothing in front of it: `"{x}"` puts in the value of `x`';
  if (t.k === '=>' || t.k === '->' || (last.k === 'id' && last.v === 'lambda'))
    return 'there are no functions without a name. A loop is `for x in xs { ... }`, and a new list `[x * 2 for x in xs]`';
}
// what to say if a line goes on after it could have ended. The words are the last one that fit, the one in front of it,
// and the next two
export function goesOn(last, before, t, next, then) {
  const begins = last.k === 'id' && (last.nl || !before || ['{', ';', '=>', '}'].includes(before.k));
  if (t.k === 'if' || t.k === '?') return 'an `if` has a value: `if ready { 1 } else { 2 }`';
  if (last.k === '!' && before?.k === 'id')
    return CALL_HINTS.get(before.v) ?? `leave out the \`!\`: \`${before.v}(...)\``;
  if (t.k === '=') return 'store one value at a time, and compare with `==`';
  if (t.k === '{' && before?.k === 'new' && last.k === 'id') return `write \`new ${last.v}(...)\``;
  const h = inside(last, t);
  if (h) return h;
  if (last.k === ')' && before?.k === 'id' && isType(before.v) && ['id', 'int', 'float'].includes(t.k))
    return 'a number changes its type with `float(n)` or `int(x)`';
  if (last.k === ']' && before?.k === '[' && t.k === 'id') return 'a list needs no type in front of it: `[1, 2]`';
  if (t.k === ',' && before?.k === 'return')
    return 'a function gives back one value. That can be a list, or a `struct` with several parts';
  if (begins && next.k === '(' && ['self', 'this'].includes(then?.v) && STARTS.get(last.v) === STARTS.get('def'))
    return 'a function belongs to no type. It stands outside, and gets the value: `fn grow(p: Plant) { ... }`, called as `p.grow()`';
  if (begins && STARTS.has(last.v)) return STARTS.get(last.v);
  if (begins && t.k === 'id' && (next.k === '=' || next.k === ':'))
    return `a new variable begins with \`let\`, or with \`var\` if it changes: \`let ${t.v} = ...\``;
  if (begins && t.k === 'id' && isType(last.v))
    return next.k !== '('
      ? `a new variable begins with \`let\`, or with \`var\` if it changes: \`let ${t.v} = ...\``
      : t.v === 'main'
        ? 'a function begins with `fn`: `fn main() { ... }`'
        : `a function begins with \`fn\`, and types stand behind the names: \`fn ${t.v}(a: int) -> int { ... }\``;
  if (last.k === 'id' && (['str', 'int', 'float'].includes(t.k) || (begins && t.k === 'id')))
    return CALL_HINTS.get(last.v) ?? `what a function gets stands in brackets: \`${last.v}(...)\``;
  if (t.k === ',' && last.k === 'int' && next.k === 'int' && next.pos === t.end)
    return 'a large number is written like this: `1_000`';
}
const isType = v =>
  TYPE_HINTS.has(v) || /^(int|float|bool|text|byte|i32|f32)$/.test(v) || (/^[A-Z]/.test(v) && v !== 'Print');
// a function among the fields of `type`, which begins with these three words
export function method(type, table, a, b, c) {
  const word = a.k === 'fn' || (a.k === 'id' && b.k !== ':' && STARTS.get(a.v) === STARTS.get('def')),
    name = word ? b : a;
  if ((word ? c : b)?.k !== '(' || !/^\w+$/.test(name.v ?? name.k)) return;
  if (/^(__init__|constructor|init|new)$/.test(name.v ?? name.k) || name.v === type)
    return `write only the fields, such as \`name: text\`. Then \`${table ? 'new ' : ''}${type}(...)\` makes one`;
  const p = type[0].toLowerCase();
  return `a function stands outside: \`fn ${name.v}(${p}: ${type}) { ... }\`, called as \`${p}.${name.v}()\``;
}
// The first word of what belongs to something in front of it. If that was refused, there is nothing new to say
export const FOLLOWS = new Set('catch except finally rescue case default'.split(' '));
// Such a thing has functions in it, and not statements
export const HOLDERS = new Set('class interface impl trait object module namespace extends extension'.split(' '));
// a block that doesn't begin
export const noBlock = t =>
  t.k === '='
    ? 'compare with `==`'
    : t.k === 'id' && t.v === 'is'
      ? IS
      : t.k === 'not'
        ? 'write `not` in front of all of it: `not (x in xs)`'
        : 'a block stands between `{` and `}`';
// something in place of a value
export function noValue(t, next, then, before) {
  if (t.k === 'const') return '`const` stands outside of functions. In here, a fixed value begins with `let`';
  if (t.k === '.' && next.k === 'int' && next.pos === t.end) return `write \`0.${next.v}\``;
  if (t.k === ']' && before?.[0]?.v === 'vec' && before[1].k === '!') return LIST; // vec![]
  if (t.k === '{') {
    if (next.k === '}' || (next.k === 'str' && then?.k === ':'))
      return 'a `table` with a `key` finds its rows by a value: `table Word { spelling: text key, count: int }`, and then `Word["a"]`';
    if (['int', 'float', 'str', '-', '{'].includes(next.k)) return LIST;
    if (next.k === 'id' && [',', ':'].includes(then?.k))
      return 'a value with several parts is a `struct`: `Point(x: 1, y: 2)`';
    return;
  }
  if (t.k === 'fn' || t.k === '|')
    return 'a function needs a name, and stands outside of the others: `fn twice(n) = n * 2`';
}
// `int score` among fields. What is a type elsewhere becomes the one that it is here
export function fieldLike(name, t) {
  if (t.k !== 'id' || t.nl || !isType(name)) return `${name}: int`;
  return `${t.v}: ${/^`(\w+)`/.exec(TYPE_HINTS.get(name))?.[1] ?? name}`;
}
// a constant that goes on with something else than `=`
export function constant(name, t, a, b) {
  if (t.k === '*' || (t.k === 'id' && isType(name))) {
    const own = t.k === '*' ? a : t;
    if (own?.k !== 'id') return;
    return (t.k === '*' ? b : a)?.k === '('
      ? `a function begins with \`fn\`, and types stand behind the names: \`fn ${own.v}(a: int) -> text { ... }\``
      : `a constant gets its type from its value: \`const ${own.v} = ...\``;
  }
  if (t.k === ':') return `a constant gets its type from its value: \`const ${name} = ...\``;
}
