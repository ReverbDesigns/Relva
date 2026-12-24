use super::*;

#[derive(Component)]
struct Flight {
    no: i64,
    city: usize,
    leaves: i64,
    lands: i64,
    free: i64,
    late: i64,
    next: Option<Entity>,
    passengers: Vec<Entity>,
    cancelled: bool,
}
#[derive(Component)]
struct Ticket {
    flight: Option<Entity>,
    worth: i64,
}
struct Day {
    world: World,
    ids: Vec<Entity>,
    cities: [Vec<Entity>; 8],
    tickets: Vec<Entity>,
}
impl Day {
    fn open() -> Self {
        let mut world = World::new();
        let mut ids = vec![];
        let mut cities: [Vec<Entity>; 8] = Default::default();
        let mut tickets = vec![];
        for p in 0..40 {
            let mut prev = None;
            for leg in 0..6 {
                let dep = 360 + p * 7 % 50 + leg * 125;
                let city = ((p + leg) % 8) as usize;
                let f = world
                    .spawn(Flight {
                        no: 6 * p + leg,
                        city,
                        leaves: dep,
                        lands: dep + 95,
                        free: (5 * p + 3 * leg) % 7,
                        late: 0,
                        next: None,
                        passengers: Vec::with_capacity(16),
                        cancelled: false,
                    })
                    .id();
                ids.push(f);
                cities[city].push(f);
                if let Some(e) = prev {
                    world.get_mut::<Flight>(e).unwrap().next = Some(f);
                }
                prev = Some(f);
                for j in 0..4 + (p + leg) % 5 {
                    let b = world
                        .spawn(Ticket {
                            flight: Some(f),
                            worth: 80 + (31 * p + 17 * leg + 41 * j) % 300,
                        })
                        .id();
                    tickets.push(b);
                    world.get_mut::<Flight>(f).unwrap().passengers.push(b);
                }
            }
        }
        Self {
            world,
            ids,
            cities,
            tickets,
        }
    }
    fn sum(&self) -> i64 {
        let mut s = 0;
        for &e in &self.ids {
            let f = self.world.get::<Flight>(e).unwrap();
            for &b in &f.passengers {
                assert_eq!(self.world.get::<Ticket>(b).unwrap().flight, Some(e));
            }
            s += f.no * 31
                + f.free * 7
                + f.late * 13
                + f.passengers.len() as i64 * 101
                + i64::from(f.cancelled) * 1000000;
        }
        for &e in &self.tickets {
            let b = self.world.get::<Ticket>(e).unwrap();
            s += b.worth * (self.world.get::<Flight>(b.flight.unwrap()).unwrap().no + 1);
        }
        s
    }
    fn delay(&mut self, k: usize, mut minutes: i64) -> bool {
        let first = self.ids[k];
        let mut notes = [(first, 0); 6];
        let mut n = 0;
        let mut at = Some(first);
        while let Some(e) = at {
            if minutes <= 0 {
                break;
            }
            let mut f = self.world.get_mut::<Flight>(e).unwrap();
            notes[n] = (e, f.late);
            n += 1;
            f.late = minutes;
            at = f.next;
            let lands = f.lands;
            if let Some(next) = at {
                minutes = lands + minutes + 30 - self.world.get::<Flight>(next).unwrap().leaves;
            }
        }
        let mut lost = 0;
        at = Some(first);
        while let Some(e) = at {
            let f = self.world.get::<Flight>(e).unwrap();
            if f.late == 0 {
                break;
            }
            lost += f.late;
            at = f.next;
        }
        for &(e, old) in notes[..n].iter().rev() {
            self.world.get_mut::<Flight>(e).unwrap().late = old;
        }
        lost <= 200
    }
    fn cancel(&mut self, k: usize) -> bool {
        let first = self.ids[k];
        let mut origin = self.world.get_mut::<Flight>(first).unwrap();
        let (city, dep) = (origin.city, origin.leaves);
        let list = std::mem::take(&mut origin.passengers);
        let mut lost = 0;
        for &b in &list {
            let dest = self.cities[city].iter().copied().find(|&e| {
                let f = self.world.get::<Flight>(e).unwrap();
                f.leaves > dep && f.free > 0
            });
            if let Some(e) = dest {
                let mut g = self.world.get_mut::<Flight>(e).unwrap();
                g.free -= 1;
                g.passengers.push(b);
            } else {
                lost += self.world.get::<Ticket>(b).unwrap().worth;
            }
            self.world.get_mut::<Ticket>(b).unwrap().flight = dest;
        }
        self.world.get_mut::<Flight>(first).unwrap().cancelled = true;
        black_box(&self.world);
        for &b in list.iter().rev() {
            let dest = self
                .world
                .get_mut::<Ticket>(b)
                .unwrap()
                .flight
                .replace(first);
            if let Some(e) = dest {
                let mut g = self.world.get_mut::<Flight>(e).unwrap();
                g.free += 1;
                g.passengers.pop();
            }
        }
        let mut origin = self.world.get_mut::<Flight>(first).unwrap();
        origin.cancelled = false;
        origin.passengers = list;
        lost <= 700
    }
}
pub fn run() {
    let mut d = Day::open();
    let q: Vec<_> = (0..50000)
        .map(|i| (i * 7 % 240, (20 + i * 11 % 180) as i64))
        .collect();
    let gone: Vec<_> = (0..5000).map(|i| i * 7 % 240).collect();
    println!("day {}", d.sum());
    let (mut a, mut b) = (0, 0);
    let start = Instant::now();
    for _ in 0..40 {
        for &(k, m) in &q {
            a += d.delay(k, m) as i64;
        }
    }
    let mid = Instant::now();
    for _ in 0..40 {
        for &k in &gone {
            b += d.cancel(k) as i64;
        }
    }
    let end = Instant::now();
    println!(
        "late {a} {}\ncancel {b} {}\nday {}",
        (mid - start).as_nanos(),
        (end - mid).as_nanos(),
        d.sum()
    );
    let mut bits = 0_i64;
    for i in 0..55000 {
        let yes = if i < 50000 {
            d.delay(q[i].0, q[i].1)
        } else {
            d.cancel(gone[i - 50000])
        };
        bits = bits * 2 + yes as i64;
        if i % 50 == 49 {
            println!("bits {bits}");
            bits = 0;
        }
    }
    println!("day {}", d.sum());
}
