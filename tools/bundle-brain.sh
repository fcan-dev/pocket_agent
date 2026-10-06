#!/usr/bin/env bash
# Bundle brain/server.mjs into a single ESM file shipped inside the APK.
# esbuild gives us one ~4.5 MB file instead of a ~115 MB node_modules tree, and
# the app's bundled Node runs it directly.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRAIN="$ROOT/brain"
OUT="$ROOT/app/src/main/assets/brain/main.mjs"

cd "$BRAIN"
if [ ! -x node_modules/.bin/esbuild ]; then
	echo "== installing brain dependencies"
	npm install --no-audit --no-fund
fi

mkdir -p "$(dirname "$OUT")"
echo "== bundling brain/server.mjs"
node_modules/.bin/esbuild server.mjs \
	--bundle --platform=node --format=esm --target=node24 \
	--outfile="$OUT" --log-level=warning

echo "== brain bundle: $(du -h "$OUT" | cut -f1) -> $OUT"
