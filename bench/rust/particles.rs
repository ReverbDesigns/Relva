// The way most Rust programs would write it: a Vec of structs.
use std::time::Instant;
#[derive(Clone, Copy)] struct V { x: f32, y: f32, z: f32 }
#[allow(dead_code)] struct P { pos: V, vel: V, color: i32, mass: f32, charge: f32, age: i32, group: i32 }
fn main() {
    let mut ps: Vec<P> = Vec::new();
    for i in 0..1_000_000i64 { let f = (i % 1000) as f32; ps.push(P { pos: V { x: f, y: f * 2.0, z: f * 3.0 }, vel: V { x: 1.0, y: 0.5, z: 0.25 }, color: i as i32, mass: 1.0, charge: 0.0, age: 0, group: (i % 7) as i32 }); }
    let t = Instant::now();
    for _ in 0..200 { for p in ps.iter_mut() { p.pos.x += p.vel.x * 0.01; p.pos.y += p.vel.y * 0.01; p.pos.z += p.vel.z * 0.01; } }
    let e = t.elapsed();
    println!("{:.1} {:.1}", ps.iter().map(|p| p.pos.x as f64).sum::<f64>(), ps.iter().map(|p| p.pos.z as f64).sum::<f64>());
    println!("time {:.1} ms", e.as_secs_f64() * 1000.0);
}
