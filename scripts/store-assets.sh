#!/usr/bin/env bash
# Regenerates the Google Play icon (512x512) and feature graphic (1024x500) from web/public/favicon.svg.
# Needs rsvg-convert (brew install librsvg). Output: fastlane/metadata/android/en-US/images/.
set -euo pipefail
cd "$(dirname "$0")/.."
out=fastlane/metadata/android/en-US/images
mkdir -p "$out"

rsvg-convert -w 512 -h 512 web/public/favicon.svg -o "$out/icon.png"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
inner=$(sed -e 's/<svg[^>]*>//' -e 's#</svg>##' web/public/favicon.svg)
cat > "$tmp/feature.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
  <rect width="1024" height="500" fill="#1f5f5b"/>
  <g transform="translate(112 130) scale(2.0)">$inner</g>
  <text x="400" y="255" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="92" font-weight="700" fill="#f0fdfa">CirclePin</text>
  <text x="404" y="318" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="34" fill="#ccfbf1">Private family location sharing</text>
</svg>
SVG
rsvg-convert "$tmp/feature.svg" -o "$out/featureGraphic.png"
echo "Wrote $out/icon.png and $out/featureGraphic.png"
