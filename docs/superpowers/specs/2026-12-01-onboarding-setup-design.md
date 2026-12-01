# Setup from the PC: one command, then a QR code

2026-12-01 · Pocket Agent · design

## Intent

A new user's first hour decides whether this thing exists for them. Today the path from
"has access to the private repo" to "chatting with an agent on their phone" is six
README steps, four pasted secrets, a `keytool` incantation on a laptop, two pushes, and two
installs — and nothing on the phone tells them whether it worked.

The model we want: **the PC provisions, the phone builds.** The PC phase should be one
command that asks three questions and ends with something to scan. The phone phase should
need nothing typed into it at all.

## Goals

- From nothing installed on the PC to a working app on the phone, with **one**
  build and **one** install — no clone done by hand, no repo access needed to start the
  tool.
- The PC side is a single command, non-interactive except for three answers and one token.
- Nothing typed on the phone. Open the app and chat.
- A person can tell, at any point, which of the three things is missing: the token baked
  into the APK, the fork's variables, or the build itself.
- Re-runnable: a failed or half-finished setup resumes without starting over or
  overwriting a signing key that already exists.

## Non-goals

- A web setup page (approach C). Revisit only after this proves the flow.
- Hosting the installer behind `curl | bash` as well as npm. One entry point, tested.
- The app creating its own repository on first launch. Provisioning stays on the PC.
- Removing the laptop from the loop. A phone cannot compile an APK.
- Removing the upstream-access gate. A private fork requires access; that is the one
  human step no script can perform.
- Changing how the app updates itself, or how the brain reads its config at startup.

## Anti-goals

Failures that would make this a bad outcome even if it "works":

- A script that reports success and leaves a Chat screen that silently answers nothing.
- The model key appearing in a terminal, a log, `argv`, a shell history entry, or a file
  that gets committed.
- A signing key that ever leaves the machine except as an Actions secret — and never a
  throwaway debug-signed first APK, because uninstalling it deletes the brain's data.
- A setup that quietly re-signs a user's app with a different certificate on a re-run.
- Another credential class to manage. Two on the PC: the `gh` login, and one fine-grained
  PAT that gets baked into the APK.

## Constraints (not choices)

- **Android will not update an app signed by a different certificate.** The signing key has
  to exist before the first install, and every later build has to use the same one. This
  is why the keystore step exists at all.
- **No APK can be built on the phone.** GitHub Actions is the build machine, so the first
  APK comes from CI.
- **The repo is private**, so the phone's browser must be logged in to fetch the APK from
  the release page — the APK cannot carry a token it needs *before* it exists.
- **GitHub cannot mint PATs via API.** One browser trip to create the baked token is
  unavoidable.
- **Secrets are write-only through the API**, which is exactly why the baked credential is
  the GitHub token and the model credentials are repository *variables*.

## Approaches

**A — Keep all six steps, tell them well.** Numbered wizard, and reorder so the model
variables exist before the first build (which alone removes the second push and the second
install). Cost: an afternoon, no code. Leaves four pasted secrets, a hand-run `keytool`, and
silent misconfiguration.

**B — One command on the PC, a QR code to the phone. (chosen)** A published CLI that drives
everything through `gh`: clone, fork, enable Actions, generate the signing key, write the
signing secrets, the baked token and the model variables, dispatch the build, print the
fork's release URL. Remaining manual work: the upstream-access gate, and creating one
fine-grained PAT.

B has a delivery choice of its own, settled in conversation:

- **B1 — package on npm (chosen).** `npx pocket-agent-setup`, published from this repo's
  `setup/` directory by CI on a tag. Versioned, re-runnable as a version
  (`npx pocket-agent-setup@1.2.0`), testable in CI with a fake `gh` on `PATH`, and no
  `curl | bash` trust question. Costs Node on the PC, and the package is public: it reveals
  the upstream URL, which is a URL, not access — the repo stays private.
- **B2 — `curl … | sh`.** No runtime. Broken interactive prompts unless the script reopens
  `/dev/tty`, and a bash script is far harder to test. Dropped.

