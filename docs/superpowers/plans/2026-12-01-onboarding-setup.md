# Setup CLI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npx pocket-agent-setup` turns a fresh PC into a private fork that builds a provisioned APK, ending in a QR code the phone scans.

**Architecture:** A dependency-free Node 20 CLI in `setup/`, published to npm from this repo on a `setup-v*` tag. It shells out to `gh` for every GitHub call and to `openssl` for the signing key, verifies each step before moving on, and is safe to re-run. The app gains a first-run state so a half-configured fork cannot look like a working one.

**Tech Stack:** Node 20 (`node:test`, `node:util` parseArgs, `node:crypto`), `gh` CLI, `openssl`, GitHub REST API; Kotlin/Compose for the in-app state.

**Spec:** `docs/superpowers/specs/2026-12-01-onboarding-setup-design.md`

## Global Constraints

- Node `>=20` in `engines`; **no runtime dependencies** beyond Node builtins — every external action is a `gh`, `git` or `openssl` invocation.
- Upstream repo `earendil-works/pocket_agent`, branch `main`, workflow file `android.yml`, release tag `latest`.
- Secret names, exactly: `SIGNING_KEYSTORE_BASE64`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`, `POCKET_BOOTSTRAP_TOKEN`.
- Variable names, exactly: `POCKET_MODEL_KEY`, `POCKET_PROVIDER`, `POCKET_MODEL`, and optional `POCKET_BASE_URL`.
- Keystore: PKCS12 at `pocket.p12`, alias `pocket`, `-days 10000`, `CN=Pocket Agent`.
- Package: `pocket-agent-setup` v`0.1.0`, bin `pocket-agent-setup` → `src/cli.mjs`, `files: ["src"]`, published from `setup/` only on tag `setup-v*`.
- Tabs for indentation, as everywhere else in this repo.
- A secret never appears on stdout, in a child's `argv`, in `.git/config`, or in a committed file. Child processes that need a secret get it through `env`.

## Review Focus

- **Re-running with a signing key already set.** Rotating it silently means the next install cannot be applied over the old app, and uninstalling wipes the brain's data. Expected: a question, and no non-interactive rotation ever.
- **`--check` writing anything.** It is the "look before you touch" path; any PUT, `gh auth setup-git`, or `git remote` write on it is a bug.
- **A secret reaching `ps`, stdout, or `.git/config`.** Expected: secrets go in through stdin or `env`, and the CLI prints names, never values.
- **A PAT without `variables: read`.** Expected: stop before writing anything and name the missing permission — not a fork that builds an APK which silently has no model.
- **Fork already exists, or the user lacks write to upstream.** Expected: idempotent success with the fork as `origin`, never a half-moved remote that reports success.

---

### Task 1: Package skeleton, `--help`, `--check` plumbing

**Files:**
- Create: `setup/package.json`, `setup/src/cli.mjs`, `setup/src/errors.mjs`, `setup/src/log.mjs`
- Test: `setup/test/cli.test.mjs`

**Interfaces:**
- Produces: `parseCliArgs(argv: string[]) -> {help, check, dir, skipModel, yes, repo}` with defaults `{help:false, check:false, dir:"./pocket-agent", skipModel:false, yes:false, repo:"earendil-works/pocket_agent"}`; `run(opts, env = process.env) -> Promise<number>` (process exit code); `class SetupError extends Error` with `.hint: string`; `createLog(out = process.stdout) -> {step, ok, warn, fail}` where each takes one string and `fail` writes to stderr.

- [ ] **Step 1: Write the failing test**

```js
// setup/test/cli.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../src/cli.mjs";

test("defaults", () => {
	const o = parseCliArgs([]);
	assert.equal(o.dir, "./pocket-agent");
	assert.equal(o.repo, "earendil-works/pocket_agent");
	assert.equal(o.check, false);
});

test("flags", () => {
	const o = parseCliArgs(["--check", "--dir", "/tmp/x", "--skip-model", "--yes", "--repo", "me/fork"]);
	assert.deepEqual(
		{ check: o.check, dir: o.dir, skipModel: o.skipModel, yes: o.yes, repo: o.repo },
		{ check: true, dir: "/tmp/x", skipModel: true, yes: true, repo: "me/fork" },
	);
});

