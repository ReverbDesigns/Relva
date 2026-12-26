use super::*;
#[derive(Component)]
struct Team {
    no: usize,
    hours: i64,
    cost: i64,
    jobs: Vec<Entity>,
}
#[derive(Component)]
struct Job {
    team: Entity,
    hours: i64,
    skill: i64,
}
fn load(w: &World, e: Entity) -> i64 {
    w.get::<Team>(e)
        .unwrap()
        .jobs
        .iter()
        .map(|&b| w.get::<Job>(b).unwrap().hours)
        .sum()
}
fn quote(w: &mut World, teams: &[Entity], k: usize, h: i64) -> i64 {
    let e = teams[k];
    let extra = w
        .spawn(Job {
            team: e,
            hours: h,
            skill: 3,
        })
        .id();
    let mut t = w.get_mut::<Team>(e).unwrap();
    let old = t.hours;
    let count = t.jobs.len();
    t.jobs.push(extra);
    let mut before = [extra; 51];
    before[..=count].copy_from_slice(&t.jobs);
    let mut moved = [extra; 51];
    let mut n = 0;
    let mut kept = [extra; 51];
    let mut keep = 0;
    for &b in &before[..=count] {
        if w.get::<Job>(b).unwrap().skill == 1 {
            moved[n] = b;
            n += 1;
        } else {
            kept[keep] = b;
            keep += 1;
        }
    }
    let mut t = w.get_mut::<Team>(e).unwrap();
    t.jobs.clear();
    t.jobs.extend_from_slice(&kept[..keep]);
    for &b in &moved[..n] {
        let mut job = w.get_mut::<Job>(b).unwrap();
        let to = teams[(k * 31 + job.hours as usize) % 4000];
        assert_ne!(e, to);
        job.team = to;
        let mut dest = w.get_mut::<Team>(to).unwrap();
        dest.jobs.push(b);
        let change = dest.hours - load(w, to);
        w.get_mut::<Team>(e).unwrap().hours += change;
    }
    let over = load(w, e) - w.get::<Team>(e).unwrap().hours;
    for &b in moved[..n].iter().rev() {
        let mut job = w.get_mut::<Job>(b).unwrap();
        let to = job.team;
        job.team = e;
        w.get_mut::<Team>(to).unwrap().jobs.pop();
    }
    let mut t = w.get_mut::<Team>(e).unwrap();
    t.hours = old;
    t.jobs.clear();
    t.jobs.extend_from_slice(&before[..count]);
    w.despawn(extra);
    over.max(0) * 75
}
// Partition immutable skills in original order. A source always starts in
// the base state and the new job has skill 3. Track current loads separately.
struct Index {
    moved: Vec<Entity>,
    kept: Vec<Entity>,
}
fn index(w: &World, e: Entity) -> Index {
    let mut idx = Index {
        moved: Vec::new(),
        kept: Vec::with_capacity(51),
    };
    for &b in &w.get::<Team>(e).unwrap().jobs {
        if w.get::<Job>(b).unwrap().skill == 1 {
            idx.moved.push(b);
        } else {
            idx.kept.push(b);
        }
    }
    idx
}

struct Roster<'a> {
    teams: &'a mut [Team],
    jobs: &'a mut [Job],
    ids: &'a [Entity],
    first: u32,
    loads: &'a mut [i64],
}
impl Roster<'_> {
    fn ask(&mut self, k: usize, idx: &mut Index, extra: Entity) -> i64 {
        let t = &mut self.teams[k];
        let old = t.hours;
        let initial = self.loads[k];
        std::mem::swap(&mut t.jobs, &mut idx.kept);
        t.jobs.push(extra);
        self.loads[k] += self.jobs.last().unwrap().hours;
        for &b in &idx.moved {
            let job = &mut self.jobs[(b.index_u32() - self.first) as usize];
            let to = (k * 31 + job.hours as usize) % 4000;
            assert_ne!(to, k);
            job.team = self.ids[to];
            let g = &mut self.teams[to];
            g.jobs.push(b);
            self.loads[k] -= job.hours;
            self.loads[to] += job.hours;
            self.teams[k].hours += g.hours - self.loads[to];
        }
        black_box(&*self);
        let cost = (self.loads[k] - self.teams[k].hours).max(0) * 75;
        for &b in idx.moved.iter().rev() {
            let job = &mut self.jobs[(b.index_u32() - self.first) as usize];
            let to = (k * 31 + job.hours as usize) % 4000;
            self.loads[to] -= job.hours;
            job.team = self.ids[k];
            self.teams[to].jobs.pop();
        }
        let t = &mut self.teams[k];
        t.hours = old;
        self.loads[k] = initial;
        t.jobs.pop();
        std::mem::swap(&mut t.jobs, &mut idx.kept);
        cost
    }
}

