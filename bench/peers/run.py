#!/usr/bin/env python3
"""Same-host native peer comparison. See README.md for protocol and limitations."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import random
import re
import statistics as stats
import subprocess
import time

HERE = Path(__file__).resolve().parent
W = HERE / '.work'
PEERS = ['relva', 'bevy', 'flecs'] + (['odin'] if (W/'odin').exists() else [])
AIR = PEERS + ['relva-tuned', 'bevy-tuned', 'flecs-tuned']
JOBS = [('world', PEERS+['world', 'world_expert']), ('air', AIR),
        ('teams', AIR + ['bevy-pool', 'flecs-pool'])]
OUTPUT = '388670 122058 18496797 499.477'
LINKS = 'extra 10742104425008237 499.122'

def require(ok, label):
    if not ok:
        raise ValueError(label)

def team_oracle():
    # Evaluate loads mathematically, independently of all four rollback logs.
    jobs = [[] for _ in range(4000)]
    for i in range(200000):
        jobs[i*31%4000].append((13*i%9, i%5))
    loads = [sum(h for h, _ in row) for row in jobs]
    capacity = [20 + 7*k%41 for k in range(4000)]
    total = weighted = 0
    for k,row in enumerate(jobs):
        added, source, room = {}, loads[k], capacity[k]
        for h,skill in row:
            if skill != 1:
                continue
            dst = (31*k+h)%4000
            require(dst != k,'fixture assumes no moves back to source')
            source -= h
            added[dst] = added.get(dst,0)+h
            room += capacity[dst]-loads[dst]-added[dst]
        bill = sum(75*max(0,source+h-room) for h in range(1,61))
        total += bill
        weighted += (k+1)*bill
    return total, weighted

def run(*cmd):
    return subprocess.check_output(cmd, text=True, timeout=150).strip()

def run_case(case, engine, oracle, teams, rounds=40):
    if engine in ('relva','world','world_expert'):
        argv = [W/(engine if case=='world' else case)]
    elif engine=='relva-tuned':
        argv = [W/f'{case}-tuned']
    else:
        binary, dash, variant = engine.partition('-')
        argv = [W/binary, case + dash + variant]
    text = run(*argv)
    lines = text.splitlines()
    if case == 'world':
        require(lines[0]==OUTPUT,(argv,lines[0]))
        if engine in ('bevy','odin','flecs'):
            require(lines[2]==LINKS,(argv,lines[2]))
        return [('world','ms',float(lines[1].split()[1]))]
    if case == 'teams':
        expected, weighted=teams
        require(lines[1]==f'jobs {weighted} 0',(argv,lines))
        if engine in ('relva','relva-tuned'):
            require(int(lines[0].split()[-1])==expected,(argv,lines))
            # The original program prints whole ms and whole ns per question.
            ms=int(re.search(r'(\d+) ns each',lines[0])[1])*240000/1e6
        else:
            _,score,ns=lines[0].split()
            require(int(score)==expected,(argv,lines))
            ms=int(ns)/1e6
        return [('teams','ms',ms)]
    for idx in (0,3,-1):
        require(lines[idx]==f"day {oracle['day']}",(argv,idx,lines[idx]))
    words=[int(s.split()[1]) for s in lines[4:-1]]
    require(words==oracle['words'],(argv,'different airline decisions'))
    out=[]
    for idx,key,n in [(1,'late',50000),(2,'cancel',5000)]:
        name,score,ns=lines[idx].split()
        require(name==key and int(score)==oracle[key]*rounds,(argv,lines[idx]))
        out.append((key,'ns/query',int(ns)/(rounds*n)))
    return out

def summarize(rows):
    groups={}
    for row in rows:
        if row['round']>0:
            key=row['case'],row['engine'],row['unit']
            groups.setdefault(key,[]).append(row['value'])
    results=[]
    for (case,engine,unit),xs in groups.items():
        if len(xs)>1:
            q1,_,q3=stats.quantiles(xs,n=4,method='inclusive')
        else:
            q1=q3=xs[0]
        results.append(dict(case=case,engine=engine,unit=unit,n=len(xs),
                       median=stats.median(xs),q1=q1,q3=q3,min=min(xs),max=max(xs)))
    return sorted(results,key=lambda row:(row['case'],row['median']))

def save_csv(path,rows):
    with path.open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(rows[0]),lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)

def paired_order(rng, engines):
    # Randomize positions within a pair. Original before its variants in odd
    # rounds, exact reverse in even rounds, including the Relva position.
    result = rng.sample(engines, len(engines))
    for base in ('relva', 'bevy', 'flecs'):
        i = result.index(base)
        j = next(j for j, e in enumerate(result) if e.split('-')[0] == base)
        result[i], result[j] = result[j], result[i]
    return result

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--rounds',type=int,default=12)
    ap.add_argument('--cpu',type=int,default=min(os.sched_getaffinity(0)))
    ap.add_argument('--out',type=Path,default=HERE/'local-results')
    ap.add_argument('--skip-js',action='store_true')
    args=ap.parse_args()
    require(args.rounds>=1,'at least one round')
    dest=args.out
    dest.mkdir(parents=True,exist_ok=True)
    os.sched_setaffinity(0,{args.cpu})
    os.environ.update(OMP_NUM_THREADS='1',OMP_DYNAMIC='FALSE',LC_ALL='C')
    root=(W/'root').read_text().strip()
    oracle=json.loads(run('node',HERE/'oracle.mjs',root))
    teams=team_oracle()
    check=run(W/'check').splitlines()
    require(check[0]==OUTPUT and check[2]==LINKS,check)
    meta=dict(commit=(W/'commit').read_text().strip(),versions=(W/'versions').read_text().splitlines(),
        inputs=(W/'inputs').read_text().splitlines(),cpu=args.cpu,rounds=args.rounds,
        started=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),world=OUTPUT,
        world_extra=LINKS,teams=teams,air={k:oracle[k] for k in ('day','late','cancel')},seed=4096)
    meta['order'] = 'what-if: randomized original-first, reverse every even round'
    meta['sources'] = {str(p.relative_to(HERE)): hashlib.sha256(p.read_bytes()).hexdigest()
                       for pattern in ('run.py','build.sh','*.rv','*.h','peer.c','bevy/src/*.rs','bevy/Cargo.*')
                       for p in sorted(HERE.glob(pattern))}
    meta['binaries'] = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                        for p in (W/name for name in ['bevy','flecs','air','teams','air-tuned','teams-tuned'])}
    (dest/'metadata.json').write_text(json.dumps(meta,indent=2)+'\n')
    rng=random.Random(meta['seed'])
    rows=[]
    order={}
    for r in range(args.rounds+1):
        cases=JOBS.copy()
        rng.shuffle(cases)
        for case,engines in cases:
            if case != 'world':
                if r == 0:
                    order[case] = rng.sample(engines, len(engines))
                elif r % 2:
                    order[case] = paired_order(rng, engines)
                else:
                    order[case].reverse()
            elif r<=1 or (r-1)%len(engines)==0:
                order[case]=rng.sample(engines,len(engines))
            for index,engine in enumerate(order[case]):
                for test,unit,value in run_case(case,engine,oracle,teams):
                    require(value>0,(test,engine,value))
                    rows.append(dict(round=r,position=index+1,case=test,engine=engine,unit=unit,value=value))
            if case == 'world':
                order[case]=order[case][1:]+order[case][:1]
        save_csv(dest/'samples.csv',rows)
        print(f'Round {r}/{args.rounds} checked',flush=True)
    summary=summarize(rows)
    save_csv(dest/'summary.csv',summary)
    for row in summary:
        print('{case:8} {engine:14} {median:9.2f} {unit}  [{q1:.2f}, {q3:.2f}]'.format(**row),flush=True)
    if not args.skip_js:
        js=json.loads(run('node',HERE/'node.mjs',root))
        for key in ['late','cancel']:
            require(js[key]['fine']==oracle[key],key)
        (dest/'node.json').write_text(json.dumps(js,indent=2)+'\n')
        print('Node / Wasm reference also passed.')
if __name__=='__main__':
    main()
