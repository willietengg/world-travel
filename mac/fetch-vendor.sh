#!/bin/bash
# Download the libraries the Mac app packs inside itself (about 10 MB), all from their official CDNs.
# Hand gestures and the camera are switched off in the app for now, so MediaPipe is not downloaded.
# Run once before building: ./mac/fetch-vendor.sh
set -euo pipefail
cd "$(dirname "$0")"
V=vendor
mkdir -p "$V/img" "$V/clouds" "$V/fonts"

JS=https://cdn.jsdelivr.net/npm
get() { echo "  $2"; curl -sfL --retry 2 -o "$V/$2" "$1"; }

get "$JS/three@0.160.0/build/three.module.js"            three.module.js
get "$JS/d3-geo@3.1.0/+esm"                              d3-geo.mjs
get "$JS/d3-array@3.2.1/+esm"                            d3-array.mjs
get "$JS/internmap@2.0.3/+esm"                           internmap.mjs
get "$JS/topojson-client@3.1.0/+esm"                     topojson-client.mjs
get "$JS/world-atlas@2.0.2/countries-110m.json"          countries-110m.json
for f in img/earth-blue-marble.jpg img/earth-night.jpg img/earth-water.png img/earth-topology.png; do
  get "$JS/three-globe@2.31.1/example/$f" "$f"
done
get "$JS/three-globe@2.31.1/example/clouds/clouds.png"   clouds/clouds.png

# jsDelivr's +esm files import each other by absolute CDN path; point them at the local copies.
sed -i '' 's#"/npm/d3-array@3.2.1/+esm"#"./d3-array.mjs"#g' "$V/d3-geo.mjs"
sed -i '' 's#"/npm/internmap@2.0.3/+esm"#"./internmap.mjs"#g' "$V/d3-array.mjs"
if grep -q '"/npm/' "$V"/*.mjs; then echo "Unresolved CDN import left:"; grep -o '"/npm/[^"]*"' "$V"/*.mjs; exit 1; fi

# Fredoka font (Google Fonts, SIL Open Font License): fetch the CSS as a modern browser, then its woff2 files.
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
curl -sfL -A "$UA" -o "$V/fonts/fredoka.css" 'https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500;600;700&display=swap'
i=0
for u in $(grep -oE 'https://fonts.gstatic.com/[^)]+\.woff2' "$V/fonts/fredoka.css" | sort -u); do
  i=$((i+1)); name="fredoka-$i.woff2"
  curl -sfL -o "$V/fonts/$name" "$u"
  sed -i '' "s#$u#$name#g" "$V/fonts/fredoka.css"
done
echo "Done: $(du -sh "$V" | cut -f1) in mac/$V"
