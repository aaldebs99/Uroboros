#!/bin/sh
# Converts every PNG in $1 to WebP (quality 90) in $2 with ffmpeg's libwebp. run.sh runs it in
# the dev image, whose ffmpeg has libwebp, so the host needs none.
set -eu

for png in "$1"/*.png; do
    name=$(basename "${png}" .png)
    ffmpeg -hide_banner -loglevel error -y -i "${png}" -c:v libwebp -quality 90 "$2/${name}.webp"
done
