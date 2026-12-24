"""Separate validation builds. Compare every live unit by immutable birth ID."""
from pathlib import Path
import csv
import hashlib
import os
import shutil
import struct
import subprocess
from run_world import BASE, W, CASES

D=W/'row-check'
D.mkdir(exist_ok=True)
os.chdir(D)
os.environ.update(RUSTFLAGS='-C target-cpu=native',OMP_NUM_THREADS='1')
CC=['gcc','-O3','-march=native','-ffp-contract=off','-std=gnu11','-DNDEBUG']
ROW=struct.Struct('<qqqqqffff')
CROW="""
struct row {int64_t id, target, hp, name, team; float x,y,vx,vy;};
_Static_assert(sizeof(struct row)==56,"row stride");
FILE *file=fopen("units.bin","wb"); if(!file)abort();
"""
RUST="""
let mut dump=Vec::with_capacity(200000*56);
let mut record=|id:i64,target:i64,hp:i64,name:i64,team:i64,x:f32,y:f32,vx:f32,vy:f32|{
    for n in [id,target,hp,name,team] { dump.extend(n.to_le_bytes()); }
    for n in [x,y,vx,vy] { dump.extend(n.to_le_bytes()); }
};
"""
END='\nstd::fs::write("units.bin",dump).unwrap();\n'
def insert(s,anchor,extra):
    if s.count(anchor)!=1: raise RuntimeError('check changed source at '+anchor)
    return s.replace(anchor,extra+'\n'+anchor)

def build(*cmd):
    subprocess.run(cmd,check=True)

def build_control():
    src=subprocess.check_output(['node',BASE.parents[1]/'bin/relva.js','c',BASE.parent/'world.rv'],text=True)
    src=insert(src,'  rt_flush();',CROW+"""
    for(int i=0;i<n$Unit;i++){
        u32 ti=Unit$target[i];
        if(ti!=UINT32_MAX && ti>=(u32)n$Unit)abort();
        struct row out={Unit$id[i],ti==UINT32_MAX?-1:Unit$id[ti],Unit$hp[i],
          Unit$name_id[i],Unit$team[i],Unit$group0[i].c0,Unit$group0[i].c1,Unit$vel$x[i],Unit$vel$y[i]};
        fwrite(&out,sizeof out,1,file);
    }
    fclose(file);
    """)
    Path('relva.c').write_text(src)
    build(*CC,'-fopenmp','-fwrapv','-fno-math-errno','-fstack-clash-protection','-o','relva','relva.c','-lm')

def build_flecs():
    src=insert((BASE/'peer.c').read_text(),'  ecs_query_fini(chase);', CROW+"""
    it=ecs_query_iter(w,chase);
    while(ecs_query_next(&it)){
        for(int j=0;j<it.count;j++){
            E e=it.entities[j],to=ecs_get(w,e,Target)->e;
            const Info *a=ecs_get(w,e,Info);
            const Pos *p=ecs_get(w,e,Pos); const Vel *v=ecs_get(w,e,Vel);
            I target=to && ecs_is_alive(w,to)?ecs_get(w,to,Info)->id:-1;
            struct row out={a->id,target,ecs_get(w,e,Hp)->hp,a->name_id,a->team,p->x,p->y,v->x,v->y};
            fwrite(&out,sizeof out,1,file);
        }
    }
    fclose(file);
    """)
    Path('fleet.c').write_text(src)
    build(*CC,'-I',W,'-I',BASE,'fleet.c',W/'flecs.o','-lm','-lpthread','-ldl','-o','flecs')

def build_bevy():
    shutil.copytree(BASE/'bevy','crate',dirs_exist_ok=True,ignore=shutil.ignore_patterns('target'))
    src=Path('crate/src/main.rs')
    src.write_text(insert(src.read_text(),'    assert_eq!(totals.5, 200000);',RUST+"""
    for (p,v,h,t,a) in world.query::<(&Pos,&Vel,&Hp,&Target,&Info)>().iter(&world) {
        let target=t.0.and_then(|e|world.get::<Info>(e)).map_or(-1,|i|i.id);
        record(a.id,target,h.0,a.name_id,a.team,p.0,p.1,v.0,v.1);
    }
    """+END))
    build('cargo','build','--locked','--release','--offline','--manifest-path','crate/Cargo.toml','--target-dir',W/'target')
    shutil.copy2(W/'target/release/relva-bevy','bevy')

