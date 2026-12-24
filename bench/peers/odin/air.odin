package main
import "core:time"
import "core:fmt"
import "base:intrinsics"

Flight :: struct {
    city, leaves, lands, free, late, next, count: int,
    passengers: [16]int,
    cancelled: bool,
}
Ticket :: struct {flight, worth: int}
Day :: struct {
    f: #soa[240]Flight,
    b: #soa[1440]Ticket,
    cities: [8][30]int,
}

open_day :: proc(d: ^Day) {
    counts: [8]int
    nb := 0
    for p in 0..<40 {
        for l in 0..<6 {
            k, c := p*6+l, (p+l)%8
            dep := 360+p*7%50+l*125
            d.f[k] = Flight{city=c,leaves=dep,lands=dep+95,free=(p*5+l*3)%7,next=l<5 ? k+1 : -1,count=4+(p+l)%5}
            d.cities[c][counts[c]] = k
            counts[c] += 1
            for j in 0..<d.f.count[k] {
                d.b[nb] = Ticket{k,80+(p*31+l*17+j*41)%300}
                d.f.passengers[k][j]=nb
                nb+=1
            }
        }
    }
}

day_sum :: proc(d: ^Day) -> int {
    n := 0
    for i in 0..<240 {
        n += i*31+d.f.free[i]*7+d.f.late[i]*13+d.f.count[i]*101+(d.f.cancelled[i] ? 1_000_000 : 0)
        for j in 0..<d.f.count[i] {
            if d.b.flight[d.f.passengers[i][j]]!=i {panic("ticket owner")}
        }
    }
    for b,i in d.b.flight {n += (b+1)*d.b.worth[i]}
    return n
}
delay_trial :: proc(d:^Day,k,minutes:int) -> bool {
    old: [6]int
    touched: [6]int
    i,m,n := k,minutes,0
    for i>=0 && m>0 {
        touched[n]=i
        old[n]=d.f.late[i]
        d.f.late[i]=m
        n+=1
        next:=d.f.next[i]
        if next>=0 {m=d.f.lands[i]+m+30-d.f.leaves[next]}
        i=next
    }
    lost:=0
    i=k
    for i>=0 && d.f.late[i]>0 {
        lost+=d.f.late[i]
        i=d.f.next[i]
    }
    for n>0 {
        n-=1
        d.f.late[touched[n]]=old[n]
    }
    return lost<=200
}
cancel_trial :: proc(d:^Day,k:int) -> bool {
    lost:=0
    n:=d.f.count[k]
    d.f.count[k]=0
    for j in 0..<n {
        b:=d.f.passengers[k][j]
        dest:= -1
        for g in d.cities[d.f.city[k]] {
            if d.f.leaves[g]>d.f.leaves[k] && d.f.free[g]>0 {dest=g;break}
        }
        if dest>=0 {
            d.f.free[dest]-=1
            d.f.passengers[dest][d.f.count[dest]]=b
            d.f.count[dest]+=1
        } else {lost+=d.b.worth[b]}
        d.b.flight[b]=dest
    }
    d.f.cancelled[k]=true
    intrinsics.atomic_signal_fence(.Seq_Cst)
    d.f.cancelled[k]=false
    for j:=n-1; j>=0; j-=1 {
        b:=d.f.passengers[k][j]
        g:=d.b.flight[b]
        if g>=0 {
            d.f.free[g]+=1
            d.f.count[g]-=1
            d.f.passengers[g][d.f.count[g]]=0
        }
        d.b.flight[b]=k
    }
    d.f.count[k]=n
    return lost<=700
}
air :: proc() {
    d: Day
    open_day(&d)
    q:=make([][2]int,50000)
    defer delete(q)
    gone:=make([]int,5000)
    defer delete(gone)
    for &v,i in q {v={i*7%240,20+i*11%180}}
    for &v,i in gone {v=i*7%240}
    fmt.println("day",day_sum(&d))
    a,b:=0,0
    t:=time.tick_now()
    for r in 0..<40 {for v in q {a+=int(delay_trial(&d,v[0],v[1]))}}
    mid:=time.tick_now()
    for r in 0..<40 {for k in gone {b+=int(cancel_trial(&d,k))}}
    end:=time.tick_now()
    fmt.println("late",a,i64(time.tick_diff(t,mid)))
    fmt.println("cancel",b,i64(time.tick_diff(mid,end)))
    fmt.println("day",day_sum(&d))
    bits:=0
    for i in 0..<55000 {
        yes:=i<50000 ? delay_trial(&d,q[i][0],q[i][1]) : cancel_trial(&d,gone[i-50000])
        bits=bits*2+int(yes)
        if i%50==49 {fmt.println("bits",bits);bits=0}
    }
    fmt.println("day",day_sum(&d))
}
