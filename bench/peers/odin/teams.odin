package main
import "core:fmt"
import "core:time"

Team :: struct {
    no,hours,cost,n: int,
    jobs: [101]int,
}
Job :: struct { team,hours,skill: int }
Roster :: struct {
    t: #soa[]Team,
    j: #soa[]Job,
    len: int,
}
load_jobs :: proc(r:^Roster,k:int) -> int {
    total:=0
    for b in r.t.jobs[k][:r.t.n[k]] {total+=r.j.hours[b]}
    return total
}
quote :: proc(r:^Roster,k,h:int) -> int {
    extra:=r.len
    r.j[extra]=Job{k,h,3}
    r.len+=1
    old,count:=r.t.hours[k],r.t.n[k]
    r.t.jobs[k][count]=extra
    r.t.n[k]+=1
    before,moved:[51]int
    copy(before[:],r.t.jobs[k][:r.t.n[k]])
    r.t.n[k]=0
    n:=0
    for b in before[:count+1] {
        if r.j.skill[b]==1 {
            moved[n]=b
            n+=1
        } else {
            r.t.jobs[k][r.t.n[k]]=b
            r.t.n[k]+=1
        }
    }
    for b in moved[:n] {
        to:=(k*31+r.j.hours[b])%4000
        if to==k {panic("self move")}
        r.j.team[b]=to
        r.t.jobs[to][r.t.n[to]]=b
        r.t.n[to]+=1
        r.t.hours[k]+=r.t.hours[to]-load_jobs(r,to)
    }
    over:=load_jobs(r,k)-r.t.hours[k]
    for n>0 {
        n-=1
        b:=moved[n]
        r.t.n[r.j.team[b]]-=1
        r.j.team[b]=k
    }
    r.t.hours[k],r.t.n[k]=old,count
    copy(r.t.jobs[k][:count],before[:count])
    r.len-=1
    return max(0,over)*75
}
teams :: proc() {
    r:=Roster{make(#soa[]Team,4000),make(#soa[]Job,200001),200000}
    defer delete(r.t)
    defer delete(r.j)
    for k in 0..<4000 {r.t[k]=Team{no=k,hours=20+k*7%41}}
    for i in 0..<r.len {
        k:=i*31%4000
        r.j[i]=Job{k,i*13%9,i%5}
        r.t.jobs[k][r.t.n[k]]=i
        r.t.n[k]+=1
    }
    total:=0
    t0:=time.tick_now()
    for k in 0..<4000 {
        for h in 1..=60 { r.t.cost[k]+=quote(&r,k,h) }
        total+=r.t.cost[k]
    }
    elapsed:=time.tick_since(t0)
    weighted:=0
    for k in 0..<4000 {
        weighted+=(k+1)*r.t.cost[k]
        if r.t.n[k]!=50 || r.t.hours[k]!=20+k*7%41 {panic("team rollback")}
        for i in 0..<50 {
            id:=(k*3871)%4000+i*4000
            if r.t.jobs[k][i]!=id || r.j[id]!=(Job{k,id*13%9,id%5}) {panic("job rollback")}
        }
    }
    fmt.println("teams",total,i64(elapsed))
    fmt.println("jobs",weighted,0)
}
