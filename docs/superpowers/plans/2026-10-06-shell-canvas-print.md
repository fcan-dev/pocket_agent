# Shell: Canvas and Print Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the chat-first shell with a WebView Canvas as the primary surface, a chat drawer over it, and a native Print surface with two permanent lanes.

**Architecture:** `MainActivity` hosts a `CanvasView` (WebView) filling the screen, with a `ModalNavigationDrawer` carrying the existing chat. Print is a separate native screen reached from the drawer, showing the `shell` and `canvas` repo plates plus build status. All brain calls reuse the existing `Brain` object.

**Tech Stack:** Kotlin, Jetpack Compose, Material 3, AndroidX WebKit, the existing `Brain`/`BrainProcess`/`Updater` objects, JUnit 4 for JVM unit tests.

**Spec:** `docs/superpowers/specs/2026-10-06-canvas-design.md`
**Depends on:** `docs/superpowers/plans/2026-10-06-canvas-brain.md` (the routes it calls must exist first).

## Global Constraints

- `minSdk 26`, `targetSdk 36`, `compileSdk 36`. Kotlin 2.2.21, AGP 8.13.2, Compose BOM 2025.12.01.
- Dark-locked theme. Graphite base, exactly one amber accent, used identically everywhere.
- Type scale: display 28sp, title 20sp, body 15sp, label 12sp. Roboto.
- Shape lock: panels 20dp, cards 14dp, controls pill. No other radii.
- Canvas WebView navigates to `127.0.0.1` only, with `allowFileAccess = false` and `allowContentAccess = false`. No `addJavascriptInterface`.
- Every interactive control has `:active` press feedback. Every async surface has loading, empty and error states.
- No em-dashes in any visible string.
- Tests are JVM unit tests under `app/src/test/`. UI is verified on the emulator as an explicit step.
- New test dependency: `testImplementation("org.json:json:20240303")`, because the Android `org.json` stub returns nulls under plain JVM tests.

## Review Focus

- **A widget pointing the WebView at a remote URL** must be refused. A model writes that markup; navigation is the boundary.
- **Rotating the device or opening the drawer** must not reload the Canvas or lose its scroll position.
- **The brain being dead** must not stop Print from opening. Print is the recovery lane.
- **A shell push that fails to build** must show the failure, not sit on "running" forever.
- **A canvas repo with no remote** must disable Push with a reason, not fail silently or crash.
- **A very long diff** must remain scrollable and must not stall the UI thread.

---

