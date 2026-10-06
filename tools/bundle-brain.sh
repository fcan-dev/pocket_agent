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
# isomorphic-git is CJS; without a real require() its require("buffer") throws
# "Dynamic require of buffer is not supported" in ESM output.
BANNER='import { createRequire } from "node:module"; const require = createRequire(import.meta.url);'
node_modules/.bin/esbuild server.mjs \
	--bundle --platform=node --format=esm --target=node24 \
	--banner:js="$BANNER" \
	--outfile="$OUT" --log-level=warning

echo "== brain bundle: $(du -h "$OUT" | cut -f1) -> $OUT"

# The starter board is plain HTML/CSS/JS, so esbuild does not carry it: it is copied
# beside the bundle and shipped as assets. Without this the brain looks for a starter
# directory that is not on the device and the canvas never seeds.
STARTER_OUT="$(dirname "$OUT")/starter"
rm -rf "$STARTER_OUT"
mkdir -p "$STARTER_OUT"
cp -R "$BRAIN/starter/." "$STARTER_OUT/"
echo "== starter board: $(ls "$STARTER_OUT" | tr '\n' ' ') -> $STARTER_OUT"