Both would have had to solve the same thing: the installer cannot live in the clone it
creates, so the clone becomes step 1 *inside* it.

**C — A web page that does B.** Sign in with GitHub, paste the key, QR at the end. No
terminal, no JDK. But it is a service to host, an OAuth app, and server-side sealed-box
secret upload. Deferred: it only pays off once B's steps are known to be right.

Dropped: the app creating its own repo (contradicts "private fork on the PC"), and sharing
one repo between users (breaks the update path and every trust boundary).

B wins because it removes the steps that cause silent failure — pasted secrets — without
adding anything to operate. Its own new risk is a program that lies about success, which the
design answers with verification after every step and a first-run check in the app.

## The design

### Entry point

On the PC, with nothing but a Node and a GitHub account that can read the private repo:

```
npx pocket-agent-setup
```

(or `npm i -g pocket-agent-setup` and then `pocket-agent-setup`). The CLI is published from
`setup/` in this repo by CI on a tag, so users never need the repo to start — which is the
whole point, since the repo is the thing setup produces.

It asks where to put the clone (default `./pocket-agent`), then does everything below.

Flags: `--help`, `--check` (verify and report only, change nothing), `--dir <path>`,
`--skip-model`, `--yes` (no prompts; values from env). Re-running is the default behaviour:
skip what is already in place.

### Preconditions, checked before anything changes

Node 20+, `git`, `openssl`, `gh` (offered `gh auth login` when missing), and — the one real
gate — read access to the private upstream. Each missing item prints the exact command or URL
to fix it and exits non-zero. `--check` stops after this section.

`openssl` rather than a JDK: a `.p12` keystore is one `openssl pkcs12 -export` away, and
Gradle signs from it as happily as from a `.jks` (store type is inferred from the file
name). That removes the only other runtime the flow required. Verify the inference once on
a real build rather than trusting it.

### Steps, each one verified

0. **Access, then clone.** `git ls-remote <upstream>` with the `gh` credential; on failure,
   stop and say access is the missing thing. Then clone into `--dir` (skip if a clone with
   the right `origin` is already there).

1. **Fork.** `gh repo fork <upstream>` (no clone) → fork must be private. Repoint `origin`
   at the fork and add `upstream`. Verify: the fork exists and is private.
2. **Actions.** `PUT /repos/{owner}/{repo}/actions/permissions` with `enabled: true`, and
   `gh workflow enable android.yml`. Verify: the workflow is listed and enabled.
3. **Signing key.** `openssl` makes a PKCS12 keystore with random 32-byte store and key
   passwords, generated once and never shown; alias `pocket`; 10 000 days. Base64 it, write
   the four `SIGNING_*` secrets, then delete the file and the plaintext, and the passwords
   from any variable that could survive the process.
   Verify: all four secrets report present. If any `SIGNING_*` secret already exists, stop
   and ask — re-signing an installed app is destructive, and only the user can decide.
4. **The baked token.** Print the fine-grained PAT URL with the settings prefilled
   (`metadata: read`, `contents: read/write`, `variables: read`, 90-day expiry, scoped to
   the fork), read it with no echo, and verify it by using *it* — not `gh`'s token — to read
   the fork's variables endpoint and the fork itself. The prefilled-URL parameter names are
   GitHub's, not ours: confirm them against the docs, and fall back to plain instructions if
   a parameter is rejected. Write it as `POCKET_BOOTSTRAP_TOKEN`. Delete it from the
   environment and from shell history-adjacent state.
5. **Model credentials.** Ask provider (default `openrouter`), model, and key (no echo).
   Write `POCKET_MODEL_KEY`, `POCKET_PROVIDER`, `POCKET_MODEL` (and `POCKET_BASE_URL` when
   a custom endpoint was named) as variables. `--skip-model` leaves them out for someone who
   has no key yet; the phone then says so instead of failing quietly. Verify by listing them
   back — values of variables are readable, which is what makes this check possible and why
   the key is not a secret.
