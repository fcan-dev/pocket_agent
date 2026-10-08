# Canvas: design spec

**Date:** 2026-10-06
**Status:** approved, not yet implemented
**Supersedes:** earlier drafts of this file, including the two-lane "Print screen" version.
**Scope:** one screen called Canvas that holds things the user adds, with chat in a sidebar and
push/build as a flow rather than a destination.

---

## 1. Context

Pocket Agent today is a chat app: one screen, transcript, a status card, and dialogs. The agent can
edit its own source, and a commit plus push reaches the phone through CI in roughly 2.5 minutes.

That loop is right for *the app* and wrong for *what the user builds with it*. Two problems:

1. **Chat is the wrong primary surface.** The work product is whatever the user and the agent build,
   not the transcript.
2. **Every change costs a build.** There is no fast lane, so experimentation is priced in minutes.

The conclusion the design rests on: **an APK can never be a hot layer.** Building one needs the
Android toolchain, and Compose is not runtime hot-swappable. So the APK becomes a frozen shell and
anything that wants to be fast lives outside it, as data.

## 2. Goals

- **One screen: Canvas.** No tabs, no hub, no second destination.
- The canvas is **free**: the user, working with the agent, adds whatever they want to it.
- Adding something made of web content is **instant**, with no commit, build or install.
- Adding something that needs new native code is possible, and is honestly shown as **pending a
  build** rather than silently missing.
- **Chat lives in a large sidebar**, unchanged from the earlier design.
- **Push and build are a flow in the sidebar**, not a screen you navigate to.
- The **system prompt is readable and editable** next to the conversation it governs.

### Non-goals (v1)

- Sharing canvases or items between people.
- Native capabilities exposed to web items (camera, notifications, files, sensors).
- Multiple canvases.
- A widget store or gallery.
- Tablet/TV split view with a permanently docked sidebar.

## 3. Design

### 3.1 One screen

```
+---------------------------------+
|  Canvas                         |   the only screen
|                                 |
|  +--------+  +--------+         |   items, from canvas.json
|  |webview |  |webview |         |
|  +--------+  +--------+         |
|                                 |
|  +-------------------------+    |
|  | needs a newer build     |    |   an item whose kind the shell does not know
|  +-------------------------+    |
|                                 |
|                          (o) ---+--> swipe --> +----------------+
+---------------------------------+              | Chat sidebar   |
                                                 |  ~88% width    |
                                                 |  system prompt |
                                                 |  transcript    |
                                                 |  push / build  |
                                                 +----------------+
```

- The Canvas fills the screen and is the only destination.
- The chat sidebar overlays it from the trailing edge. It reveals on an edge drag or a tap on the
  handle, and dismisses by dragging back, tapping the scrim, or system back.
- There is no Print screen, no tab bar, and no navigation stack beyond the sidebar.

### 3.2 The canvas is free

The canvas holds **items**. An item is described by data, so the agent can add one by writing files:

```
filesDir/canvas/
  canvas.json                 the manifest: an ordered list of items
  items/<id>/                 whatever that item needs
  .git/                       never served, never watched
```

`canvas.json`:

```json
{
  "items": [
    { "id": "clock", "kind": "webview", "title": "Clock", "size": "1x1" },
    { "id": "notes", "kind": "webview", "title": "Notes", "size": "2x1" }
  ]
}
```

- `id`: directory name under `items/`, required, unique.
- `kind`: what the shell should render. `webview` is the one kind the shell ships.
- `title`: display label. Optional.
- `size`: `1x1` (default), `2x1`, or `2x2`. Optional.

**The boundary that makes this work:** the shell renders kinds it knows, and renders a placeholder
saying "needs a newer build" for kinds it does not. So:

| What the user adds | What happens |
|---|---|
| a webview | live in under a second |
| anything inside a webview | live in under a second |
| something needing new native code | placeholder until push, build, update |

Web content is free. New native code costs a build. The agent can therefore *stage* work it cannot
yet run, which is a property worth having rather than a limitation to hide.

An unknown kind is not an error: the placeholder names the kind so the user can see what is waiting.

### 3.3 Web item serving and hot reload

- The brain serves `filesDir/canvas/` from the existing server on `127.0.0.1:8787`, under `/canvas/`.
  No second port, no second process.
- All Canvas responses carry `Cache-Control: no-store`.
- **Hot reload is server-injected.** Every served `.html` gets a small client script before
  `</body>`, subscribing to SSE at `/canvas/events` and reloading on a change. Injection is
  server-side so it works no matter what markup the agent writes.
- The brain watches `filesDir/canvas/` with `fs.watch({ recursive: true })`, ignoring `.git/`.

SSE rather than WebSocket: one-way is all we need, and the browser reconnects on its own.

