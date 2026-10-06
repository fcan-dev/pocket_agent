# Canvas Brain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the brain serve a hot-reloading, versioned Canvas over HTTP, which is everything the shell needs and can be verified with curl alone.

**Architecture:** A set of small modules beside the existing `brain/server.mjs`: static serving with guards, a filtered filesystem watcher feeding an SSE hub, an HTML rewriter that injects the reload client, a namespaced per-widget key-value store, and a generalised repository layer covering both the `shell` and `canvas` lanes. The existing server gains routes; nothing about `/chat` changes.

**Tech Stack:** Node 24 (bundled in the APK), `node:http`, `node:fs`, `node:test` for tests, `isomorphic-git` (already a dependency) for both lanes.

**Spec:** `docs/superpowers/specs/2026-10-06-canvas-design.md`

## Global Constraints

- Node 24 runtime. No new runtime dependencies beyond what `brain/package.json` already pins.
- Tests use the built-in `node --test` runner. No test framework is added.
- The Canvas root is `filesDir/canvas/`, passed in as `CANVAS_DIR`; the shell clone is `WORKSPACE`.
- All Canvas responses carry `Cache-Control: no-store`.
- `.git` is never served and never watched. Both are security and correctness requirements, not optimisations.
- No `addJavascriptInterface` anywhere. Widgets talk to the brain over HTTP only.
- No em-dashes in any user-visible string, including starter HTML.
- Authored files use tabs for indentation, matching the existing brain sources.

## Review Focus

- **A widget requesting `/canvas/.git/config`** must get 404, not the file. The remote URL and token live there.
- **A commit in the canvas repo** must not reload the Canvas. `.git/` churn fires the watcher constantly; without filtering, the page reloads mid-edit.
- **A path that escapes the root by traversal** (`/canvas/../../brain/config.json`, URL-encoded variants, and symlinks) must be refused. The Canvas is served to a WebView.
- **A widget reading another widget's store** by supplying a different slug must fail. Shared storage across widgets is the exact problem the store exists to solve.
- **A canvas push on a fresh remote** must create the `canvas` branch rather than erroring, since the user will not have created it on GitHub.
- **`app.json` that is malformed or missing** must skip that one tile and leave the rest of the board working, because the agent will write these files unattended.

---

### Task 1: Canvas static serving with guards

**Files:**
- Create: `brain/canvas.mjs`
- Test: `brain/test/canvas.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `resolveCanvasPath(root: string, urlPath: string): string | null`. Returns an absolute path inside `root`, or `null` if the path is unsafe.
  - `contentTypeFor(path: string): string`
  - `serveCanvasRequest(root: string, urlPath: string, res: ServerResponse): boolean`. Serves and returns `true`, or returns `false` when the caller should keep routing.

- [ ] **Step 1: Write the failing test**

```js
import assert from "node:assert/strict";
import test from "node:test";
import { resolveCanvasPath } from "../canvas.mjs";

test("resolves a normal file inside the root", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/index.html"), "/root/index.html");
});

test("refuses traversal out of the root", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/../../etc/passwd"), null);
	assert.equal(resolveCanvasPath("/root", "/canvas/..%2f..%2fetc/passwd"), null);
});

