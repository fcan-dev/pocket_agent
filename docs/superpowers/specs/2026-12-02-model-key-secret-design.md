# The model key can be a secret too

2026-12-02 · Pocket Agent · design (small change)

## Intent

The model key is a repository *variable*, which means anyone who can see the
repo can read it. That was a consequence of the only way the phone could get a
key: read it back from GitHub. It is not the only way — the build can carry it,
exactly as it already carries the GitHub token.

## What changes

- **Setup writes the key as a secret**, `POCKET_MODEL_KEY`, on stdin like the
  signing key's password. Provider, model and endpoint URL stay variables: the
  phone reads those back and they are not secret.
- **The build bakes it in** (`tools/bake-bootstrap.sh` writes `modelKey` into
  `assets/secrets/bootstrap.json`), from the same secret, in the same file as
  the GitHub token.
- **Precedence gains a third level**, lowest: a key typed in Settings, then
  `POCKET_MODEL_KEY` as a variable (for forks that still have one), then the
  baked key. `sources.apiKey` says `"the build"`, and Settings renders that as
  *baked into this build*.
- The push guard scans for the baked key like any other secret.

## Not in this change

- Provider and model as secrets. They are not secret, and the phone has to read
  them to label the dropdown.
- Encrypting the baked key. The decryption key would have to be baked too.

## Calls I made

- Settings still wins, and a key typed there is stored in the brain's
  `config.json` on the device — so the phone is usable without a rebuild when
  the key rotates, as long as someone types the new one.
- A fork that only has the old variable keeps working: the variable is still
  read, one level above the build.
- Rotating the *baked* key needs a rebuild. That is the price of it not being
  readable through the API, and the reason Settings exists as the escape hatch.