fn tuned<const POOL: bool>(w: &mut World, ids: &[Entity]) -> (i64, u128) {
    let mut indices: Vec<_> = ids.iter().map(|&e| index(w, e)).collect();
    let mut loads: Vec<_> = ids.iter().map(|&e| load(w, e)).collect();
    let mut state = SystemState::<(Query<(Entity, &mut Team)>, Query<(Entity, &mut Job)>)>::new(w);
    // Only the last Job is ever appended or removed. Validate dense row
    // numbering once. Never cache borrows across a structural change.
    let first = {
        let (tq, jq) = state.get_mut(w).unwrap();
        let (teams, _) = tq.contiguous_iter().unwrap().next().unwrap();
        let (jobs, _) = jq.contiguous_iter().unwrap().next().unwrap();
        assert_eq!(teams, ids);
        assert_eq!(jobs.len(), 200000);
        let first = jobs[0].index_u32();
        for (i, e) in jobs.iter().enumerate() {
            assert_eq!(e.index_u32(), first + i as u32);
        }
        first
    };
    let idle = || Job {
        team: Entity::PLACEHOLDER,
        hours: 0,
        skill: 0,
    };
    let mut sum = 0;
    let elapsed;
    if POOL {
        let spare = w.spawn(idle()).id();
        let (mut tq, mut jq) = state.get_mut(w).unwrap();
        let (_, mut t) = tq.contiguous_iter_mut().unwrap().next().unwrap();
        let (entities, mut j) = jq.contiguous_iter_mut().unwrap().next().unwrap();
        assert_eq!(entities.last(), Some(&spare));
        let mut roster = Roster {
            teams: &mut t,
            jobs: j.bypass_change_detection(),
            ids,
            first,
            loads: &mut loads,
        };
        let start = Instant::now();
        for (k, idx) in indices.iter_mut().enumerate() {
            for h in 1..=60 {
                *roster.jobs.last_mut().unwrap() = Job {
                    team: ids[k],
                    hours: h,
                    skill: 3,
                };
                let cost = roster.ask(k, idx, spare);
                *roster.jobs.last_mut().unwrap() = idle();
                roster.teams[k].cost += cost;
            }
            sum += roster.teams[k].cost;
        }
        elapsed = start.elapsed().as_nanos();
        w.despawn(spare);
    } else {
        let start = Instant::now();
        for (k, idx) in indices.iter_mut().enumerate() {
            for h in 1..=60 {
                let extra = w
                    .spawn(Job {
                        team: ids[k],
                        hours: h,
                        skill: 3,
                    })
                    .id();
                let (mut tq, mut jq) = state.get_mut(w).unwrap();
                let (_, mut t) = tq.contiguous_iter_mut().unwrap().next().unwrap();
                let (entities, mut j) = jq.contiguous_iter_mut().unwrap().next().unwrap();
                assert_eq!(entities.last(), Some(&extra));
                // Restored changes are invisible to observers. Write the
                // persistent cost through a normal change-tracked borrow.
                let mut roster = Roster {
                    teams: t.bypass_change_detection(),
                    jobs: j.bypass_change_detection(),
                    ids,
                    first,
                    loads: &mut loads,
                };
                let cost = roster.ask(k, idx, extra);
                w.despawn(extra);
                w.get_mut::<Team>(ids[k]).unwrap().cost += cost;
            }
            sum += w.get::<Team>(ids[k]).unwrap().cost;
        }
        elapsed = start.elapsed().as_nanos();
    }
    for (&e, l) in ids.iter().zip(loads) {
        assert_eq!(load(w, e), l)
    }
    (sum, elapsed)
}

pub fn run<const TUNED: bool, const POOL: bool>() {
    let mut w = World::new();
    let teams: Vec<_> = (0..4000)
        .map(|i| {
            w.spawn(Team {
                no: i,
                hours: (20 + i * 7 % 41) as i64,
                cost: 0,
                jobs: Vec::with_capacity(101),
            })
            .id()
        })
        .collect();
    for i in 0..200000 {
        let team = teams[(i * 31 % 4000) as usize];
        let b = w
            .spawn(Job {
                team,
                hours: i * 13 % 9,
                skill: i % 5,
            })
            .id();
        w.get_mut::<Team>(team).unwrap().jobs.push(b);
    }
    let (sum, elapsed) = if TUNED {
        tuned::<POOL>(&mut w, &teams)
    } else {
        let mut sum = 0;
        let start = Instant::now();
        for (k, &e) in teams.iter().enumerate() {
            for h in 1..=60 {
                let cost = quote(&mut w, &teams, k, h);
                w.get_mut::<Team>(e).unwrap().cost += cost;
            }
            sum += w.get::<Team>(e).unwrap().cost;
        }
        (sum, start.elapsed().as_nanos())
    };
    let mut weighted = 0;
    for (k, &e) in teams.iter().enumerate() {
        let t = w.get::<Team>(e).unwrap();
        weighted += (k as i64 + 1) * t.cost;
        assert_eq!(
            (t.no, t.hours, t.jobs.len()),
            (k, (20 + 7 * k % 41) as i64, 50)
        );
        for (i, &b) in t.jobs.iter().enumerate() {
            let id = ((k * 3871) % 4000 + i * 4000) as i64;
            let j = w.get::<Job>(b).unwrap();
            assert_eq!((j.team, j.hours, j.skill), (e, id * 13 % 9, id % 5));
        }
    }
    println!("teams {sum} {elapsed}\njobs {weighted} 0");
}
