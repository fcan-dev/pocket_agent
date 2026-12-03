# Pocket Agent

A personal Android agent that lives on your phone — and whose project is itself.

The app carries **its own Node runtime**, so there is no Termux and nothing to start by hand:
install the APK and talk to it. The brain is meant to be a
[pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) harness whose working
copy is this repo, so as you talk to it, it can edit its own source; when you like a change, you
commit and push, GitHub builds a new APK, and you install it.

```
GitHub repo (this repo, public)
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

## Start

Nothing here needs access from anyone: the repo is public, and everything is one command on a computer, then a QR code. It creates **your own private fork** and does the rest there — the fork is what your phone runs, and it has to stay private (its secrets carry your model key and a GitHub token, and the build bakes both into the APK).

```bash
npx pocket-agent-setup
```

It needs Node 20+, `git`, `openssl` and the [GitHub CLI](https://cli.github.com) logged in (`gh auth login`). It then:

1. clones the repo into `./pocket-agent` (`--dir` to put it elsewhere),
2. forks it privately into your account and points `origin` at the fork,
3. turns the fork's Actions on,
4. creates the signing key and stores it as four Actions secrets,
5. asks for a fine-grained GitHub token — it opens the page with Contents: read/write, Variables: read and Actions: read already filled in — then proves the token can read the fork's variables before using it,
6. asks for the model provider, model and key — the provider and model go to repository variables, the key to a secret that the build bakes in,
7. starts the build, waits for it, and prints a QR code.

Scan it on the phone (already signed in to GitHub in the browser), install, open. The repo, the model and the key are already inside. Nothing is typed on the phone; you only choose *which* model, in Settings, if you want a different one.

`--check` says what it would do and writes nothing. `--org <name>` forks into an organisation instead of your own account — the same thing as asking GitHub for the fork yourself, and the only way to build the app on a repo the org owns. `--skip-model` leaves the model settings for later — the app then says so on its first screen instead of failing quietly. Running it again continues from wherever the last attempt stopped, and it will not replace an existing signing key: re-signing would orphan every install, and uninstalling those wipes their data. It also fast-forwards an existing fork to upstream's `main` before building — a fork moves only when someone moves it, so without that a second run would rebuild the code the fork already had. When the fork has commits upstream does not (the phone pushes its own edits there), it says so and builds what the fork has.

From here the clone, the pushes, and the updates are on the phone. Chat edits the fork, the Git screen is where you review and push, and Settings → Brain offers the next APK. See [Editing its own source](#editing-its-own-source).

The app checks the three facts setup leaves behind — a baked token, readable variables, a key in use — and says which one is missing above Chat instead of looking like an app that simply will not answer.

### By hand

Everything above, done by clicking. Use it if the tool cannot run on your machine, or to repair a fork by hand. Your own signing key and token stay on your fork; nothing here is copied across, and the GitHub steps come before the first install.

1. **Fork** the repo into your GitHub account.

2. **Enable Actions** on the fork. Open its Actions tab and choose “I understand my workflows, go ahead and enable them.” Workflows do not run until you do. Forking itself does not start a build.

3. **Create a signing key and store it on the fork.** Android treats a new APK as an update only when it is signed with the same certificate. The key is a GitHub Actions secret, not the token you paste into the app. On your machine:

   ```bash
   openssl req -x509 -newkey rsa:2048 -nodes \
     -keyout key.pem -out cert.pem -days 10000 -subj '/CN=Pocket Agent'
   openssl pkcs12 -export -inkey key.pem -in cert.pem \
     -name pocket -out pocket.p12 -passout 'pass:a-password'
   base64 -i pocket.p12 | tr -d '\n' | pbcopy   # Linux: base64 -w 0 pocket.p12
   rm key.pem cert.pem pocket.p12
   ```

   On the fork, open **Settings → Secrets and variables → Actions** and add:

   | Secret | Value |
   |---|---|
   | `SIGNING_KEYSTORE_BASE64` | the base64 from the command above |
   | `SIGNING_STORE_PASSWORD` | `a-password` |
   | `SIGNING_KEY_ALIAS` | `pocket` |
   | `SIGNING_KEY_PASSWORD` | `a-password` |

   Keep the keystore only in those secrets. The first APK you install has to be one built after they exist. An earlier build is signed with a throwaway debug key, and Android will not replace it; uninstalling that copy deletes the app's data.

4. **Give the fork its credentials**, in the same place (**Settings → Secrets and variables → Actions**):

   | Secret | Value |
   |---|---|
   | `POCKET_BOOTSTRAP_TOKEN` | a fine-grained personal access token for the fork: Contents read/write, Variables read, no delete, no org access, an expiry date |

   | Variable | Value |
   |---|---|
   | `POCKET_MODEL_KEY` | the key for your model provider |
   | `POCKET_PROVIDER` | a built-in id (`openrouter`, `openai`, `anthropic`, …) or a local endpoint name |
   | `POCKET_MODEL` | a model id, e.g. `openrouter/openai/gpt-5-mini` |
   | `POCKET_BASE_URL` | only for a custom OpenAI-compatible server; the brain registers it as an endpoint |

5. **Push any commit to `main` on the fork.** That runs the workflow and publishes `pocket-agent.apk` on the rolling `latest` release — one build, with the key and the settings already in it. Download it while logged in (the repo is private) and install it. Android asks once for permission to install unknown apps.

## Where the keys live

Nothing about the model is typed on the phone. The build knows one credential, and everything else is read at
startup from the repo it was built from:

| | where it lives | why |
|---|---|---|
| GitHub token | a **secret**, baked into the APK by `tools/bake-bootstrap.sh` | Actions secrets are write-only through the API, so it cannot be read back off GitHub; it is the only thing worth putting in the APK |
| model key | a **secret**, baked into the APK by `tools/bake-bootstrap.sh` | write-only, so it cannot be read off GitHub — the build is the only way in. Settings on the phone outranks it, and a key typed there is stored locally |
| provider, model, endpoint URL | repository **variables**, read by the brain with that token | rotatable without rebuilding: change the variable, tap **Sync** in Settings, the phone has a new key |

`GET /config` and `POST /chat` never carry the key out of the brain, so Settings shows where a value came from
rather than the value: *from POCKET_MODEL_KEY* or *set on this phone*. Saving in Settings takes a field over from
GitHub — **Follow GitHub again** hands it back. An empty API key field keeps the key that is already in use, so
saving other settings cannot wipe it.

Two guards, because the phone now holds real keys and the agent can write to a repo it can push:

- A push is refused while the working copy contains a string the phone was given (`brain/leakcheck.mjs`), from the
  app, from the Git screen, or from the agent's own `push` tool. It says which files, and which keys.
- CI scans the APK's own assets for anything token-shaped (`node brain/leakcheck.mjs shapes …`), so a developer's
  key cannot ride along in the brain bundle. The baked file is the one it does not scan.

The honest limit: both baked values are in the APK, and an APK can be unpacked. The token reaches one repo — read
it, read its variables, push to it — so keep it scoped to that repo and give it an expiry. The key reaches your
model bill. Both are acceptable while the fork is private and its APK is only downloaded from it; if you ever share
the APK, you have shared both. A fork that sets no secret behaves as before: paste a token in Settings, paste a key,
both stored in the brain's own `config.json` on the device.

## Layout

| Path | What |
|---|---|
| `app/` | The Android app (Kotlin + Jetpack Compose). Three screens — Chat, Git, Settings. |
| `app/src/main/assets/brain/` | The JS the bundled Node runs on launch. |
| `brain/` | The full pi-durable brain (reference / Termux path). |
| `tools/prepare-node.sh` | Vendors Node + libs into `app/src/main/jniLibs/` before the build. |
| `.github/workflows/android.yml` | Vendors Node, then builds the debug APK. |

## Status — barebones v0

- [x] Android app builds and installs from GitHub Actions
- [x] **Three screens under one top bar** — Chat, Git, Settings (gear)
- [x] **Local LLM endpoints** (OpenAI-compatible — llama.cpp `server`): add name + base URL in Settings → Endpoint, models probed from `/v1/models`, registered by the brain as chat-completions providers
- [x] **System prompt shown and editable** in Settings → Prompt — the actual assembled prompt, with the device-fact sections locked
- [x] **Git screen**: dirty work, unpushed commits, clone and push are separate states; a push starts the GitHub Actions build
- [x] Endpoint picker (provider / model / API key) with local endpoints under a divider
- [x] pi-durable brain with durable storage (SQLite) and crash resume
- [x] **The APK carries its own Node 24 runtime — no Termux** (verified on an Android arm64 device: `/health` from the bundled Node)
- [x] App launches and supervises the brain, with live status + a visible log
- [x] **The real pi-durable brain runs inside the APK** (bundled to one 6.8 MB file; SQLite storage persists across app updates and restarts)
- [x] **A real model round-trip on-device** (verified with the user's API key)
- [x] **The agent has coding tools** (`read`/`write`/`edit`/`bash`) working against a git clone of this repo, on the phone
- [x] **Review → commit → push from the app** (isomorphic-git for the buttons, and a real git in the agent's shell)
- [x] **In-app updates** — CI publishes a rolling `latest` release and the app installs it itself
- [x] Provider dropdown instead of a free-text field (list served by the brain's `GET /providers`)
- [x] **Streaming chat** — the reply fills in as the model speaks (`POST /chat/stream`, deltas read off
  pi-durable's conversation view), with the model's thinking in a collapsible block, hidden by default
- [x] **Fork provisioning** — one scoped GitHub token and the model key baked at build time; provider and model read at
  startup from the fork's Actions variables; Settings shows provenance and can override or hand control back
- [x] **Push guard** — a commit or push carrying a key the phone was given is refused, by the app and by the agent

## Keeping pi current

The brain is three pinned pi packages — `pi-durable`, `pi-ai` (the model catalog) and `chord`.
Pi releases often, and its API is not frozen: a bump is a real change, not a version edit.
The current pins are **1.7.0**, and the last two jumps taught these rules:

- **A renderer reads state, not events.** Pi 1.5 removed `watchEvents()`. `brain/stream.mjs` now
  reduces successive conversation views — `conversation.watch()`, whose `docs["pi.live"]` holds the
  in-flight partial, the tool round and whether the run is busy — into the app's SSE frames. The app's
  reducer and its chat tabs did not change for it: the frames are the contract, and pi is behind them.
- **The tool schemas are pi's.** `defineTool` takes JSON Schema from `@earendil-works/pi-schema`
  (`obj`, `str`, `opt`), not TypeBox.
- **A database written by a newer pi is not meant to be opened by an older one.** Upgrading the app
  migrates the phone's `session.sqlite`; installing an older APK over it does not. Pi's catalog of
  models ships inside `pi-ai`, so a new model arrives with a pi release: bump, build, update.
  Settings shows the date that catalog was generated, so a stale list is visible.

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
`node_modules` become one ~6.8 MB `main.mjs` (instead of ~115 MB of packages), so the app unpacks a
single file and runs it.

## Brain data

The brain keeps its state in the app's private storage (`filesDir/brain/`): `session.sqlite` for
conversations and `config.json` for the chosen endpoint. Android preserves that across app updates
**only if the new APK is signed with the same key** — which is why the fork's first build uses the
signing key from [Start from a fork](#start-from-a-fork).

## Editing its own source

The agent's working directory (`filesDir/workspace`) is a git clone of this repo, so "change yourself"
is just editing files there. The loop:

1. Chat with the agent; it uses `read`/`write`/`edit`/`bash` to change the working copy.
2. Open the **Git** screen to see the diff. Nothing is committed without you.
3. **Commit**, then **Push** (unpushed commits stay visible until they're pushed). GitHub Actions builds a new APK; install it as an update.

The Git screen and the commit/push tools run in-process via isomorphic-git (`brain/git.mjs`), so
they need no binary at all. The agent's `bash` tool is a different story: it gets a real git,
carried in the APK as `libgit.so` and symlinked into `filesDir/git` at launch, with the repo token
supplied as a credential helper so `clone`, `fetch` and `push` work from the shell. There is still
no bash — the shell is `/system/bin/sh`. `GET /selftest` verifies the execution environment on any
device.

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

- **One path for a change.** The agent edits this repo. You review, commit, and push. GitHub Actions
  builds an APK, and the app offers the install. Prompt text can still be rewritten in Settings
  without a rebuild.
- **Git is the safety net.** Every change is a diff you approve before it lands. "It broke itself" is
  one revert away.
- **Experimental dependency.** pi-durable is experimental and its API changes between releases.
  Versions are pinned exactly in `brain/package.json`, and [Keeping pi current](#keeping-pi-current)
  records what a bump touches.

_This commit was made from the app itself._
