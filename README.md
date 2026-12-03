# Pocket Agent

A coding agent that lives on your Android phone, and whose project is **itself**.

Install the APK, talk to it, and it can edit its own source. When you like a
change, you commit and push it: GitHub Actions builds a new APK, and the app
installs it. Your phone ends up running code it wrote.

The agent is powered by [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable),
running on a Node runtime carried inside the APK.

```
      chat with the agent  ───▶  it edits its own source
              ▲                            │
              │                            ▼
      install the APK  ◀──  CI builds  ◀──  you review, commit, push
```

## Start

```bash
npx pocket-agent-setup
```

**Bring your own key.** There is no account, no subscription and no server of
ours: your key goes to your provider and the phone talks to it directly.

On the computer you need Node 20+, `git`, `openssl`, the
[GitHub CLI](https://cli.github.com) logged in (`gh auth login`), and a key for a
model provider — OpenAI, Anthropic, Google, OpenRouter, or any
OpenAI-compatible server on your network.

It clones the repo into `./pocket-agent`, forks it **privately** into your
account, creates the signing key, writes your model settings, builds the APK and
prints a QR code. Scan it on the phone, install, chat. Nothing is typed on the
phone.

That is the whole setup. `--check` says what it would do and writes nothing;
`--org <name>` puts the fork in an organisation; `--skip-model` leaves the model
for later; run it again to resume, and it fast-forwards the fork to this repo
before building.

## On the phone

There are three screens on the phone. **Chat** is the conversation, with the agent's tools and thinking
as cards under each reply. **Git** shows what changed, lets you read the diff,
commit and push. **Settings** holds the model, the prompt the agent works from,
the brain's status, and the next update.

Updates arrive by themselves: a push starts a build, and the app offers the
result under Settings → Brain — a progress bar while it downloads, and a tap to
install when it lands.

## Where the keys live

Your fork holds two secrets, and the build bakes both into the APK: a GitHub
token scoped to that one repo, and your model key. That is why the fork is
private — its APK is only downloadable from it. A key typed into Settings beats
the baked one, and stays on the phone.

A push that would publish either secret is refused by the app and by the agent's
push tool.

## Only for Android, arm64 devices

The APK carries its own Node runtime, so it is built for **arm64 Android 8+**.

## More

- [How it works](https://github.com/fcan-dev/pocket_agent/blob/main/docs/how-it-works.md) — the bundled Node, the pi pins, the layout
- [Setup by hand](https://github.com/fcan-dev/pocket_agent/blob/main/docs/by-hand.md) — if the command cannot run on your machine, or a fork needs repairing

MIT.
