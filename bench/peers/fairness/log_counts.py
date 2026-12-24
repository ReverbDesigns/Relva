"""Count emitted bookkeeping operations on the warmed airline decision stream.
Run outside all timed trials. Deliberately refuses unfamiliar compiler output.
"""
import json
import os
from pathlib import Path
import re
import subprocess
from run_world import BASE, W, call

os.chdir(W)
Path('trace.rv').write_text((BASE.parent/'whatif/airline.rv').read_text()+(BASE/'air-tail.rv').read_text())
src=call('node',BASE.parents[1]/'bin/relva.js','c','trace.rv')
def once(s,a,b):
    if s.count(a)!=1:raise ValueError(a)
    return s.replace(a,b)
src='static long long snap[10], grow[10], delay_n, cancel_n, walk, copies, moves; static int trace;\n'+src
src=once(src,'static i32 f4_late_is_fine(i64 l0, i64 l1, i64 l2) {',
    'static i32 f4_late_is_fine(i64 l0, i64 l1, i64 l2) {trace=(++delay_n>2000000);')
src=once(src,'static i32 f5_cancelling_is_fine(i64 l0, i64 l1) {',
    'static i32 f5_cancelling_is_fine(i64 l0, i64 l1) {trace=(++cancel_n>200000);')
start=src.index('static i64 f3_cancel$u(u32 l0) {')
a,b=src[:start],src[start:]
for anchor,stmt in [('l8 = rt_list_grow(l2, 4LL,','copies+=trace;'),('l17 = COL(Flight$group4)[(i64)l16].c10;','walk+=trace;'),('tb$Booking$flight$set$u(l36, l35);','moves+=trace;')]:
    b=once(b,anchor,stmt+anchor)
src=a+b
entries={}
for idx,m in enumerate(re.finditer(r'static void undo\$(\S+)\$save\(i32 l0\) \{[^}]*?l3 = rt_list_grow\(l1, (\d+)LL,',src)):
    name=m[1]
    entries[name]=int(m[2])
    block=m[0].replace('{','{snap[%d]+=trace;'%idx,1).replace('l3 = rt_list_grow','grow[%d]+=trace; l3 = rt_list_grow'%idx)
    src=once(src,m[0],block)
if len(entries)!=10: raise RuntimeError('expected ten undo streams')
src=once(src,'  rt_flush();',r"""
  rt_flush();
  fprintf(stderr,"%lld %lld %lld %lld %lld\n",delay_n,cancel_n,walk,copies,moves);
  for(int k=0;k<10;k++)fprintf(stderr,"%lld %lld\n",snap[k],grow[k]);
""")
Path('trace.c').write_text(src+'\n')
subprocess.run('gcc -O3 -march=native -fopenmp -fwrapv -fno-math-errno -ffp-contract=off -fstack-clash-protection -o trace trace.c -lm'.split(),check=True)
out=subprocess.run(['./trace'],env=dict(os.environ,OMP_NUM_THREADS='1'),text=True,capture_output=True,check=True)
oracle=json.loads(call('node',BASE/'oracle.mjs',BASE.parents[1]))
values=[int(row.split()[1]) for row in out.stdout.splitlines() if row.startswith('bits ')]
days=[int(row.split()[1]) for row in out.stdout.splitlines() if row.startswith('day ')]
if oracle['words']!=values or days!=[oracle['day']]*3: raise ValueError('trace changed output')
head,*lines=out.stderr.splitlines()
late,cancel,walk,grows,moves=map(int,head.split())
if (late,cancel)!=(2050000,205000) or len(lines)!=10: raise RuntimeError(head)
result={'late':{'n':50000},'cancel':{'n':5000,'candidate_visits':walk,'passenger_list_grow_calls':grows,'rebookings':moves}}
for (name,stride),line in zip(entries.items(),lines):
    saves,expands=map(int,line.split())
    group=result['late' if name=='Flight$late' else 'cancel']
    group.setdefault('streams',{})[name]={'saves':saves,'stride_bytes':stride,'log_growths':expands}
for group in result.values():
    events=group['streams'].values()
    group['entries_per_query']=sum(x['saves'] for x in events)/group['n']
    group['log_bytes_per_query']=sum(x['saves']*x['stride_bytes'] for x in events)/group['n']
    group['link_index_bytes_per_query']=sum(x['saves']*x['stride_bytes'] for k,x in group['streams'].items() if '$$' in k and '$$dead' not in k)/group['n']
print(json.dumps(result,indent=2))
Path('trace.json').write_text(json.dumps(result,indent=2)+'\n')
