# The setup menu and the phone's catalog agree

2026-12-02 · Pocket Agent · design (small change)

## Intent

The app's model list is pi-ai's catalog, read at runtime — no copy, no drift.
The setup tool is the one place that carries its own answer, and two of its
answers are wrong:

- openrouter's default is `openrouter/openai/gpt-5-mini`, pi's CLI
  `provider/model` form. The brain stores provider and model separately and the
  catalog id is `openai/gpt-5-mini`. It reaches the "type an id" prefill, and a
  non-interactive run misses it and silently takes whatever the provider lists
  first.
- The default name for a custom endpoint is "Local" in setup and "GitHub" in
  `brain/secrets.mjs`. A hosted provider pointed at a custom server shows up on
  the phone as "GitHub".

## What changes

1. `setup/src/providers.mjs`: openrouter's `defaultModel` becomes
   `openai/gpt-5-mini`.
2. `setup/src/choose.mjs`: a non-interactive pick prefers the default, then a
   model from the same family (`gpt-5-mini` → `openai/gpt-5-mini`,
   `gpt-5-mini:batch`), then the first listed — and says which it took.
3. `brain/secrets.mjs`: `DEFAULT_ENDPOINT_NAME` becomes `"Local"`, the same
   value setup writes, with a comment saying the two are pinned together.
4. Two guards:
   - `brain/test/catalog.test.mjs` asserts every setup default is an id in the
     catalog this build actually ships, and that both packages name a custom
     endpoint the same.
   - `setup/test/models.test.mjs` covers the three non-interactive picks.

## Not in this change

- Listing a provider's live models in the app's dropdown. The catalog is what
  the run resolves against; a live list would offer ids the build cannot name.
- Blocking an unknown model. It stays a startup warning, by design: a model
  released after this APK must still be usable.
- Renaming endpoints already saved in a config. The name is stored per device;
  only new provisioning changes.

## Calls I made

- One name, "Local", rather than "Custom": both packages mean the same thing by
  it, and the local llama.cpp case is the common one.
- A family match beats the provider's first entry, because provider order is not
  a recommendation.
