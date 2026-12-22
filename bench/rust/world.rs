// The standard safe design: a generational arena (what the `slotmap` crate does). Every access checks bounds and generation.
use std::time::Instant;
#[derive(Clone, Copy)] struct V { x: f32, y: f32 }
#[derive(Clone, Copy)] struct Id { i: u32, gen: u32 }
#[allow(dead_code)] struct Unit { pos: V, vel: V, hp: i64, id: i64, name_id: i64, team: i64, target: Option<Id> }
struct Slot { gen: u32, unit: Option<Unit> }
struct World { slots: Vec<Slot>, free: Vec<u32>, len: usize }
impl World {
    fn insert(&mut self, u: Unit) -> Id { self.len += 1; if let Some(i) = self.free.pop() { let s = &mut self.slots[i as usize]; s.unit = Some(u); return Id { i, gen: s.gen }; } self.slots.push(Slot { gen: 0, unit: Some(u) }); Id { i: (self.slots.len() - 1) as u32, gen: 0 } }
    fn get(&self, id: Id) -> Option<&Unit> { let s = self.slots.get(id.i as usize)?; if s.gen == id.gen { s.unit.as_ref() } else { None } }
    fn remove(&mut self, i: usize) { let s = &mut self.slots[i]; s.unit = None; s.gen += 1; self.free.push(i as u32); self.len -= 1; }
}
fn roll(seed: &mut i64, n: i64) -> i64 { *seed = (seed.wrapping_mul(1103515245) + 12345) & 0x7fffffff; (*seed >> 8) % n }
fn spawn(w: &mut World, seed: &mut i64, recent: &mut Vec<Option<Id>>, made: &mut i64) {
    let x = roll(seed, 1000) as f32; let y = roll(seed, 1000) as f32; let hp = roll(seed, 300) + 1; let who = roll(seed, 4096);
    let target = recent[who as usize].filter(|&t| w.get(t).is_some());
    recent[(*made % 4096) as usize] = Some(w.insert(Unit { pos: V { x, y }, vel: V { x: 0.0, y: 0.0 }, hp, id: *made, name_id: 0, team: *made % 4, target })); *made += 1;
}
fn main() {
    let size = 200_000; let mut seed = 7; let mut recent = vec![None; 4096]; let mut made = 0; let mut w = World { slots: Vec::new(), free: Vec::new(), len: 0 };
    for _ in 0..size { spawn(&mut w, &mut seed, &mut recent, &mut made); }
    let t = Instant::now();
    for _ in 0..200 {
        for i in 0..w.slots.len() { // two steps, because the borrow checker won't allow reading one unit while changing another
            let Some(u) = &w.slots[i].unit else { continue }; let Some(id) = u.target else { continue };
            match w.get(id).map(|t| t.pos) { Some(p) => { let u = w.slots[i].unit.as_mut().unwrap(); u.vel.x += (p.x - u.pos.x) * 0.001; u.vel.y += (p.y - u.pos.y) * 0.001; } None => w.slots[i].unit.as_mut().unwrap().target = None }
        }
        for i in 0..w.slots.len() { let Some(u) = &mut w.slots[i].unit else { continue }; u.pos.x += u.vel.x * 0.1; u.pos.y += u.vel.y * 0.1; u.hp -= 1; if u.hp <= 0 { w.remove(i); } }
        while w.len < size { spawn(&mut w, &mut seed, &mut recent, &mut made); }
    }
    let ms = t.elapsed().as_secs_f64() * 1000.0; let units = || w.slots.iter().filter_map(|s| s.unit.as_ref());
    println!("{} {} {} {:.3}", made, units().filter(|u| u.target.is_some_and(|t| w.get(t).is_some())).count(), units().map(|u| u.hp).sum::<i64>(), units().map(|u| u.pos.x as f64).sum::<f64>() / size as f64);
    println!("time {ms:.1} ms");
}
