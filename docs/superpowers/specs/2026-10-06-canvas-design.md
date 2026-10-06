# Canvas: design spec

**Date:** 2026-10-06
**Status:** approved, not yet implemented
**Scope:** restructure the app shell around a web-rendered Canvas, and make agent-built
widgets live-update without an APK rebuild.

---

## 1. Context

Pocket Agent today is a chat app: one screen, transcript, a status card, and buttons for
Changes/Settings. The agent can edit its own source, and a commit+pushed change reaches the
phone through CI in roughly 2.5 minutes.

That loop is right for *the app*, but wrong for *what the user builds with it*. Two problems:

1. **Chat is the wrong primary surface.** The user's real work product is whatever they and the
   agent build, not the transcript.
2. **`brain/` edits silently do nothing.** The agent edits `workspace/brain/server.mjs`, but the
   running brain is the esbuild bundle at `filesDir/brain/main.mjs`. A brain change only takes
   effect after CI rebuilds the bundle and the user installs. This is a trap.

The conclusion this spec is built on: **an APK can never be a hot layer.** Building one needs the
Android toolchain (~2.5 min in CI). Compose is not runtime hot-swappable. So the APK becomes a
frozen shell and everything dynamic moves outside it.

## 2. Goals

- Canvas is the primary surface; it starts blank and belongs to the user.
- Users (via the agent) can build **widgets and miniapps** of arbitrary kind.
- An agent edit to Canvas content is visible in **under one second**, with no commit, no CI, no
  install.
- The shell becomes something we rarely change.
- Chat remains first-class, but as a large drawer rather than the app.

### Non-goals (v1)

- Sharing/installing widgets between people or devices.
- Native capabilities exposed to widgets (camera, notifications, files, sensors).
- Multiple canvases or tabs.
- Tablet/TV split-view with a permanently docked chat panel.

## 3. Design

### 3.1 Shell IA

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
                 |  [Changes] [Settings] |
                 |  input                |
                 +-----------------------+
```

- The Canvas owns the screen. The chat drawer overlays it from the trailing edge.
- Drawer reveals on an edge drag or a tap on the handle; dismisses by dragging back, tapping the
  scrim, or system back.
- The brain status pill moves from the top of the screen into the drawer header, so it never
  covers Canvas content.
- Changes and Settings stay reachable from the drawer.

### 3.2 Canvas runtime

- The brain serves `filesDir/canvas/` from the **existing** server on `127.0.0.1:8787`, under the
  path prefix `/canvas/`. No second port, no second process.
- All Canvas responses carry `Cache-Control: no-store`.
- **Hot reload is server-injected.** Every served `.html` gets a small client script inserted
  before `</body>`. The script subscribes to SSE at `/canvas/events` and reloads on a change
  event. Server-side injection means hot reload works no matter what markup the agent writes.
- The brain watches `filesDir/canvas/` with `fs.watch({ recursive: true })`.

SSE rather than WebSocket: the channel is one-way, and SSE reconnects on its own.

### 3.3 Filesystem layout

```
filesDir/canvas/                 the hot layer. Always present, created at brain startup.
  index.html                     the board
  apps/<slug>/app.json           { name, icon, size }
  apps/<slug>/index.html         the widget

