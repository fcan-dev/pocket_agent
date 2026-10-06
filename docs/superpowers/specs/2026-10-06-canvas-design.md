# Canvas and Print: design spec

**Date:** 2026-10-06
**Status:** approved, not yet implemented
**Supersedes:** the earlier Canvas-only draft of this file.
**Scope:** restructure the shell around a web-rendered Canvas for hot work, and a native Print
surface for permanent work, including the ability to version and push the Canvas itself.

---

## 1. Context

Pocket Agent today is a chat app: one screen, transcript, a status card, buttons for
Changes/Settings. The agent can edit its own source, and a commit plus push reaches the phone
through CI in roughly 2.5 minutes.

That loop is right for *the app* and wrong for *what the user builds with it*. Three problems:

1. **Chat is the wrong primary surface.** The work product is whatever the user and the agent
   build, not the transcript.
2. **`brain/` edits silently do nothing.** The agent edits `workspace/brain/server.mjs`, but the
   running brain is the esbuild bundle at `filesDir/brain/main.mjs`. A brain change only takes
   effect after CI rebuilds the bundle and the user installs. This is a trap.
3. **There is no fast lane for experimentation**, and no deliberate lane for the shell. Everything
   costs 2.5 minutes.

The conclusion the whole design rests on: **an APK can never be a hot layer.** Building one needs
the Android toolchain. Compose is not runtime hot-swappable. So the APK becomes a frozen shell, and
everything that wants to be fast moves outside it.

## 2. Goals

- **Canvas** is the primary surface. It starts blank, and it belongs to the user.
- Users (working with the agent) can build **widgets and miniapps** of arbitrary kind.
- An agent edit to Canvas content is visible in **under one second**: no commit, no CI, no install.
- **Print** is a native surface for permanent change: the shell (which produces an APK) and the
  Canvas itself (which produces history).
- Committing is always the user's choice. For both lanes.
- The shell becomes something we rarely change.

### Non-goals (v1)

- Sharing or installing widgets between people.
- Native capabilities exposed to widgets (camera, notifications, files, sensors).
- Multiple canvases or tabs.
- A widget store or gallery.
- Tablet/TV split view with a permanently docked chat panel.

## 3. Design

### 3.1 Two lanes

| | **Canvas** | **Print** |
|---|---|---|
| Surface | WebView, web technology | Native, part of the shell |
| Change scope | widgets, miniapps, anything built | the shell itself: Kotlin, drawer, Print, icon |
| Latency | under a second | ~1.5 to 2.5 min (CI build, then install) |
| Lifecycle | live, local | commit, push, Actions, APK |
| Versioned on | `canvas` branch, optionally | `main` branch |
| Who owns it | the agent, freely | the user, deliberately |

**The governing principle:** the recovery lane must not depend on the thing it recovers. If Print
were web-rendered, an agent that broke the Canvas would also break the ability to fix the shell.
So **Print is native and always reachable**, even when the Canvas is a blank page and even when the
brain is dead. This is what makes the frozen shell safe rather than limiting.

### 3.2 Shell IA

```
+-------------------------------+
|  Canvas (WebView)             |   primary, always mounted, starts blank
|                               |
|                          (o)  |   edge handle, drag to reveal chat
+-------------------------------+
      swipe  ->  +-----------------------+
                 |  Chat drawer (native) |   ~88% width, drag to dismiss
                 |  status pill          |
                 |  transcript           |
                 |  [Print] [Settings]   |
                 |  input                |
                 +-----------------------+
                          |
                          v
                 +-----------------------+
                 |  Print (native)       |   full-screen takeover
                 |  SHELL  -> APK        |
                 |  CANVAS -> history    |
                 +-----------------------+
```

- The Canvas owns the screen. The chat drawer overlays it from the trailing edge.
- The drawer reveals on an edge drag or a tap on the handle; it dismisses by dragging back, tapping
  the scrim, or system back.
- The brain status pill lives in the drawer header, so it never covers Canvas content.
- Print opens from the drawer and takes over the screen. It is never rendered in the WebView.
- Settings remains reachable from the drawer.

