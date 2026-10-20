#!/usr/bin/env bash
# Pack a real git clone of this repo into the APK so a fresh install already
# has the source the build was made from. The phone unzips it into the
# workspace on first launch; a workspace that is already a repo is left alone.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/app/src/main/assets/source/workspace.zip"
STAMP="$ROOT/app/src/main/assets/source/workspace.sha"
SHA="$(git -C "$ROOT" rev-parse HEAD)"

if [[ -f "$OUT" && -f "$STAMP" && "$(cat "$STAMP")" == "$SHA" ]]; then
	echo "== source bundle is current ($SHA)"
	exit 0
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

echo "== cloning $SHA for the APK"
if git -C "$ROOT" show-ref --verify --quiet refs/heads/main; then
	git clone --depth 1 --branch main "file://${ROOT}" "$STAGE/workspace"
else
	git clone --depth 1 "file://${ROOT}" "$STAGE/workspace"
fi

# The phone adopts this remote. A fork's checkout already points at the fork,
# so the APK must not fall back to any other GitHub account. Tokens that
# Actions leaves on the URL are stripped; a non-GitHub remote is dropped.
REMOTE="$(git -C "$ROOT" remote get-url origin 2>/dev/null || true)"
if [[ "$REMOTE" =~ ^git@github.com:(.+)$ ]]; then
	REMOTE="https://github.com/${BASH_REMATCH[1]}"
fi
if [[ "$REMOTE" =~ ^https://([^@/]+@)?github.com/([^/]+)/([^/.]+)(\.git)?/?$ ]]; then
	REMOTE="https://github.com/${BASH_REMATCH[2]}/${BASH_REMATCH[3]}.git"
	git -C "$STAGE/workspace" remote set-url origin "$REMOTE"
else
	git -C "$STAGE/workspace" remote remove origin
fi
git -C "$STAGE/workspace" config core.filemode false

mkdir -p "$(dirname "$OUT")"
python3 - "$STAGE/workspace" "$OUT" <<'PY'
import os, sys, zipfile
root, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            full = os.path.join(dirpath, name)
            zf.write(full, os.path.relpath(full, root))
PY
echo "$SHA" > "$STAMP"
echo "== source bundle: $(du -h "$OUT" | cut -f1) -> $OUT"
