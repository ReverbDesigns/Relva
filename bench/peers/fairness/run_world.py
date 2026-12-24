"""Run one complete, position-balanced block of single-CPU world trials."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import platform
import random
import statistics
import subprocess
import time

BASE = Path(__file__).resolve().parents[1]
W = BASE / ".work"
CASES = {
    "relva": "relva", "odin": "odin world", "arena": "world",
    "dense": "world_expert", "reuse": "world_reuse",
    "bevy": "bevy world", "bevy-batch": "bevy batch",
    "bevy-chunk": "bevy chunk", "bevy-cache": "bevy cache",
    "flecs": "flecs world", "flecs-batch": "flecs batch", "flecs-cache": "flecs cache",
}
EXPECTED = "388670 122058 18496797 499.477"
EXTRA = "extra 10742104425008237 499.122"

if not (W / "odin").exists():  # build.sh leaves it out where it is not installed
    del CASES["odin"]

def call(*cmd):
    return subprocess.check_output(cmd, text=True, timeout=120).strip()

def trial(case):
    exe,*args = CASES[case].split()
    lines = call(W / exe, *args).splitlines()
    if lines[0] != EXPECTED or (args and lines[2] != EXTRA):
        raise RuntimeError((case, lines))
    return float(lines[1].split()[1])/200

def write(path, rows):
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)

def schedule():
    # Williams design. Each ordered pair occurs once at adjacent positions.
    keys = list(CASES)
    rng = random.Random(4096)
    rng.shuffle(keys)
    n = len(keys)
    steps = [0]+[(i+1)//2 if i%2 else -(i//2) for i in range(1,n)]
    yield rng.sample(keys,n)
    for r in range(n):
        yield [keys[(r+s)%n] for s in steps]

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cpu", type=int, default=min(os.sched_getaffinity(0)))
    cli.add_argument("--out", type=Path, default=BASE/"local-results"/"world-audit")
    args = cli.parse_args()
    os.sched_setaffinity(0,{args.cpu})
    os.environ.update(OMP_NUM_THREADS="1",OMP_DYNAMIC="FALSE",LC_ALL="C")
    args.out.mkdir(parents=True,exist_ok=True)
    cpu = {}
    for chunk in Path('/proc/cpuinfo').read_text().split('\n\n'):
        info = {k.strip():v.strip() for line in chunk.splitlines() if ':' in line for k,v in [line.split(':',1)]}
        if info.get('processor') == str(args.cpu):
            cpu={k:info.get(k) for k in ('model name','cpu MHz','processor','cpu family','model','stepping')}
    meta=dict(cpu=cpu, platform=platform.platform(), revision=call('git','-C',BASE,'rev-parse','HEAD'),
        timestamp=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime()), tools=[
            call('rustc','-V'),*([call('odin','version')] if 'odin' in CASES else []),call('gcc','--version').splitlines()[0],call('node','-v')],
        input_sha256=hashlib.sha256((BASE.parent/'world.rv').read_bytes()).hexdigest(),
        binaries={e:hashlib.sha256((W/e).read_bytes()).hexdigest() for e in sorted({a.split()[0] for a in CASES.values()})},
        expected=[EXPECTED,EXTRA], timing='ms per 200-frame loop divided by 200', warmups=1, rounds=len(CASES))
    (args.out/'environment.json').write_text(json.dumps(meta,indent=2)+'\n')
    guard=call(W/'check').splitlines()
    if guard[0]!=EXPECTED or guard[2]!=EXTRA:
        raise RuntimeError(guard)
    rows=[]
    for r,order in enumerate(schedule()):
        for idx, case in enumerate(order):
            value=trial(case)
            if not value>0:
                raise RuntimeError((case,value))
            rows.append(dict(round=r,position=idx+1,case=case,ms_frame=value))
        write(args.out/'trials.csv',rows)
        print("Checked",r,"of",len(CASES),"measured rounds",flush=True)
    t={c:[v['ms_frame'] for v in rows if v['round'] and v['case']==c] for c in CASES}
    summary=[]
    for key,values in t.items():
        q1,med,q3=statistics.quantiles(values,n=4,method='inclusive')
        summary.append(dict(case=key,n=len(values),median_ms=med,p25=q1,p75=q3,
            time_over_relva=med/statistics.median(t['relva']),
            relva_faster_rounds=sum(b<a for a,b in zip(values,t['relva']))))
    write(args.out/'medians.csv',summary)
    for row in summary:
        print('{case:14s} {median_ms:6.3f}  {time_over_relva:.2f}x'.format(**row))
if __name__=="__main__":
    main()