### 3.3 Canvas runtime

- The brain serves `filesDir/canvas/` from the **existing** server on `127.0.0.1:8787`, under the
  path prefix `/canvas/`. No second port, no second process.
- All Canvas responses carry `Cache-Control: no-store`.
- **Hot reload is server-injected.** Every served `.html` gets a small client script inserted before
  `</body>`. The script subscribes to SSE at `/canvas/events` and reloads on a change event.
  Server-side injection means hot reload works no matter what markup the agent writes.
- The brain watches `filesDir/canvas/` with `fs.watch({ recursive: true })`, **ignoring `.git/`**
  (see 3.7).

SSE rather than WebSocket: the channel is one-way, and SSE reconnects on its own.

### 3.4 Print (native)

Print is where change becomes permanent. It has two independent plates.

```
PRINT
  SHELL   -> APK                              branch main
    app/MainActivity.kt      modified
    brain/server.mjs         modified
    [ Commit ]   [ Push ]                     -> triggers a build

  CANVAS  -> history                          branch canvas
    apps/weather/index.html  modified
    apps/timer/              added (3 files)
    [ Commit ]   [ Push ]                     -> no build

  build status (after a shell push)
    running  Vendor the Node runtime
    success  2m 14s
    -> Update available, build 14   [ Install ]
```

- Each plate shows its changed files, a full diff, a commit message field, and Commit and Push.
- **Committing is manual and per plate.** The agent may *stage* changes, but a human presses Commit.
  Git is the safety net for both lanes.
- Pushing the shell plate triggers the existing Actions workflow and, when it succeeds, the existing
  in-app update path.
- Pushing the canvas plate triggers nothing. The workflow is scoped to `main`.
- After a shell push, Print shows **live build status** (see 4.5) instead of pushing into silence.

### 3.5 Filesystem layout

```
filesDir/canvas/                 the hot layer. A git repository.
  .git/                          never served over HTTP, never watched
  index.html                     the board
  apps/<slug>/app.json           { name, icon, size }
  apps/<slug>/index.html         the widget

filesDir/workspace/              the shell: a clone of this repo on main
filesDir/brain/                  brain runtime: main.mjs, session.sqlite, config.json, logs
```

**Canvas is its own git repository**, separate from the shell clone. It is local-only by default:
you get history and revert with zero setup, and Push stays disabled until a remote is configured.

The recommended remote is **the same repo, on a `canvas` branch**. This keeps one repository and one
token, and because the Actions workflow is scoped to `main`, pushing canvas can never start an APK
build.

Because Canvas is separate from the shell clone, widget work never dirties the shell's working tree.
The two lanes have different cadences and different diffs.

**Ownership of the board.** The brain *seeds* `canvas/index.html` from a starter template bundled in
the APK when the file is absent (first run, or if it is deleted). After that the agent owns it and
may rewrite it freely. The shell guarantees a sane first screen but never fights the agent for the
file afterwards.

The agent's system prompt names both paths and states plainly that `canvas/` is what the user sees
and `workspace/` is its own source.

### 3.6 Design system

Per the design skill's Section 13, native mobile uses Material directly; Material 3 is the system.
The skill's cross-cutting rules still apply.

- **Theme:** dark-locked. One theme, no section flips.
- **Base:** graphite/zinc neutral.
- **Accent:** amber. A single accent, locked to a specific value at implementation time and used
  identically everywhere. Chosen deliberately against the Material default purple in use today.
- **Type:** Roboto (the platform font) with an explicit scale: display 28sp, title 20sp, body 15sp,
  label 12sp with letterspacing.
- **Shape lock:** panels 20dp, cards 14dp, controls pill. One documented scale, obeyed everywhere.
  (Today: 12dp, 10dp and pill with no rule.)
- **States:** the blank Canvas gets a composed empty state, because it is the first thing the user
  sees and must say what this place is. Plus loading skeletons, inline errors, and `:active` press
  feedback on every control.
- **Icon:** a real adaptive launcher icon replaces the default Android robot.
- **Copy:** no em-dashes anywhere in visible strings. Plain sentences over decorative ones.

