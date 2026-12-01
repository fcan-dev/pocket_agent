import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { ensureFork, ensureActions } from "../src/steps.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";
import { makeCtx } from "../testing/ctx.mjs";

/** A clone the way Task 3 leaves it: no origin, one upstream. */
function cloneDir(ctx) {
	mkdirSync(ctx.dir, { recursive: true });
	spawnSync("git", ["-C", ctx.dir, "init", "-q"]);
	spawnSync("git", ["-C", ctx.dir, "remote", "add", "upstream", "https://github.com/o/r"]);
	return ctx.dir;
}

const LOGIN = { "api user": { stdout: "me\n" } };
const FORK = { owner: "me", name: "r", url: "https://github.com/me/r" };

test("forks privately, then points origin at the fork", async (t) => {
	const fake = installFakeGh(t, {
		...LOGIN,
		"api repos/me/r": [{ code: 1, stderr: "gh: Not Found (HTTP 404)" }, { body: { private: true, permissions: { push: true, admin: true } } }],
		"repo fork": { code: 0, stderr: "✓ Created fork me/r" },
	});
	const ctx = makeCtx({ env: fake.env });
	const dir = cloneDir(ctx);
	const fork = await ensureFork({ ...ctx, dir });
	assert.deepEqual(fork, FORK);
	assert.ok(fake.calls().some((c) => c.argv.join(" ") === "repo fork o/r --remote=false"));
	const remotes = spawnSync("git", ["-C", dir, "remote", "-v"], { encoding: "utf8" }).stdout;
	assert.match(remotes, /origin\thttps:\/\/github\.com\/me\/r/);
});

test("an existing fork is not forked again", async (t) => {
	const fake = installFakeGh(t, {
		...LOGIN,
		"api repos/me/r": { body: { private: true, permissions: { push: true, admin: true } } },
	});
	const ctx = makeCtx({ env: fake.env });
	cloneDir(ctx);
	await ensureFork(ctx);
	assert.equal(fake.calls().filter((c) => c.argv[0] === "repo").length, 0);
});

test("a fork that is not private is an error", async (t) => {
	const fake = installFakeGh(t, {
		...LOGIN,
		"api repos/me/r": { body: { private: false, permissions: { push: true, admin: true } } },
	});
	const ctx = makeCtx({ env: fake.env });
	cloneDir(ctx);
	await assert.rejects(ensureFork(ctx), /private/);
});

test("--org forks into the org, not into your user", async (t) => {
	const fake = installFakeGh(t, {
		...LOGIN,
		"api repos/pockettester/r": [{ code: 1, stderr: "gh: Not Found (HTTP 404)" }, { body: { private: true, permissions: { push: true, admin: true } } }],
		"repo fork": { code: 0 },
	});
	const ctx = makeCtx({ env: fake.env, org: "pockettester" });
	cloneDir(ctx);
	const fork = await ensureFork(ctx);
	assert.deepEqual(fork, { owner: "pockettester", name: "r", url: "https://github.com/pockettester/r" });
	assert.ok(fake.calls().some((c) => c.argv.join(" ") === "repo fork o/r --org pockettester --remote=false"));
	const remotes = spawnSync("git", ["-C", ctx.dir, "remote", "-v"], { encoding: "utf8" }).stdout;
	assert.match(remotes, /origin\thttps:\/\/github\.com\/pockettester\/r/);
});

test("enables Actions and the workflow", async (t) => {
	const fake = installFakeGh(t, {
		"api -X PUT repos/me/r/actions/permissions": { code: 0 },
		"workflow enable android.yml": { code: 0 },
	});
	await ensureActions(makeCtx({ env: fake.env }), FORK);
	assert.equal(fake.calls().length, 2);
});
