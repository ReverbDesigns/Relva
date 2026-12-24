// Sensitivity test. Same stable compaction as world_expert.rs with reusable scratch.
// Hand-tuned: dense arrays, u32 links, and a hand-written pass that closes the gaps and renumbers links after deaths.
// The programmer must get the renumbering right; the compiler can't check it.
use std::time::Instant;
const NONE: u32 = u32::MAX;
#[derive(Clone, Copy)]
struct V {
    x: f32,
    y: f32,
}
#[derive(Default)]
struct Units {
    pos: Vec<V>,
    vx: Vec<f32>,
    vy: Vec<f32>,
    hp: Vec<i64>,
    id: Vec<i64>,
    name_id: Vec<i64>,
    team: Vec<i64>,
    target: Vec<u32>,
    dead: Vec<u32>,
    map: Vec<u32>,
}
impl Units {
    fn len(&self) -> usize {
        self.hp.len()
    }
    fn sweep(&mut self, recent: &mut [u32]) {
        let n = self.len();
        if self.dead.is_empty() {
            return;
        }
        let d = &self.dead;
        let end = |k: usize| {
            if k + 1 < d.len() {
                d[k + 1] as usize
            } else {
                n
            }
        };
        let map = &mut self.map;
        map.clear();
        map.extend(0..d[0]);
        for k in 0..d.len() {
            map.push(NONE);
            map.extend(d[k] - k as u32..(end(k) - k - 1) as u32);
        }
        for t in self.target.iter_mut().chain(recent.iter_mut()) {
            if *t != NONE {
                *t = map[*t as usize];
            }
        }
        fn keep<T: Copy>(v: &mut Vec<T>, d: &[u32], end: &dyn Fn(usize) -> usize) {
            let mut to = d[0] as usize;
            for k in 0..d.len() {
                let a = d[k] as usize + 1;
                v.copy_within(a..end(k), to);
                to += end(k) - a;
            }
            v.truncate(to);
        }
        keep(&mut self.pos, d, &end);
        keep(&mut self.vx, d, &end);
        keep(&mut self.vy, d, &end);
        keep(&mut self.hp, d, &end);
        keep(&mut self.id, d, &end);
        keep(&mut self.name_id, d, &end);
        keep(&mut self.team, d, &end);
        keep(&mut self.target, d, &end);
    }
}
fn roll(seed: &mut i64, n: i64) -> i64 {
    *seed = (seed.wrapping_mul(1103515245) + 12345) & 0x7fffffff;
    (*seed >> 8) % n
}
fn spawn(u: &mut Units, seed: &mut i64, recent: &mut [u32], made: &mut i64) {
    let x = roll(seed, 1000) as f32;
    let y = roll(seed, 1000) as f32;
    let hp = roll(seed, 300) + 1;
    let who = roll(seed, 4096);
    u.pos.push(V { x, y });
    u.vx.push(0.0);
    u.vy.push(0.0);
    u.hp.push(hp);
    u.id.push(*made);
    u.name_id.push(0);
    u.team.push(*made % 4);
    u.target.push(recent[who as usize]);
    recent[(*made % 4096) as usize] = (u.len() - 1) as u32;
    *made += 1;
}
fn main() {
    let size = 200_000;
    let mut seed = 7;
    let mut recent = vec![NONE; 4096];
    let mut made = 0;
    let mut u = Units::default();
    for _ in 0..size {
        spawn(&mut u, &mut seed, &mut recent, &mut made);
    }
    let t = Instant::now();
    for _ in 0..200 {
        for i in 0..u.len() {
            let t = u.target[i];
            if t != NONE {
                let (a, b) = (u.pos[t as usize], u.pos[i]);
                u.vx[i] += (a.x - b.x) * 0.001;
                u.vy[i] += (a.y - b.y) * 0.001;
            }
        }
        for ((p, vx), vy) in u.pos.iter_mut().zip(&u.vx).zip(&u.vy) {
            p.x += vx * 0.1;
            p.y += vy * 0.1;
        }
        for h in &mut u.hp {
            *h -= 1;
        }
        u.dead.clear();
        u.dead.extend(
            u.hp.iter()
                .enumerate()
                .filter(|x| *x.1 <= 0)
                .map(|x| x.0 as u32),
        );
        u.sweep(&mut recent);
        while u.len() < size {
            spawn(&mut u, &mut seed, &mut recent, &mut made);
        }
    }
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    println!(
        "{} {} {} {:.3}",
        made,
        u.target.iter().filter(|&&t| t != NONE).count(),
        u.hp.iter().sum::<i64>(),
        u.pos.iter().map(|p| p.x as f64).sum::<f64>() / size as f64
    );
    println!("time {ms:.1} ms");
}
