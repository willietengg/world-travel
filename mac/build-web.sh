#!/bin/bash
# Copy the web page into mac/web for the Mac app, using the local libraries in mac/vendor.
# Xcode runs this before every build; you can also run it by hand.
set -euo pipefail
MAC="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$MAC")"
OUT="$MAC/web"
VEN="$MAC/vendor"

if [ ! -f "$VEN/three.module.js" ]; then
  echo "error: mac/vendor is missing. Run ./mac/fetch-vendor.sh once first." >&2
  exit 1
fi

rm -rf "$OUT"
mkdir -p "$OUT/vendor/img" "$OUT/vendor/clouds" "$OUT/vendor/fonts"
cp "$ROOT"/index.html "$ROOT"/style.css "$ROOT"/*.js "$OUT/"
cp -R "$ROOT/data" "$OUT/data"
cp "$VEN"/three.module.js "$VEN"/d3-geo.mjs "$VEN"/d3-array.mjs "$VEN"/internmap.mjs \
   "$VEN"/topojson-client.mjs "$VEN"/countries-110m.json "$OUT/vendor/"
cp "$VEN"/img/*.jpg "$VEN"/img/*.png "$OUT/vendor/img/"
cp "$VEN"/clouds/clouds.png "$OUT/vendor/clouds/"
cp "$VEN"/fonts/* "$OUT/vendor/fonts/"

# index.html: app switch first, then local libraries and font instead of the CDNs.
python3 - "$OUT/index.html" <<'EOF'
import sys, re
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
rep = {
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js': './vendor/three.module.js',
  'https://cdn.jsdelivr.net/npm/d3-geo@3.1.0/+esm': './vendor/d3-geo.mjs',
  'https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm': './vendor/topojson-client.mjs',
  'https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500;600;700&display=swap': './vendor/fonts/fredoka.css',
}
for a, b in rep.items():
  assert a in s, 'not found in index.html: ' + a
  s = s.replace(a, b)
s = re.sub(r'\s*<link rel="preconnect"[^>]*>', '', s)
s = s.replace('<title>World Travel</title>', '<title>Footprint</title>')
s = s.replace('<div class="title">World Travel</div>', '<div class="title">Footprint</div>')
switch = ('  <script>window.WT_APP = { gestures: false }; '
          'document.documentElement.classList.add("mac-app");</script>\n')
s = s.replace('  <link rel="stylesheet" href="./vendor/fonts/fredoka.css"', switch + '  <link rel="stylesheet" href="./vendor/fonts/fredoka.css"', 1)
open(p, 'w', encoding='utf-8').write(s)
EOF

# Nothing the app needs should still come from a CDN (Esri satellite tiles stay online on purpose).
if grep -nE 'cdn\.jsdelivr|fonts\.googleapis|fonts\.gstatic' "$OUT/index.html" "$OUT/style.css"; then
  echo "error: CDN link left in the app copy" >&2; exit 1
fi
echo "mac/web ready ($(du -sh "$OUT" | cut -f1))"
