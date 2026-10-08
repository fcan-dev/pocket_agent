# Brain tests

Run them with:

```bash
npm test          # -> node --test --test-concurrency=1
```

**Do not run `node --test` without `--test-concurrency=1`.** It hangs, and it is not a
product bug.

Six of these files spawn a real brain (`server.mjs`), and the brain watches its canvas
directory with a recursive `fs.watch`. Node's test runner runs files in parallel by
default, so a parallel run opens many recursive watchers at once. On macOS that
contention stops new watchers from arming, which makes:

- `reload.test.mjs` fail with "the watcher never armed", because `fs.watch` accepts the
  watch and then delivers nothing, and
- the runner hang, because a file never finishes.

Serially the suite is 73 tests in about 5 seconds. Production opens exactly one watcher,
so this is a limitation of running many brains side by side on macOS, not of the code.

Two things are worth keeping from the debugging:

- each test file uses a fixed port (8831, 8832, 8833, 8834). They used to be random and
  overlapping, so two files could pick the same one, and the loser's tests would talk
  to the winner's canvas.
- `armedWatcher()` writes once and waits for that event before a test relies on the
  watcher. An unarmed watcher makes a silence assertion pass for the wrong reason.
