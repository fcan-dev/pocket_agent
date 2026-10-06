# Shell: Canvas Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the chat-first app with a single Canvas screen that renders items by kind, with chat in a sidebar and push/build as a flow inside that sidebar.

**Architecture:** `MainActivity` hosts `CanvasScreen` (the only destination) and a `ModalNavigationDrawer` carrying `ChatSidebar`. Items come from `GET /canvas/manifest.json`; the shell renders `webview` natively and shows a placeholder for any other kind. The sidebar owns the system prompt and a push strip that appears only when the shell repo is dirty. No screen for pushing.

**Tech Stack:** Kotlin, Jetpack Compose, Material 3, AndroidX WebKit, the existing `Brain` and `BrainProcess` objects, JUnit 4 for JVM unit tests, `org.json:json:20240303` for a real `JSONObject` under JVM tests.

**Spec:** `docs/superpowers/specs/2026-10-06-canvas-design.md`
**Depends on:** the brain, which is implemented and green (`/canvas/manifest.json`, `/canvas/kv/*`, `/canvas/events`, `/repo/{shell|canvas}/*`).

## Global Constraints

- `minSdk 26`, `targetSdk 36`, `compileSdk 36`. Kotlin 2.2.21, AGP 8.13.2, Compose BOM 2025.12.01.
- **One screen.** No tab bar, no navigation graph, no Print screen. The sidebar is an overlay, not a destination.
- Dark-locked theme. Graphite base, exactly one amber accent, used identically everywhere.
- Type: display 28sp, title 20sp, body 15sp, label 12sp. Roboto.
- Shape lock: panels 20dp, cards 14dp, controls pill. No other radii.
- The WebView navigates to `127.0.0.1` only. `allowFileAccess = false`, `allowContentAccess = false`, no `addJavascriptInterface`.
- Every async surface has loading, empty and error states. Every control has press feedback.
- No em-dashes in any visible string.
- An item kind the shell does not know renders a placeholder naming that kind. It is never an error.

## Review Focus

- **A web item pointing the WebView at a remote URL** must be refused. A model writes that markup.
- **Drawing the sidebar, or a rotation** must not reload the canvas or lose scroll position.
- **A malformed or missing manifest** must produce the composed empty state, not a blank screen or a crash.
- **An unknown item kind** must render the placeholder, never a broken or missing tile.
- **The brain being dead** must not stop the sidebar from opening or the prompt from being readable.
- **A very long diff** must stay scrollable and must not stall the UI thread.
- **A failed build** must surface the failure rather than sitting on "running" forever.

---

