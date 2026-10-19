# Brain tests

Run them with:

```bash
npm test          # -> node --test --test-concurrency=1
```

The suite runs one file at a time. Several files spawn a real brain on a fixed port
(8831 and up); overlapping ports would make one file's requests hit another's brain.
