# Reading back while the agent is still writing

2026-12-02 · Pocket Agent · design (small change)

## Intent

A reply streams in, and every chunk calls `scrollToItem(parts.lastIndex)`. Scroll
up to read something the agent said a minute ago and the next token pulls you
back to the bottom. On a phone, with a thumb, that is a fight the reader loses.

## What changes

`Transcript.kt` stops scrolling unconditionally and follows the tail only while
the reader is at it:

- **A drag that can still scroll down stops following.** Detected from the
  list's `interactionSource` (`DragInteraction.Start`), so the programmatic
  scroll that keeps the tail visible is not mistaken for the reader leaving.
- **Reaching the bottom resumes following.** `canScrollForward == false` is the
  bottom, and it is also true after our own scroll, so the state heals itself.
- **A "↓ Latest" pill** sits at the bottom centre while not following. One tap
  jumps to the tail and follows again. It is visible whenever the reader is
  scrolled away, streaming or not.

While following, behaviour is what it is today: jump to the last part, then
scroll the rest of the way, so a growing last block stays in view.

## Not in this change

- Any change to the transcript's content or to `TranscriptModel`.
- A "new message" counter in the pill. One number to misread is not worth it.
- Saving the scroll position across Settings. Reopening lands on the tail, as it
  does now.

## Calls I made

- The pill says "Latest", not "Jump to latest": it sits over the transcript, and
  a label long enough to wrap is worse than a word.
- A tap is instant rather than animated. Following a live stream should not
  spend a second travelling.
- No unit test: the rule lives in two lines of Compose state and the project has
  no Compose test harness. It is checked by hand on the device, which is where
  the fight was.
