#!/usr/bin/env bash
# Bake what an APK is allowed to carry: the fork's GitHub bootstrap token, and the
# model key when the fork keeps it as a secret.
#
# Both are Actions *secrets* — write-only from GitHub's side — so the phone can
# never read them back. It reads its own private releases and this repo's
# variables with the token, and it talks to the model with the key. Settings on
# the phone outranks both.
#
# Neither set, no file: that is a plain local build, and the brain falls back to
# whatever the user put in Settings.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/app/src/main/assets/secrets/bootstrap.json"
TOKEN="${POCKET_BOOTSTRAP_TOKEN:-}"
MODEL_KEY="${POCKET_MODEL_KEY:-}"

if [ -z "$TOKEN" ] && [ -z "$MODEL_KEY" ]; then
	rm -f "$OUT"
	echo "== no bootstrap token and no model key: building without a bootstrap"
	exit 0
fi

# Both are pasted through the shell, so anything that could break out of a JSON
# string is refused rather than escaped. Fine in practice: a GitHub token and the
# keys of every provider in the menu are one word of [A-Za-z0-9_.-].
check() {
	case "$2" in
		*[!A-Za-z0-9_.-]*)
			echo "$1 has characters that cannot go in JSON as-is" >&2
			exit 1
			;;
	esac
}
[ -n "$TOKEN" ] && check POCKET_BOOTSTRAP_TOKEN "$TOKEN"
[ -n "$MODEL_KEY" ] && check POCKET_MODEL_KEY "$MODEL_KEY"

REPO="${POCKET_REPO:-}"
if [ -z "$REPO" ]; then
	# Derive from this checkout's origin, which is what a local build means: the
	# app should read the variables of the repo it was built from.
	REPO="$(git -C "$ROOT" remote get-url origin 2>/dev/null |
		sed -E 's#(git@|https://)github\.com[:/]##; s#\.git$##' || true)"
fi

mkdir -p "$(dirname "$OUT")"
parts=()
[ -n "$TOKEN" ] && parts+=("\"githubToken\":\"$TOKEN\"")
[ -n "$REPO" ] && parts+=("\"repoUrl\":\"https://github.com/$REPO\"")
[ -n "$MODEL_KEY" ] && parts+=("\"modelKey\":\"$MODEL_KEY\"")
printf '{%s}' "$(IFS=,; printf '%s' "${parts[*]}")" >"$OUT"
chmod 600 "$OUT"
echo "== bootstrap baked -> $OUT${REPO:+ (repo $REPO)}${MODEL_KEY:+, with the model key}"