test("unknown flag is a SetupError", () => {
	assert.throws(() => parseCliArgs(["--nope"]), /unknown option/);
});
```

- [ ] **Step 2: Run it, expect failure**

Run: `cd setup && node --test test/cli.test.mjs`
Expected: FAIL — `Cannot find module '../src/cli.mjs'`.

- [ ] **Step 3: Implement**

`setup/package.json`: `"name": "pocket-agent-setup"`, `"version": "0.1.0"`, `"type": "module"`, `"bin": {"pocket-agent-setup": "src/cli.mjs"}`, `"engines": {"node": ">=20"}`, `"files": ["src"]`, `"scripts": {"test": "node --test --test-concurrency=1"}`.

`errors.mjs`: `export class SetupError extends Error { constructor(message, hint = "") { super(message); this.name = "SetupError"; this.hint = hint; } }`.

`log.mjs`: `step`/`ok`/`warn` prefix with `==`, `✔`, `!`; `fail` prefixes `✘` and writes to stderr.

`cli.mjs`: shebang `#!/usr/bin/env node`, `parseArgs` from `node:util` with `strict: true`, `allowPositionals: false`, mapped to the shape above; `run()` prints `--help` text when `help`, otherwise returns `0` for now (Task 9 fills it in). Ends with `process.exitCode = await run(parseCliArgs(process.argv.slice(2)))` guarded by `import.meta.main`-style check (`process.argv[1] === fileURLToPath(import.meta.url)`).

- [ ] **Step 4: Run it, expect pass**

Run: `cd setup && node --test test/cli.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Prove the bin works**

Run: `cd setup && chmod +x src/cli.mjs && node src/cli.mjs --help`
Expected: usage text ending with the `--skip-model` line; exit 0. Then `git add setup && git update-index --chmod=+x setup/src/cli.mjs`.

- [ ] **Step 6: Commit**

```bash
git add setup && git commit -m "setup: a CLI skeleton with --help and the flags it will need"
```

---

### Task 2: Preflight — the four runtimes, auth, and the access gate

**Files:**
- Create: `setup/src/preflight.mjs`
- Modify: `setup/src/cli.mjs` (call it first)
- Test: `setup/test/preflight.test.mjs`, `setup/test/helpers/fake-gh.mjs`

**Interfaces:**
- Consumes: `SetupError`, `gh` (Task 1's CLI shell).
- Produces: `preflight(ctx) -> Promise<void>`, throwing `SetupError` with the exact hint text below, where `ctx = {repo, log, env, which = (bin) => string|null}`; `setup/test/helpers/fake-gh.mjs` exporting `installFakeGh(t, {responses}) -> {dir, calls()}` which writes an executable `gh` into a temp dir, prepends it to `PATH` for the test (restored via `t.after`), appends every invocation's `{argv, stdin}` to `calls.jsonl`, and answers from `responses` keyed by `args.join(" ")` prefix.

- [ ] **Step 1: Write the failing tests**

```js
test("missing gh names the install", async () => {
	await assert.rejects(
		preflight({ repo: "o/r", log: quiet, which: (b) => (b === "gh" ? null : `/usr/bin/${b}`) }),
		(e) => e instanceof SetupError && /gh/.test(e.message) && /cli\.github\.com/.test(e.hint),
	);
});

test("not logged in points at gh auth login", async () => {
	const { dir } = installFakeGh(t, { "auth status": { code: 1, stderr: "You are not logged into any GitHub hosts." } });
	await assert.rejects(preflight({ repo: "o/r", log: quiet, which: () => dir, env: { PATH: dir } }), /gh auth login/);
});

test("no access to the repo is the access gate, not a raw 404", async () => {
	const { dir } = installFakeGh(t, { "api repos/o/r": { code: 404 } });
	await assert.rejects(
		preflight({ repo: "o/r", log: quiet, which: () => dir, env: { PATH: dir } }),
		(e) => /collaborator/.test(e.hint),
	);
});