def build_rust():
    for name,path in [('world',BASE.parent/'rust/world.rs'),('world_expert',BASE.parent/'rust/world_expert.rs'),('world_reuse',BASE/'fairness/world_reuse.rs')]:
        snap="""for u in units() {
            let to=u.target.and_then(|id|w.get(id)).map_or(-1,|other|other.id);
            record(u.id,to,u.hp,u.name_id,u.team,u.pos.x,u.pos.y,u.vel.x,u.vel.y);
        }""" if name=='world' else """for i in 0..u.len(){
            let to=if u.target[i]==NONE {-1} else {u.id[u.target[i] as usize]};
            record(u.id[i],to,u.hp[i],u.name_id[i],u.team[i],u.pos[i].x,u.pos[i].y,u.vx[i],u.vy[i]);
        }"""
        source=insert(path.read_text(),'println!("time ',RUST+snap+END)
        Path(name+'.rs').write_text(source)
        build('rustc','--edition','2021','-C','opt-level=3','-C','target-cpu=native','-C','codegen-units=1','-C','panic=abort','-A','warnings','-o',name,name+'.rs')

def build_odin():
    shutil.copytree(BASE/'odin','data',dirs_exist_ok=True)
    src=Path('data/world.odin')
    s=insert(src.read_text(),'import "core:os"','import "core:mem"')
    s=insert(s,'    sx, sy :=',"""
    Row :: struct { id, target, hp, name, team: i64, x,y,vx,vy:f32 }
    rows := make([]Row,N)
    defer delete(rows)
    for t,i in u.target {
        dest := t>=0 ? u.id[t] : i64(-1)
        rows[i]=Row{u.id[i],dest,u.hp[i],u.name_id[i],u.team[i],u.pos[i][0],u.pos[i][1],u.vel[i][0],u.vel[i][1]}
    }
    if os.write_entire_file("units.bin", mem.slice_to_bytes(rows)) != nil {panic("write")}
    """)
    src.write_text(s)
    build('odin','build','data','-build-mode:obj','-out:odin.o','-o:speed','-microarch:native')
    build('gcc','-no-pie','odin.o','-o','odin','-lm','-lpthread','-ldl')

def snapshot(cmd):
    f=Path('units.bin')
    f.unlink(missing_ok=True)
    exe,*args=cmd.split()
    subprocess.run([D/exe,*args],check=True,stdout=subprocess.DEVNULL,timeout=120)
    blob=f.read_bytes()
    f.unlink()
    if len(blob)!=200000*ROW.size: raise ValueError((cmd,len(blob)))
    rows=[blob[i:i+ROW.size] for i in range(0,len(blob),ROW.size)]
    rows.sort(key=lambda r:int.from_bytes(r[:8],'little'))
    if len({r[:8] for r in rows})!=200000: raise ValueError('duplicate unit IDs')
    return rows

if __name__=='__main__':
    build_control()
    if 'odin' in CASES:
        build_odin()
    build_rust()
    build_flecs()
    build_bevy()
    ref=snapshot(CASES['relva'])
    with (W/'row-results.csv').open('w') as out:
        writer=csv.writer(out,lineterminator='\n')
        writer.writerow(['case','rows','different','sha256'])
        for name,cmd in CASES.items():
            rows=ref if name=='relva' else snapshot(cmd)
            count=sum(a!=b for a,b in zip(ref,rows))
            digest=hashlib.sha256(b''.join(rows)).hexdigest()
            print(name,count,digest[:12],flush=True)
            writer.writerow([name,len(rows),count,digest])
            if count:
                a,b=next((a,b) for a,b in zip(ref,rows) if a!=b)
                raise ValueError((name,ROW.unpack(a),ROW.unpack(b)))
