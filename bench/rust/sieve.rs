use std::time::Instant;
fn main() {
    let n = 50_000_000usize; let t = Instant::now(); let mut prime = vec![true; n]; let mut i = 2;
    while i * i < n { if prime[i] { let mut j = i * i; while j < n { prime[j] = false; j += i; } } i += 1; }
    let mut total = 0; for i in 2..n { if prime[i] { total += 1; } }
    println!("{total}"); println!("time {:.1} ms", t.elapsed().as_secs_f64() * 1000.0);
}
