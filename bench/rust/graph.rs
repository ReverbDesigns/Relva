// Pages and links in Vecs, linked by index: the usual safe Rust answer to "graphs are hard".
use std::time::Instant;
struct Page { rank: f64, next: f64, out: i64 }
struct Link { from: usize, to: usize }
fn roll(seed: &mut i64, n: i64) -> i64 { *seed = (seed.wrapping_mul(1103515245) + 12345) & 0x7fffffff; (*seed >> 8) % n }
fn main() {
    let n = 1_000_000i64; let mut seed = 42;
    let mut pages: Vec<Page> = (0..n).map(|_| Page { rank: 1.0 / n as f64, next: 0.0, out: 0 }).collect();
    let mut links = Vec::new();
    for _ in 0..8_000_000 { let a = roll(&mut seed, n) as usize; let b = roll(&mut seed, n) as usize; links.push(Link { from: a, to: b }); pages[a].out += 1; }
    let t = Instant::now();
    for _ in 0..20 {
        for l in &links { let s = pages[l.from].rank / pages[l.from].out as f64; pages[l.to].next += s; }
        for p in &mut pages { p.rank = 0.15 / n as f64 + 0.85 * p.next; p.next = 0.0; }
    }
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    println!("{:.9} {:.6}", pages.iter().map(|p| p.rank).sum::<f64>(), pages.iter().map(|p| p.rank).fold(0.0, f64::max) * 1e6);
    println!("time {ms:.1} ms");
}