6. **Build.** `gh workflow run android.yml`, poll the run until it finishes (about 12
   minutes with caches warm). On failure, print the failing step and its log tail.
7. **Handoff.** Print a QR for `https://github.com/<owner>/<repo>/releases/latest` — the
   phone's logged-in browser downloads the APK. Fall back to `qrencode` if present,
   `python3 -c 'import qrcode'` if present, else the URL in large type. Always print the URL
   as text.

### Re-runs

Every step is "already in place? verify and skip". The one destructive case — an existing
signing key — is an explicit question, never a default. Re-running after a failed build
only dispatches a build.

### What the phone says

A first-run state on the Chat screen, from facts the brain already reports (`/health`,
`/config`, plus the updater's published-version poll):

| State | What the user sees |
|---|---|
| No baked token | "This APK was built without a setup token. Run `npx pocket-agent-setup` on your computer, then install the new APK." |
| Baked token, no variables readable | "The fork has no model settings. Add them in Settings, or run `npx pocket-agent-setup` again." |
| Provisioned, no key for the provider | Names the provider and points at Settings → Endpoint |
| Provisioned and answering | Nothing — straight to Chat, as now |

Each state names the one missing thing and where it comes from. This is what makes the
setup's failure honest: a half-configured fork cannot look like a working app.

### Tests

- CLI tests in `setup/test/` with `node:test`: a fake `gh` (a script on `PATH` that records
  argv and replies from fixtures) plus a temp directory. Assert the call sequence, that a
  missing permission stops before any write, that an existing signing key is a question and
  not a default, and that no secret value appears on stdout or in a spawned `argv`.
- `--check` against those fixtures: reports, writes nothing — the cheapest guard against
  the class of bug this whole design exists to prevent.
- A build test that a `.p12` keystore is accepted by the `signingConfigs` path — run once
  locally, recorded in the test README, since producing an APK in CI for it is slow.
- Kotlin unit test for the first-run state model: each row of the table above, from the
  same JSON shapes `/health` and `/config` actually return.
- The end-to-end path is verified **on a real fork, once, by hand** — it touches secrets, a
  live Actions run and 12 minutes of wall clock. A CI job that forks a throwaway repo is a
  follow-up, not part of this.
- Publishing: a CI job on tag runs the tests, then `npm publish` from `setup/` with a
  token. No publish from a laptop.

### Playback loop, unchanged

A pushed commit still triggers a build that the app offers as an update. Setup dispatches the
same workflow with the same signing key, so the first installed APK already updates itself.

## What is left to the builder

- Exact prompt wording, and whether answers can come from a `.env`-style file for repeat
  installs (values still never echoed).
- The package name and whether `pocket-agent-setup` is free on npm; the bin name, and
  whether it is scoped (`@fcan/…`) to avoid a squat.
- QR rendering: the fallback chain above, or a tiny vendored encoder.
- Polling cadence and whether the CLI follows the run's log live or at the end.
- Where the first-run state lives in the app: a banner above Chat, or a first-run screen
  before it. Not a design change; a taste call.
- Whether the clone is left where the user asked, or `--dir` also takes a `~/.pocket-agent`
  default on the second run.

## Calls I made (check these)

- Fork created server-side by `gh`, `origin` repointed — rather than pushing a copy and
  losing the upstream relationship.
- The installer is a published npm package rather than a script in the clone, because a
  script in the clone cannot be run before the clone. It is written in Node, so its
  failure paths are testable with the same fake-`gh` trick the brain tests already use.
- `openssl` instead of a JDK and `keytool`: one fewer runtime, same keystore, one
  store-type inference to verify.
- Signing passwords generated, never shown: nobody needs to know them, and a typed password
  is one that ends up in a shell history.
- The baked token is validated by using it, not by `gh`'s token; a PAT missing `variables:
  read` is the most likely silent failure in the whole flow.
- Re-running is the default rather than a flag.
- The in-app first-run check is in scope for this piece of work: without it, B's failure
  mode is invisible, and invisible failure is what the six-step version already does.
