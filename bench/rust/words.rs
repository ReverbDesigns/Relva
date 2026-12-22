use std::{collections::HashMap, fmt::Write, time::Instant};
fn main() {
    let mut seed = 1i64; let mut book = String::new();
    for _ in 0..3_000_000 { seed = (seed * 1103515245 + 12345) & 0x7fffffff; let a = (seed >> 9) % 200; seed = (seed * 1103515245 + 12345) & 0x7fffffff; write!(book, "w{} ", a * ((seed >> 9) % 200)).unwrap(); }
    let t = Instant::now();
    let mut count: HashMap<&str, i64> = HashMap::new(); for w in book.split_whitespace() { *count.entry(w).or_insert(0) += 1; }
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    let mut v: Vec<_> = count.iter().collect(); v.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0))); println!("{} {} {}", v[0].0, v[0].1, v.len()); println!("time {ms:.1} ms");
}
