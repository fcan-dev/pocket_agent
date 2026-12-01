#!/usr/bin/env bash
# Build app/src/main/jniLibs/arm64-v8a from Termux's aarch64 packages, so the APK
# carries its own Node runtime. Run before ./gradlew (CI runs it automatically).
#
# The JSON string table patch makes every versioned NEEDED name (libz.so.1,
# libcrypto.so.3, libicuuc.so.78, ...) match the unversioned `lib*.so` files
# Android actually extracts.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/app/src/main/jniLibs/arm64-v8a"
CACHE="${NODE_ANDROID_CACHE:-$ROOT/.cache/node-android}"
BASE="https://packages.termux.dev/apt/termux-main"

# package -> "debFilename|libPath:newName"
# Pinned against Termux's live pool, which keeps only current versions: when a URL
# below 404s, `bash tools/check-node-pins.sh` prints the filename it serves now, and
# the versioned .so names further down move with the pin.
DEBS=(
	"pool/main/n/nodejs-lts/nodejs-lts_24.22.3_aarch64.deb"
	"pool/main/libc/libc++/libc++_30_aarch64.deb"
	"pool/main/o/openssl/openssl_1:3.6.5_aarch64.deb"
	"pool/main/c/c-ares/c-ares_1.34.9_aarch64.deb"
	"pool/main/libi/libicu/libicu_79.1_aarch64.deb"
	"pool/main/libs/libsqlite/libsqlite_3.54.1-2_aarch64.deb"
	"pool/main/z/zlib/zlib_1.4_aarch64.deb"
	# Node verifies HTTPS against OpenSSL's default paths, which Android does not
	# have: without this bundle every https request inside the brain fails with
	# "fetch failed" while the app's own Java HTTP stack still works.
	"pool/main/c/ca-certificates/ca-certificates_1:2026.11.05-1_all.deb"
)

mkdir -p "$CACHE/debs" "$CACHE/ext"
echo "== downloading Termux packages (cached in $CACHE)"
for fn in "${DEBS[@]}"; do
	out="$CACHE/debs/$(basename "$fn")"
	if [ ! -s "$out" ]; then
		curl -fsSL --retry 3 "$BASE/${fn//:/%3A}" -o "$out"
	fi
	echo "   $(basename "$out")"
done

echo "== extracting"
python3 "$ROOT/tools/extract-deb.py" "$CACHE/debs" "$CACHE/ext" >/dev/null

rm -rf "$OUT"
mkdir -p "$OUT"
copy() { cp "$1" "$OUT/$2"; }

P="$CACHE/ext"
copy "$P/nodejs-lts/data/data/com.termux/files/usr/bin/node"                              libnode.so
copy "$P/libc++/data/data/com.termux/files/usr/lib/libc++_shared.so"                      libc++_shared.so
copy "$P/c-ares/data/data/com.termux/files/usr/lib/libcares.so"                           libcares.so
copy "$P/openssl/data/data/com.termux/files/usr/lib/libcrypto.so.3"                       libcrypto.so
copy "$P/openssl/data/data/com.termux/files/usr/lib/libssl.so.3"                          libssl.so
copy "$P/libsqlite/data/data/com.termux/files/usr/lib/libsqlite3.so.3.54.1"               libsqlite3.so
copy "$P/zlib/data/data/com.termux/files/usr/lib/libz.so.1.4"                             libz.so
copy "$P/libicu/data/data/com.termux/files/usr/lib/libicui18n.so.79.1"                    libicui18n.so
copy "$P/libicu/data/data/com.termux/files/usr/lib/libicuuc.so.79.1"                      libicuuc.so
copy "$P/libicu/data/data/com.termux/files/usr/lib/libicudata.so.79.1"                    libicudata.so

chmod 644 "$OUT"/*.so

# The CA store is data, not a shared library: it travels as an asset.
CA_SRC="$P/ca-certificates/data/data/com.termux/files/usr/etc/tls/cert.pem"
CA_OUT="$ROOT/app/src/main/assets/node/ca-bundle.crt"
mkdir -p "$(dirname "$CA_OUT")"
cp "$CA_SRC" "$CA_OUT"
echo "== CA bundle -> $CA_OUT ($(wc -c <"$CA_OUT") bytes)"
echo "== patching ELF string tables"
python3 "$ROOT/tools/sofix.py" "$OUT"/*.so

echo "== done: $(du -sh "$OUT" | cut -f1) in $OUT"
