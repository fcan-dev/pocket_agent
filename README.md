# Pocket Agent

A personal Android agent that lives on your phone — and whose project is itself.

The app is a thin chat shell. The brain is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable)
harness running on the phone, and its working copy is this repo. So as you talk to it, it can edit
its own source; when you like a change, you commit and push, GitHub builds a new APK, and you install it.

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
| `app/` | The Android app (Kotlin + Jetpack Compose). Chat screen + endpoint picker. |
| `brain/` | The pi-durable harness. Runs in Termux on the phone, serves `127.0.0.1:8787`. |
| `.github/workflows/android.yml` | Builds the debug APK on every push. |

## Status — barebones v0

- [x] Android app builds and installs from GitHub Actions
- [x] Chat screen + endpoint picker (provider / model / API key)
- [x] pi-durable brain with durable storage (SQLite) and crash resume
- [ ] App auto-starts / talks to the brain end-to-end on device
- [ ] The agent editing its own source (coding tools pointed at this repo)
- [ ] In-app "update available" from GitHub Releases

## Run the brain (on the phone, in Termux)

```bash
pkg install nodejs-lts git
cd brain
npm install
node server.mjs
```

Then set **Brain URL** in the app to `http://127.0.0.1:8787` and pick a provider + model + API key.

## Build the app

```bash
./gradlew assembleDebug        # -> app/build/outputs/apk/debug/app-debug.apk
```

Or just push — GitHub Actions builds it and uploads the APK as an artifact.

## Design notes

- **Two speeds of self-change.** Flows (tools, prompts) hot-swap live via pi-durable's extension
  registry — no rebuild. The app itself changes through the push → Actions → install loop. Both live
  in this one repo so the agent can touch either.
- **Git is the safety net.** Every change is a diff you approve before it lands. "It broke itself" is
  one revert away.
- **Experimental dependency.** pi-durable is experimental and its API changes between releases.
  Versions are pinned exactly in `brain/package.json`.
