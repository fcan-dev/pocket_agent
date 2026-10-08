# Four-Screen Shell Design

Date: 2026-10-08. Status: approved in conversation (sections 1–6).

Replaces the single Canvas screen + sliding chat sidebar with a four-screen shell:
**Canvas · Chat · Git · Settings**, plus a quick-ask bubble on the canvas, local
LLM endpoints, a reworked accent, and the usual small fixes.

## Background

Today the app is one screen (the canvas grid) with a right-edge handle that drags
in an 88%-wide sidebar containing everything else: the conversation, brain health
and restart, the system prompt editor, the app-update banner, the git push strip,
and the composer. Settings is a modal dialog that also exposes the brain URL.
This tangles five concerns into one surface and hides the conversation — the thing
the app is about — behind a gesture.

## Decisions (as approved)

1. **Upper tabs**, in the place of the "Canvas" title: `Canvas  Chat  Git` with a
   gear (⚙) at the trailing edge. The selected tab uses the big title treatment;
   the others are quiet label text; a thin accent underline marks the selection.
   System back exits the app from any tab (tab semantics); if the bubble sheet is
   open, back closes it first.
2. **Canvas bubble:** a floating pill (accent dot + "Ask…") bottom-center on the
   Canvas screen. Tapping opens a bottom sheet — the same conversation, bubbles +
   composer. Header control "Open in chat →" closes the sheet and switches to the
   Chat tab. Swipe down or scrim tap dismisses. The conversation is never lost;
   the sheet just closes. Switching tabs closes the sheet.
3. **One conversation, brain-owned.** The transcript lives in the brain's durable
   pi-durable session (SQLite). The app currently keeps it only in memory; a new
   `GET /chat/history` endpoint makes the Chat tab survive app restarts. The Chat
   tab and the bubble are two views of the same list.
4. **Git is a screen.** Two lane cards: Shell (push builds an APK) over Canvas
   (push is backup only). Every lane always shows a designed state:
   not-cloned / dirty / unpushed / clean.
5. **Settings is a screen**, not a dialog, with an internal tab strip:
   **Endpoint · Brain · Prompt · Repo**. The brain URL is no longer shown anywhere.
6. **Local endpoints.** Settings → Endpoint can add a custom endpoint
   (name + base URL + optional key) that the brain registers as an
   OpenAI-compatible (chat-completions) provider. llama.cpp `server` is the target:
   no API key, models from `/v1/models`.
7. **Accent** `#E8A33D` (amber) → `#4f8eb3` (steel blue); `OnAccent` becomes
   near-black `#0E1114`.
8. **"Talk to me." is deleted.** The chat empty state is **Start conversation**.
9. **Keyboard fix:** `Modifier.imePadding()` at the root. The manifest's
   `adjustResize` is a no-op under targetSdk 36 edge-to-edge; IME insets must be
   consumed in the Compose layout. Fixes Chat, the bubble, and settings fields at
   once.

## Brain changes (Node, `brain/`)

### `config.json`

Gains `endpoints: [{ name, baseUrl, apiKey? }]` (default `[]`). `POST /config`
already merges arbitrary keys, so it flows through unchanged. Persisted like the
rest of the config, so endpoints survive brain restarts.

### `providers.mjs` (new)

- `registerCustomEndpoints(models, endpoints)` — for each endpoint builds a pi-ai
  provider with `createProvider({ id: slug, name, baseUrl, api: openAICompletionsApi(),
  models: [...], auth })` and registers it via `models.setProvider(...)`.
  - `slug`: lowercased, non-alphanumerics collapsed to `-` (`Local Mac` →
    `local-mac`). The slug is the provider id stored in the config; the name is
    display-only.
  - `auth`: resolves to the provided key, or a placeholder when absent (llama.cpp
    ignores it).
  - Model entries: minimal chat-model records whose `id` is the model id the
    server reports (plus sensible defaults for context window / cost).
- Called at brain startup and after every `POST /config`. The pi-ai registry is
  mutable, so no restart is needed.

### `git.mjs`

- `ahead({ dir })` — number of commits on HEAD not reachable from
  `refs/remotes/origin/<branch>`: walk `git.log` from HEAD until the remote ref's
  oid is reached. When no remote-tracking ref exists (a fresh local repo that
  never pushed), every commit counts. This is the missing state the old push
  strip lost: after a Commit the working tree is clean but commits were still
  unpushed, and the UI had no way to Push.

### `server.mjs` endpoints

- `GET /providers` — built-in list **plus** custom endpoint slugs.
- `GET /models?provider=…` — model ids. Built-in providers: ids from the pi-ai
  catalog. Custom: live probe of `{baseUrl}/models` (OpenAI shape
  `{ data: [{ id }] }`), short-lived cache; on-demand registration of a model id
  the user picked or typed that is not yet registered.
- `GET /chat/history` — the root conversation's recent entries mapped to
  `{ from: "you" | "agent", text, thinking }`. A thin read over committed entries
  (`pi.user`, `pi.assistant`); tool chatter is not surfaced.
- `GET /config` — gains `promptPreview`: the actual prompt the model receives,
  assembled by the brain (it owns the pieces) as
  `[{ title, text, locked }]`: preamble (editable), paths (locked device facts),
  working directory (locked). When no custom prompt is set, the preview shows the
  built-in preamble — the real default, not an empty box.
- `GET /repo/{target}/status` — gains `ahead` (see `git.mjs`).

The chat path is otherwise untouched: `applyChatOverrides` and the harness accept
any provider id; a custom endpoint works because a provider with that id now
exists.

## App changes (Kotlin/Compose, `app/`)

### Theme (`ui/Theme.kt`, `ui/TokensTest.kt`)

