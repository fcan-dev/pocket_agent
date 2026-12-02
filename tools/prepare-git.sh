#!/usr/bin/env bash
# Adds a real git to the APK's native libs, so the agent's shell has one.
#
# The same trick as tools/prepare-node.sh: Termux's aarch64 packages, extracted
# and renamed to lib*.so (Android only extracts and executes those), with the
# versioned NEEDED names patched by tools/sofix.py. Run it after
# prepare-node.sh: it adds files to the same directory and must not wipe the Node
# runtime.
#
# What is carried: the git binary, its HTTPS transport (git-remote-http, with
# https symlinked to it at runtime), and the shared libraries that chain needs.
# Not carried: the ~180 libexec builtins (git dispatches builtins itself), the
# optional scripts (submodule, filter-branch, p4), and the shell completions.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/app/src/main/jniLibs/arm64-v8a"
CACHE="${GIT_ANDROID_CACHE:-$ROOT/.cache/git-android}"
BASE="https://packages.termux.dev/apt/termux-main"

# package -> "debFilename"
# Pinned against Termux's live pool, which keeps only current versions: when a URL
# below 404s, `bash tools/check-node-pins.sh` prints the filename it serves now.
DEBS=(
	"pool/main/g/git/git_2.56.1-1_aarch64.deb"
	"pool/main/libc/libcurl/libcurl_8.23.0_aarch64.deb"
	"pool/main/libn/libnghttp2/libnghttp2_1.71.0_aarch64.deb"
	"pool/main/libn/libnghttp3/libnghttp3_1.19.0_aarch64.deb"
	"pool/main/libn/libngtcp2/libngtcp2_1.26.0_aarch64.deb"
	"pool/main/libs/libssh2/libssh2_1.11.1-2_aarch64.deb"
	"pool/main/libi/libiconv/libiconv_1.19.1_aarch64.deb"
	"pool/main/p/pcre2/pcre2_10.49_aarch64.deb"
)

mkdir -p "$CACHE/debs" "$CACHE/ext"
echo "== downloading Termux packages for git (cached in $CACHE)"
for fn in "${DEBS[@]}"; do
	out="$CACHE/debs/$(basename "$fn")"
	if [ ! -s "$out" ]; then
		curl -fsSL --retry 3 "$BASE/${fn//:/%3A}" -o "$out"
	fi
	echo "   $(basename "$out")"
done

echo "== extracting"
python3 "$ROOT/tools/extract-deb.py" "$CACHE/debs" "$CACHE/ext" >/dev/null

if [ ! -d "$OUT" ] || [ ! -f "$OUT/libnode.so" ]; then
	echo "!! $OUT has no libnode.so: run tools/prepare-node.sh first" >&2
	exit 1
fi

mkdir -p "$OUT"
P="$CACHE/ext"
copy() { cp "$1" "$OUT/$2"; }

# git itself, and the one helper program an https clone needs.
copy "$P/git/data/data/com.termux/files/usr/bin/git"                        libgit.so
copy "$P/git/data/data/com.termux/files/usr/libexec/git-core/git-remote-http" libgit-remote-http.so

# The shared libraries the two need, minus zlib/openssl/libc, which the Node
# runtime already brought.
copy "$P/libcurl/data/data/com.termux/files/usr/lib/libcurl.so"             libcurl.so
copy "$P/libnghttp2/data/data/com.termux/files/usr/lib/libnghttp2.so"       libnghttp2.so
copy "$P/libnghttp3/data/data/com.termux/files/usr/lib/libnghttp3.so"       libnghttp3.so
copy "$P/libngtcp2/data/data/com.termux/files/usr/lib/libngtcp2.so"         libngtcp2.so
copy "$P/libngtcp2/data/data/com.termux/files/usr/lib/libngtcp2_crypto_ossl.so" libngtcp2_crypto_ossl.so
copy "$P/libssh2/data/data/com.termux/files/usr/lib/libssh2.so"             libssh2.so
copy "$P/libiconv/data/data/com.termux/files/usr/lib/libiconv.so"           libiconv.so
copy "$P/pcre2/data/data/com.termux/files/usr/lib/libpcre2-8.so"            libpcre2-8.so

echo "== patching versioned NEEDED names"
python3 "$ROOT/tools/sofix.py" \
	"$OUT/libgit.so" "$OUT/libgit-remote-http.so" "$OUT/libcurl.so" \
	"$OUT/libnghttp2.so" "$OUT/libnghttp3.so" "$OUT/libngtcp2.so" \
	"$OUT/libngtcp2_crypto_ossl.so" "$OUT/libssh2.so" "$OUT/libiconv.so" \
	"$OUT/libpcre2-8.so" >/dev/null

# The chain has to close inside the APK: a NEEDED name with no lib*.so beside it
# fails at runtime, on the phone, where nobody can see why.
echo "== checking the dependency chain"
python3 - "$OUT" <<'PY'
import os, struct, sys

out = sys.argv[1]
SYSTEM = {"libc.so", "libdl.so", "libm.so", "liblog.so", "libstdc++.so", "libandroid.so",
          "libGLESv2.so", "libEGL.so", "libjnigraphics.so", "libc++_shared.so"}

def needed(path):
    d = open(path, "rb").read()
    if d[:4] != b"\x7fELF":
        return []
    shoff, = struct.unpack_from("<Q", d, 0x28)
    shentsize, shnum = struct.unpack_from("<HH", d, 0x3A)
    secs = [struct.unpack_from("<IIQQQQIIQQ", d, shoff + i * shentsize) for i in range(shnum)]
    dyn = [s for s in secs if s[1] == 6]
    if not dyn:
        return []
    dyn = dyn[0]
    strtab = secs[dyn[6]]
    names = []
    for off in range(dyn[4], dyn[4] + dyn[5], 16):
        tag, val = struct.unpack_from("<qQ", d, off)
        if tag == 1:
            s = strtab[4] + val
            names.append(d[s:d.index(b"\0", s)].decode())
        if tag == 0:
            break
    return names

present = {n for n in os.listdir(out) if n.endswith(".so")}
missing = []
for name in sorted(present):
    for dep in needed(os.path.join(out, name)):
        if dep in SYSTEM or dep in present:
            continue
        missing.append(f"{name} needs {dep}")
if missing:
    print("\n".join(missing), file=sys.stderr)
    sys.exit(1)
print(f"   {len(present)} libraries, chain closed")
PY

echo "== git bundle: $(du -sh "$OUT" | cut -f1) in $OUT"
