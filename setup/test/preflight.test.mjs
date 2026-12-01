import test from "node:test";
import assert from "node:assert/strict";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { preflight } from "../src/preflight.mjs";
import { SetupError } from "../src/errors.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";

const quiet = { step() {}, ok() {}, warn() {}, fail() {} };

/** Resolve a binary the way a shell would, but never find the real gh in tests. */
function findIn(env, override = {}) {
	return (bin) => {
		if (bin in override) return override[bin];
		for (const dir of (env.PATH ?? "").split(delimiter)) {
			const path = join(dir, bin);
			try {
				accessSync(path, constants.X_OK);
				return path;
			} catch {}
		}
		return null;
	};
}

const systemBins = { git: "/usr/bin/git", openssl: "/usr/bin/openssl", node: process.execPath };

test("missing gh names the install", async () => {
	const env = { PATH: "/nonexistent" };
	await assert.rejects(
		preflight({ repo: "o/r", log: quiet, env, which: findIn(env, systemBins) }),
		(e) => e instanceof SetupError && /gh/.test(e.message) && /cli\.github\.com/.test(e.hint),
	);
});

test("not logged in points at gh auth login", async (t) => {
	const fake = installFakeGh(t, {
		"auth status": { code: 1, stderr: "You are not logged into any GitHub hosts." },
	});
	await assert.rejects(
		preflight({ repo: "o/r", log: quiet, env: fake.env, which: findIn(fake.env, systemBins) }),
		(e) => e instanceof SetupError && /gh auth login/.test(e.hint),
	);
});

test("no access to the repo is the access gate, not a raw 404", async (t) => {
	const fake = installFakeGh(t, {
		"auth status": { code: 0 },
		"api repos/o/r": { code: 1, stderr: "gh: Not Found (HTTP 404)" },
	});
	await assert.rejects(
		preflight({ repo: "o/r", log: quiet, env: fake.env, which: findIn(fake.env, systemBins) }),
		(e) => /collaborator/.test(e.hint),
	);
});

test("happy path makes no write calls", async (t) => {
	const fake = installFakeGh(t, {
		"auth status": { code: 0 },
		"api repos/o/r": { body: { private: true, permissions: { push: true } } },
	});
	await preflight({ repo: "o/r", log: quiet, env: fake.env, which: findIn(fake.env, systemBins) });
	const calls = fake.calls();
	assert.ok(calls.length > 0);
	assert.ok(calls.every((c) => c.argv[0] === "auth" || c.argv[0] === "api" || c.argv[0] === "--version"));
});
