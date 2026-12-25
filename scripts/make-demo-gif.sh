#!/usr/bin/env bash
# Turn a screen recording into the README demo GIF.
#
# Usage:  scripts/make-demo-gif.sh path/to/recording.mov [start] [duration]
#   start / duration are optional, in seconds, to trim dead time.
#   e.g.  scripts/make-demo-gif.sh ~/Desktop/rec.mov 2 10
#
# Produces docs/media/demo.gif — ~900px wide, 15fps, palette-optimised so it
# stays small enough to live in the repo and render on GitHub.
set -euo pipefail

src="${1:?usage: make-demo-gif.sh <recording> [start] [duration]}"
start="${2:-0}"
dur="${3:-}"

out="docs/media/demo.gif"
palette="$(mktemp -t ghoral-palette-XXXX).png"
trim=(-ss "$start")
[ -n "$dur" ] && trim+=(-t "$dur")

# Two-pass: build a colour palette from the clip, then map to it. This is what
# keeps a screen recording sharp instead of dithered mush.
filters="fps=15,scale=900:-1:flags=lanczos"
ffmpeg -y "${trim[@]}" -i "$src" -vf "$filters,palettegen=max_colors=192" "$palette"
ffmpeg -y "${trim[@]}" -i "$src" -i "$palette" \
  -lavfi "$filters [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3" "$out"
rm -f "$palette"

bytes=$(stat -f%z "$out" 2>/dev/null || stat -c%s "$out")
printf '\n✓ %s  (%d KB)\n' "$out" "$((bytes / 1024))"
[ "$bytes" -gt 10485760 ] && echo "⚠  Over 10 MB — trim it shorter or drop scale to 720."
