// The same as words.rs with a fast hash function in place of the standard one.
use std::{collections::HashMap, fmt::Write, hash::{BuildHasherDefault, Hasher}, time::Instant};
#[derive(Default)] struct Fast(u64);
impl Fast { #[inline(always)] fn mix(&mut self, v: u64) { self.0 = (self.0 ^ v).wrapping_mul(0xD6E8FEB86659FD93); self.0 ^= self.0 >> 32; } }
impl Hasher for Fast {
    #[inline(always)] fn write(&mut self, b: &[u8]) { let n = b.len(); let mut i = 0; while i + 8 < n { self.mix(u64::from_le_bytes(b[i..i + 8].try_into().unwrap())); i += 8; }
        if n >= 8 { self.mix(u64::from_le_bytes(b[n - 8..].try_into().unwrap())); } else if n >= 4 { let a = u32::from_le_bytes(b[..4].try_into().unwrap()) as u64; let z = u32::from_le_bytes(b[n - 4..].try_into().unwrap()) as u64; self.mix(a << 32 | z); } else if n > 0 { self.mix((b[0] as u64) << 16 | (b[n / 2] as u64) << 8 | b[n - 1] as u64); } self.0 ^= n as u64; }
    #[inline(always)] fn write_u8(&mut self, _: u8) {}
    fn finish(&self) -> u64 { self.0.wrapping_mul(0x9E3779B97F4A7C15) }
}
fn main() {
    let mut seed = 1i64; let mut book = String::new();
    for _ in 0..3_000_000 { seed = (seed * 1103515245 + 12345) & 0x7fffffff; let a = (seed >> 9) % 200; seed = (seed * 1103515245 + 12345) & 0x7fffffff; write!(book, "w{} ", a * ((seed >> 9) % 200)).unwrap(); }
    let t = Instant::now();
    let mut count: HashMap<&str, i64, BuildHasherDefault<Fast>> = HashMap::default(); for w in book.split_ascii_whitespace() { *count.entry(w).or_insert(0) += 1; }
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    let mut v: Vec<_> = count.iter().collect(); v.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0))); println!("{} {} {}", v[0].0, v[0].1, v.len()); println!("time {ms:.1} ms");
}
