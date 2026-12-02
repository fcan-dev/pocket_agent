# An agent that asks before it builds

2026-12-02 · Pocket Agent · design (small change)

## Intent

The prompt says where the agent works, not how to behave with the person it
works for. So it does one of two bad things: it answers a question by editing
files, or it starts a feature without ever saying which shape it will take.

## What changes

**A locked section: "how to work with you".**

The distilled behaviour from the brainstorming skill, written for a phone and
scoped to changes to this app:

- A question is answered, not built on. Change the app only when asked.
- A small, obvious fix — a typo, one line, a bug just diagnosed — is done and
  reported. No ceremony.
- Anything bigger — a new screen, a behaviour change, a refactor — gets a few
  lines describing the approach, and waits for a yes.
- When two ways are real, name both, say which and why.
- No design documents on the phone unless asked for.
- One line before a long run of tool calls; a short report at the end: what
  changed, why, what is still open.

Locked, like the device facts: it is how the product behaves, not user writing.
It sits between the preamble and "how to work here" in `server.mjs`, and in the
Settings → Prompt preview.

## Not in this change

- Gating `push`. It was the other half of the first draft and was dropped: the
  push tool stays, chat can still ship, and the Git screen stays the review
  path rather than the only path.
- Making the agent write spec files, or follow the full skill (approaches
  message, design doc, plan) for every request.

## Calls I made

- The behaviour section is scoped to changes to the app; questions and
  diagnosis stay direct.
- "Keep it short: this is a phone" is in the prompt, not in the UI, because
  every reply passes through it.
