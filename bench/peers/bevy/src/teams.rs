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
pub fn run() {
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
    let mut sum = 0;
    let start = Instant::now();
    for (k, &e) in teams.iter().enumerate() {
        for h in 1..=60 {
            let cost = quote(&mut w, &teams, k, h);
            w.get_mut::<Team>(e).unwrap().cost += cost;
        }
        sum += w.get::<Team>(e).unwrap().cost;
    }
    let elapsed = start.elapsed().as_nanos();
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
