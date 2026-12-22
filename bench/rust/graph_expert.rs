// Hand-tuned: the two fields that are read together sit together, 32-bit indexes, and `unsafe` to skip bounds checks.
use std::time::Instant;
#[derive(Clone, Copy)] struct Page { rank: f64, out: i64 }
fn roll(seed: &mut i64, n: i64) -> i64 { *seed = (seed.wrapping_mul(1103515245) + 12345) & 0x7fffffff; (*seed >> 8) % n }
fn main() {
    let n = 1_000_000i64; let mut seed = 42;
    let mut pages = vec![Page { rank: 1.0 / n as f64, out: 0 }; n as usize]; let mut next = vec![0.0f64; n as usize];
    let (mut from, mut to) = (Vec::<u32>::new(), Vec::<u32>::new());
    for _ in 0..8_000_000 { let a = roll(&mut seed, n) as u32; let b = roll(&mut seed, n) as u32; from.push(a); to.push(b); pages[a as usize].out += 1; }
    let t = Instant::now();
    for _ in 0..20 {
        for (&a, &b) in from.iter().zip(&to) { unsafe { let p = pages.get_unchecked(a as usize); *next.get_unchecked_mut(b as usize) += p.rank / p.out as f64; } }
        for (p, x) in pages.iter_mut().zip(&mut next) { p.rank = 0.15 / n as f64 + 0.85 * *x; *x = 0.0; }
    }
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    println!("{:.9} {:.6}", pages.iter().map(|p| p.rank).sum::<f64>(), pages.iter().map(|p| p.rank).fold(0.0, f64::max) * 1e6);
    println!("time {ms:.1} ms");
}
