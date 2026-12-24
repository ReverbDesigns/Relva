#!/bin/bash
# builds and runs every benchmark a few times, prints the best time of each
cd "$(dirname "$0")"; N=${N:-3}
for f in ${@:-particles trees graph world words sieve nbody}; do node ../bin/relva.js build $f.rv -o /tmp/b_relva_$f || exit 1; for r in $f ${f}_expert; do [ -f rust/$r.rs ] && { [ -x /tmp/b_$r ] || rustc --edition 2021 -C opt-level=3 -C target-cpu=native -C codegen-units=1 -C panic=abort -A warnings -o /tmp/b_$r rust/$r.rs; }; done
 printf "%-10s" $f; for x in relva_$f $f ${f}_expert; do [ -x /tmp/b_$x ] && { b=$(for i in $(seq $N); do /tmp/b_$x | grep -oP 'time \K[0-9.]+'; done | sort -n | head -1); printf " %s=%s" $x $b; }; done; echo; done
