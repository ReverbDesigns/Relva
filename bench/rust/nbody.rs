use std::time::Instant;
#[derive(Clone, Copy)] struct Body { pos: [f64; 3], vel: [f64; 3], mass: f64 }
const PI: f64 = 3.141592653589793; const SUN: f64 = 4.0 * PI * PI; const YEAR: f64 = 365.24;
fn body(p: [f64; 3], v: [f64; 3], m: f64) -> Body { Body { pos: p, vel: [v[0] * YEAR, v[1] * YEAR, v[2] * YEAR], mass: m * SUN } }
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn energy(b: &[Body; 5]) -> f64 { let mut e = 0.0; for i in 0..5 { e += 0.5 * b[i].mass * dot(b[i].vel, b[i].vel); for j in i + 1..5 { let d = sub(b[i].pos, b[j].pos); e -= b[i].mass * b[j].mass / dot(d, d).sqrt(); } } e }
fn advance(b: &mut [Body; 5], dt: f64) {
    for i in 0..5 { for j in i + 1..5 { let d = sub(b[i].pos, b[j].pos); let q = dot(d, d); let m = dt / (q * q.sqrt()); let (mi, mj) = (b[i].mass * m, b[j].mass * m); for k in 0..3 { b[i].vel[k] -= d[k] * mj; b[j].vel[k] += d[k] * mi; } } }
    for x in b.iter_mut() { for k in 0..3 { x.pos[k] += x.vel[k] * dt; } }
}
fn main() {
    let mut b = [Body { pos: [0.0; 3], vel: [0.0; 3], mass: SUN },
        body([4.84143144246472090, -1.16032004402742839, -0.103622044471123109], [0.00166007664274403694, 0.00769901118419740425, -0.0000690460016972063023], 0.000954791938424326609),
        body([8.34336671824457987, 4.12479856412430479, -0.403523417114321381], [-0.00276742510726411831, 0.00499852801234917238, 0.0000230417297573763929], 0.000285885980666130812),
        body([12.8943695621391310, -15.1111514016986312, -0.223307578892655734], [0.00296460137564761618, 0.00237847173959480950, -0.0000296589568540237556], 0.0000436624404335156298),
        body([15.3796971148509165, -25.9193146099879641, 0.179258772950371181], [0.00268067772490389322, 0.00162824170038242295, -0.0000951592254519715870], 0.0000515138902046611451)];
    let mut p = [0.0; 3]; for x in &b { for k in 0..3 { p[k] += x.vel[k] * x.mass; } } for k in 0..3 { b[0].vel[k] = -p[k] / SUN; }
    println!("{:.9}", energy(&b)); let t = Instant::now(); for _ in 0..5_000_000 { advance(&mut b, 0.01); } let ms = t.elapsed().as_secs_f64() * 1000.0; println!("{:.9}", energy(&b)); println!("time {ms:.1} ms");
}