- `Accent = Color(0xFF4F8EB3)`, `OnAccent = Color(0xFF0E1114)` (≈5.3:1 on the
  accent — AA for normal text).
- Accent text on dark surfaces stays ≥4.7:1 across the graphite ramp, so every
  existing `Accent` usage remains AA-compliant; the asserted pairs in
  `TokensTest` update accordingly.
- Comments that tell the amber story are rewritten for the blue one.

### Conversation state (`MainActivity`)

- One `List<Msg>` shared by the Chat tab and the bubble.
- On launch, load via `Brain.chatHistory` (new in `Brain.kt`); append live while
  streaming. `busy` is shared: a reply started in the bubble streams in the Chat
  tab too.
- The right-edge handle, the sidebar `AnimatedVisibility`, `SidebarState`
  (+ its test) and `ChatPanel` are deleted.

### `ChatScreen` (replaces `ChatPanel`)

- Full conversation: same `MessageBubble`/thinking blocks, composer pinned at the
  bottom, `imePadding`.
- Empty state: a centered **Start conversation**.
- No brain health, no prompt editor, no push strip, no update banner — those move
  to Git / Settings / Brain tab.

### Bubble (`ui/BubbleSheet.kt`, new)

- Floating composer chip on the Canvas screen (bottom-center, above the nav
  inset): accent dot + "Ask…".
- Bottom sheet over the canvas: same message list + composer, header with
  "Open in chat →". Dismiss by swipe or scrim. Closes on tab change.

### `GitScreen` (new; replaces `PushStrip`)

- Two `LaneCard`s (Shell, then Canvas). Card states:
  - **not cloned** (shell only): one line + **Clone** button using repo URL +
    token from Settings (the clone endpoint exists today but no UI called it).
  - **dirty**: changed-file list, Show-diff toggle (same diff block), commit
    message field, **Commit**.
  - **unpushed**: "N commit(s) not pushed" + **Push** (enabled when the lane has
    a remote).
  - **clean**: quiet "Up to date".
- Shell card only: post-push build-watch line (Queued/Building/Built/Build failed
  + Open run), as today.
- Canvas card with no remote: hint pointing at Settings → Repo.
- Polls `/repo/{target}/status` every 4 s while the Git tab is selected.

### `SettingsScreen` (new; replaces `SettingsDialog`)

Internal tab strip: **Endpoint · Brain · Prompt · Repo**.

- **Endpoint** — provider dropdown (built-ins + custom, divider between); model
  dropdown fed by `GET /models?provider=…` when the provider reports models, free
  text otherwise; API key password field (marked optional for custom providers);
  **Custom endpoints** list with delete + "Add endpoint" (name + base URL +
  optional key) that probes `/v1/models` before saving and shows the error
  instead of saving when unreachable. Duplicates by slug replace the old entry.
  **No brain URL field.**
- **Brain** — quiet status line (dot + Running · Node x · provider/model), build
  id, uptime; **Restart** button (moved from chat); log tail only when unhealthy;
  the app-update banner (moved from chat) with Install.
- **Prompt** — the `promptPreview` rendered as a monospace block: preamble
  (editable, accent edge), paths + working directory dimmed with a lock marker.
  Edit opens a box prefilled with the current preamble (built-in text on a fresh
  install); Save → `POST /config { systemPrompt }`; Reset → clear. Preview
  refreshes after save.
- **Repo** — shell repo URL + GitHub token (moved from the old dialog); canvas
  backup remote URL + token (new — the endpoint already supported it, the UI never
  had the fields).

### Model layer

- `Brain.kt`: `chatHistory`, `models(provider)`, `promptPreview` parsing,
  `ahead` in the status parse, endpoints config save.
- `RepoModel.kt`: `RepoSummary.ahead`; lane state logic
  (notCloned/dirty/unpushed/clean) replaces `pushStripVisible`/`canPush`.
- `Settings.kt`: unchanged fields (brainUrl stays in prefs as internal plumbing,
  just never rendered).

### Deleted

`ChatPanel.kt`, `PromptSection.kt`, `PushStrip.kt`, `SettingsDialog.kt`,
`SidebarState` (+ `SidebarStateTest`), `PushStripModelTest` (replaced by the lane
state test), the "Talk to me." seed.

## Error handling

- Brain unreachable: Canvas keeps its skeleton/unreachable states; Chat shows its
  empty state; Git shows nothing to act on; Settings → Brain shows the
  not-responding line + log + Restart (today's rule).
- Custom endpoint unreachable on add: not saved, error shown.
- Custom endpoint dies mid-chat: the run fails and the error lands in the bubble
  like any provider failure.
- History fetch fails at launch: start with an empty list; the next successful
  fetch fills it.

## Testing

Brain (Node `--test`, spawn-a-real-brain pattern):
- `providers`: custom provider registered with slug id, baseUrl, models; slug
  derivation.
- `/providers` includes custom slugs after `POST /config`.
- `/models?provider=custom` probes the endpoint (fake local server in test) and
  registers the reported ids.
- `/chat/history` maps committed `UserEntry`/`AssistantEntry` pairs.
- `/config` returns a `promptPreview` with the built-in preamble when unset, and
  with the custom text when set; locked sections present.
- `/repo/{target}/status` reports `ahead` for the canvas lane (local commits, no
  remote).

App (JVM unit tests, as today):
- `TokensTest`: new accent pairs pass AA.
- Lane-state test replaces the push-strip visibility test.
- `SseTest`, `CanvasUrlTest`, `BuildStatusTest`, `CanvasModelTest` unchanged.

## Out of scope (noted, deferred)

- "New chat" (one `root.reset()` call when wanted).
- Multiple conversations / forks.
- Editing the locked prompt sections (device facts stay read-only).
- Auto-discovery of LAN servers (user types the URL).