### 3.4 Chat sidebar

- Same as the earlier design: ~88% screen width on a phone, drag to reveal and dismiss.
- Contains: the brain status pill, the system prompt, the transcript, the input, and the push flow.
- Contains no navigation to other screens.

### 3.5 The push flow

Push is a **state of the sidebar**, not a screen.

- When the shell repository has no uncommitted changes, the push affordance is absent.
- When it does, the sidebar shows a compact strip: the count of changed files and a way to open the
  diff inline. The diff is monospace and scrollable, and expands in place.
- Committing is manual. The agent may stage changes; a human presses Commit.
- Pushing the shell triggers the Actions build, and the strip becomes live build status: queued,
  running, the current step, then success or failure. On success it offers the update.
- The canvas repository has its own, quieter version of the same strip. Pushing it triggers no build.
- A failed build shows the failure and a link to the run, rather than sitting on "running".

### 3.6 The system prompt

- Readable and editable in the sidebar, next to the conversation it governs, rather than buried in a
  settings screen.
- Editing it writes through to the brain and takes effect on the next turn.

### 3.7 The canvas repository

`filesDir/canvas/` is a git repository, local-only by default. It is separate from the shell clone so
widget work never dirties the shell's working tree.

- With no remote, commits and history work and Push is disabled with a reason.
- The recommended remote is the same repo on a `canvas` branch, so pushing canvas can never start a
  build because the workflow is scoped to `main`.
- The first push creates that branch on the remote, so a fresh canvas needs no setup on GitHub.

### 3.8 Filesystem layout

```
filesDir/canvas/                 the hot layer. A git repository. Served over HTTP.
filesDir/workspace/              the shell: a clone of this repo on main
filesDir/brain/                  brain runtime: main.mjs, session.sqlite, config.json, logs
```

The brain *seeds* `canvas/canvas.json` and a starter board file when `canvas.json` is absent. After
that the agent owns the manifest and may rewrite it wholesale.

The agent's prompt names both paths and states that `canvas/` is what the user sees.

### 3.9 Design system

Per the design skill's Section 13, native mobile uses Material directly; Material 3 is the system.
The skill's cross-cutting rules still apply.

- **Theme:** dark-locked. One theme, no inversions.
- **Base:** graphite/zinc neutral.
- **Accent:** amber, one value, used identically everywhere. Chosen against the Material default
  purple in use today.
- **Type:** Roboto with an explicit scale: display 28sp, title 20sp, body 15sp, label 12sp.
- **Shape lock:** panels 20dp, cards 14dp, controls pill. One documented scale, obeyed everywhere.
- **States:** an empty canvas is a composed state, because it is the first thing the user sees, and
  it should say what the place is. Loading skeletons match the final layout's shape. Unknown item
  kinds get the placeholder described in 3.2. Every control has press feedback.
- **Icon:** a real adaptive launcher icon replaces the default Android robot.
- **Copy:** no em-dashes in any visible string.

### 3.10 Security

A language model writes the files the WebView renders, so the canvas is untrusted.

- The WebView **navigates** only to `127.0.0.1`. Every other navigation is refused, so a
  click cannot turn a canvas item into a browser.
- **Amended 2026-10-08:** canvas items may load **resources** from the web — images, scripts,
  fonts, iframes and `fetch` calls — over **HTTPS**. Plain `http:` to the outside stays refused,
  and `file:`/`content:` stay off, so an item can never downgrade traffic or read the disk.
- `allowFileAccess = false`, `allowContentAccess = false`.
- **No `addJavascriptInterface` in v1.** No native bridge. Web items are pure web.
- **`.git/` is never served.** The static handler refuses any dot-prefixed path segment, so the
  canvas remote URL cannot leak to the WebView.
- **`.git/` is never watched.** A commit rewrites many files under `.git/`; without this a commit
  would fire the reload channel and blank the canvas mid-edit.
- The shell fetches nothing from the internet on the canvas's behalf.

## 4. Interfaces

### 4.1 Canvas serving

| Method | Path | Behaviour |
|---|---|---|
| GET | `/canvas/` | serves `index.html`, seeding the starter when absent |
| GET | `/canvas/*` | serves a file from `filesDir/canvas/`, traversal and dotfile guarded |
| GET | `/canvas/manifest.json` | parsed and validated `canvas.json` |
| GET | `/canvas/events` | SSE reload stream |
| GET | `/canvas/kv/{id}` | an item's own key-value store |
| PUT | `/canvas/kv/{id}/{key}` | sets one key |
| DELETE | `/canvas/kv/{id}/{key}` | removes one key |

### 4.2 Repository operations

