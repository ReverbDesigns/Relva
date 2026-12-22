// The way a performance expert would write it: every field in its own Vec, zipped to avoid bounds checks.
use std::time::Instant;
#[allow(dead_code)] struct Ps { px: Vec<f32>, py: Vec<f32>, pz: Vec<f32>, vx: Vec<f32>, vy: Vec<f32>, vz: Vec<f32>, color: Vec<i32>, mass: Vec<f32>, charge: Vec<f32>, age: Vec<i32>, group: Vec<i32> }
fn axis(p: &mut [f32], v: &[f32]) { for (p, v) in p.iter_mut().zip(v) { *p += *v * 0.01; } }
fn main() {
    let mut s = Ps { px: vec![], py: vec![], pz: vec![], vx: vec![], vy: vec![], vz: vec![], color: vec![], mass: vec![], charge: vec![], age: vec![], group: vec![] };
    for i in 0..1_000_000i64 { let f = (i % 1000) as f32; s.px.push(f); s.py.push(f * 2.0); s.pz.push(f * 3.0); s.vx.push(1.0); s.vy.push(0.5); s.vz.push(0.25); s.color.push(i as i32); s.mass.push(1.0); s.charge.push(0.0); s.age.push(0); s.group.push((i % 7) as i32); }
    let t = Instant::now();
    for _ in 0..200 { axis(&mut s.px, &s.vx); axis(&mut s.py, &s.vy); axis(&mut s.pz, &s.vz); }
    let e = t.elapsed();
    println!("{:.1} {:.1}", s.px.iter().map(|&x| x as f64).sum::<f64>(), s.pz.iter().map(|&x| x as f64).sum::<f64>());
    println!("time {:.1} ms", e.as_secs_f64() * 1000.0);
}
