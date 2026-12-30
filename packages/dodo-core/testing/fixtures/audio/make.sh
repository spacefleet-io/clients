#!/usr/bin/env bash
# Makes the recordings of this folder, which are committed: the ffmpeg CI has writes no MP3. Needs a full ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"
encode() { ffmpeg -nostdin -loglevel error -y -bitexact "$@"; }
tone() { printf '%s' "sine=frequency=300:sample_rate=22050:duration=$1"; }
names=(-metadata "album=Around the Moon (Unabridged)" -metadata "artist=Jules Verne; Louis Mercier" -metadata "composer=Ann Reader" -metadata date=1870)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chapters=$work/chapters.txt
encode -f lavfi -i "color=c=red:s=60x90" -frames:v 1 "$work/cover.jpg"
printf ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=Preliminary\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=4000\ntitle=The First Half-hour\n' > "$chapters"

encode -f lavfi -i "$(tone 4)" -i "$chapters" -i "$work/cover.jpg" -map 0 -map 2 -map_chapters 1 -c:v copy -disposition:v attached_pic \
  -c:a aac -b:a 16k "${names[@]}" -metadata "title=Around the Moon" -metadata "synopsis=<p>Three men &amp; two dogs.</p>" -metadata "description=Short." -f ipod book.m4b
encode -f lavfi -i "$(tone 4)" -i "$chapters" -map 0 -map_chapters 1 -c:a libmp3lame -b:a 16k "${names[@]}" \
  -metadata SERIES=Moon -metadata SERIES-PART=2.5 -metadata NARRATOR="Bob Voice" -metadata language=eng chapters.mp3
for n in 1 2; do
  encode -f lavfi -i "$(tone "$n")" -c:a libmp3lame -b:a 16k "${names[@]}" -metadata "title=Chapter $n" -metadata "track=$n/2" "part-$n.mp3"
done
# A changing bitrate and no header that tells the length: the whole file has to be read.
encode -f lavfi -i "anoisesrc=r=22050:d=1:seed=1" -f lavfi -i "$(tone 2)" -filter_complex "[0][1]concat=v=0:a=1" -c:a libmp3lame -q:a 9 -write_xing 0 -id3v2_version 0 unmarked.mp3
encode -f lavfi -i "color=c=red:s=32x32:d=0.2:r=5" -f lavfi -i "$(tone 1)" -shortest -c:v mpeg4 -c:a aac -b:a 16k film.mp4
