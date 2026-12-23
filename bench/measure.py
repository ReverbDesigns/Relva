#!/usr/bin/env python3
"""Builds every benchmark, runs all versions in turn (so slow moments hit everyone), and keeps the best time of each.
   python3 bench/measure.py [rounds]      writes bench/results.json. On a shared machine, use 41 rounds or more"""
import json, os, re, subprocess, sys, time, tempfile
here = os.path.dirname(os.path.abspath(__file__)); rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 9; tmp = tempfile.mkdtemp()
RUST = '--edition 2021 -C opt-level=3 -C target-cpu=native -C codegen-units=1 -C panic=abort -A warnings'.split()
def lines(src): return sum(1 for l in src.splitlines() if l.strip() and not l.strip().startswith('//'))
def tokens(src): return len(re.findall(r'"(?:\\.|[^"\\])*"|[A-Za-z_]\w*|\d[\w.]*|[^\s\w]', re.sub(r'//.*', '', src)))
out = {}
for f in sys.argv[2:] or ['particles', 'trees', 'graph', 'world', 'words', 'sieve', 'nbody']:
    v = {}
    for kind, src in (('verdigris', f'{here}/{f}.vg'), ('rust', f'{here}/rust/{f}.rs'), ('rust_expert', f'{here}/rust/{f}_expert.rs')):
        if not os.path.exists(src): continue
        exe = f'{tmp}/{f}_{kind}'; cmd = ['node', f'{here}/../bin/vg.js', 'build', src, '-o', exe] if kind == 'verdigris' else ['rustc', *RUST, '-o', exe, src]
        t = time.time(); subprocess.run(cmd, check=True); text = open(src).read(); v[kind] = dict(build=round(time.time() - t, 2), tokens=tokens(text), exe=exe, times=[], mem=[], out=None)
    for r in range(rounds):
        for kind, x in v.items():
            rd, wr = os.pipe(); pid = os.fork()
            if pid == 0: os.dup2(wr, 1); os.close(rd); os.execv(x['exe'], [x['exe']])
            os.close(wr); text = b''
            while (b := os.read(rd, 65536)): text += b
            os.close(rd); _, status, ru = os.wait4(pid, 0); assert status == 0, (f, kind, status); text = text.decode()
            x['times'].append(float(re.search(r'time ([\d.]+)', text).group(1))); x['mem'].append(ru.ru_maxrss / 1024); x['out'] = re.sub(r'time .*', '', text).split()
    ref = v['verdigris']['out']
    for kind, x in v.items():
        assert x['out'] == ref, (f, kind, x['out'], ref); x['ms'] = min(x['times']); x['median'] = sorted(x['times'])[len(x['times']) // 2]; x['mb'] = round(min(x['mem']), 1); del x['exe'], x['times'], x['mem'], x['out']
    out[f] = v; print(f'{f:10}', '  '.join(f"{k} {x['ms']:.0f} ms (median {x['median']:.0f}) {x['mb']:.0f} MB, {x['tokens']} tokens, build {x['build']} s" for k, x in v.items()), flush=True)
json.dump(out, open(f'{here}/results.json', 'w'), indent=1)
