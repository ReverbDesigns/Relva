#!/bin/sh
# sh small.sh film.mp4 out.mp4: a version under 10 MB, 1280x720, in two passes, so that the fine wires get most of the bits.
set -e; D=$(mktemp -d); V="-vf scale=1280:-2:flags=lanczos,format=yuv420p -c:v libx264 -preset slow -b:v 4450k -profile:v high -g 60 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -passlogfile $D/log"
ffmpeg -hide_banner -loglevel error -y -i "$1" $V -pass 1 -an -f null -
ffmpeg -hide_banner -loglevel error -y -i "$1" $V -pass 2 -c:a aac -b:a 192k -movflags +faststart -metadata title="Verdigris" "$2"
rm -rf "$D"
