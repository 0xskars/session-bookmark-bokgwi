#!/usr/bin/env bash
# Build the marketplace cover from the shipped icon and dark gallery, without loading the plugin.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

test -s "$root/images/icon.png"
test -s "$root/images/screenshots-dark.webp"
"$chrome" --headless=new --user-data-dir="$work/chrome" --no-first-run --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=1920,1200 --screenshot="$work/cover.png" \
  "file://$root/.github/art/cover.html" >/dev/null 2>&1
cwebp -quiet -q 94 -sharp_yuv -m 6 -metadata none "$work/cover.png" -o "$root/images/marketplace.webp"
echo "  images/marketplace.webp"
