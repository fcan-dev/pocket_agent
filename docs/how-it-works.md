# How it works

The parts you do not need to know to use it, but might want to.

## Layout

| Path | What |
|---|---|
| `app/` | The Android app (Kotlin + Jetpack Compose): Chat, Git, Settings |
| `app/src/main/assets/brain/` | The bundled JS the app's Node runs on launch |
| `brain/` | The pi-durable brain: tools, sessions, git, provisioning |
| `setup/` | The `npx pocket-agent-setup` CLI |
| `tools/prepare-node.sh` | Vendors Node and its libraries into `app/src/main/jniLibs/` |
| `tools/prepare-git.sh` | Vendors git the same way, after the Node step |
| `tools/bake-bootstrap.sh` | Writes the secrets the build carries into the APK |
| `docs/` | Designs and these notes |

## How the bundled Node works

Android has no Node, and it will not execute or load libraries from app-writable
storage. So:

1. `tools/prepare-node.sh` downloads Termux's aarch64 packages (`nodejs-lts`,
   `libc++`, `openssl`, `c-ares`, `libicu`, `libsqlite`, `zlib`) and extracts them.
2. `tools/sofix.py` rewrites the ELF string tables so versioned names (`libz.so.1`,
   `libcrypto.so.3`, `libicuuc.so.78`, …) become the unversioned `lib*.so` names
   Android will actually extract. Every versioned name's unversioned form is a
   prefix, so this is an in-place null-out — no bytes move.
3. Everything lands in `app/src/main/jniLibs/arm64-v8a/` (`node` becomes
   `libnode.so`), which Android extracts to a read-only, executable location.
4. `extractNativeLibs=true` / `useLegacyPackaging=true` keeps those files on disk
   so they can be executed.
5. At launch the app unpacks `assets/brain/` into its private storage and runs
   `libnode.so main.mjs` with `LD_LIBRARY_PATH` pointing at the native lib dir.

The native libs are **not committed** (they are ~99 MB); CI or the two
`prepare-*.sh` scripts regenerate them.

The brain itself is bundled by `tools/bundle-brain.sh` with esbuild:
`brain/server.mjs` plus its `node_modules` become one ~6.8 MB `main.mjs`, so the
app unpacks a single file and runs it.

## How git gets into the shell

The Git screen and the commit/push tools run in-process through isomorphic-git,
so they need no binary. The agent's `bash` tool is different: it gets a real git,
carried in the APK as `libgit.so` plus its HTTPS transport and shared libraries,
and symlinked out of `nativeLibraryDir` into `filesDir/git` at launch — the only
place Android 10+ lets an app execute from. `brain/shell.mjs` puts it on `PATH`,
sets `GIT_EXEC_PATH`, and hands it the repo token as a credential helper, so
`clone`, `fetch` and `push` work from the shell.

## Brain data

The brain keeps its state in the app's private storage (`filesDir/brain/`):
`session.sqlite` for conversations and `config.json` for the chosen endpoint.
Android preserves that across app updates **only if the new APK is signed with
the same key** — which is why the fork's first build uses the signing key from
setup.

The agent's working copy is `filesDir/workspace`, a git clone of the fork. A
workspace that already exists is left alone.

## Keys and guards

| | where it lives | why |
|---|---|---|
| GitHub token | a secret, baked into the APK by `tools/bake-bootstrap.sh` | write-only through the API, so it cannot be read back off GitHub |
| model key | a secret, baked into the APK; Settings can override it | same, and a key typed on the phone stays on the phone |
| provider, model, endpoint URL | repository variables | the phone reads them at startup; they rotatable without a rebuild |

`GET /config` and `POST /chat` never carry the key out of the brain, so Settings
shows provenance rather than values: *baked into this build*, *from
POCKET_MODEL_KEY*, or *set on this phone*. **Follow GitHub again** hands a field
back to the fork. An empty key field keeps the key already in use.

Two guards:

- A push is refused while the working copy contains a string the phone was given
  (`brain/leakcheck.mjs`) — from the app, from the Git screen, and from the
  agent's `push` tool. A `git push` typed into the agent's own shell is not
  checked; the environment is the agent's, so treat the token as reachable by it.
- CI scans the APK's assets for anything token-shaped, so a developer's key
  cannot ride along in the brain bundle. The baked file is the one it does not
  scan — it is where those values belong.

The honest limit: both baked values are in the APK, and an APK can be unpacked.
The token reaches one repo; the key reaches your model bill. That is acceptable
while the fork is private and its APK is only downloaded from it. If you share
the APK, you have shared both.

## Keeping pi current

The brain is three pinned pi packages — `pi-durable`, `pi-ai` (the model
catalog) and `chord`. Pi releases often, and its API is not frozen: a bump is a
real change, not a version edit. The current pins are **1.7.0**, and the last
jumps taught these rules:

- **A renderer reads state, not events.** Pi 1.5 removed `watchEvents()`.
  `brain/stream.mjs` reduces successive conversation views
  (`conversation.watch()`, whose `docs["pi.live"]` holds the in-flight partial,
  the tool round and whether the run is busy) into the app's SSE frames. The
  app's reducer and its chat tabs did not change: the frames are the contract,
  and pi is behind them.
- **The tool schemas are pi's.** `defineTool` takes JSON Schema from
  `@earendil-works/pi-schema` (`obj`, `str`, `opt`), not TypeBox.
- **A database written by a newer pi is not meant to be opened by an older
  one.** Upgrading migrates the phone's `session.sqlite`; installing an older APK
  over it does not. Pi's model catalog ships inside `pi-ai`, so a new model
  arrives with a pi release: bump, build, update. Settings shows the date that
  catalog was generated, so a stale list is visible.

## Build

```bash
tools/prepare-node.sh          # vendor the Node runtime (~90 MB, cached)
tools/prepare-git.sh           # add git to the same directory, after node
./gradlew assembleDebug        # -> app/build/outputs/apk/debug/app-debug.apk
```

Or just push: GitHub Actions does both and publishes the APK.

## Design notes

- **One path for a change.** The agent edits the repo, you review, commit and
  push, CI builds, the app offers the install.
- **Git is the safety net.** Every change is a diff you approve. "It broke
  itself" is one revert away.
- **Experimental dependency.** pi-durable's API changes between releases;
  versions are pinned exactly in `brain/package.json`.

## What works today

- Android app builds and installs from GitHub Actions, arm64, Android 8+
- Three screens under one top bar — Chat, Git, Settings
- The APK carries its own Node 24 runtime and a real git — no Termux
- The pi-durable brain runs inside the app: SQLite storage, crash resume
- Coding tools (`read`/`write`/`edit`/`bash`) against a clone of this repo
- Streaming chat with markdown replies, thinking and tool cards
- Review → commit → push from the app, or from the agent's shell
- In-app updates: a foreground download with progress, then the installer
- Local OpenAI-compatible endpoints, with models probed from the server
- The assembled prompt is shown and partly editable in Settings
- Fork provisioning: two baked secrets, variables read at startup, Settings can
  override
- Push guard for the secrets the phone holds