### Task 1: Design tokens and theme

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/Theme.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/ui/TokensTest.kt`

**Interfaces:**
- Produces: `PocketAgentTheme(content: @Composable () -> Unit)`, and the tokens `Shapes` (20/14/pill), `Spacing`, `Accent`, `Base`.

- [ ] **Step 1: Write the failing test**

```kotlin
class TokensTest {
	@Test fun `accent is amber and used once`() {
		assertEquals(Color(0xFFE8A33D), Accent)
	}
	@Test fun `shape scale is exactly three values`() {
		assertEquals(20.dp, Shapes.panel)
		assertEquals(14.dp, Shapes.card)
		assertEquals(Shapes.pill, RoundedCornerShape(percent = 50))
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*TokensTest*'`
Expected: FAIL, unresolved reference `Accent`.

- [ ] **Step 3: Implement `Theme.kt`**

Define `Accent` (`#E8A33D`), a graphite ramp, the type scale, and `PocketAgentTheme` which builds a `darkColorScheme` with the accent as `primary` and applies the shape scale. Delete the existing `lightColorScheme()`/`darkColorScheme()` branching in `MainActivity` and `themes.xml`, so the app is dark-locked.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*TokensTest*'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/ui app/src/test
git commit -m "feat(app): design tokens, dark-locked theme, shape lock"
```

---

### Task 2: Canvas WebView

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/CanvasView.kt`
- Modify: `app/src/main/res/xml/file_paths.xml` (no change expected, listed for context), `AndroidManifest.xml`
- Test: `app/src/test/java/dev/fcan/pocketagent/CanvasUrlTest.kt`

**Interfaces:**
- Consumes: `Accent`, `PocketAgentTheme` (Task 1); `BrainProcess.PORT` (existing).
- Produces:
  - `canvasUrl(brainUrl: String): String`. The Canvas entry URL.
  - `isAllowedCanvasNavigation(url: String): Boolean`
  - `@Composable fun CanvasView(brainUrl: String, modifier: Modifier = Modifier)`

- [ ] **Step 1: Write the failing test**

```kotlin
class CanvasUrlTest {
	@Test fun `builds the canvas url`() {
		assertEquals("http://127.0.0.1:8787/canvas/", canvasUrl("http://127.0.0.1:8787"))
	}
	@Test fun `allows only loopback`() {
		assertTrue(isAllowedCanvasNavigation("http://127.0.0.1:8787/canvas/apps/x/"))
		assertFalse(isAllowedCanvasNavigation("https://example.com"))
		assertFalse(isAllowedCanvasNavigation("http://192.168.1.5:8787/"))
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*CanvasUrlTest*'`
Expected: FAIL, unresolved reference `canvasUrl`.

- [ ] **Step 3: Implement `canvasUrl` and `isAllowedCanvasNavigation`**

`canvasUrl` trims a trailing slash and appends `/canvas/`. `isAllowedCanvasNavigation` parses the host and returns true only for `127.0.0.1` and `localhost`.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*CanvasUrlTest*'`
Expected: PASS.

- [ ] **Step 5: Implement `CanvasView`**

An `AndroidView` wrapping a remembered `WebView` configured with `javaScriptEnabled = true`, `allowFileAccess = false`, `allowContentAccess = false`, `domStorageEnabled = true`, `setSupportZoom(false)`, and no `addJavascriptInterface`. A `WebViewClient` overrides `shouldOverrideUrlLoading` to return `true` (block) unless `isAllowedCanvasNavigation` passes. `loadUrl(canvasUrl(brainUrl))` is called once in the factory, not on recomposition, so drawer opens and rotations do not reload.

- [ ] **Step 6: Verify on the emulator**

Install and open the app. Expected: the board's empty state renders, and the app does not reload the WebView when you background and foreground it.

- [ ] **Step 7: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/ui/CanvasView.kt app/src/test
git commit -m "feat(app): webview canvas, loopback-only navigation"
```

---

### Task 3: Chat drawer

**Files:**
- Modify: `app/src/main/java/dev/fcan/pocketagent/MainActivity.kt`
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/ChatPanel.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/ChatStateTest.kt`

**Interfaces:**
- Consumes: `CanvasView` (Task 2), existing `Brain`, `BrainProcess`, `SettingsStore`.
- Produces: `@Composable fun ChatPanel(health, startNote, logTail, messages, input, busy, onSend, onRestart, onOpenPrint, onOpenSettings)`, and a `ChatDrawerState` holder exposing `open()` and `close()`.

- [ ] **Step 1: Write the failing test for the pure state holder**

```kotlin
class ChatStateTest {
	@Test fun `starts closed and toggles`() {
		val state = ChatDrawerState()
		assertFalse(state.isOpen)
		state.open(); assertTrue(state.isOpen)
		state.close(); assertFalse(state.isOpen)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*ChatStateTest*'`
Expected: FAIL, unresolved reference `ChatDrawerState`.

- [ ] **Step 3: Implement `ChatDrawerState`**

A small class holding open/closed state backed by `mutableStateOf`, plus the edge-drag progress. Pure Kotlin, no Android dependencies, so it is unit testable.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*ChatStateTest*'`
Expected: PASS.

- [ ] **Step 5: Move the existing chat UI into `ChatPanel.kt`**

Move `MessageBubble`, the transcript list, the input row, the brain status card and the log tail out of `MainActivity.kt` unchanged apart from theme tokens and the two new actions (`Print`, `Settings`). `ChatPanel` is presentation only; `MainActivity` keeps the state and the coroutines. The drawer width is 88 percent of the screen.

- [ ] **Step 6: Restructure `MainActivity` around the drawer**

`MainActivity` renders `ModalNavigationDrawer` with `CanvasView` as the content and `ChatPanel` as the drawer content. An edge handle sits at the trailing edge and calls `ChatDrawerState.open()`. System back closes the drawer before exiting. `ChangesDialog` is deleted, since Print replaces it.

- [ ] **Step 7: Verify on the emulator**

Install. Expected: Canvas fills the screen, the handle opens the drawer over it, closing the drawer leaves the Canvas where it was.

- [ ] **Step 8: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/MainActivity.kt app/src/main/java/dev/fcan/pocketagent/ui/ChatPanel.kt app/src/test
git commit -m "feat(app): chat becomes a drawer over the canvas"
```

---

### Task 4: Print, two plates

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/PrintScreen.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/Brain.kt`, `MainActivity.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/PlateTest.kt`

**Interfaces:**
- Consumes: `resolveTarget` behaviour via the brain's `/repo/{target}/*` routes.
- Produces:
  - `enum class RepoTarget(val slug: String) { Shell("shell"), Canvas("canvas") }`
  - `Brain.repoStatus(baseUrl, target)`, `Brain.repoDiff(baseUrl, target)`, `Brain.repoCommit(baseUrl, target, message)`, `Brain.repoPush(baseUrl, target, token)`
  - `@Composable fun PrintScreen(baseUrl, token, onClose)`

- [ ] **Step 1: Write the failing test**

```kotlin
class PlateTest {
	@Test fun `targets map to route slugs`() {
		assertEquals("shell", RepoTarget.Shell.slug)
		assertEquals("canvas", RepoTarget.Canvas.slug)
	}
	@Test fun `shell plate offers a build, canvas plate does not`() {
		assertTrue(RepoTarget.Shell.triggersBuild)
		assertFalse(RepoTarget.Canvas.triggersBuild)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*PlateTest*'`
Expected: FAIL, unresolved reference `RepoTarget`.

- [ ] **Step 3: Implement `RepoTarget`**

An enum with `slug` and `triggersBuild`, used by the UI to decide whether to start build polling after a push.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*PlateTest*'`
Expected: PASS.

- [ ] **Step 5: Parameterise the `Brain` repo calls over `RepoTarget`**

Replace the four `/repo/...` calls with the `/repo/{target}/...` forms. `repoPush` returns the pushed sha. A 409 from the canvas push surfaces the brain's message unchanged.

- [ ] **Step 6: Implement `PrintScreen`**

A full-screen surface with a back affordance and two `Plate` sections, each showing changed files, a scrollable monospace diff capped at 20,000 characters, a commit message field, and Commit and Push. The canvas plate disables Push and shows the reason when no remote is configured. Loading, empty ("no changes") and error states are all rendered inline.

- [ ] **Step 7: Verify on the emulator**

Open Print with the shell cloned and one file edited. Expected: the diff renders, Commit works, and a canvas plate with no remote shows Push disabled plus a reason.

- [ ] **Step 8: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/ui/PrintScreen.kt app/src/main/java/dev/fcan/pocketagent/Brain.kt app/src/main/java/dev/fcan/pocketagent/MainActivity.kt app/src/test
git commit -m "feat(app): native print surface with shell and canvas plates"
```

---

### Task 5: Build status

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/BuildStatus.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/ui/PrintScreen.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/BuildStatusTest.kt`

**Interfaces:**
- Consumes: `RepoTarget` (Task 4), the GitHub token already stored in settings.
- Produces:
  - `data class BuildStatus(val state: BuildState, val detail: String, val runUrl: String?)`
  - `enum class BuildState { Queued, Running, Success, Failure, Unknown }`
  - `fun parseBuildStatus(json: String, sha: String): BuildStatus`
  - `suspend fun BrainActions.fetchBuildStatus(repoUrl: String, token: String, sha: String): BuildStatus?`

- [ ] **Step 1: Write the failing test**

```kotlin
class BuildStatusTest {
	@Test fun `maps in_progress`() {
		val json = """{"workflow_runs":[{"head_sha":"abc","status":"in_progress","conclusion":null,"html_url":"u"}]}"""
		assertEquals(BuildState.Running, parseBuildStatus(json, "abc").state)
	}
	@Test fun `maps success`() {
		val json = """{"workflow_runs":[{"head_sha":"abc","status":"completed","conclusion":"success","html_url":"u"}]}"""
		assertEquals(BuildState.Success, parseBuildStatus(json, "abc").state)
	}
	@Test fun `maps failure`() {
		val json = """{"workflow_runs":[{"head_sha":"abc","status":"completed","conclusion":"failure","html_url":"u"}]}"""
		assertEquals(BuildState.Failure, parseBuildStatus(json, "abc").state)
	}
	@Test fun `returns unknown when no run matches the sha`() {
		val json = """{"workflow_runs":[{"head_sha":"other","status":"completed","conclusion":"success"}]}"""
		assertEquals(BuildState.Unknown, parseBuildStatus(json, "abc").state)
	}
	@Test fun `matches by prefix, since github may abbreviate`() {
		val json = """{"workflow_runs":[{"head_sha":"abcdef123","status":"completed","conclusion":"success"}]}"""
		assertEquals(BuildState.Success, parseBuildStatus(json, "abc").state)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*BuildStatusTest*'`
Expected: FAIL, unresolved reference `parseBuildStatus`.

- [ ] **Step 3: Implement `parseBuildStatus` and `fetchBuildStatus`**

Match a run whose `head_sha` starts with the pushed sha or vice versa. Map `queued` and `requested` to Queued, `in_progress` to Running, and `completed` by conclusion. `fetchBuildStatus` calls `GET /repos/{owner}/{repo}/actions/runs?head_sha={sha}` using the existing `Updater.parseRepo`. Poll every 5 seconds, stopping after 15 minutes so a lost run cannot poll forever.

- [ ] **Step 4: Run test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*BuildStatusTest*'`
Expected: PASS, 5 tests.

- [ ] **Step 5: Render build status in the shell plate**

After a successful shell push, show the state and step detail, and on Success surface the existing update path from `Updater`.

- [ ] **Step 6: Verify on the emulator**

Push a shell change from Print. Expected: status moves Queued to Running to Success, then the update banner appears.

- [ ] **Step 7: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/BuildStatus.kt app/src/main/java/dev/fcan/pocketagent/ui/PrintScreen.kt app/src/test
git commit -m "feat(app): live build status after a shell push"
```

---

### Task 6: App icon and state polish

**Files:**
- Create: `app/src/main/res/drawable/ic_launcher_foreground.xml`, `app/src/main/res/values/ic_launcher_background.xml`, `app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`
- Modify: `AndroidManifest.xml`, `ui/ChatPanel.kt`, `ui/CanvasView.kt`

**Interfaces:**
- Consumes: `Accent` (Task 1).
- Produces: no new API. This task is presentation.

- [ ] **Step 1: Add the adaptive icon**

A vector foreground on the accent colour, plus `android:icon` and `android:roundIcon` in the manifest. Monochrome-safe, legible at 48dp.

- [ ] **Step 2: Add the Canvas loading and error states**

While the WebView loads, show a skeleton matching the board's grid shape, not a spinner. If `Brain.health` returns null, overlay a composed message naming the problem and offering a retry, rather than an empty white view.

- [ ] **Step 3: Add press feedback and finish the state audit**

Every button, tile and handle gets `:active` feedback. Confirm each async surface in the app has loading, empty and error states, and that no visible string contains an em-dash.

- [ ] **Step 4: Verify on the emulator**

Install. Expected: the launcher shows the new icon; killing the brain and reopening shows the error overlay, and restarting the brain recovers without reinstalling.

- [ ] **Step 5: Commit**

```bash
git add app/src/main/res app/src/main/java/dev/fcan/pocketagent/ui app/src/main/AndroidManifest.xml
git commit -m "feat(app): app icon, canvas loading and error states"
```

---

### Task 7: CI caches

**Files:**
- Modify: `.github/workflows/android.yml`, `tools/prepare-node.sh`

**Interfaces:**
- Produces: no application API.

- [ ] **Step 1: Cache the Termux vendor download**

Key `~/.cache/node-android` on a hash of `tools/prepare-node.sh`, and point `NODE_ANDROID_CACHE` at it so `prepare-node.sh` reuses the `.deb` files it already caches.

- [ ] **Step 2: Cache `brain/node_modules`**

Key on `brain/package-lock.json` using `actions/setup-node`'s built-in npm cache, which is already configured in the workflow.

- [ ] **Step 3: Verify the cache actually helps**

Push twice. Expected: the second run's "Vendor the Node runtime" and "Bundle the brain" steps are measurably faster, and the build still produces a signed APK.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/android.yml tools/prepare-node.sh
git commit -m "ci: cache the vendor download and node_modules"
```

---

## Self-Review

**Spec coverage:** 3.2 shell IA is Task 3. 3.4 Print is Tasks 4 and 5. 3.6 design system is Tasks 1 and 6. 4.1 routes are consumed in Task 4. 4.5 build status is Task 5. 4.6 build speed is Task 7. 3.3, 3.5, 4.2, 4.3, 4.4 and 4.7 are the brain plan.

**Step scan:** No step says "handle edge cases" or similar. Task 6 Step 3 ("finish the state audit") is the one broad step, and it is bounded by an explicit list: press feedback, the three async states, and the em-dash check.

**Type consistency:** `RepoTarget`, `BuildStatus`, `BuildState`, `parseBuildStatus`, `canvasUrl`, `isAllowedCanvasNavigation`, `ChatDrawerState` are each defined once and referenced identically. `Brain.repo*` signatures are given once in Task 4 and used by name afterwards.

**Review Focus:** remote-URL navigation is Task 2 Step 1. Drawer and rotation not reloading is Task 2 Step 5 plus its emulator check. Print opening with a dead brain is Task 4 Step 6. A failed build is Task 5. A canvas with no remote is Task 4 Step 6. A very long diff is Task 4 Step 6, capped and scrollable.

**Proportion:** this plan is shorter than the brain plan because the shell is mostly composition rather than new logic, and the one genuinely tricky piece, build-status matching, is pinned by five assertions.
