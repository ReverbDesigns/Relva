#!/usr/bin/env bash
# Linux x86-64. Build from a Relva checkout, keeping generated files local.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "${1:-"$here/../.."}" && pwd)
cd "$here"
test -f "$root/bench/whatif/airline.rv" || { echo "Pass a Relva source directory" >&2; exit 1; }
mkdir -p .work
w="$here/.work"
echo "$root" >"$w/root"
git -C "$root" rev-parse HEAD > "$w/commit" 2>/dev/null || echo "no-git" > "$w/commit"
(cd "$root" && sha256sum bench/{world.rv,rust/world*.rs,whatif/{teams.rv,airline.rv,plain.js,race.js,byhand.js}}) > "$w/inputs"
for f in flecs.h flecs.c; do
  if [[ ! -f "$w/$f" ]]; then
    curl -fLsS --retry 3 "https://raw.githubusercontent.com/SanderMertens/flecs/v4.2.0/distr/$f" -o "$w/$f.tmp"
    mv "$w/$f.tmp" "$w/$f"
  fi
done
(cd "$w" && sha256sum -c ../flecs.sha256)
extra=()
if [[ "${OFFLINE:-0}" == 1 ]]; then extra+=(--offline); fi
RUSTFLAGS='-C target-cpu=native' cargo build --locked --release --manifest-path bevy/Cargo.toml --target-dir "$w/target" "${extra[@]}"
cp "$w/target/release/relva-bevy" "$w/bevy"
cflags=(-O3 -DNDEBUG -march=native -ffp-contract=off -std=gnu11 -I"$w")
gcc "${cflags[@]}" -c "$w/flecs.c" -o "$w/flecs.o"
gcc "${cflags[@]}" peer.c "$w/flecs.o" -lpthread -ldl -lm -o "$w/flecs"
# Odin is left out where it is not installed.
rm -f "$w/odin"
if command -v odin >/dev/null; then
  odin build odin -build-mode:obj -out:"$w/odin.o" -o:speed -microarch:native
  gcc -no-pie "$w/odin.o" -o "$w/odin" -lm -lpthread -ldl
fi
for file in "$root"/bench/rust/{world,world_expert}.rs fairness/world_reuse.rs; do
  r=$(basename "$file" .rs)
  rustc --edition 2021 -C opt-level=3 -C target-cpu=native -C codegen-units=1 -C panic=abort -A warnings -o "$w/$r" "$file"
done
rv=(node "$root/bin/relva.js" build)
"${rv[@]}" "$root/bench/world.rv" -o "$w/relva"
cat "$root/bench/world.rv" world-check.rv > "$w/check.rv"
cat "$root/bench/whatif/airline.rv" air-tail.rv > "$w/air.rv"
cat "$root/bench/whatif/teams.rv" team-tail.rv > "$w/teams.rv"
cat air-tuned.rv air-tail.rv > "$w/air-tuned.rv"
cat teams-tuned.rv team-tail.rv > "$w/teams-tuned.rv"
for r in check air teams air-tuned teams-tuned;do "${rv[@]}" "$w/$r.rv" -o "$w/$r";done
"${rv[@]}" "$root/bench/whatif/airline.rv" --js -o "$w/air.mjs"
{ node -v; rustc -V; { command -v odin >/dev/null && odin version || echo "no odin"; }; gcc --version | head -1; uname -sm; grep -m1 'model name' /proc/cpuinfo || :; } > "$w/versions"
