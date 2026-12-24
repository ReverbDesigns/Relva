// Replace one frame's dead units in one Bevy batch. Feed each returned ID back
// into the ring immediately: a later spawn can chase an earlier one in this batch.
use super::*;
use std::cell::Cell;

pub type Mirror = Vec<Option<(Entity, Pos)>>;
pub fn store(cache: &mut Mirror, e: Entity, p: Pos) {
    let slot = e.index_u32() as usize;
    if slot >= cache.len() {
        cache.resize(slot + 1, None);
    }
    cache[slot] = Some((e, p));
}
pub fn replace<const MIRROR: bool>(
    world: &mut World,
    recent: &[Cell<Option<Entity>>; 4096],
    made: &mut i64,
    roll: &mut impl FnMut(i64) -> i64,
    count: usize,
    cache: &mut Mirror,
) {
    if count == 0 {
        return;
    }
    for slot in recent {
        if slot.get().is_some_and(|e| !world.entities().contains(e)) {
            slot.set(None);
        }
    }
    let first = *made;
    let pending = Cell::new(Pos(0., 0.));
    let bundles = (0..count).map(|i| {
        let id = first + i as i64;
        let p = Pos(roll(1000) as f32, roll(1000) as f32);
        if MIRROR {
            pending.set(p);
        }
        let hp = Hp(roll(300) + 1);
        let t = Target(recent[roll(4096) as usize].get());
        (
            p,
            Vel(0., 0.),
            hp,
            t,
            Info {
                id,
                name_id: 0,
                team: id % 4,
            },
        )
    });
    for e in world.spawn_batch(bundles) {
        recent[*made as usize % 4096].set(Some(e));
        if MIRROR {
            store(cache, e, pending.get());
        }
        *made += 1;
    }
}
