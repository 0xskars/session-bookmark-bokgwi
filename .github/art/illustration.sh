#!/usr/bin/env bash
# Writes images/illustration.webp, the optional guide artwork, from the approved Bokgwi illustration with Google
# Chrome (macOS) and cwebp (`brew install webp`). The illustration is 2400 × 1200 (2:1); Orca's plugin page wants 16:10,
# so it is set unchanged on a 2400 × 1500 canvas of its own paper, scaled to 1920 × 1200 and encoded at quality 85 with
# cwebp's deblocking filter off (-f 0), which keeps the paper's grain.
# Nothing in the artwork is cropped, stretched or redrawn: the 150 px bands above and below repeat a strip of its blank
# paper (rows 2 to 76, above the cat), shifted and flipped so the grain never lines up.
# The source is the original PNG: COVER_SOURCE=<png>, or by default images/cover.png at the v0.1.0 tag.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -n "${COVER_SOURCE:-}" ]; then
  cp "$COVER_SOURCE" "$work/art.png"
else
  git -C "$root" show v0.1.0:images/cover.png > "$work/art.png"
fi
size="$(sips -g pixelWidth -g pixelHeight "$work/art.png" | awk '/pixel/ { printf "%s ", $2 }')"
if [ "$size" != "2400 1200 " ]; then echo "The illustration is ${size% }, not 2400 1200" >&2; exit 1; fi

cat > "$work/cover.html" <<'HTML'
<!doctype html>
<style>
  html, body { margin: 0; width: 2400px; height: 1500px; overflow: hidden; }
  img { display: block; }
  .paper { height: 75px; background: url(art.png) repeat-x; }
  .flip { transform: scaleY(-1); }
</style>
<div class="paper" style="background-position: -830px -2px"></div>
<div class="paper flip" style="background-position: -1710px -2px"></div>
<img src="art.png" width="2400" height="1200" alt="" />
<div class="paper flip" style="background-position: -420px -2px"></div>
<div class="paper" style="background-position: -1290px -2px"></div>
HTML

"$chrome" --headless=new --user-data-dir="$work/chrome" --no-first-run --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=2400,1500 --screenshot="$work/cover.png" \
  "file://$work/cover.html" >/dev/null 2>&1
sips -Z 1920 "$work/cover.png" --out "$work/cover-1920.png" >/dev/null
cwebp -quiet -q 85 -f 0 -m 6 -sharp_yuv -metadata none "$work/cover-1920.png" -o "$root/images/illustration.webp"
echo "  images/illustration.webp"
