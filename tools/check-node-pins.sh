#!/usr/bin/env bash
# Does tools/prepare-node.sh still name files Termux actually serves?
#
# Termux's pool/main/ paths embed the package version and the pool keeps only
# current versions, so a pin rots within weeks: on a cold Actions cache the build
# dies at "curl: (22) ... 404". This checks both halves of a pin — the .deb URL
# and the versioned .so filename the build copies out of it — against the live
# package index, and prints what the repo serves now.
#
#   bash tools/check-node-pins.sh            # check
#   NODE_ANDROID_CACHE=/tmp/c bash tools/check-node-pins.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/tools/prepare-node.sh"
BASE="https://packages.termux.dev/apt/termux-main"
CACHE="${NODE_ANDROID_CACHE:-$ROOT/.cache/node-android}"

debs=()
while IFS= read -r line; do debs+=("$line"); done < <(
	grep -oE '"pool/main/[^"]+"' "$SCRIPT" | tr -d '"'
)
copied=()
while IFS= read -r line; do copied+=("$line"); done < <(
	grep -oE 'copy "\$P/[^"]+"' "$SCRIPT" | sed -E 's#copy "\$P/##; s/"$//'
)

# What the repo serves today, so a stale pin prints its own replacement.
INDEX="$(mktemp)"
curl -fsS "$BASE/dists/stable/main/binary-aarch64/Packages.gz" -o "$INDEX" || {
	echo "== cannot read the package index" >&2
	exit 1
}
current() {
	python3 -c '
import gzip, re, sys
blocks = gzip.open(sys.argv[1]).read().decode("utf-8", "replace").split("\n\n")
for b in blocks:
    m = re.search(r"^Package: (\S+)$", b, re.M)
    if m and m.group(1) == sys.argv[2]:
        print(re.search(r"^Filename: (\S+)$", b, re.M).group(1))
        break
' "$INDEX" "$1"
}

fail=0
echo "== pinned .deb URLs (${#debs[@]})"
for fn in "${debs[@]}"; do
	code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/${fn//:/%3A}")
	if [ "$code" = "200" ]; then
		echo "   ok    $fn"
	else
		fail=1
		pkg=$(basename "$(dirname "$fn")")
		echo "   $code   $fn"
		echo "         serves now: $(current "$pkg")"
	fi
done

echo "== downloading + extracting to check the copied .so names"
mkdir -p "$CACHE/debs" "$CACHE/ext"
for fn in "${debs[@]}"; do
	out="$CACHE/debs/$(basename "$fn")"
	[ -s "$out" ] || curl -fsS "$BASE/${fn//:/%3A}" -o "$out" 2>/dev/null || true
done
python3 "$ROOT/tools/extract-deb.py" "$CACHE/debs" "$CACHE/ext" >/dev/null 2>&1 || true
for path in "${copied[@]}"; do
	if [ -f "$CACHE/ext/$path" ]; then
		echo "   ok    $path"
	else
		fail=1
		echo "   miss  $path  (dir has: $(ls "$CACHE/ext/$(basename "${path%/*}")/data/data/com.termux/files/usr/lib" 2>/dev/null | tr '\n' ' '))"
	fi
done

[ "$fail" = 0 ] && echo "== pins are current" || echo "== STALE PINS: prepare-node.sh will fail on a cold cache"
exit "$fail"