### Task 1: Design tokens and dark theme

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/Theme.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/ui/TokensTest.kt`

**Interfaces:**
- Produces: `Accent`, `ShapeScale` (`panel`, `card`, `pill`), `PocketAgentTheme(content: @Composable () -> Unit)`.

- [ ] **Step 1: Write the failing test**

```kotlin
class TokensTest {
	@Test fun `accent is the one amber`() {
		assertEquals(Color(0xFFE8A33D), Accent)
	}
	@Test fun `shape scale is exactly three values`() {
		assertEquals(20.dp, ShapeScale.panel)
		assertEquals(14.dp, ShapeScale.card)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*TokensTest*'`
Expected: FAIL, unresolved reference `Accent`.

- [ ] **Step 3: Implement `Theme.kt`**

`Accent` plus a graphite ramp and the type scale. `PocketAgentTheme` builds a `darkColorScheme` with the accent as `primary` and applies the shape scale. Remove the light/dark branching in `MainActivity` and `themes.xml` so the app is dark-locked.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*TokensTest*'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/ui app/src/test
git commit -m "feat(app): design tokens, dark-locked theme, shape lock"
```

---

### Task 2: Canvas screen renders items by kind

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/CanvasModel.kt`, `app/src/main/java/dev/fcan/pocketagent/ui/CanvasScreen.kt`, `app/src/main/java/dev/fcan/pocketagent/ui/ItemTile.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/Brain.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/CanvasModelTest.kt`

**Interfaces:**
- Consumes: `Accent`, `ShapeScale` (Task 1).
- Produces:
  - `data class CanvasItem(val id: String, val kind: String, val title: String, val size: String)`
  - `fun parseItems(json: String): List<CanvasItem>`
  - `fun isKnownKind(kind: String): Boolean`
  - `suspend fun Brain.canvasItems(baseUrl: String): List<CanvasItem>`
  - `@Composable fun CanvasScreen(baseUrl: String, onOpenSidebar: () -> Unit)`

- [ ] **Step 1: Write the failing test**

```kotlin
class CanvasModelTest {
	@Test fun `parses items`() {
		val json = """{"items":[{"id":"clock","kind":"webview","title":"Clock","size":"2x1"}]}"""
		assertEquals(listOf(CanvasItem("clock", "webview", "Clock", "2x1")), parseItems(json))
	}
	@Test fun `defaults kind and title`() {
		val json = """{"items":[{"id":"clock"}]}"""
		assertEquals(CanvasItem("clock", "webview", "clock", "1x1"), parseItems(json).first())
	}
	@Test fun `keeps an unknown kind so it can be shown as pending`() {
		val json = """{"items":[{"id":"g","kind":"native-gauge"}]}"""
		assertEquals("native-gauge", parseItems(json).first().kind)
		assertFalse(isKnownKind("native-gauge"))
	}
	@Test fun `a malformed manifest is an empty canvas`() {
		assertTrue(parseItems("{not json").isEmpty())
		assertTrue(parseItems("""{"items":"nope"}""").isEmpty())
	}
	@Test fun `drops an entry with no usable id`() {
		val json = """{"items":[{"kind":"webview"},{"id":"ok"}]}"""
		assertEquals(listOf("ok"), parseItems(json).map { it.id })
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*CanvasModelTest*'`
Expected: FAIL, unresolved reference `parseItems`.

- [ ] **Step 3: Implement `parseItems`, `isKnownKind` and `CanvasItem`**

Mirror the brain's validation exactly, since both sides must agree: drop entries with no usable id, default `kind` to `webview`, default `title` to the id, fall back to `1x1` for an unknown size, keep the first of a duplicate id, and never throw.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*CanvasModelTest*'`
Expected: PASS, 5 tests.

- [ ] **Step 5: Add `Brain.canvasItems`**

`GET /canvas/manifest.json`, returning the parsed list. A non-2xx response yields an empty list rather than an exception, because the canvas must still draw.

- [ ] **Step 6: Implement `ItemTile` and `CanvasScreen`**

`ItemTile` renders a card: a header with the title, then by kind. `webview` creates an `AndroidView` wrapping a remembered `WebView` pointed at `canvasItemUrl(baseUrl, id)`; a `WebViewClient` blocks any navigation failing `isAllowedCanvasNavigation`. Any other kind renders the placeholder naming the kind. `CanvasScreen` lays tiles out in a two-column grid, with a header, and shows the empty state from the starter when the list is empty.

- [ ] **Step 7: Write the failing navigation test, then implement the guard**

```kotlin
class CanvasUrlTest {
	@Test fun `builds an item url`() {
		assertEquals("http://127.0.0.1:8787/canvas/items/clock/", canvasItemUrl("http://127.0.0.1:8787", "clock"))
	}
	@Test fun `allows only loopback`() {
		assertTrue(isAllowedCanvasNavigation("http://127.0.0.1:8787/canvas/items/clock/"))
		assertFalse(isAllowedCanvasNavigation("https://example.com"))
		assertFalse(isAllowedCanvasNavigation("http://192.168.1.5:8787/"))
	}
}
```

Run: `./gradlew :app:testDebugUnitTest --tests '*CanvasUrlTest*'`
Expected: FAIL, then PASS after implementing.

- [ ] **Step 8: Verify on the emulator**

With the brain running, `GET /canvas/manifest.json` returning one `webview` item and one unknown kind. Expected: two tiles, the first live, the second reading "Needs a newer build".

- [ ] **Step 9: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent app/src/test
git commit -m "feat(app): canvas screen renders items by kind"
```

---

### Task 3: Chat sidebar

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/ChatSidebar.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/MainActivity.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/SidebarStateTest.kt`

**Interfaces:**
- Consumes: `CanvasScreen` (Task 2), existing `Brain`, `BrainProcess`, `SettingsStore`.
- Produces: `class SidebarState { val isOpen: Boolean; fun open(); fun close() }`, and `@Composable fun ChatSidebar(...)`.

- [ ] **Step 1: Write the failing test**

```kotlin
class SidebarStateTest {
	@Test fun `starts closed and toggles`() {
		val state = SidebarState()
		assertFalse(state.isOpen)
		state.open(); assertTrue(state.isOpen)
		state.close(); assertFalse(state.isOpen)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*SidebarStateTest*'`
Expected: FAIL, unresolved reference `SidebarState`.

- [ ] **Step 3: Implement `SidebarState`**

Closed/open state backed by `mutableStateOf`, no Android dependencies, so it is unit testable.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*SidebarStateTest*'`
Expected: PASS.

- [ ] **Step 5: Move the existing chat UI into `ChatSidebar`**

Move the transcript, the input row, the brain status pill and the log tail out of `MainActivity` unchanged apart from theme tokens. The sidebar is 88 percent of screen width and is the drawer content. `SettingsDialog` moves into the sidebar as a section rather than a modal.

- [ ] **Step 6: Restructure `MainActivity`**

`ModalNavigationDrawer` with `CanvasScreen` as content and `ChatSidebar` as drawer content. An edge handle at the trailing edge opens it. System back closes the sidebar before exiting. Delete `ChangesDialog`.

- [ ] **Step 7: Verify on the emulator**

Expected: the canvas fills the screen, the handle opens the sidebar over it, and closing leaves the canvas where it was, including any web item's scroll.

- [ ] **Step 8: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent app/src/test
git commit -m "feat(app): chat becomes a sidebar over the single canvas screen"
```

---

### Task 4: Push flow, a state of the sidebar

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/PushStrip.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/Brain.kt`, `ui/ChatSidebar.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/PushStripModelTest.kt`

**Interfaces:**
- Consumes: `/repo/{target}/*` from the brain.
- Produces:
  - `enum class RepoTarget(val slug: String, val triggersBuild: Boolean) { Shell("shell", true), Canvas("canvas", false) }`
  - `data class RepoSummary(val cloned: Boolean, val branch: String?, val hasRemote: Boolean, val files: List<RepoFile>)`
  - `fun pushStripVisible(summary: RepoSummary): Boolean`
  - `@Composable fun PushStrip(...)`

- [ ] **Step 1: Write the failing test**

```kotlin
class PushStripModelTest {
	private fun summary(files: Int, cloned: Boolean = true, remote: Boolean = true) =
		RepoSummary(cloned, "main", remote, List(files) { RepoFile("f$it", "modified") })

	@Test fun `hidden when the shell is clean`() = assertFalse(pushStripVisible(summary(0)))
	@Test fun `shown when the shell has changes`() = assertTrue(pushStripVisible(summary(2)))
	@Test fun `hidden when the shell was never cloned`() = assertFalse(pushStripVisible(summary(3, cloned = false)))
	@Test fun `shell builds, canvas does not`() {
		assertTrue(RepoTarget.Shell.triggersBuild)
		assertFalse(RepoTarget.Canvas.triggersBuild)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*PushStripModelTest*'`
Expected: FAIL, unresolved reference `pushStripVisible`.

- [ ] **Step 3: Implement the model and parameterise the `Brain` repo calls**

`pushStripVisible` is true only when the target is cloned and has at least one changed file. Replace the four `/repo/...` calls with `/repo/{target}/...`, taking a `RepoTarget`. `repoPush` returns the pushed sha. A 409 surfaces the brain's message unchanged.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*PushStripModelTest*'`
Expected: PASS, 4 tests.

- [ ] **Step 5: Implement `PushStrip`**

A compact row: "3 files changed", a chevron that expands an inline monospace diff capped at 20,000 characters, a commit message field, Commit, and Push. Push is disabled with the reason when the target has no remote. All async states render inline.

- [ ] **Step 6: Mount it in the sidebar**

The shell strip sits above the input; the canvas strip sits below it, visually quieter, because it does not build anything.

- [ ] **Step 7: Verify on the emulator**

With the shell cloned and one file edited, the strip appears; commit it and the strip disappears. With no canvas remote, the canvas Push is disabled and says why.

- [ ] **Step 8: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent app/src/test
git commit -m "feat(app): push and build as a sidebar strip, not a screen"
```

---

### Task 5: Build status in the strip

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/BuildStatus.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/ui/PushStrip.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/BuildStatusTest.kt`

**Interfaces:**
- Produces:
  - `enum class BuildState { Queued, Running, Success, Failure, Unknown }`
  - `data class BuildStatus(val state: BuildState, val detail: String, val runUrl: String?)`
  - `fun parseBuildStatus(json: String, sha: String): BuildStatus`
  - `suspend fun fetchBuildStatus(repoUrl: String, token: String, sha: String): BuildStatus?`

- [ ] **Step 1: Write the failing test**

```kotlin
class BuildStatusTest {
	private fun run(sha: String, status: String, conclusion: String?) =
		"""{"workflow_runs":[{"head_sha":"$sha","status":"$status","conclusion":${conclusion?.let { "\"$it\"" } ?: "null"},"html_url":"u"}]}"""

	@Test fun `maps in progress`() = assertEquals(BuildState.Running, parseBuildStatus(run("abc", "in_progress", null), "abc").state)
	@Test fun `maps queued`() = assertEquals(BuildState.Queued, parseBuildStatus(run("abc", "queued", null), "abc").state)
	@Test fun `maps success`() = assertEquals(BuildState.Success, parseBuildStatus(run("abc", "completed", "success"), "abc").state)
	@Test fun `maps failure`() = assertEquals(BuildState.Failure, parseBuildStatus(run("abc", "completed", "failure"), "abc").state)
	@Test fun `unknown when no run matches`() = assertEquals(BuildState.Unknown, parseBuildStatus(run("other", "completed", "success"), "abc").state)
	@Test fun `matches on a sha prefix`() = assertEquals(BuildState.Success, parseBuildStatus(run("abcdef123", "completed", "success"), "abc").state)
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*BuildStatusTest*'`
Expected: FAIL, unresolved reference `parseBuildStatus`.

- [ ] **Step 3: Implement it**

Match a run whose `head_sha` starts with the pushed sha, or the reverse. Map `queued` and `requested` to Queued, `in_progress` to Running, `completed` by conclusion. `fetchBuildStatus` calls `GET /repos/{owner}/{repo}/actions/runs?head_sha={sha}` via the existing `Updater.parseRepo`, polls every 5 seconds, and gives up after 15 minutes so a lost run cannot poll forever.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*BuildStatusTest*'`
Expected: PASS, 6 tests.

- [ ] **Step 5: Render it, and hand over to the update**

After a shell push, the strip shows the state, the current step detail, and on success the existing update affordance from `Updater`. On failure it shows the failure and links to the run.

- [ ] **Step 6: Verify on the emulator**

Push a shell change. Expected: Queued, then Running, then Success, then the update offer.

- [ ] **Step 7: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent app/src/test
git commit -m "feat(app): live build status in the push strip"
```

---

### Task 6: The system prompt, where its effect is

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/PromptSection.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/Brain.kt`, `ui/ChatSidebar.kt`, `brain/server.mjs`
- Test: `app/src/test/java/dev/fcan/pocketagent/PromptModelTest.kt`

**Interfaces:**
- Produces: `GET /config` returning `{ provider, model, systemPrompt }`; `POST /config` accepting `systemPrompt`; `@Composable fun PromptSection(...)`.

- [ ] **Step 1: Write the failing test**

```kotlin
class PromptModelTest {
	@Test fun `reads the prompt out of a config response`() {
		assertEquals("You are Pocket Agent.", parseSystemPrompt("""{"provider":"openai","systemPrompt":"You are Pocket Agent."}"""))
	}
	@Test fun `a missing prompt is empty, not an error`() {
		assertEquals("", parseSystemPrompt("""{"provider":"openai"}"""))
		assertEquals("", parseSystemPrompt("not json"))
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*PromptModelTest*'`
Expected: FAIL, unresolved reference `parseSystemPrompt`.

- [ ] **Step 3: Add `GET /config` to the brain and `systemPrompt` to the config**

`GET /config` returns provider, model and the current system prompt; `POST /config` accepts a new one, persists it, and applies it to the agent so the next turn uses it. The preamble section in `brain/server.mjs` reads it from config instead of a constant.

- [ ] **Step 4: Write the failing brain test, then make it pass**

```js
test("a configured system prompt is stored and returned", async () => {
	await post(`${base}/config`, { systemPrompt: "You are terse." });
	assert.equal((await getJson(`${base}/config`)).systemPrompt, "You are terse.");
});
```

Run: `cd brain && node --test test/config.test.mjs`
Expected: FAIL, then PASS.

- [ ] **Step 5: Implement `PromptSection`**

A collapsed row in the sidebar reading "System prompt", expanding to a scrollable monospace field with Save. It shows the provider's default when unset, and confirms quietly on save.

- [ ] **Step 6: Run every test**

Run: `cd brain && node --test test/` and `./gradlew :app:testDebugUnitTest`
Expected: all green.

- [ ] **Step 7: Commit**

```bash
git add app brain
git commit -m "feat: the system prompt is readable and editable in the sidebar"
```

---

### Task 7: Icon and state polish

**Files:**
- Create: `app/src/main/res/drawable/ic_launcher_foreground.xml`, `app/src/main/res/values/ic_launcher_background.xml`, `app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`
- Modify: `AndroidManifest.xml`, `ui/CanvasScreen.kt`, `ui/ChatSidebar.kt`

- [ ] **Step 1: Add the adaptive icon**

A vector foreground on the accent colour, plus `android:icon` and `android:roundIcon`. Legible at 48dp.

- [ ] **Step 2: Finish the canvas states**

A loading skeleton matching the grid shape while the manifest loads, and an error state naming the problem with a retry when the brain is unreachable. Confirm the empty state matches the starter's copy.

- [ ] **Step 3: Audit states and copy**

Every button, tile and handle has press feedback. Every async surface has loading, empty and error. No visible string contains an em-dash.

- [ ] **Step 4: Verify on the emulator**

Expected: the new icon; killing the brain shows the error state with a retry; restarting recovers with no reinstall.

- [ ] **Step 5: Commit**

```bash
git add app/src/main
git commit -m "feat(app): app icon and canvas state polish"
```

---

### Task 8: CI caches

**Files:**
- Modify: `.github/workflows/android.yml`, `tools/prepare-node.sh`

- [ ] **Step 1: Cache the Termux vendor download**

Key `~/.cache/node-android` on a hash of `tools/prepare-node.sh`, and point `NODE_ANDROID_CACHE` at it.

- [ ] **Step 2: Cache `brain/node_modules`**

Key on `brain/package-lock.json` through `actions/setup-node`'s npm cache, already configured.

- [ ] **Step 3: Verify the cache helps**

Push twice. Expected: the second run's vendor and bundle steps are measurably faster, and the build still signs an APK.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/android.yml tools/prepare-node.sh
git commit -m "ci: cache the vendor download and node_modules"
```

---

## Self-Review

**Spec coverage:** 3.1 to 3.3 is Tasks 1 to 3. 3.4 to 3.6 is Tasks 3, 4 and 6. 3.2's kind boundary is Task 2. 3.8's paths appear in Task 6. 3.9 is Tasks 1 and 7. 4.5 is Task 5. 4.6 is Task 8. Section 3.7 and all of section 4's brain routes are already implemented.

**Step scan:** No step says "handle edge cases". Task 7 Step 3 is the one broad step, bounded by an explicit checklist: press feedback, three async states, em-dash check.

**Type consistency:** `CanvasItem`, `parseItems`, `isKnownKind`, `canvasItemUrl`, `isAllowedCanvasNavigation`, `SidebarState`, `RepoTarget`, `RepoSummary`, `pushStripVisible`, `BuildStatus`, `BuildState`, `parseBuildStatus`, `parseSystemPrompt` are each defined once and referenced identically afterwards.

**Review Focus:** remote-URL navigation is Task 2 Step 7. Sidebar and rotation not reloading is Task 2 Step 6 and Task 3 Step 7. A malformed manifest is Task 2 Step 1. An unknown kind is Task 2 Step 1 and Step 8. A dead brain with a readable prompt is Task 3 Step 7 and Task 7 Step 2. A long diff is Task 4 Step 5. A failed build is Task 5 Step 5.

**Proportion:** shorter than the brain plan, because most of this is composition. The two pieces with real logic, kind validation and build-status matching, are pinned by eleven assertions between them.
