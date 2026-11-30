#!/usr/bin/env bash
# Bake the one token an APK is allowed to carry: the fork's GitHub bootstrap token.
#
# The phone reads its model key from this repo's Actions *variables* at startup,
# and reads its own private releases, with this token. It is write-only from
# GitHub's side (a secret), so the phone can never read the secret itself — it can
# only read the variables it was pointed at.
#
# No token set, no file: that is a plain local build, and the brain falls back to
# whatever the user put in Settings.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/app/src/main/assets/secrets/bootstrap.json"
TOKEN="${POCKET_BOOTSTRAP_TOKEN:-}"

if [ -z "$TOKEN" ]; then
	rm -f "$OUT"
	echo "== no POCKET_BOOTSTRAP_TOKEN: building without a bootstrap token"
	exit 0
fi

# A token is pasted through the shell, so anything that could break out of a JSON
# string is refused rather than escaped. Fine in practice, since a GitHub token is
# one word of [A-Za-z0-9_.-].
case "$TOKEN" in
	*[!A-Za-z0-9_.-]*)
		echo "POCKET_BOOTSTRAP_TOKEN has characters that cannot go in JSON as-is" >&2
		exit 1
		;;
esac

REPO="${POCKET_REPO:-}"
if [ -z "$REPO" ]; then
	# Derive from this checkout's origin, which is what a local build means: the
	# app should read the variables of the repo it was built from.
	REPO="$(git -C "$ROOT" remote get-url origin 2>/dev/null |
		sed -E 's#(git@|https://)github\.com[:/]##; s#\.git$##' || true)"
fi

mkdir -p "$(dirname "$OUT")"
if [ -n "$REPO" ]; then
	printf '{"githubToken":"%s","repoUrl":"https://github.com/%s"}' "$TOKEN" "$REPO" >"$OUT"
else
	printf '{"githubToken":"%s"}' "$TOKEN" >"$OUT"
fi
chmod 600 "$OUT"
echo "== bootstrap token baked -> $OUT${REPO:+ (repo $REPO)}"
