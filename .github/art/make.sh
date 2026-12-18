#!/usr/bin/env bash
# Composes the README screenshots, images/screenshots-dark.webp and images/screenshots-light.webp, from six panel captures
# with Google Chrome (macOS) and cwebp (`brew install webp`), lossless so every pixel of the panels stays as Orca drew it.
# The captures are the panel as Orca draws the sample sessions in src/ui/panel.check.ts,
# 420 × 882 CSS px at twice the size (840 × 1764; 420 × 882 works too, only softer), named <moment>-<theme>.png:
#   folders  Folders, every group open, "Remake the product tour video" selected
#   labels   the #release label, "Retry webhooks with backoff" selected, Add pinned sessions open
#   cards    Cards; at 882 px it ends just under the fifth card
# They are read from .github/art/captures (ignored by Git) or from ART_CAPTURES=<dir>. Only screenshots.html changes the
# layout, so iterating on it needs no new captures.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
art="$root/.github/art"
captures="${ART_CAPTURES:-$art/captures}"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/captures"
for moment in folders labels cards; do
  for theme in dark light; do
    shot="$captures/$moment-$theme.png"
    if [ ! -f "$shot" ]; then echo "Missing $shot" >&2; exit 1; fi
    size="$(sips -g pixelWidth -g pixelHeight "$shot" | awk '/pixel/ { printf "%s ", $2 }')"
    if [ "$size" != "840 1764 " ] && [ "$size" != "420 882 " ]; then echo "$shot is ${size% }, not 840 1764" >&2; exit 1; fi
    cp "$shot" "$work/captures/"
  done
done
cp "$art/screenshots.html" "$work/"

for theme in dark light; do
  "$chrome" --headless=new --user-data-dir="$work/chrome" --no-first-run --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=1.6 --window-size=1600,1000 --screenshot="$work/screenshots-$theme.png" \
    "file://$work/screenshots.html#$theme" >/dev/null 2>&1
  cwebp -quiet -lossless -z 9 -metadata none "$work/screenshots-$theme.png" -o "$root/images/screenshots-$theme.webp"
  echo "  images/screenshots-$theme.webp"
done
