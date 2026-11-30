# Brain tests

Run them with:

```bash
npm test          # -> node --test --test-concurrency=1
```

The suite runs one file at a time. Several files spawn a real brain on a fixed port
(8831 and up); overlapping ports would make one file's requests hit another's brain.

Two of them are worth knowing about, because they are the ones that catch the
things a pi upgrade breaks:

- `stream.test.mjs` feeds `brain/stream.mjs` successive conversation views — the
  shape pi hands a `conversation.watch()` client — and pins the SSE frames the app
  renders: which parts stream, how a finished message reconciles them, how a tool
  round is carried, and that a second turn never reuses the first turn's ids.
- `stream-live.test.mjs` runs a real brain against a real pi-durable harness and a
  fake OpenAI-compatible model server that answers with a tool call and then with
  text. Views are what pi produces, not what the unit tests imagine: it catches a
  result entry that moved, arguments that stopped arriving, a partial that never
  gets committed. Its model answers are spaced ~160 ms apart because pi commits a
  partial answer at most every 100 ms — an instant reply has nothing to stream.
- `provisioning.test.mjs` boots a brain that was "baked" with a GitHub token, a fake
  GitHub that serves Actions variables, and a fake model server that records the
  `Authorization` header it was called with. That header is the feature: the key the
  model ran on came from the repo, not from the app. It also pins the overrides (a
  choice made in Settings survives a sync, a rotated key does not), the offline case
  (the last good key keeps working), and the push guard refusing a working copy that
  holds the key.

## Upgrading pi: the database check

A `session.sqlite` written by one pi is meant to open in the next, not the other
way round, so an app update must not strand the phone's conversation history.
That is not testable with one version installed, so do it by hand when bumping:

```bash
OLD=$(mktemp -d) && git archive HEAD brain | tar -x -C "$OLD"
(cd "$OLD/brain" && npm i @earendil-works/pi-durable@<old> @earendil-works/pi-ai@<old> \
  @earendil-works/chord@<old> diff isomorphic-git)
# run the old brain against a scratch BRAIN_DIR and a fake model server, chat once,
# then run the new brain with the SAME BRAIN_DIR and read GET /chat/history
```

The old answer must still be in the parts, and a new turn must work on top of it.
Checked this way for 1.3.0 → 1.7.0.