test("happy path makes no write calls", async () => {
	const { dir, calls } = installFakeGh(t, {
		"auth status": { code: 0 },
		"api repos/o/r": { body: { private: true, permissions: { push: true } } },
	});
	await preflight({ repo: "o/r", log: quiet, which: () => dir, env: { PATH: dir } });
	assert.ok(calls().every((c) => c.argv[0] === "auth" || c.argv[0] === "api" || c.argv[0] === "--version"));
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/preflight.test.mjs`
Expected: FAIL — `preflight` is not exported.

- [ ] **Step 3: Implement**

Order: node version (`process.version` `>=20`, message `Needs Node 20 or newer (this is ${process.version})`, hint `https://nodejs.org`), `git --version`, `openssl version`, `gh --version` (hint `https://cli.github.com`), `gh auth status` (hint `gh auth login`), `gh api repos/${repo}` (hint `No access to ${repo}. Ask its owner to add you as a collaborator, then run this again.`). Each failure throws `SetupError(`${bin} is not installed`, hint)`.

`which`/`spawn` are injectable so tests never touch the real `gh`. `--check` prints one line per check, then one line per later step (`would fork me/r`, `would write 4 secrets`, …) and stops — the guarantee it exists for is that nothing after preflight is called.

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/preflight.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: preflight names the missing runtime, the missing login, and the missing access"
```

---

### Task 3: Clone — into `--dir`, reusing what is there

**Files:**
- Create: `setup/src/steps.mjs` (starts here; later tasks append)
- Test: `setup/test/clone.test.mjs`

**Interfaces:**
- Produces: `ensureClone(ctx) -> Promise<string>` returning the absolute clone path, where `ctx = {repo, dir, log, env, isTTY, yes}`. Uses `gh repo clone <repo> <dir>` (gh injects its credential per invocation; nothing is written to global git config).
- Rules: a `--dir` that already holds a clone whose `origin` or `upstream` URL is this repo → reuse, log `reusing the clone at <dir>`; an existing non-empty directory with no `.git` → `SetupError("${dir} exists and is not a clone", "Pass --dir <path>, or remove it.")`.

- [ ] **Step 1: Write the failing tests**

```js
test("clones into the requested dir", async () => {
	const dir = join(tmpdir(), `clone-${randomUUID()}`);
	const { calls } = installFakeGh(t, { "repo clone": { code: 0 } });
	const got = await ensureClone({ repo: "o/r", dir, log: quiet, env: { PATH: fakeDir } });
	assert.equal(got, resolve(dir));
	assert.match(calls()[0].argv.join(" "), /^repo clone o\/r /);
});

test("reuses an existing clone", async () => {
	// mkdir dir/.git, then: git -C dir init; git -C dir remote add origin https://github.com/o/r
	const { calls } = installFakeGh(t, {});
	await ensureClone({ repo: "o/r", dir, log: quiet, env: { PATH: fakeDir } });
	assert.equal(calls().filter((c) => c.argv[0] === "repo").length, 0);
});

test("refuses a directory that is not a clone", async () => {
	// write dir/notes.txt
	await assert.rejects(ensureClone({ ...ctx, dir }), /is not a clone/);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/clone.test.mjs`
Expected: FAIL — `ensureClone` is not exported.

- [ ] **Step 3: Implement**

`ensureClone` reads the existing remote with `git -C <dir> remote get-url origin` (no failure is fatal); on reuse it returns early. When neither `--dir` nor `--yes` was given, it asks `Where should the clone live? (./pocket-agent)` and takes the trimmed answer. On clone it runs `gh repo clone <repo> <dir> -- --quiet`, then `git -C <dir> remote rename origin upstream` so that Task 4 can install the fork as `origin`.

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/clone.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: clone into --dir, and reuse a clone that is already the right one"
```

---

### Task 4: Private fork, remotes, and Actions

**Files:**
- Modify: `setup/src/steps.mjs`
- Test: `setup/test/fork.test.mjs`

**Interfaces:**
- Produces: `ensureFork(ctx) -> Promise<{owner, name, url}>`; `ensureActions(ctx, fork) -> Promise<void>`.

- [ ] **Step 1: Write the failing tests**

```js
test("forks privately, then points origin at the fork", async () => {
	const { calls } = installFakeGh(t, {
		"api repos/o/r": { body: { private: true } },
		"repo fork": { code: 0, stderr: "✓ Created fork me/r" },
		"api repos/me/r": { body: { private: true, permissions: { push: true, admin: true } } },
	});
	const fork = await ensureFork(ctx);
	assert.deepEqual(fork, { owner: "me", name: "r", url: "https://github.com/me/r" });
	assert.match(calls().map((c) => c.argv.join(" ")).join("\n"), /repo fork o\/r --remote=false/);
	// git -C <dir> remote get-url origin  => https://github.com/me/r
});

test("an existing fork is not forked again", async () => {
	// gh api repos/me/r answers 200 from the first call
});

test("a fork that is not private is an error", async () => {
	await assert.rejects(ensureFork(ctxWithPublicFork), /private/);
});

test("enables Actions and the workflow", async () => {
	const { calls } = installFakeGh(t, {
		"api -X PUT repos/me/r/actions/permissions": { code: 204 },
		"workflow enable android.yml": { code: 0 },
	});
	await ensureActions(ctx, fork);
	assert.equal(calls().length, 2);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/fork.test.mjs`
Expected: FAIL — `ensureFork` is not exported.

- [ ] **Step 3: Implement**

`ensureFork`: `gh api repos/<current-user>/<name>` first (`gh api user --jq .login`); if that exists, verify `.private === true` and skip the fork call; else `gh repo fork <repo> --remote=false` and verify with the same call. Then `git -C <dir> remote remove origin` (ignore failure), `git -C <dir> remote add origin https://github.com/<owner>/<name>`, `git -C <dir> fetch --quiet origin main` so the local branch tracks the fork.

`ensureActions`: `gh api -X PUT repos/<o>/<r>/actions/permissions -F enabled=true`, then `gh workflow enable android.yml --repo <o>/<r>`, then verify with `gh api repos/<o>/<r>/actions/workflows --jq '.workflows[] | select(.path==".github/workflows/android.yml") | .state'` equals `active`.

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/fork.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: fork privately, move origin to the fork, switch its Actions on"
```

---

### Task 5: The signing key, and the one destructive question

**Files:**
- Create: `setup/src/keystore.mjs`
- Modify: `setup/src/steps.mjs`
- Test: `setup/test/keystore.test.mjs`

**Interfaces:**
- Produces: `randomPassword() -> string` (24 random bytes, base64url); `createKeystore(dir, password) -> Promise<string>` (path to `pocket.p12`); `keystoreBase64(path) -> Promise<string>`; `ensureKeystore(ctx, fork) -> Promise<void>`.

- [ ] **Step 1: Write the failing tests**

```js
test("creates a p12 openssl can read back", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ks-"));
	const pw = randomPassword();
	const p12 = await createKeystore(dir, pw);
	// openssl pkcs12 -in <p12> -passin env:PW -nokeys -clcerts  => starts with "Bag Attributes" or "-----BEGIN CERTIFICATE-----"
});

test("existing secrets stop and ask; --yes alone does not answer", async () => {
	const { calls } = installFakeGh(t, {
		"secret list --repo me/r": { body: [{ name: "SIGNING_KEYSTORE_BASE64" }] },
	});
	await assert.rejects(ensureKeystore(ctx({ yes: true, isTTY: false }), fork), /signing key/);
	assert.equal(calls().filter((c) => c.argv[0] === "secret" && c.argv[1] === "set").length, 0);
});

test("the password is never on a child's argv or on stdout", async () => {
	// run ensureKeystore with a log capturing everything; assert no line matches /[A-Za-z0-9_-]{32}/
	// and that every gh call's argv has no base64 blob
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/keystore.test.mjs`
Expected: FAIL — `createKeystore` is not exported.

- [ ] **Step 3: Implement**

```js
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 10000 -subj "/CN=Pocket Agent"
openssl pkcs12 -export -inkey key.pem -in cert.pem -name pocket -out pocket.p12 -passout env:POCKET_KS_PASS
```

Password travels in `env` only. `ensureKeystore`: list `gh secret list --repo <o>/<r> --json name --jq '.[].name'`; if any `SIGNING_*` is present, prompt `A signing key is already set. Replace it? (y/N)` — answer must be `y` from a TTY; `ctx.yes` or a non-TTY answer is a `SetupError("refusing to replace the signing key non-interactively", "Install with the existing key, or rotate it by hand.")`. Otherwise generate, set the four secrets with `gh secret set <NAME> --repo <o>/<r>` reading stdin, delete `key.pem`, `cert.pem`, `pocket.p12`, then verify all four are in `secret list`.

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/keystore.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: generate the signing key with openssl, and never rotate one without being asked"
```

---

### Task 6: The baked token — URL, no-echo read, verify as itself

**Files:**
- Create: `setup/src/pat.mjs`
- Modify: `setup/src/steps.mjs`
- Test: `setup/test/pat.test.mjs`

**Interfaces:**
- Produces: `patUrl(owner, repo) -> string`; `readSecret(prompt, {isTTY, stdin, tty}) -> Promise<string>`; `verifyPat(token, fork) -> Promise<void>` making two calls with `Authorization: Bearer <token>`; `ensureBootstrapToken(ctx, fork) -> Promise<void>`.

- [ ] **Step 1: Write the failing tests**

```js
test("the URL asks for exactly the three permissions the phone needs", () => {
	const u = new URL(patUrl("me", "r"));
	assert.equal(u.searchParams.get("target_name"), "me");
	assert.equal(u.searchParams.get("contents"), "write");
	assert.equal(u.searchParams.get("variables"), "read");
	assert.equal(u.searchParams.get("expires_in"), "90");
});

test("a token without variables:read stops before anything is written", async () => {
	// fake gh: `api repos/me/r/actions/variables` -> 403 with "Resource not accessible"
	await assert.rejects(ensureBootstrapToken(ctx({ token: "github_pat_x" }), fork), /Variables: read/);
	assert.equal(calls().filter((c) => c.argv[1] === "set").length, 0);
});

test("verification uses the token, not gh's own credential", async () => {
	// assert the Authorization header seen by the fake HTTP server equals "Bearer github_pat_x"
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/pat.test.mjs`
Expected: FAIL — `patUrl` is not exported.

- [ ] **Step 3: Implement**

`patUrl` → `https://github.com/settings/personal-access-tokens/new?name=pocket-agent-${repo}&description=Pocket+Agent+setup&target_name=${owner}&expires_in=90&contents=write&variables=read&metadata=read`.

`readSecret`: when `!isTTY`, throw `SetupError("no terminal to read the token", "Pass it as POCKET_GITHUB_PAT=… or run this in a terminal.")`. In a TTY, read one line with echo off (`readline` with `_writeToOutput` overridden), trim, and reject an empty answer.

`verifyPat`: `GET https://api.github.com/repos/<o>/<r>` must have `permissions.push === true` else `SetupError("the token cannot push", "Give Contents: Read and write.")`; `GET /repos/<o>/<r>/actions/variables` must be 200 else `SetupError("the token cannot read repository variables", "Give the token Variables: Read.")` — this second one is the whole reason the check exists.

`ensureBootstrapToken`: token from `POCKET_GITHUB_PAT` or `readSecret`; verify; `gh secret set POCKET_BOOTSTRAP_TOKEN`; overwrite the local variable before returning.

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/pat.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: read the baked token without echo and prove it can read variables"
```

---

### Task 7: Model credentials as variables

**Files:**
- Modify: `setup/src/steps.mjs`
- Test: `setup/test/variables.test.mjs`

**Interfaces:**
- Produces: `ensureVariables(ctx, fork) -> Promise<string[]>` — the names written.

- [ ] **Step 1: Write the failing tests**

```js
test("writes provider, model and key, and reads the names back", async () => {
	const names = await ensureVariables(ctx({ answers: { provider: "openrouter", model: "openrouter/openai/gpt-5-mini", key: "sk-or-1" } }), fork);
	assert.deepEqual(names.sort(), ["POCKET_MODEL", "POCKET_MODEL_KEY", "POCKET_PROVIDER"]);
	// 3 POSTs to /actions/variables with a JSON body carrying name/value
});

test("values travel on stdin, never in argv", async () => {
	const { calls } = installFakeGh(t, {...});
	await ensureVariables(...);
	assert.ok(calls().every((c) => !c.argv.join(" ").includes("sk-or-1")));
});

test("--skip-model writes nothing and says what will be missing", async () => {
	assert.deepEqual(await ensureVariables(ctx({ skipModel: true }), fork), []);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/variables.test.mjs`
Expected: FAIL — `ensureVariables` is not exported.

- [ ] **Step 3: Implement**

Questions: `provider` (default `openrouter`), `model` (default `openrouter/openai/gpt-5-mini` when the provider is the default), `key` (no echo, or `POCKET_MODEL_KEY` from env). A `POCKET_BASE_URL` answer adds a fourth. Each write is `gh api -X POST repos/<o>/<r>/actions/variables --input -` with `JSON.stringify({name, value})` on stdin — `-f value=…` would put it in `argv`. Then `GET .../actions/variables` and assert every name written is present; print names only.

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/variables.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: write the model settings as variables, on stdin"
```

---

### Task 8: Build, wait, handoff

**Files:**
- Create: `setup/src/handoff.mjs`
- Modify: `setup/src/steps.mjs`
- Test: `setup/test/build.test.mjs`

**Interfaces:**
- Produces: `startBuild(ctx, fork) -> Promise<number>`; `waitForBuild(ctx, fork, runId) -> Promise<void>`; `releaseUrl(owner, name) -> string`; `renderHandoff(url, deps) -> Promise<string>` with `deps = {which, run, isTTY}`.

- [ ] **Step 1: Write the failing tests**

```js
test("dispatches then finds the run it just started", async () => {
	const id = await startBuild(ctx, fork);
	assert.equal(id, 4242);
});

test("a failed run names the failing step", async () => {
	// fake gh: `run watch 4242 --exit-status` -> code 1; `run view 4242 --json jobs` -> failed job "Build debug APK"
	await assert.rejects(waitForBuild(ctx, fork, 4242), /Build debug APK/);
});

test("handoff always prints the URL", async () => {
	const out = await renderHandoff("https://github.com/me/r/releases/latest", { which: () => null, isTTY: false });
	assert.match(out, /^https:\/\/github\.com\/me\/r\/releases\/latest$/m);
});

test("handoff prefers a QR when qrencode is installed", async () => {
	const out = await renderHandoff(url, { which: (b) => (b === "qrencode" ? "/usr/bin/qrencode" : null), run: () => "QRBLOCK\n", isTTY: false });
	assert.match(out, /QRBLOCK/);
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/build.test.mjs`
Expected: FAIL — `startBuild` is not exported.

- [ ] **Step 3: Implement**

`startBuild`: `gh workflow run android.yml --repo <o>/<r> --ref main`, then poll `gh run list --repo <o>/<r> --workflow android.yml --limit 1 --json databaseId --jq '.[0].databaseId'` until it changes or 60 s pass (`SetupError("the build did not start", "Open the Actions tab and run the workflow by hand.")`).

`waitForBuild`: `gh run watch <id> --repo <o>/<r> --exit-status`; on a non-zero exit, `gh run view <id> --json jobs --jq '.jobs[] | select(.conclusion=="failure") | .name'` and throw `SetupError(\`build ${id} failed in: ${names}\`, \`https://github.com/<o>/<r>/actions/runs/<id>\`)`.

`renderHandoff`: `releaseUrl` is `https://github.com/${owner}/${name}/releases/latest`; try `qrencode -t ANSIUTF8 <url>`, then `python3 -c "import qrcode,sys; qrcode.QRCode().print_ascii()"`-style, else the URL alone in a box; always append `Install, open, chat. Nothing to type.`

- [ ] **Step 4: Run, expect pass**

Run: `cd setup && node --test test/build.test.mjs`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: dispatch the build, wait for it, hand off a QR"
```

---

### Task 9: Wire the run end to end

**Files:**
- Modify: `setup/src/cli.mjs:run`
- Test: `setup/test/run.test.mjs`

**Interfaces:**
- Consumes: every step above; `ctx = {repo, dir, log, env, answers, yes, skipModel, isTTY}`.
- Produces: a fixed order — preflight → clone → fork → actions → keystore → bootstrap token → variables → build → handoff — and `run(opts, env)` returning `0` on success, `1` on a `SetupError` (message + hint printed), `2` on usage errors.

- [ ] **Step 1: Write the failing test**

```js
test("the whole run calls gh in the order the design fixes", async () => {
	const { dir, calls } = installFakeGh(t, allHappyResponses);
	const code = await run({ ...defaults, dir, yes: true }, { PATH: dir, POCKET_GITHUB_PAT: "github_pat_x", POCKET_MODEL_KEY: "sk-or-1" });
	assert.equal(code, 0);
	assert.deepEqual(calls().map(kind), [
		"auth status", "api repo", "repo clone", "api fork-exists", "repo fork", "api actions put",
		"workflow enable", "secret list", "secret set x4", "api variables", "api variables post x3",
		"workflow run", "run list", "run watch",
	]);
});

test("a failure stops at that step and prints its hint", async () => {
	// keystore step answers 403; assert exit 1, hint printed, and no build dispatched
});

test("no secret reaches stdout", async () => {
	// capture log output across the whole run; assert it contains no "sk-or-1" and no "github_pat_x"
});
```

- [ ] **Step 2: Run, expect failure**

Run: `cd setup && node --test test/run.test.mjs`
Expected: FAIL — the order is not what the test asserts.

- [ ] **Step 3: Implement**

`run` builds one `ctx`, calls the steps in that order, wraps them in a single `try`: `SetupError` → `log.fail(message)`, `hint` on the next line, return 1. Prints a final summary table of what was done (fork URL, secrets set by name, variables set by name, run URL, handoff).

- [ ] **Step 4: Run, expect pass, and the whole suite**

Run: `cd setup && npm test`
Expected: PASS — every test file, including the earlier ones.

- [ ] **Step 5: Commit**

```bash
git add setup && git commit -m "setup: one command, one order, and a hint whenever a step fails"
```

---

### Task 10: The app's first-run state

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/FirstRun.kt`
- Test: `app/src/test/java/dev/fcan/pocketagent/FirstRunTest.kt`

**Interfaces:**
- Consumes: `Health` (`keySet`, `bootstrap`), `Provisioning` (`variables`, `warnings`).
- Produces: `enum class FirstRunState { None, NoToken, NoModelSettings, NoKey }`; `fun firstRunState(health: Health?, provisioning: Provisioning): FirstRunState`; `fun firstRunMessage(state: FirstRunState): String`.

- [ ] **Step 1: Write the failing test**

```kotlin
class FirstRunTest {
	@Test fun noBrainYet() = assertEquals(FirstRunState.None, firstRunState(null, Provisioning()))
	@Test fun builtWithoutTheToken() =
		assertEquals(FirstRunState.NoToken, firstRunState(health(bootstrap = false), Provisioning(variables = listOf("POCKET_MODEL_KEY"))))
	@Test fun forkHadNoModelSettings() =
		assertEquals(FirstRunState.NoModelSettings, firstRunState(health(bootstrap = true), Provisioning()))
	@Test fun provisionedButNoKey() =
		assertEquals(FirstRunState.NoKey, firstRunState(health(bootstrap = true, keySet = false), Provisioning(variables = listOf("POCKET_MODEL_KEY"))))
	@Test fun working() =
		assertEquals(FirstRunState.None, firstRunState(health(bootstrap = true, keySet = true), Provisioning(variables = listOf("POCKET_MODEL_KEY"))))
	@Test fun messageNamesTheCommand() =
		assertTrue(firstRunMessage(FirstRunState.NoToken).contains("npx pocket-agent-setup"))
}
```

- [ ] **Step 2: Run, expect failure**

Run: `./gradlew testDebugUnitTest --tests 'dev.fcan.pocketagent.FirstRunTest'`
Expected: FAIL — unresolved reference `firstRunState`.

- [ ] **Step 3: Implement**

Precedence: `health == null` → `None` (the brain isn't up; Settings owns that); `!health.bootstrap` → `NoToken`; `provisioning.variables.isEmpty()` → `NoModelSettings`; `!health.keySet` → `NoKey`; else `None`. Messages, verbatim:

- `NoToken`: `"This APK was built without a setup token. Run npx pocket-agent-setup on your computer, then install the new APK."`
- `NoModelSettings`: `"The fork has no model settings. Add them in Settings, or run npx pocket-agent-setup again."` — and when `provisioning.warnings` is non-empty, `"Could not read the fork's settings. Tap Sync in Settings, or run npx pocket-agent-setup again."`
- `NoKey`: `"No model key is set for this provider. Add one in Settings → Endpoint."`

- [ ] **Step 4: Run, expect pass**

Run: `./gradlew testDebugUnitTest --tests 'dev.fcan.pocketagent.FirstRunTest'`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/FirstRun.kt app/src/test/java/dev/fcan/pocketagent/FirstRunTest.kt
git commit -m "app: say which of the three setup facts is missing"
```

---

### Task 11: Show it above Chat

**Files:**
- Create: `app/src/main/java/dev/fcan/pocketagent/ui/FirstRunBanner.kt`
- Modify: `app/src/main/java/dev/fcan/pocketagent/ui/ChatScreen.kt` (add two parameters at the end of the list, before `modifier`), `app/src/main/java/dev/fcan/pocketagent/MainActivity.kt:458`
- Test: none new — Task 10's test covers the state; this task is wiring, verified by building.

**Interfaces:**
- Consumes: `firstRunState`, `firstRunMessage`, `FirstRunState`.
- Produces: `@Composable fun FirstRunBanner(state: FirstRunState, onOpenSettings: () -> Unit, modifier: Modifier = Modifier)`; `ChatScreen(..., firstRun: FirstRunState = FirstRunState.None, onOpenSettings: () -> Unit = {}, modifier: Modifier = Modifier)`.

- [ ] **Step 1: Implement the banner**

`FirstRunBanner` draws nothing for `FirstRunState.None`. Otherwise a row with the message in `MaterialTheme.colorScheme.onSurfaceVariant`, an accent border, and a text button `Settings` calling `onOpenSettings`.

- [ ] **Step 2: Wire it**

`ChatScreen` renders `FirstRunBanner(firstRun, onOpenSettings)` as the first child of its main `Column`. `MainActivity` passes `firstRun = firstRunState(health, parseProvisioning(configJson ?: ""))` and `onOpenSettings = { screen = Screen.Settings }`.

- [ ] **Step 3: Build and run the suite**

Run: `./gradlew testDebugUnitTest assembleDebug`
Expected: PASS, all unit tests, and `app/build/outputs/apk/debug/app-debug.apk` exists.

- [ ] **Step 4: Commit**

```bash
git add app/src/main/java/dev/fcan/pocketagent/ui/FirstRunBanner.kt app/src/main/java/dev/fcan/pocketagent/ui/ChatScreen.kt app/src/main/java/dev/fcan/pocketagent/MainActivity.kt
git commit -m "app: a quiet banner over Chat when setup is incomplete"
```

---

### Task 12: Publish on tag, and the README that describes it

**Files:**
- Create: `.github/workflows/setup.yml`
- Modify: `README.md` (replace "Start from a fork" with "Start", keep the old steps as "By hand")
- Test: `npm pack --dry-run` (packaging), plus the README read-through

**Interfaces:**
- Produces: workflow `setup.yml`, triggered on tags `setup-v*`, job `publish`: checkout, `setup-node@v4` with `registry-url: https://registry.npmjs.org`, `cd setup && npm test`, assert `v$(node -p "require('./package.json').version")` equals the tag, `npm publish --access public --provenance` with `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`.

- [ ] **Step 1: Write the workflow**

Pin `permissions: {contents: read, id-token: write}` (provenance needs the OIDC token). Fail the job when the tag and `package.json` disagree, before publishing. Before the first publish, confirm the name is free: `npm view pocket-agent-setup version` must 404 — if it is taken, scope it (`@fcan/pocket-agent-setup`) and update the bin name, the README and Task 9's strings together.

- [ ] **Step 2: Check the package contents**

Run: `cd setup && npm pack --dry-run`
Expected: exactly `package.json`, `LICENSE` if one exists, and `src/*.mjs` — no `test/`.

- [ ] **Step 3: Rewrite the README's start**

New section, in this order: one command (`npx pocket-agent-setup`), what it asks for (provider, model, key, one PAT), the QR, and the one gate it cannot pass for you (access to the upstream repo). Keep the current six steps under `### By hand` unchanged, so an existing fork's owner can still follow them.

- [ ] **Step 4: Verify the docs do not lie**

Run: `rg -n "tools/setup.sh|keytool" README.md docs/superpowers/specs/2026-12-01-onboarding-setup-design.md`
Expected: no hit in the README's new section (`keytool` may remain only in the "By hand" appendix if that path still uses it).

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/setup.yml README.md
git commit -m "setup: publish the CLI from a tag, and lead the README with it"
```
