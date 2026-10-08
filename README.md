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
| `app/` | The Android app (Kotlin + Jetpack Compose). Four screens — Canvas, Chat, Git, Settings — plus the quick-ask bubble. |
| `app/src/main/assets/brain/` | The JS the bundled Node runs on launch. |
| `brain/` | The full pi-durable brain (reference / Termux path). |
| `tools/prepare-node.sh` | Vendors Node + libs into `app/src/main/jniLibs/` before the build. |
| `.github/workflows/android.yml` | Vendors Node, then builds the debug APK. |

## Status — barebones v0

- [x] Android app builds and installs from GitHub Actions
- [x] **Four screens under one top bar** — Canvas, Chat, Git, Settings (gear) — with the canvas mounted under all of them
- [x] **Quick-ask bubble** on the canvas: a floating composer opens the conversation as a sheet, promotable to the Chat tab (one conversation, two views, history from the brain's session)
- [x] **Local LLM endpoints** (OpenAI-compatible — llama.cpp `server`): add name + base URL in Settings → Endpoint, models probed from `/v1/models`, registered by the brain as chat-completions providers
- [x] **System prompt shown and editable** in Settings → Prompt — the actual assembled prompt, with the device-fact sections locked
- [x] **Git screen**: both lanes always visible; dirty work, unpushed commits, clone and push are separate states
- [x] Endpoint picker (provider / model / API key) with local endpoints under a divider
- [x] pi-durable brain with durable storage (SQLite) and crash resume
- [x] **The APK carries its own Node 24 runtime — no Termux** (verified on an Android arm64 device: `/health` from the bundled Node)
- [x] App launches and supervises the brain, with live status + a visible log
- [x] **The real pi-durable brain runs inside the APK** (bundled to one 5.5 MB file; SQLite storage persists across app updates and restarts)
- [x] **A real model round-trip on-device** (verified with the user's API key)
- [x] **The agent has coding tools** (`read`/`write`/`edit`/`bash`) working against a git clone of this repo, on the phone
- [x] **Review → commit → push from the app** (isomorphic-git, so no git binary is needed on Android)
- [x] **In-app updates** — CI publishes a rolling `latest` release and the app installs it itself
- [x] Provider dropdown instead of a free-text field (list served by the brain's `GET /providers`)
- [x] **Streaming chat** — the reply fills in as the model speaks (`POST /chat/stream`, deltas from pi-durable's event watch), with the model's thinking in a collapsible block, hidden by default
- [x] **Live canvas** — the brain's SSE reload channel reaches the app: a changed widget reloads in place, a changed manifest re-lays the grid, plus a manual Refresh
- [ ] Let the agent rebuild/reload on-device instead of waiting for CI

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

The brain itself is bundled by `tools/bundle-brain.sh` with esbuild: `brain/server.mjs` plus its
`node_modules` become one ~4.5 MB `main.mjs` (instead of ~115 MB of packages), so the app unpacks a
single file and runs it.

## Brain data

The brain keeps its state in the app's private storage (`filesDir/brain/`): `session.sqlite` for
conversations and `config.json` for the chosen endpoint. Android preserves that across app updates
**only if the new APK is signed with the same key** — which is why every build shares one stable
signing key (see `.github/workflows/android.yml`).

## Editing its own source

The agent's working directory (`filesDir/workspace`) is a git clone of this repo, so "change yourself"
is just editing files there. The loop:

1. Chat with the agent (Chat tab, or the bubble on the canvas); it uses `read`/`write`/`edit`/`bash` to change the working copy.
2. Open the **Git** screen to see the diff. Nothing is committed without you.
3. **Commit**, then **Push** (unpushed commits stay visible until they're pushed). GitHub Actions builds a new APK; install it as an update.

Git runs in-process via isomorphic-git (`brain/git.mjs`), so Android needs no git binary. The
`bash` tool uses `/system/bin/sh`, since Android ships no bash. `GET /selftest` verifies the
execution environment (shell + file I/O) on any device.

## Updating itself

CI publishes a rolling **`latest`** release with a constant `pocket-agent.apk` asset; the build
number lives in the notes ("Automated build N …"), not in the file name. The app polls it, and when
the published versionCode is higher than the installed one it shows an **"Update available ·
build N"** banner. Tapping **Install**
downloads the APK (following GitHub's signed redirect by hand, because the repo is private) and
hands it to the system installer. Android requires one-time consent for "install unknown apps";
the app detects that and opens the right settings screen.

So the whole loop is: chat → the agent edits its own source → review → commit → push → GitHub
Actions builds and publishes → the app offers the update → tap Install.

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

_This commit was made from the app itself._