test("refuses any path touching .git", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/.git/config"), null);
	assert.equal(resolveCanvasPath("/root", "/canvas/apps/x/.git/HEAD"), null);
	assert.equal(resolveCanvasPath("/root", "/canvas/a/.gitignore"), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd brain && node --test test/canvas.test.mjs`
Expected: FAIL, `resolveCanvasPath is not a function`.

- [ ] **Step 3: Implement `resolveCanvasPath` and `contentTypeFor` in `brain/canvas.mjs`**

`resolveCanvasPath` strips the `/canvas` prefix, percent-decodes, resolves against `root`, then requires the result to be `root` itself or start with `root + path.sep`. Any path segment equal to `.git` returns `null`. `contentTypeFor` maps `.html`, `.js`, `.css`, `.json`, `.svg`, `.png`, `.woff2` and defaults to `text/plain; charset=utf-8`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd brain && node --test test/canvas.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Write the failing serving test**

```js
test("serves a file with no-store", async () => {
	const root = await makeTempCanvas({ "index.html": "<html></html>" });
	const res = await get(`http://127.0.0.1:${port}/canvas/index.html`);
	assert.equal(res.status, 200);
	assert.equal(res.headers["cache-control"], "no-store");
	assert.match(res.body, /<html>/);
});

test("returns 404 for a dotfile", async () => {
	const res = await get(`http://127.0.0.1:${port}/canvas/.git/config`);
	assert.equal(res.status, 404);
});
```

- [ ] **Step 6: Implement `serveCanvasRequest` and wire it into `brain/server.mjs`**

`serveCanvasRequest` resolves the path, reads the file, sets `Content-Type`, `Cache-Control: no-store`, `Content-Length`, and sends. A directory request resolves to `index.html` inside it. A missing or refused path writes a 404 JSON body. In `server.mjs`, call it before the 404 fallback.

- [ ] **Step 7: Run tests and verify they pass**

Run: `cd brain && node --test test/canvas.test.mjs`
Expected: PASS, 5 tests.

- [ ] **Step 8: Commit**

```bash
git add brain/canvas.mjs brain/test/canvas.test.mjs brain/server.mjs
git commit -m "feat(brain): serve the canvas with traversal and dotfile guards"
```

---

### Task 2: Seed the board from a bundled starter

**Files:**
- Create: `brain/starter/index.html`, `brain/starter/board.css`, `brain/starter/reload.js`
- Modify: `brain/canvas.mjs`
- Test: `brain/test/seed.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `ensureCanvasSeeded(root: string, starterDir: string): { seeded: boolean, files: string[] }`

- [ ] **Step 1: Write the failing test**

```js
test("seeds the starter when index.html is absent", async () => {
	const root = await makeTempDir();
	const result = ensureCanvasSeeded(root, starterDir);
	assert.equal(result.seeded, true);
	assert.ok(existsSync(join(root, "index.html")));
});

test("never overwrites an existing board", async () => {
	const root = await makeTempDir();
	writeFileSync(join(root, "index.html"), "<html>mine</html>");
	const result = ensureCanvasSeeded(root, starterDir);
	assert.equal(result.seeded, false);
	assert.equal(readFileSync(join(root, "index.html"), "utf8"), "<html>mine</html>");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd brain && node --test test/seed.test.mjs`
Expected: FAIL, `ensureCanvasSeeded is not a function`.

- [ ] **Step 3: Implement `ensureCanvasSeeded`**

Copies each file directly inside `starterDir` into `root` only when the destination is absent. Creates `root` if missing. Returns which files it wrote. Does not recurse and does not touch `apps/`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd brain && node --test test/seed.test.mjs`
Expected: PASS, 2 tests.

- [ ] **Step 5: Write the starter board**

`index.html` renders the composed empty state from the spec: a short line naming the space, one sentence saying the agent builds here, and the board grid container. `board.css` implements the dark graphite base and the amber accent as CSS custom properties (`--bg`, `--surface`, `--text`, `--muted`, `--accent`), the 20/14/pill radius scale, and the tile grid. `reload.js` is the reload client (Task 3 injects it; the board also links it so a lone board still reloads).

The empty state must read as finished work, not an error. No em-dashes.

- [ ] **Step 6: Call seeding at brain startup and verify by eye**

In `server.mjs`, call `ensureCanvasSeeded` before `server.listen`. Then, with the brain running against an empty `CANVAS_DIR`, `curl 127.0.0.1:8787/canvas/` returns the empty state.

- [ ] **Step 7: Commit**

```bash
git add brain/starter brain/canvas.mjs brain/test/seed.test.mjs brain/server.mjs
git commit -m "feat(brain): seed a composed empty-state board"
```

---

### Task 3: Inject the reload client into served HTML

**Files:**
- Modify: `brain/canvas.mjs`
- Test: `brain/test/inject.test.mjs`

**Interfaces:**
- Consumes: `serveCanvasRequest` (Task 1).
- Produces: `injectReloadClient(html: string): string`

- [ ] **Step 1: Write the failing test**

```js
test("injects before the closing body tag", () => {
	const out = injectReloadClient("<html><body><h1>hi</h1></body></html>");
	assert.match(out, /<script src="\/canvas\/reload\.js"><\/script><\/body>/);
});

test("injects once, not twice", () => {
	const once = injectReloadClient("<html><body></body></html>");
	assert.equal(injectReloadClient(once), once);
});

test("appends when there is no closing body tag", () => {
	const out = injectReloadClient("<h1>fragment</h1>");
	assert.match(out, /<script src="\/canvas\/reload\.js">/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd brain && node --test test/inject.test.mjs`
Expected: FAIL, `injectReloadClient is not a function`.

- [ ] **Step 3: Implement `injectReloadClient`**

If the HTML already contains `/canvas/reload.js`, return it unchanged. Otherwise insert the script tag immediately before the last `</body>` (case-insensitive), or append if absent.

- [ ] **Step 4: Apply injection only to `.html` responses in `serveCanvasRequest`**

Read HTML as UTF-8, inject, then send with the recomputed `Content-Length`. Every other content type streams untouched.

- [ ] **Step 5: Run tests and verify they pass**

Run: `cd brain && node --test test/inject.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 6: Commit**

```bash
git add brain/canvas.mjs brain/test/inject.test.mjs
git commit -m "feat(brain): inject the reload client into served html"
```

---

### Task 4: Filesystem watcher and SSE reload channel

**Files:**
- Create: `brain/reload.mjs`
- Modify: `brain/server.mjs`
- Test: `brain/test/reload.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `createWatcher(options: { root: string, debounceMs?: number, onChange: (path: string) => void }): { close(): void }`
  - `createSseHub(): { subscribe(res: ServerResponse): void, broadcast(event: string, data: unknown): void, readonly size: number }`
  - `isIgnoredWatchPath(relativePath: string): boolean`

- [ ] **Step 1: Write the failing test for the ignore rule**

```js
test("ignores anything under .git", () => {
	assert.equal(isIgnoredWatchPath(".git/HEAD"), true);
	assert.equal(isIgnoredWatchPath("apps/x/.git/index"), true);
});

test("does not ignore a file merely starting with .git", () => {
	assert.equal(isIgnoredWatchPath(".gitignore"), false);
	assert.equal(isIgnoredWatchPath("apps/x/.gitignore"), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd brain && node --test test/reload.test.mjs`
Expected: FAIL, `isIgnoredWatchPath is not a function`.

- [ ] **Step 3: Implement `isIgnoredWatchPath`**

Splits on `/` and returns true only when a whole segment equals `.git`.

- [ ] **Step 4: Write the failing watcher test**

```js
test("fires once for a burst of writes", async () => {
	const root = await makeTempDir();
	const seen = [];
	const watcher = createWatcher({ root, debounceMs: 60, onChange: (p) => seen.push(p) });
	writeFileSync(join(root, "a.txt"), "1");
	writeFileSync(join(root, "b.txt"), "2");
	await delay(250);
	watcher.close();
	assert.equal(seen.length, 1);
});

test("stays silent for .git writes", async () => {
	const root = await makeTempDir();
	mkdirSync(join(root, ".git"));
	const seen = [];
	const watcher = createWatcher({ root, debounceMs: 60, onChange: (p) => seen.push(p) });
	writeFileSync(join(root, ".git/HEAD"), "ref");
	await delay(250);
	watcher.close();
	assert.equal(seen.length, 0);
});
```

- [ ] **Step 5: Implement `createWatcher`**

`fs.watch(root, { recursive: true })` with a timer that coalesces events inside `debounceMs`, skipping any path where `isIgnoredWatchPath` is true. `close()` clears the timer and closes the watcher. Missing `root` is not an error: log once and return a no-op closer.

- [ ] **Step 6: Implement `createSseHub` and the `/canvas/events` route**

`subscribe` writes the SSE headers plus an initial comment line, keeps the response in a set, and removes it on `close`. `broadcast` writes `event: <name>\ndata: <json>\n\n` to every subscriber. In `server.mjs`, subscribe for `GET /canvas/events`, and have the watcher's `onChange` call `broadcast("reload", { path })`.

- [ ] **Step 7: Run tests and verify they pass**

Run: `cd brain && node --test test/reload.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 8: Verify end to end by hand**

Run the brain against a temp canvas, `curl -N 127.0.0.1:8787/canvas/events` in one terminal, and touch a file in another. Expected: one `event: reload` line. Then `touch canvas/.git/HEAD`. Expected: nothing.

- [ ] **Step 9: Commit**

```bash
git add brain/reload.mjs brain/test/reload.test.mjs brain/server.mjs
git commit -m "feat(brain): hot reload the canvas over sse"
```

---

### Task 5: Namespaced widget key-value store

**Files:**
- Create: `brain/kv.mjs`
- Modify: `brain/server.mjs`
- Test: `brain/test/kv.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `createWidgetStore(options: { file: string, appsDir: string }): WidgetStore`
  - `WidgetStore.get(slug: string): Record<string, unknown>`
  - `WidgetStore.set(slug: string, key: string, value: unknown): void`
  - `WidgetStore.remove(slug: string, key: string): void`
  - `listWidgetSlugs(appsDir: string): string[]`

- [ ] **Step 1: Write the failing test**

```js
test("sets and gets a value for a known widget", () => {
	const store = createWidgetStore({ file: join(tmp, "kv.json"), appsDir });
	store.set("weather", "city", "Ankara");
	assert.deepEqual(store.get("weather"), { city: "Ankara" });
});

test("keeps widgets isolated", () => {
	const store = createWidgetStore({ file: join(tmp, "kv.json"), appsDir });
	store.set("weather", "city", "Ankara");
	store.set("timer", "city", "Nope");
	assert.deepEqual(store.get("weather"), { city: "Ankara" });
	assert.deepEqual(store.get("timer"), { city: "Nope" });
});

test("refuses an unknown slug", () => {
	const store = createWidgetStore({ file: join(tmp, "kv.json"), appsDir });
	assert.throws(() => store.set("nope", "a", 1), /unknown widget/);
	assert.throws(() => store.get("nope"), /unknown widget/);
});

test("survives a corrupt store file", () => {
	writeFileSync(join(tmp, "kv.json"), "{not json");
	const store = createWidgetStore({ file: join(tmp, "kv.json"), appsDir });
	assert.deepEqual(store.get("weather"), {});
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd brain && node --test test/kv.test.mjs`
Expected: FAIL, `createWidgetStore is not a function`.

- [ ] **Step 3: Implement `listWidgetSlugs` and `createWidgetStore`**

`listWidgetSlugs` reads the directory names directly under `appsDir` that contain an `app.json`. The store keeps one in-memory map keyed by slug, validated against `listWidgetSlugs` on every call so a widget deleted mid-session stops being addressable. Writes go to a temp file then `rename` over `file`. A parse failure yields an empty store rather than throwing.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd brain && node --test test/kv.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 5: Add the HTTP routes and the injected helper**

Routes: `GET /canvas/kv/{slug}`, `PUT /canvas/kv/{slug}/{key}`, `DELETE /canvas/kv/{slug}/{key}`. An unknown slug is a 404 with the message `unknown widget`. Add a `canvas.kv` helper to `brain/starter/reload.js` exposing `get()`, `set(k, v)`, `delete(k)` against those routes.

- [ ] **Step 6: Run tests and verify they pass**

Run: `cd brain && node --test test/kv.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 7: Commit**

```bash
git add brain/kv.mjs brain/test/kv.test.mjs brain/starter/reload.js brain/server.mjs
git commit -m "feat(brain): namespaced per-widget key-value store"
```

---

### Task 6: Generalise the repo layer over `shell` and `canvas`

**Files:**
- Create: `brain/repos.mjs`
- Modify: `brain/git.mjs`, `brain/server.mjs`
- Test: `brain/test/repos.test.mjs`

**Interfaces:**
- Consumes: `git.mjs` (existing) and the KV store's `fs` idioms.
- Produces:
  - `resolveTarget(name: string): { name, dir, branch } | undefined`
  - `ensureCanvasRepo(dir: string, branch: string): Promise<{ initialised: boolean }>`
  - `git.mjs` functions gain a `branch` parameter: `clone({ dir, url, token, branch })`, `commit({ dir, message })`, `push({ dir, token, branch })`
  - `git.mjs` exports `init({ dir, branch })`

- [ ] **Step 1: Write the failing target test**

```js
test("resolves the two lanes", () => {
	assert.equal(resolveTarget("shell").branch, "main");
	assert.equal(resolveTarget("canvas").branch, "canvas");
	assert.equal(resolveTarget("nope"), undefined);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd brain && node --test test/repos.test.mjs`
Expected: FAIL, `resolveTarget is not a function`.

- [ ] **Step 3: Implement `resolveTarget`**

A table keyed by name, reading directories from environment-provided roots (`WORKSPACE`, `CANVAS_DIR`) with the same defaults the server uses.

- [ ] **Step 4: Write the failing local-init test**

```js
test("initialises a canvas repo on the canvas branch", async () => {
	const dir = await makeTempDir();
	const result = await ensureCanvasRepo(dir, "canvas");
	assert.equal(result.initialised, true);
	assert.equal(await git.currentBranch({ fs, dir, fullname: false }), "canvas");
});

test("is idempotent", async () => {
	const dir = await makeTempDir();
	await ensureCanvasRepo(dir, "canvas");
	const again = await ensureCanvasRepo(dir, "canvas");
	assert.equal(again.initialised, false);
});
```

- [ ] **Step 5: Implement `ensureCanvasRepo` and `git.init`**

`ensureCanvasRepo` returns early when `.git` exists. Otherwise calls `git.init({ fs, dir, defaultBranch: branch })` and writes a `.gitignore` containing `*.log` if absent. It does not commit.

- [ ] **Step 6: Write the failing branch-creation-on-push test**

Use a local bare repository as the remote so the test needs no network:

```js
test("first push creates the canvas branch on the remote", async () => {
	const remote = await makeBareRepo();
	const dir = await makeTempDir();
	await ensureCanvasRepo(dir, "canvas");
	writeFileSync(join(dir, "index.html"), "<html></html>");
	await git.commit({ dir, message: "board" });
	const result = await git.push({ dir, token: "", branch: "canvas", remoteUrl: remote });
	assert.equal(result.ref, "canvas");
	const branches = await git.listBranches({ fs, dir: remote, remote: "origin" });
	assert.ok(branches.includes("canvas"));
});
```

- [ ] **Step 7: Extend `git.mjs` to take a branch and a remote URL**

`clone` accepts `branch` and passes `ref`. `push` takes `branch` and an optional `remoteUrl`, calls `git.addRemote` once when `remoteUrl` is given and `origin` is absent, then pushes `ref: branch`. A push to a branch absent on the remote is expected to create it; assert that behaviour in the test above.

- [ ] **Step 8: Rewrite the routes as `/repo/{target}/...`**

Replace `/repo/clone|status|diff|commit|push` with the target-parameterised forms from the spec. An unknown target is a 400. `/repo/canvas/push` with no remote configured returns 409 and the message `no canvas remote configured`. `push` returns `{ ref, sha }`.

- [ ] **Step 9: Run tests and verify they pass**

Run: `cd brain && node --test test/`
Expected: PASS, all suites.

- [ ] **Step 10: Verify the shell lane still works against a real clone**

Run the brain, `POST /repo/shell/clone` with the repo URL, then `GET /repo/shell/status`. Expected: `cloned: true` and an empty file list.

- [ ] **Step 11: Commit**

```bash
git add brain/repos.mjs brain/git.mjs brain/test/repos.test.mjs brain/server.mjs
git commit -m "feat(brain): generalise repo operations over shell and canvas lanes"
```

---

## Self-Review

**Spec coverage:** 3.3 (serving, injection, watcher, seeding) covers Tasks 1 to 4. 4.7 (widget store) covers Task 5. 4.2 and the two-lane repo model cover Task 6. 4.6 (CI caches) and everything in 3.2, 3.4, 3.6 belong to the shell plan, which is planned separately because it consumes these routes. 4.5 build status is app-side by design.

**Step scan:** No step says "handle edge cases" or similar. The starter board (Task 2, Step 5) is the one step with creative latitude; it is constrained by the spec's palette, radius scale and empty-state requirement rather than left open.

**Type consistency:** `resolveCanvasPath`, `serveCanvasRequest`, `injectReloadClient`, `ensureCanvasSeeded`, `isIgnoredWatchPath`, `createWatcher`, `createSseHub`, `createWidgetStore`, `listWidgetSlugs`, `resolveTarget`, `ensureCanvasRepo` are each defined once and referenced with the same names and arities throughout.

**Review Focus:** each line has an owning test. `.git` serving is Task 1 Step 5. `.git` watching is Task 4 Step 4. Traversal is Task 1 Step 1. Cross-widget isolation is Task 5 Step 1. Branch creation on push is Task 6 Step 6. Malformed `app.json` is covered in the shell plan, since the board consumes it, and `listWidgetSlugs` treats a missing `app.json` as not-a-widget here.

**Proportion:** the spec is 339 lines; this plan is comparable and contains almost no implementation bodies, only signatures, assertions and the values the spec fixes.