### 3.7 Security

A language model writes code that runs in a browser engine, so the Canvas is treated as untrusted.

- WebView navigates only to `127.0.0.1`. Every other URL is refused in `shouldOverrideUrlLoading`.
- `allowFileAccess = false`, `allowContentAccess = false`.
- **No `addJavascriptInterface` in v1.** There is no native bridge. Widgets are pure web.
- **`.git/` is never served.** The static handler refuses any path whose components include `.git`,
  so the canvas remote URL and its configuration cannot leak to the WebView.
- **`.git/` is never watched.** Commits rewrite many files under `.git/`; without this filter every
  commit would fire the reload channel and blank the Canvas mid-edit.
- The shell fetches nothing from the internet on the Canvas's behalf.

## 4. Interfaces

### 4.1 HTTP

Canvas serving, added to the existing brain server:

| Method | Path | Behaviour |
|---|---|---|
| GET | `/canvas/` | serves `index.html`, seeding it from the bundled starter if absent |
| GET | `/canvas/*` | serves a file from `filesDir/canvas/`, with traversal and `.git` guarded |
| GET | `/canvas/events` | SSE stream of reload events |

Repository operations, generalised over a target so both lanes share one implementation:

| Method | Path | Behaviour |
|---|---|---|
| POST | `/repo/{target}/clone` | clones the target's remote into its directory |
| GET | `/repo/{target}/status` | branch, remote configured, changed files |
| GET | `/repo/{target}/diff` | unified diff of the working tree against HEAD |
| POST | `/repo/{target}/commit` | stages everything and commits, returns the new sha |
| POST | `/repo/{target}/push` | pushes the current branch, returns the pushed sha |

`target` is `shell` or `canvas`. This replaces today's `/repo/*` routes, which operated on the shell
implicitly. The app is the only client, so no compatibility shim is needed.

Existing routes (`/health`, `/chat`, `/selftest`, `/config`) are unchanged. `/config` gains the
canvas remote settings.

Path traversal is rejected everywhere: the resolved path must stay inside the relevant directory.

### 4.2 Repository targets

| Target | Directory | Default branch | Remote |
|---|---|---|---|
| `shell` | `filesDir/workspace` | `main` | this repo |
| `canvas` | `filesDir/canvas` | `canvas` | unset by default; recommended: this repo, `canvas` branch |

A canvas with no remote is still a working repository: initialised locally on first use, so commits
and history work. Push returns a clear error until a remote is configured.

The canvas repository is initialised on branch `canvas`. **The first push creates that branch on the
remote**, so a brand new canvas needs no manual setup on GitHub.

### 4.3 `app.json`

```json
{
  "name": "Weather",
  "icon": "cloud",
  "size": "2x1"
}
```

- `name`: display label, required.
- `icon`: a short glyph name or emoji; optional.
- `size`: `1x1` (default), `2x1`, or `2x2`; optional.

Unknown fields are ignored. A malformed `app.json` makes the board skip that app rather than fail.

### 4.4 SSE reload protocol

- Connect: `GET /canvas/events` with `Accept: text/event-stream`.
- On any change under `canvas/` outside `.git/`, the server sends `event: reload` with
  `data: {"path": "..."}`.
- Changes are debounced (about 120 ms) so a multi-file write yields one event.
- The injected client reloads the page on `reload`.

### 4.5 Build status

Print needs to know whether a pushed shell commit built.

- `/repo/shell/push` returns the pushed commit sha.
- The app polls the GitHub Actions API for that sha:
  `GET /repos/{owner}/{repo}/actions/runs?head_sha={sha}`.
- Print renders queued, in progress, success, or failure, and on success surfaces the existing
  "Update available" path.

This is app-side, using the token already held for releases and clones. The brain is not involved.

### 4.7 Canvas widget storage

Each widget gets its own namespaced key-value store, scoped by its directory slug.

`localStorage` alone is not enough: all widgets share one origin, so they would share one store.
Instead the brain exposes a small HTTP store and injects a thin helper alongside the reload client:

