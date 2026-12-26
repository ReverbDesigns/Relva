"""Instrument separate binaries. No audit code runs in the timed comparison."""
import os
from pathlib import Path
import shutil
import subprocess

BASE = Path(__file__).resolve().parents[1]
W = BASE / '.work'
D = W / 'trial-check'


def insert(path, anchor, code):
    text = path.read_text()
    if text.count(anchor) != 1:
        raise ValueError(f'check {path.name} at {anchor!r}')
    path.write_text(text.replace(anchor, code + '\n' + anchor))


def build_flecs():
    for name in ('peer.c', 'teams.h', 'air.h', 'batch.h'):
        shutil.copy2(BASE / name, D)
    insert(D / 'air.h', '  I a = 0, b = 0, t = ns();', '''
  if (tuned) {
    Flight original[240];
    Booking sold[1440];
    for (int i = 0; i < 240; i++)
      memcpy(&original[i], connections[i].route[0], sizeof(Flight));
    for (int i = 0; i < nbook; i++)
      memcpy(&sold[i], ticket_at[air_slot(bookings[i])], sizeof(Booking));
    for (int i = 0; i < 55000; i++) {
      if (i < 50000) delay_tuned(q[i].k, q[i].m);
      else cancel_tuned(gone[i - 50000]);
      for (int k = 0; k < 240; k++)
        if (memcmp(&original[k], connections[k].route[0], sizeof(Flight))) abort();
      for (int k = 0; k < nbook; k++)
        if (memcmp(&sold[k], ticket_at[air_slot(bookings[k])], sizeof(Booking))) abort();
    }
  }''')
    insert(D / 'teams.h', '  if (pool)\n    jobs[200000] = (Job){0};', r'''
  // Verify every potentially changed team and all its original jobs.
  for (int m = -1; m < p->move; m++) {
    int dest = m < 0 ? k : (31*k + jobs[p->moved[m]-r->first].hours) % 4000;
    Team *a = &r->team[dest];
    if (a->no != dest || a->n != 50 || a->hours != 20 + 7*dest%41) abort();
    I total = 0;
    for (int i = 0; i < 50; i++) {
      int id = dest*3871%4000 + i*4000;
      Job j = jobs[id];
      if (a->jobs[i] != r->first + id || j.team != teams[dest] ||
          j.hours != id*13%9 || j.skill != id%5) abort();
      total += j.hours;
    }
    if (total != r->loads[dest]) abort();
  }
  printf("bill %ld\n", over > 0 ? over * 75 : 0);''')
    subprocess.run(['gcc', '-O2', '-std=gnu11', '-I', W, 'peer.c', W/'flecs.o',
                    '-lm', '-lpthread', '-ldl', '-o', 'flecs'], cwd=D, check=True)


def build_bevy():
    shutil.copytree(BASE/'bevy', D/'crate', dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns('target'))
    src = D/'crate/src'
    for component in ('Flight', 'Ticket'):
        insert(src/'air.rs', f'struct {component} {{', '#[derive(Clone, PartialEq)]')
    insert(src/'air.rs', '    let (a, b, late, cancel) = if tuned {', '''
    if tuned {
        d.batch(|v| {
            let flights = v.flights.to_vec();
            let tickets = v.tickets.to_vec();
            for i in 0..55000 {
                if i < 50000 { v.delay(q[i].0,q[i].1); }
                else { v.cancel(gone[i-50000]); }
                assert!(v.flights == flights.as_slice());
                assert!(v.tickets == tickets.as_slice());
            }
        });
    }''')
    insert(src/'teams.rs', '        cost\n    }\n}', '''
        for dest in std::iter::once(k).chain(idx.moved.iter().map(|b| {
            let j = &self.jobs[(b.index_u32()-self.first) as usize];
            (k*31 + j.hours as usize)%4000
        })) {
            let a = &self.teams[dest];
            assert_eq!((a.no,a.jobs.len(),a.hours),(dest,50,20+(7*dest%41) as i64));
            let mut total = 0;
            for (i,b) in a.jobs.iter().enumerate() {
                let id = dest*3871%4000 + i*4000;
                let j = &self.jobs[id];
                assert_eq!(b.index_u32(),self.first + id as u32);
                assert_eq!((j.team,j.hours,j.skill),
                    (self.ids[dest],(id*13%9) as i64,(id%5) as i64));
                total += j.hours;
            }
            assert_eq!(total,self.loads[dest]);
        }
        println!("bill {cost}");''')
    subprocess.run(['cargo', 'build', '--locked', '--offline', '--release',
                    '--manifest-path', D/'crate/Cargo.toml', '--target-dir', D/'target'],
                   env=dict(os.environ, RUSTFLAGS='-C target-cpu=native'), check=True)
    shutil.copy2(D/'target/release/relva-bevy', D/'bevy')


def bills():
    # Independent per-question oracle. Compute each base roster once.
    jobs = [[] for _ in range(4000)]
    for i in range(200000):
        jobs[31*i % 4000].append((13*i % 9, i % 5))
    loads = [sum(h for h, _ in group) for group in jobs]
    for k, group in enumerate(jobs):
        used, free, added = loads[k], 20+7*k % 41, {}
        for h, skill in group:
            if skill == 1:
                to = (31*k+h) % 4000
                used -= h
                added[to] = added.get(to, 0)+h
                free += 20+7*to % 41-loads[to]-added[to]
        for h in range(1, 61):
            yield 75*max(0, used+h-free)


if __name__ == '__main__':
    D.mkdir(parents=True, exist_ok=True)
    build_flecs()
    build_bevy()
    expected = list(bills())
    for engine in ('flecs', 'bevy'):
        subprocess.run([D/engine, 'air-tuned'], stdout=subprocess.DEVNULL, check=True)
        print(engine, '55000 restored days')
        for variant in ('teams-tuned', 'teams-pool'):
            out = subprocess.check_output([D/engine, variant], text=True)
            actual = [int(s[5:]) for s in out.splitlines() if s.startswith('bill ')]
            if actual != expected:
                raise ValueError((engine, variant, 'individual costs disagree'))
            print(engine, variant, len(actual), 'bills and restored rosters')
