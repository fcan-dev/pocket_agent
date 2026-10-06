# Pocket Agent

A personal Android agent that lives on your phone — and whose project is itself.

The app carries **its own Node runtime**, so there is no Termux and nothing to start by hand:
install the APK and talk to it. The brain is meant to be a
[pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) harness whose working
copy is this repo, so as you talk to it, it can edit its own source; when you like a change, you
commit and push, GitHub builds a new APK, and you install it.

```
private GitHub repo (this repo)
        │ clone
        ▼
  phone: working copy of the repo
        ▲
        │ the agent edits its OWN code here
        │
  [ chat with it ]  →  [ review the change ]
                             │
                             ▼
                     commit & push ──▶ GitHub Actions builds APK ──▶ install update
```

## Layout

| Path | What |
|---|---|
| `app/` | The Android app (Kotlin + Jetpack Compose). Chat + endpoint picker + brain supervision. |
| `app/src/main/assets/brain/` | The JS the bundled Node runs on launch. |
| `brain/` | The full pi-durable brain (reference / Termux path). |
| `tools/prepare-node.sh` | Vendors Node + libs into `app/src/main/jniLibs/` before the build. |
| `.github/workflows/android.yml` | Vendors Node, then builds the debug APK. |

## Status — barebones v0

- [x] Android app builds and installs from GitHub Actions
- [x] Chat screen + endpoint picker (provider / model / API key)
- [x] pi-durable brain with durable storage (SQLite) and crash resume
- [x] **The APK carries its own Node 24 runtime — no Termux** (verified on an Android arm64 device: `/health` from the bundled Node)
- [x] App launches and supervises the brain, with live status + a visible log
- [ ] Replace the bundled spike brain with the real pi-durable brain
- [ ] The agent editing its own source (coding tools pointed at this repo)
- [ ] In-app "update available" from GitHub Releases

## How the bundled Node works

Android has no Node, and it will not execute or load libraries from app-writable storage. So:

1. `tools/prepare-node.sh` downloads Termux's aarch64 packages (`nodejs-lts`, `libc++`, `openssl`,
   `c-ares`, `libicu`, `libsqlite`, `zlib`) and extracts them.
2. `tools/sofix.py` rewrites the ELF string tables so versioned names (`libz.so.1`,
   `libcrypto.so.3`, `libicuuc.so.78`, …) become the unversioned `lib*.so` names Android will
   actually extract. Every versioned name's unversioned form is a prefix, so this is an in-place
   null-out — no bytes move.
3. Everything lands in `app/src/main/jniLibs/arm64-v8a/` (`node` becomes `libnode.so`), which
   Android extracts to a read-only, executable location.
4. `extractNativeLibs=true` / `useLegacyPackaging=true` keeps those files on disk so they can be
   executed.
5. At launch the app unpacks `assets/brain/` into its private storage and runs
   `libnode.so boot.js` with `LD_LIBRARY_PATH` pointing at the native lib dir.

The native libs are **not committed** (they are ~89 MB); CI or `tools/prepare-node.sh` regenerates
them.

## Build

```bash
tools/prepare-node.sh          # vendor the Node runtime (~89 MB, cached in .cache/)
./gradlew assembleDebug        # -> app/build/outputs/apk/debug/app-debug.apk
```

Or just push — GitHub Actions does both and uploads the APK as an artifact.

## Design notes

- **Two speeds of self-change.** Flows (tools, prompts) hot-swap live via pi-durable's extension
  registry — no rebuild. The app itself changes through the push → Actions → install loop. Both live
  in this one repo so the agent can touch either.
- **Git is the safety net.** Every change is a diff you approve before it lands. "It broke itself" is
  one revert away.
- **Experimental dependency.** pi-durable is experimental and its API changes between releases.
  Versions are pinned exactly in `brain/package.json`.
