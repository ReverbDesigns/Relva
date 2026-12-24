package main
import "core:fmt"
import "core:time"
import "core:os"

N :: 200_000
V :: [2]f32
Unit :: struct {
    pos, vel: V,
    hp, id, name_id, team: i64,
    target: i32,
}
Rng :: struct {seed, made: i64, recent: [4096]i32}

roll :: proc(r: ^Rng, n: i64) -> i64 {
    r.seed = (r.seed*1103515245 + 12345) & 0x7fffffff
    return (r.seed>>8)%n
}
spawn :: proc(u: #soa[]Unit, i: int, r: ^Rng) {
    x := f32(roll(r, 1000))
    y := f32(roll(r, 1000))
    hp := roll(r, 300)+1
    who := roll(r, 4096)
    u[i] = Unit{{x,y}, {}, hp, r.made, 0, r.made%4, r.recent[who]}
    r.recent[r.made%4096] = i32(i)
    r.made += 1
}

// Keep survivor order. Map all dense links, including the spawn ring.
// Each contiguous block of live units is moved once.
sweep :: proc(u: #soa[]Unit, r: ^Rng, dead: []int, remap: []i32) {
    if len(dead)==0 {return}
    k := 0
    for i in 0..<N {
        if k<len(dead) && dead[k]==i {
            remap[i] = -1
            k += 1
        } else {remap[i] = i32(i-k)}
    }
    for &t in u.target {if t>=0 {t=remap[t]}}
    for &t in r.recent {if t>=0 {t=remap[t]}}
    for d, j in dead {
        end := j+1<len(dead) ? dead[j+1] : N
        if end>d+1 { copy(u[d-j:], u[d+1:end]) }
    }
}

game :: proc() {
    u := make(#soa[]Unit,N)
    defer delete(u)
    dead := make([]int,N)
    defer delete(dead)
    remap := make([]i32,N)
    defer delete(remap)
    r := Rng{seed=7}
    for &t in r.recent {t= -1}
    for i in 0..<N {spawn(u,i,&r)}
    start := time.tick_now()
    for frame in 0..<200 {
        for t,i in u.target {
            if t>=0 {u.vel[i] += (u.pos[t]-u.pos[i])*0.001}
        }
        for i in 0..<N { u.pos[i] += u.vel[i]*0.1 }
        n := 0
        for &h,i in u.hp {
            h -= 1
            if h<=0 {dead[n]=i; n+=1}
        }
        sweep(u,&r,dead[:n],remap)
        for i in N-n..<N {spawn(u,i,&r)}
    }
    elapsed := time.tick_since(start)
    sx, sy := f64(0), f64(0)
    links,hp,edges := 0,i64(0),i64(0)
    for t,i in u.target {
        if t>=0 {links+=1;edges+=(u.id[i]+1)*(u.id[t]+1)}
        hp += u.hp[i]
        sx += f64(u.pos[i][0])
        sy += f64(u.pos[i][1])
    }
    fmt.printf("%d %d %d %.3f\ntime %.4f ms\nextra %d %.3f\n",r.made,links,hp,sx/N,f64(elapsed)/1e6,edges,sy/N)
}

main :: proc(){
    if os.args[1]=="world" {game()} else if os.args[1]=="air" {air()} else if os.args[1]=="teams" {teams()} else {panic("bad case")}
}
