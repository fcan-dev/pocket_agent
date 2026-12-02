# Setup always ends with something to scan

2026-12-02 · Pocket Agent · design (small change)

## Intent

The last step of setup is a QR code, and on the machine it was run on there was
no QR: `qrencode` is not installed, and `python3` is but its `qrcode` module is
not, so `renderHandoff` fell through to "Install it from this page on the phone"
and a URL. The one thing setup cannot end on is a string you have to type.

The QR is the product here: the phone is already signed in to GitHub, so a scan
opens the release page and the download starts.

## What changes

- `setup/package.json` gains one dependency: `qrcode-terminal` (no transitive
  dependencies, renders in the terminal).
- `handoff.mjs` draws the QR itself, always. The `qrencode` / `python3` probes,
  the `spawnSync` calls and the `ASCIINOTES` map are deleted: one path that
  always works beats three that depend on the machine.
- `setup/test/build.test.mjs` drops the "prefers qrencode" test and asserts the
  renderer is always used, and that the URL is still printed under it.

## Not in this change

- A PNG/SVG QR written to disk. The terminal is where the person is looking.
- A `--no-qr` flag. Piped output can carry block characters.
- Checking that the QR is scannable. That is a phone and a pair of eyes.

## Calls I made

- A dependency rather than a vendored encoder: QR error correction is 300 lines
  of bit-twiddling that would be ours to get wrong, for a terminal nicety.
- `small: true`: half-height blocks, so the code fits a laptop terminal and a
  phone camera still resolves it.
- Printed even when stdout is not a TTY. Predictable output beats a conditional
  the next person has to reason about.