filesDir/workspace/              the git clone of this repo (the agent's own source)
filesDir/brain/                  brain runtime: main.mjs, session.sqlite, config.json, logs
```

`canvas/` is deliberately **separate from the repo clone**: widgets are live-local, not versioned.
It lives in app storage, so it survives APK updates the same way the brain's SQLite does.

**Ownership of the board.** The brain *seeds* `canvas/index.html` from a starter template bundled
in the APK when the file is absent (first run, or if it is deleted). After that the agent owns it
and may rewrite it freely. So the shell guarantees a sane first screen, but never fights the agent
for the file afterwards.

The agent's system prompt names both paths and states plainly that `canvas/` is what the user sees.

### 3.4 Design system

Per the design skill's Section 13, native mobile uses Material directly; Material 3 is the system.
The skill's cross-cutting rules still apply.

- **Theme:** dark-locked. One theme, no section flips.
- **Base:** graphite/zinc neutral.
- **Accent:** amber. A single accent, locked to a specific value at implementation time and used
  identically everywhere. Chosen deliberately against the Material default purple in use today.
- **Type:** Roboto (the platform font) with an explicit scale: display 28sp, title 20sp, body 15sp,
  label 12sp with letterspacing.
- **Shape lock:** panels 20dp, cards 14dp, controls pill. One documented scale, obeyed everywhere.
  (Today: 12dp/10dp/pill with no rule.)
- **States:** the blank Canvas gets a composed empty state, because it is the first thing the user sees
  and must say what this place is. Plus loading skeletons, inline errors, and `:active` press
  feedback on every control.
- **Icon:** a real adaptive launcher icon replaces the default Android robot.

### 3.5 Security

A language model writes code that runs in a browser engine, so the Canvas is treated as untrusted.

- WebView navigates only to `127.0.0.1`. Every other URL is refused in `shouldOverrideUrlLoading`.
- `allowFileAccess = false`, `allowContentAccess = false`.
- **No `addJavascriptInterface` in v1.** There is no native bridge. Widgets are pure web.
- The shell fetches nothing from the internet.

## 4. Interfaces

### 4.1 HTTP (added to the existing brain server)

| Method | Path | Behaviour |
|---|---|---|
| GET | `/canvas/` | serves `index.html`, seeding it from the bundled starter if absent |
| GET | `/canvas/*` | serves a file from `filesDir/canvas/`, path-traversal guarded |
| GET | `/canvas/events` | SSE stream of reload events |

Existing routes (`/health`, `/chat`, `/repo/*`, `/selftest`, `/config`) are unchanged.

Path traversal is rejected: the resolved path must stay inside `filesDir/canvas/`.

### 4.2 `app.json`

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

### 4.3 SSE reload protocol

- Connect: `GET /canvas/events` with `Accept: text/event-stream`.
- On any change under `canvas/`, the server sends `event: reload` with `data: {"path": "..."}`.
- Changes are debounced (~120 ms) so a multi-file write yields one event.
- The injected client reloads the page on `reload`.

## 5. Failure modes

| Failure | Behaviour |
|---|---|
| `canvas/` missing | Created at startup; board serves the starter page with the empty state |
| `app.json` malformed | That tile is skipped; the rest of the board renders |
| Widget throws in its iframe | Only that iframe breaks; the board survives |
| Brain not running | Canvas shows a "brain not responding" page; the drawer shows the log |
| SSE drops | Injected client reconnects automatically (browser default) |
| Watcher misses an event | A manual pull-to-refresh in the Canvas reloads the WebView |

## 6. Verification

1. **Static serving:** `curl 127.0.0.1:8787/canvas/` returns the board; traversal attempts
   (`/canvas/../../etc/passwd`) are refused.
2. **Hot reload:** write a file into `canvas/` while the Canvas is open; the WebView reloads
   within ~1 s. Verified by editing a widget and watching the screen.
3. **Widget lifecycle:** agent creates `apps/weather/{app.json,index.html}`; a new tile appears
   without touching the APK.
4. **Drawer:** swipe opens the drawer over the Canvas; Canvas state survives open/close (the
   WebView is not recreated).
5. **Update survival:** install a new APK; widgets and brain data persist.
6. **No bridge:** a widget calling a native function fails (there is none).

## 7. Rollout

1. Brain: canvas serving, injection, SSE, watcher, path guard.
2. Shell: WebView Canvas, drawer, design system pass (theme, type, shape, empty state, icon).
3. Ship as one release; the shell change is the only part that needs CI.

## 8. Open questions

- Should widgets get a scoped key-value store? `localStorage` works today, but it is per-origin and
  therefore shared across every widget, so a namespaced store may be wanted later.
- Do we ever want a narrow native bridge, and if so which capabilities first?