| Method | Path | Behaviour |
|---|---|---|
| POST | `/repo/{target}/clone` | clones the target's remote into its directory |
| GET | `/repo/{target}/status` | branch, remote, changed files |
| GET | `/repo/{target}/diff` | unified diff of the working tree against HEAD |
| POST | `/repo/{target}/commit` | stages everything and commits, returns the new sha |
| POST | `/repo/{target}/push` | pushes the branch, returns the pushed ref |

`target` is `shell` or `canvas`. An unknown target is a 400. A push with no remote configured is a
409 carrying the reason.

Existing routes (`/health`, `/chat`, `/selftest`, `/config`) are unchanged. `/config` also carries
the canvas remote and the system prompt.

### 4.3 Manifest validation

`GET /canvas/manifest.json` returns `{ "items": [...] }`.

- An item without a usable `id` is dropped.
- A missing or non-string `kind` defaults to `webview`.
- `size` outside the known set falls back to `1x1`.
- A malformed or absent `canvas.json` yields an empty list, never an error: the agent writes this
  file unattended, and one bad entry must not blank the canvas.
- Duplicate ids keep the first occurrence.

### 4.4 Item storage

Each item gets its own key-value store, scoped by id, because every web item shares one origin and a
plain `localStorage` would leak between them.

- `{id}` is validated against the ids present in the manifest.
- Backed by one JSON file under `filesDir/brain/`, written atomically.
- The injected client exposes `canvas.kv.get()`, `canvas.kv.set(k, v)` and `canvas.kv.delete(k)`.
- This stays inside the no-native-bridge rule: ordinary HTTP to localhost.

### 4.5 Build status

- `/repo/shell/push` returns the pushed commit sha.
- The app polls the Actions API for that sha, since the brain has no business holding a GitHub token
  on the app's behalf: `GET /repos/{owner}/{repo}/actions/runs?head_sha={sha}`.
- The sidebar strip renders queued, running, success or failure.

### 4.6 Build speed

The shell lane is inherently slow, so we shorten it: cache the Termux package download and
`brain/node_modules`. Target roughly 1.5 minutes rather than 2.5.

## 5. Failure modes

| Failure | Behaviour |
|---|---|
| `canvas.json` missing | Starter is seeded; an empty canvas shows its composed empty state |
| `canvas.json` malformed | Empty item list, not an error |
| An item's `kind` is unknown | Placeholder naming the kind, saying it needs a newer build |
| An item has no `items/<id>/` | Tile renders; its webview shows a not-found page |
| `.git` requested over HTTP | 404 |
| `.git` changes | Filtered; no reload, no phantom diff |
| Item throws in its webview | Only that tile breaks; the canvas survives |
| Canvas repo has no remote | Commits and history work; Push shows the reason |
| Canvas diverges from remote | Push refused by the remote; the error is shown verbatim |
| Brain not running | The canvas shows a message naming the problem and offering retry |
| SSE drops | The injected client reconnects on its own |
| Shell build fails | The strip shows the failure and links to the run |
| Watcher misses an event | Pull to refresh in the canvas reloads the WebView |

## 6. Verification

1. **Serving:** `/canvas/` returns the board; `/canvas/../brain/config.json` and `/canvas/.git/config`
   are both refused.
2. **Hot reload:** editing an item file reloads the canvas within about a second.
3. **No reload on commit:** committing in the canvas repo does not reload the canvas.
4. **Adding an item:** appending an entry to `canvas.json` and writing `items/<id>/index.html` makes
   a new tile appear, with no APK change.
5. **Unknown kind:** an item with `kind: "native-gauge"` renders the placeholder naming that kind.
6. **Malformed manifest:** a broken `canvas.json` yields the empty state, not a crash.
7. **Item isolation:** one item cannot read another's store.
8. **Canvas versioning:** commit canvas changes, then push to the `canvas` branch and confirm on
   GitHub that no Actions run started.
9. **Shell versioning:** the strip appears only with uncommitted changes; commit and push; the strip
   shows build progress and then the update.
10. **Update survival:** installing a new APK keeps items, canvas history and brain data.
11. **No bridge:** a web item calling a native function fails, because there is none.

## 7. Rollout

1. **Brain:** canvas serving with guards, manifest parsing, injection, SSE, filtered watcher, starter
   seeding, per-item storage, two-lane repository operations.
2. **Shell:** the Canvas screen, item rendering by kind, the chat sidebar, the push flow, the system
   prompt editor, the design pass.
3. **CI:** caches for the vendor step and `node_modules`.

## 8. Open questions

- Should the manifest carry layout (a grid position per item), or is order plus size enough for now?
- Do we ever want a narrow native bridge? Deliberately deferred: nothing in v1 needs one, and adding
  one narrows the safety margin the rest of this design depends on.
- Should a canvas with no remote create the `canvas` branch on first push, or require it to exist? The
  current answer is create it.
