mod air;
mod batch;
mod teams;
use bevy_ecs::{prelude::*, system::SystemState};
use std::{hint::black_box, time::Instant};

#[derive(Component, Copy, Clone)]
struct Pos(f32, f32);
#[derive(Component)]
struct Vel(f32, f32);
#[derive(Component)]
struct Hp(i64);
#[derive(Component)]
struct Target(Option<Entity>);
#[allow(dead_code)]
#[derive(Component)]
struct Info {
    id: i64,
    name_id: i64,
    team: i64,
}

fn game<const BATCH: bool, const MIRROR: bool, const CHUNK: bool>() {
    let mut world = World::new();
    let mut seed = 7_i64;
    let mut roll = |n: i64| {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        (seed >> 8) % n
    };
    let recent = [const { std::cell::Cell::new(None) }; 4096];
    let mut cache = batch::Mirror::new();
    let mut made = 0_i64;
    fn spawn<const MIRROR: bool>(
        recent: &[std::cell::Cell<Option<Entity>>; 4096],
        w: &mut World,
        made: &mut i64,
        roll: &mut impl FnMut(i64) -> i64,
        cache: &mut batch::Mirror,
    ) {
        let p = Pos(roll(1000) as f32, roll(1000) as f32);
        let hp = Hp(roll(300) + 1);
        let t = recent[roll(4096) as usize]
            .get()
            .filter(|&e| w.entities().contains(e));
        let id = *made;
        let e = w
            .spawn((
                p,
                Vel(0., 0.),
                hp,
                Target(t),
                Info {
                    id,
                    name_id: 0,
                    team: id % 4,
                },
            ))
            .id();
        recent[id as usize % 4096].set(Some(e));
        if MIRROR {
            batch::store(cache, e, p);
        }
        *made += 1;
    }
    for _ in 0..200000 {
        spawn::<MIRROR>(&recent, &mut world, &mut made, &mut roll, &mut cache);
    }
    let mut chase =
        SystemState::<(Query<(&Pos, &mut Vel, &mut Target)>, Query<&Pos>)>::new(&mut world);
    let mut step = world.query::<(Entity, &mut Pos, &Vel, &mut Hp)>();
    let mut dead = Vec::with_capacity(2048);
    let t = Instant::now();
    for _ in 0..200 {
        let (mut units, positions) = chase.get_mut(&mut world).unwrap();
        if CHUNK {
            units.iter_mut().for_each(|(p, v, mut target)| {
                if let Some(e) = target.0 {
                    let target_pos = if MIRROR {
                        cache[e.index_u32() as usize]
                            .filter(|&(id, _)| id == e)
                            .map(|(_, p)| p)
                    } else {
                        positions.get(e).ok().copied()
                    };
                    if let Some(other) = target_pos {
                        let v = v.into_inner();
                        v.0 += (other.0 - p.0) * 0.001;
                        v.1 += (other.1 - p.1) * 0.001;
                    } else {
                        target.0 = None;
                    }
                }
            });
            step.iter_mut(&mut world).for_each(|(e, p, v, hp)| {
                let p = p.into_inner();
                let hp = hp.into_inner();
                p.0 += v.0 * 0.1;
                p.1 += v.1 * 0.1;
                hp.0 -= 1;
                if hp.0 <= 0 {
                    dead.push(e);
                    if MIRROR {
                        cache[e.index_u32() as usize] = None;
                    }
                } else if MIRROR {
                    cache[e.index_u32() as usize] = Some((e, *p));
                }
            });
        } else {
            for (p, mut v, mut target) in &mut units {
                if let Some(e) = target.0 {
                    let target_pos = if MIRROR {
                        cache[e.index_u32() as usize]
                            .filter(|&(id, _)| id == e)
                            .map(|(_, p)| p)
                    } else {
                        positions.get(e).ok().copied()
                    };
                    if let Some(other) = target_pos {
                        v.0 += (other.0 - p.0) * 0.001;
                        v.1 += (other.1 - p.1) * 0.001;
                    } else {
                        target.0 = None;
                    }
                }
            }
            for (e, mut p, v, mut hp) in step.iter_mut(&mut world) {
                p.0 += v.0 * 0.1;
                p.1 += v.1 * 0.1;
                hp.0 -= 1;
                if hp.0 <= 0 {
                    dead.push(e);
                    if MIRROR {
                        cache[e.index_u32() as usize] = None;
                    }
                } else if MIRROR {
                    cache[e.index_u32() as usize] = Some((e, *p));
                }
            }
        }
        for &e in &dead {
            world.despawn(e);
        }
        if BATCH {
            batch::replace::<MIRROR>(
                &mut world,
                &recent,
                &mut made,
                &mut roll,
                dead.len(),
                &mut cache,
            );
            dead.clear();
        } else {
            for _ in dead.drain(..) {
                spawn::<MIRROR>(&recent, &mut world, &mut made, &mut roll, &mut cache);
            }
        }
    }
    let ms = t.elapsed().as_secs_f64() * 1000.;
    let mut totals = (0, 0_i64, 0f64, 0f64, 0_i64, 0);
    for (p, h, t, info) in world.query::<(&Pos, &Hp, &Target, &Info)>().iter(&world) {
        if let Some(other) = t.0.and_then(|e| world.get::<Info>(e)) {
            totals.0 += 1;
            totals.4 += (info.id + 1) * (other.id + 1);
        }
        totals.1 += h.0;
        totals.2 += p.0 as f64;
        totals.3 += p.1 as f64;
        totals.5 += 1;
    }
    assert_eq!(totals.5, 200000);
    println!(
        "{} {} {} {:.3}\ntime {:.4} ms\nextra {} {:.3}",
        made,
        totals.0,
        totals.1,
        totals.2 / 200000.,
        ms,
        totals.4,
        totals.3 / 200000.
    );
}
fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("world") => game::<false, false, false>(),
        Some("batch") => game::<true, false, false>(),
        Some("chunk") => game::<true, false, true>(),
        Some("cache") => game::<true, true, true>(),
        Some("air") => air::run(false),
        Some("air-tuned") => air::run(true),
        Some("teams") => teams::run::<false, false>(),
        Some("teams-tuned") => teams::run::<true, false>(),
        Some("teams-pool") => teams::run::<true, true>(),
        _ => panic!(),
    }
}