| Method | Path | Behaviour |
|---|---|---|
| GET | `/canvas/kv/{slug}` | returns the widget's store as a JSON object |
| PUT | `/canvas/kv/{slug}/{key}` | sets one key |
| DELETE | `/canvas/kv/{slug}/{key}` | removes one key |

- `{slug}` is validated against the set of existing app directories, so a widget cannot read another
  widget's store by guessing a name.
- Backed by a single JSON file under `filesDir/brain/`, written atomically.
- The injected helper exposes `canvas.kv.get()`, `canvas.kv.set(k, v)` and `canvas.kv.delete(k)`,
  which proxy to those routes.
- This stays inside the no-native-bridge rule from 3.7: it is ordinary HTTP to localhost, not a
  JavaScript interface onto native code.

### 4.6 Build speed

The shell lane is inherently the slow one, so we shorten it:

- Cache the downloaded Termux packages (`tools/prepare-node.sh` already has a cache directory).
- Cache `brain/node_modules` keyed on `brain/package-lock.json`.

Target: roughly 1.5 minutes rather than 2.5.

## 5. Failure modes

| Failure | Behaviour |
|---|---|
| `canvas/` missing | Created at startup; board serves the starter page with the empty state |
| `.git` requested over HTTP | Refused with 404 |
| `.git` changes trigger the watcher | Filtered out; no reload, no phantom diff |
| `app.json` malformed | That tile is skipped; the rest of the board renders |
| Widget throws in its iframe | Only that iframe breaks; the board survives |
| Canvas repo has no remote | Commit and history work; Push shows "set a canvas remote" |
| Canvas diverges from remote | Push is refused by the remote; Print shows the error verbatim |
| Brain not running | Canvas shows a "brain not responding" page; the drawer shows the log |
| Agent breaks the Canvas badly | Print is native and unaffected; Print can be used to fix the shell |
| SSE drops | Injected client reconnects automatically (browser default) |
| Shell build fails | Print shows the failed step and links to the run |
| Watcher misses an event | A manual refresh in the Canvas reloads the WebView |

## 6. Verification

1. **Static serving:** `curl 127.0.0.1:8787/canvas/` returns the board.
2. **Traversal and dotfiles:** `/canvas/../brain/config.json` and `/canvas/.git/config` are both refused.
3. **Hot reload:** editing a widget file while the Canvas is open reloads the WebView within ~1 s.
4. **No reload on commit:** committing in the canvas repo does not reload the Canvas.
5. **Widget lifecycle:** the agent creates `apps/weather/{app.json,index.html}`; a new tile appears
   with no APK change.
6. **Canvas versioning:** commit canvas changes, verify history, then push to the `canvas` branch and
   confirm on GitHub that no Actions run started.
7. **Shell versioning:** commit and push a shell change; Print shows the build progress and then the
   update.
8. **Drawer:** swiping opens the drawer over the Canvas; Canvas state survives open and close (the
   WebView is not recreated).
9. **Update survival:** install a new APK; widgets, canvas history and brain data all persist.
10. **Recovery:** deliberately break the Canvas board; Print still opens and works.
11. **No bridge:** a widget calling a native function fails, because there is none.

## 7. Rollout

1. **Brain:** canvas serving with traversal and `.git` guards, HTML injection, SSE, filtered watcher,
   seeded board, namespaced widget store, generalised repo targets, canvas remote settings.
2. **Shell:** WebView Canvas, chat drawer, native Print with two plates, build status polling.
3. **Design pass:** theme, type scale, shape lock, empty state, empty and error states, app icon.
4. **CI:** caches for the vendor step and `node_modules`.
5. Ship as one release. This is the last shell change that should be big.

## 8. Resolved and open questions

**Resolved**

- Widgets get a namespaced key-value store, scoped by slug (see 4.7). `localStorage` is insufficient
  because all widgets share one origin.
- A canvas with no remote creates its branch on first push, rather than requiring the branch to exist
  on GitHub first (see 4.2).

**Still open**

- Do we ever want a narrow native bridge, and if so which capabilities first? Deliberately deferred:
  nothing in v1 needs one, and adding one narrows the safety margin that the rest of this design
  depends on.
