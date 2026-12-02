# Replies that look like replies

2026-12-02 · Pocket Agent · design (small change)

## Intent

The agent answers in markdown, and the phone prints it raw: `**bold**` with the
asterisks, backticks around code, `-` where a list should be. Every reply reads
worse than it is. The fix is to render the markdown the model already writes.

## Approach

**`org.commonmark:commonmark` as the parser, our own Compose renderer over its
AST.** This is how pi's TUI does it: `marked` parses, `@earendil-works/pi-tui`
walks the token tree and emits its own output. We take the same split — the
parser is a dependency, the drawing is ours — so the phone keeps control of
theme, streaming and selection.

Rejected:

- **Hand-rolled parser (no dependency).** Every CommonMark edge case becomes
  ours to get wrong, and it is more code than the renderer it feeds.
- **`multiplatform-markdown-renderer-m3`.** A whole themed component we would
  then fight: its spacing, its code blocks, its copy behaviour. The parser is
  the part worth borrowing, not the look.

Modules: `commonmark`, `commonmark-ext-gfm-tables`,
`commonmark-ext-gfm-strikethrough` (pure Java, no Compose coupling, testable on
plain JVM like `TokensTest`).

## Shape

Two pieces:

- `Markdown.kt` — text in, `List<Block>` out. Pure functions, no Compose
  imports, unit-tested.
- `MarkdownView.kt` — `Block` in, Composables out, using the existing tokens
  (`TextPrimary`, `TextMuted`, `SurfaceColor`, `Outline`, `Accent`, `Danger`).

`Transcript.kt`'s `TextView` swaps its single `Text()` for `MarkdownView`.

## What each block looks like

| Markdown | On screen |
|---|---|
| heading | bold; h1 larger, h2–h6 step down to body size |
| paragraph | `bodyLarge`, `TextPrimary` |
| list, nested | bullet `•` or `1.`, indent per depth, no extra spacing between items |
| blockquote | 2 dp `Accent` bar on the left, `TextMuted` text |
| fenced code | `SurfaceColor` card, `Outline` border, monospace, horizontal scroll, language label, **copy** button |
| table | monospace fallback, horizontal scroll (see calls) |
| rule | `Outline` divider |

Inline: strong → `FontWeight.SemiBold`, em → italic, code span → monospace on
`CardSurface` with a 4 dp pad, strikethrough → `lineThrough`, link → `Accent`
underlined and tappable through `LinkAnnotation.Url` (opens the browser via the
platform handler `GitScreen` already uses), image → its alt text as a link,
raw HTML → its text content, hard break → newline.

## Streaming

Text arrives in chunks, so a marker is often half-written (`**`, `` ` ``). For
the tail part only, `Markdown.kt` closes an odd trailing marker before parsing,
so the reader sees the style rather than the syntax. Completed parts parse once
and are remembered by `(id, text)`.

## Not in this change

- Syntax highlighting inside code blocks (pi uses `highlight.js`; we would need
  a Kotlin equivalent — later, if it is missed).
- LaTeX and mermaid (pi has both; the phone has neither).
- Thinking blocks stay monospace and unrendered. They are working notes, not
  prose, and the current look is right for them.
- Anything in the system prompt about formatting. That is the next item.

## Calls I made

- Tables as monospace rather than laid out in columns: real tables need width
  negotiation a phone does not have, and a code-looking table is honest.
- Code blocks get a copy button but no per-line gutter.
- The `▍` streaming cursor stays, appended after the last block.
