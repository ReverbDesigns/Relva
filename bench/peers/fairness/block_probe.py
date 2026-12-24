"""One-factor experiment. Modify only a throwaway compiler under .work."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import statistics
import sys
from run_world import BASE, W, call, write
sys.path.insert(0,str(BASE))
from run import run_case

ap=argparse.ArgumentParser()
ap.add_argument('--cpu',type=int,default=min(os.sched_getaffinity(0)))
args=ap.parse_args()
os.sched_setaffinity(0,{args.cpu})
os.environ.update(OMP_NUM_THREADS='1',OMP_DYNAMIC='FALSE',LC_ALL='C')
D=W/'block-probe'
D.mkdir(exist_ok=True)
root=BASE.parents[1]
for name in ('bin','src','runtime'):
    shutil.copytree(root/name,D/name,dirs_exist_ok=True)
shutil.copyfile(root/'package.json',D/'package.json')
os.chdir(D)
base=(root/'src/lower.js').read_text()
driver=Path('air.rv')
driver.write_text((BASE.parent/'whatif/airline.rv').read_text()+(BASE/'air-tail.rv').read_text())
oracle=json.loads(call('node',BASE/'oracle.mjs',root))
sizes=[16,4,1,8,2]
for n in sizes:
    shift=n.bit_length()-1
    loc='sh = heap ? 0 : Math.max'
    if base.count(loc)!=1:raise RuntimeError('compiler changed')
    text=base if n==16 else base.replace(loc, 'sh = heap ? 0 : (c.hid && w === 4) ? %d : Math.max'%shift)
    (D/'src/lower.js').write_text(text)
    src=call('node','bin/relva.js','c',driver)
    widths=dict(re.findall(r'static void undo\$(\S+)\$save\(i32 l0\) \{[^}]*?l3 = rt_list_grow\(l1, (\d+)LL,',src))
    assert len(widths)==10
    assert all(int(v)==(16+((4*n+7)//8)*8 if '$$' in k and not k.endswith('dead') else 32) for k,v in widths.items()), widths
    if n==16:
        original=src
    else:
        assert src!=original
    call('node','bin/relva.js','build',driver,'-o',f'block{n}')
(D/'src/lower.js').write_text(base)
rows=[]
# Two 5x5 rotations in opposite order. Round zero warms up each variant.
for r in range(11):
    order=sizes[:] if r<=5 else sizes[::-1]
    k=(r-1)%5
    for pos,n in enumerate(order[k:]+order[:k]):
        for case,unit,val in run_case('air','block-probe/block'+str(n),oracle,None):
            rows.append(dict(round=r,position=pos+1,block_rows=n,case=case,ns_query=val))
    write(W/'blocks.csv',rows)
    print(r,flush=True)
for n in sorted(sizes):
    vals=[v['ns_query'] for v in rows if v['case']=='cancel' and v['round'] and v['block_rows']==n]
    print(n,statistics.quantiles(vals,n=4,method='inclusive'))

# Repeat the previously selected candidate on fresh samples, with equal
# opportunities to run first. Do not pool these with the five-way sweep.
import random
orders = [[4, 16], [16, 4]] * 20
random.Random(731).shuffle(orders)
paired = []
for r, order in enumerate([[16, 4]] + orders):
    for position, n in enumerate(order, 1):
        for case, _, ns in run_case('air', f'block-probe/block{n}', oracle, None):
            paired.append(dict(round=r, position=position, block_rows=n,
                               case=case, ns_query=ns))
    write(W/'confirm.csv', paired)
for case in ('cancel', 'late'):
    def series(size):
        return [x['ns_query'] for x in paired if x['case'] == case
                and x['round'] and x['block_rows'] == size]
    a, b = series(4), series(16)
    ratios = [x/y for x, y in zip(a, b)]
    print(case, '4 rows', statistics.median(a), '16 rows', statistics.median(b),
          'paired ratios', statistics.quantiles(ratios, n=4, method='inclusive'),
          'lower with four', sum(x < y for x, y in zip(a, b)))
