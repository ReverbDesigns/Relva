#!/bin/sh
# sh cut.sh folder-with-shots score.wav out.mp4 [crf]: joins the seven shots, adds the score, and writes the film.
set -e; S=$(cd "$1" && pwd); W="$2"; O="$3"; Q="${4:-18}"
L=$(mktemp); for s in wires futures duel garden box compiler end; do echo "file '$S/$s.mkv'"; done > "$L"
# the shots are stored with the older colour formula; high definition uses another
ffmpeg -hide_banner -loglevel error -stats -y -f concat -safe 0 -r 60 -i "$L" -i "$W" -map 0:v -map 1:a \
  -vf "scale=in_color_matrix=bt601:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p" \
  -c:v libx264 -preset slow -crf "$Q" -maxrate 30M -bufsize 45M -profile:v high -level 4.2 -g 60 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
  -c:a aac -b:a 256k -t 16 -movflags +faststart -metadata title="Verdigris" "$O"
rm -f "$L"; ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,duration,bit_rate:format=duration,size -of compact "$O"
