#!/usr/bin/env python3
"""The what-if questions in Relva and in SQLite, on one core. Needs Node, Python and gcc, and nothing else of the comparison."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time
import run as peers

HERE = peers.HERE
ROOT = HERE.parent.parent
W = HERE / '.work' / 'sqlite'
SOURCE = 'https://raw.githubusercontent.com/WiseLibs/better-sqlite3/v13.2.0/deps/sqlite3/'
CFLAGS = ['-O3', '-march=native', '-DNDEBUG']
# What sqlite.org/compile.html recommends for speed, where the program allows it.
OPTIONS = ['-DSQLITE_THREADSAFE=0', '-DSQLITE_DEFAULT_MEMSTATUS=0', '-DSQLITE_OMIT_SHARED_CACHE', '-DSQLITE_OMIT_AUTOINIT',
           '-DSQLITE_OMIT_PROGRESS_CALLBACK', '-DSQLITE_OMIT_DEPRECATED', '-DSQLITE_LIKE_DOESNT_MATCH_BLOBS', '-DSQLITE_MAX_EXPR_DEPTH=0']

def sh(*cmd, **more):
    subprocess.run([str(c) for c in cmd], check=True, **more)

# A rollback hides what a question did. So for each flight, late and then cancelled, both print what the data looks like just before it.
INSIDE = """
open_day(40)
fn state() -> int = sum((f.free * 1000 + f.late) * (f.number + 1) for f in Flight where not doomed(f)) + sum(b.worth * (b.flight.number + 1) for b in Booking where not doomed(b))
for i in 0..240 {
  let f = Flight[i]!
  print(attempt { delay(f, 20 + i * 11 % 180); reject state() })
  print(attempt { let lost = cancel(f); reject state() + lost * 0 })
}
"""

def build():
    W.mkdir(parents=True, exist_ok=True)
    for name in ('sqlite3.c', 'sqlite3.h'):
        if not (W / name).exists():
            sh('curl', '-fLsS', '--retry', '3', SOURCE + name, '-o', W / (name + '.tmp'))
            (W / (name + '.tmp')).rename(W / name)
    sh('sha256sum', '-c', HERE / 'sqlite.sha256', cwd=W)
    sh('gcc', *CFLAGS, *OPTIONS, '-I', W, HERE / 'sqlite.c', W / 'sqlite3.c', '-lm', '-o', W / 'sqlite')
    for name, source, tail in (('air', 'airline', 'air-tail'), ('teams', 'teams', 'team-tail')):
        text = (ROOT / f'bench/whatif/{source}.rv').read_text() + (HERE / f'{tail}.rv').read_text()
        (W / f'{name}.rv').write_text(text)
        sh('node', ROOT / 'bin/relva.js', 'build', W / f'{name}.rv', '-o', W / name)

    (W / 'inside.rv').write_text((ROOT / 'bench/whatif/airline.rv').read_text() + INSIDE)
    sh('node', ROOT / 'bin/relva.js', 'build', W / 'inside.rv', '-o', W / 'inside')
    look_inside(W)

def look_inside(where):
    expected = peers.run(W / 'inside').splitlines()
    peers.require(len(expected) == 480 and len(set(expected)) > 240, 'the check itself')
    for case in ('inside', 'inside-sql'):
        peers.require(peers.run(where / 'sqlite', case).splitlines() == expected, f'different data inside a question: {case}')

def measure(engine, case, oracle, teams):
    if engine == 'relva':
        return peers.run_case(case, 'relva', oracle, teams)
    rows = peers.run_case(case, 'sqlite', oracle, teams, 1)
    if engine == 'sqlite, one statement':
        return [row for row in rows if row[0] == 'late']
    return rows

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--rounds', type=int, default=5)
    ap.add_argument('--cpu', type=int, default=min(os.sched_getaffinity(0)))
    ap.add_argument('--out', type=Path, default=HERE / 'local-results' / 'sqlite')
    args = ap.parse_args()
    peers.require(args.rounds >= 1, 'at least one round')
    build()
    peers.W = W
    args.out.mkdir(parents=True, exist_ok=True)
    oracle, teams = json.loads(peers.run('node', HERE / 'oracle.mjs', ROOT)), peers.team_oracle()
    os.sched_setaffinity(0, {args.cpu})
    os.environ.update(OMP_NUM_THREADS='1', OMP_DYNAMIC='FALSE', LC_ALL='C')
    header = (W / 'sqlite3.h').read_text()
    version = header.split('#define SQLITE_VERSION ')[1].split('"')[1]
    cpu = next((line.split(':')[1].strip() for line in open('/proc/cpuinfo') if line.startswith('model name')), 'unknown')
    commit = subprocess.run(['git', '-C', ROOT, 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip() or 'no-git'
    meta = dict(commit=commit, sqlite=version, options=CFLAGS + OPTIONS, processor=cpu, gcc=peers.run('gcc', '--version').splitlines()[0],
                node=peers.run('node', '-v'), cpu=args.cpu, rounds=args.rounds, started=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))
    (args.out / 'metadata.json').write_text(json.dumps(meta, indent=2) + '\n')
    jobs = [('air', 'relva'), ('air', 'sqlite'), ('late-sql', 'sqlite, one statement'), ('teams', 'relva'), ('teams', 'sqlite')]
    rows = []
    for r in range(args.rounds + 1):  # round 0 warms up and doesn't count
        turn = r % len(jobs)
        for place, (case, engine) in enumerate(jobs[turn:] + jobs[:turn]):
            for test, unit, value in measure(engine, case, oracle, teams):
                rows.append(dict(round=r, position=place + 1, case=test, engine=engine, unit=unit, value=value))
        peers.save_csv(args.out / 'samples.csv', rows)
        print(f'Round {r}/{args.rounds} checked', flush=True)
    summary = peers.summarize(rows)
    peers.save_csv(args.out / 'summary.csv', summary)
    for row in summary:
        print('{case:8} {engine:22} {median:10.2f} {unit}  [{q1:.2f}, {q3:.2f}]'.format(**row), flush=True)

if __name__ == '__main__':
    main()
