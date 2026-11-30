# Pocket Agent — v0.8.0 plan

Two changes, in this order: the pi upgrade first (it rewrites the streaming layer
and the tool schemas), then secret provisioning (config plumbing, CI, Settings UI).

Status: **both phases implemented.** Phase A is committed; Phase C below is what has
not been executed on this machine or on a device yet.

## A. pi 1.3.0 -> 1.7.0  ✅ committed as `dbe48ab`

- [x] `package.json`: `@earendil-works/pi-durable` 1.3.0 → 1.7.0, `@earendil-works/pi-ai` 1.3.0 → 1.7.0, `@earendil-works/chord` 1.3.0 → 1.7.0, add `@earendil-works/pi-schema`
- [x] `brain/ship.mjs`: TypeBox → `pi-schema` (`obj`/`str`/`opt`)
- [x] `brain/stream.mjs`: `watchEvents()` is gone in pi 1.5 — read the chat off the
  conversation view (`conversation.watch()` + `docs["pi.live"]`), keep the app's SSE
  frames identical so the Kotlin reducer and the chat tabs did not have to move
- [x] `brain/test/stream.test.mjs` rewritten; `brain/test/stream-live.test.mjs` added
  (real harness, real SQLite, fake OpenAI-compatible server: stream, tool round,
  history, fresh ids, second tab streaming)
- [x] provider env map moved to `brain/providers.mjs`, pinned by a test in both
  directions (no pi provider missing from it, no stale one in it)
- [x] migration checked by hand: a `session.sqlite` written by 1.3.0 opens, reads and
  continues under 1.7.0 (`brain/test/README.md` has the procedure)
- [x] app version 0.7.5 → 0.8.0; bundle re-built (6.8 MB); README "Keeping pi current"

## B. Hybrid secret provisioning  ✅ implemented

Design: the APK carries exactly one credential — a scoped GitHub token baked from an
Actions **secret** — and reads everything else at startup from the fork's Actions
**variables**, which that token can read. Secrets are write-only through the API;
variables are readable, which is why the split is that way round.

- [x] `brain/secrets.mjs` — pure provisioning: parse the baked bootstrap and the
  variables, decide what to apply, say where each value came from
  (`POCKET_MODEL_KEY` / `POCKET_PROVIDER` / `POCKET_MODEL` / optional `POCKET_BASE_URL`)
- [x] precedence: what was saved in Settings > GitHub variables > baked bootstrap;
  `overridden` is persisted, Settings can hand control back
- [x] a custom endpoint's key lands on the endpoint the provider points at, not only on
  the built-in slot (otherwise the request goes out with the placeholder)
- [x] `brain/server.mjs` — provision at startup and on `POST /secrets/sync`; `/health`
  and `/config` report provenance (`keySource`, `bootstrap`, `provisioned`,
  `catalogGeneratedAt`); `/config` no longer returns the key
- [x] `GET /auth/github-token` — the repo token, to the app alone: the app generates a
  per-launch token (`BrainProcess.localToken`) and sends it as `x-pocket-token`, because
  every app on the phone can reach 127.0.0.1:8787
- [x] the app reads that token back and uses it for the private-release updater and the
  Git screen's push; a token typed in Settings still wins
- [x] the chat body carries only the message — the brain holds endpoint, model and key
- [x] `BrainProcess.mirrorBootstrap` — `assets/secrets/bootstrap.json` is mirrored into
  the brain's data dir (a rotated token arrives with the next APK); Settings overrides
  live in `config.json`, so mirroring cannot stomp on a user's choice
- [x] `tools/bake-bootstrap.sh` + CI step (`secrets.POCKET_BOOTSTRAP_TOKEN`),
  `.gitignore` for `app/src/main/assets/secrets/`
- [x] `brain/leakcheck.mjs` — the push guard: refuse a push whose working copy holds a
  string the phone was given, from the app, the Git screen, and the agent's `push` tool;
  plus `shapes` mode, which CI runs over the APK's own assets to catch a developer's key
  in the bundle by shape alone
- [x] `ProvisioningModel.kt` + Settings → Endpoint: provenance line, warnings, catalog
  date, **Sync**, **Follow GitHub again**; an empty key field keeps the key in use
- [x] tests: `brain/test/secrets.test.mjs`, `brain/test/provisioning.test.mjs` (fake
  GitHub + fake model server: the model is called with the variable's key, a rotated key
  arrives, an unreachable GitHub keeps the last good one, the push guard fires),
  `brain/test/leakcheck.test.mjs`, `app/src/test/.../ProvisioningModelTest.kt`

## C. Verified here, and what still needs a phone

- [x] `./gradlew testDebugUnitTest` — 75 Kotlin unit tests green, including the new
      `ProvisioningModelTest` (it caught the wire shape of `sources`: the brain names a
      variable with an object, not a string)
- [x] `./gradlew assembleDebug` — builds; the 48 MB APK carries the 7.2 MB pi-1.7.0
      brain bundle
- [x] bake → ship check, by hand: `POCKET_BOOTSTRAP_TOKEN=… bash tools/bake-bootstrap.sh`
      puts `assets/secrets/bootstrap.json` in the APK, `git check-ignore` says the path
      is ignored, and `npm run leakcheck` still passes because the baked file is the one
      file the scan does not look at
- [x] brain suite: 110 tests
- [ ] on device: `/health` reports `keySource: POCKET_MODEL_KEY`; chat works with no key
      typed; rotate the variable, tap Sync, chat again
- [ ] on device: write a provisioned key into a workspace file, push from the Git screen,
      read the refusal
