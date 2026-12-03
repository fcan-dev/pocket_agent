import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { patUrl, verifyPat, ensureBootstrapToken } from "../src/pat.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";
import { makeCtx } from "../testing/ctx.mjs";

const fork = { owner: "me", name: "r", url: "https://github.com/me/r" };

/** A stand-in for api.github.com that remembers what was asked and how. */
async function fakeApi(t, handler) {
	const seen = [];
	const server = createServer((req, res) => {
		seen.push({ url: req.url, auth: req.headers.authorization ?? "" });
		const { status, body } = handler(req);
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(body));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	return { baseUrl: `http://127.0.0.1:${server.address().port}`, seen };
}

const both = (req) => {
	if (req.url.endsWith("/actions/variables")) return { status: 200, body: { total_count: 0, variables: [] } };
	if (req.url.includes("/actions/runs")) return { status: 200, body: { total_count: 0, workflow_runs: [] } };
	return { status: 200, body: { permissions: { push: true } } };
};

test("the URL asks for exactly the four permissions the phone needs", () => {
	const u = new URL(patUrl("me", "r"));
	assert.equal(u.searchParams.get("target_name"), "me");
	assert.equal(u.searchParams.get("contents"), "write");
	assert.equal(u.searchParams.get("variables"), "read");
	assert.equal(u.searchParams.get("actions"), "read");
	assert.equal(u.searchParams.get("metadata"), "read");
	assert.equal(u.searchParams.get("expires_in"), "90");
	// Tried and ignored by GitHub (verified): the form defaults to "All
	// repositories" and no parameter changes it, so the token must not pretend.
	assert.equal(u.searchParams.has("repositories"), false);
});

test("a token without variables:read stops before anything is written", async (t) => {
	const api = await fakeApi(t, (req) =>
		req.url.endsWith("/actions/variables")
			? { status: 403, body: { message: "Resource not accessible by personal access token" } }
			: { status: 200, body: { permissions: { push: true } } },
	);
	const fake = installFakeGh(t, {});
	const ctx = makeCtx({ env: { ...fake.env, POCKET_GITHUB_PAT: "github_pat_x" }, apiBaseUrl: api.baseUrl });
	await assert.rejects(
		ensureBootstrapToken(ctx, fork),
		(e) => /Variables: Read/.test(`${e.message} ${e.hint}`),
	);
	assert.equal(fake.calls().filter((c) => c.argv[0] === "secret" && c.argv[1] === "set").length, 0);
});

test("a token missing variables:read is asked again instead of ending the run", async (t) => {
	let calls = 0;
	const api = await fakeApi(t, (req) => {
		if (req.url.endsWith("/actions/variables")) {
			calls += 1;
			return calls === 1 ? { status: 403, body: { message: "no" } } : { status: 200, body: { total_count: 0, variables: [] } };
		}
		return { status: 200, body: { permissions: { push: true } } };
	});
	const fake = installFakeGh(t, { "secret set": { code: 0 } });
	const asked = [];
	const ctx = makeCtx({
		env: fake.env,
		isTTY: true,
		apiBaseUrl: api.baseUrl,
		// the person pastes a bad token, then a good one
		readSecret: async () => {
			asked.push(1);
			return asked.length === 1 ? "github_pat_bad" : "github_pat_good";
		},
	});
	await ensureBootstrapToken(ctx, fork);
	assert.equal(asked.length, 2);
	const set = fake.calls().find((c) => c.argv[0] === "secret" && c.argv[1] === "set");
	assert.equal(set.stdin, "github_pat_good");
});

test("verification uses the token, not gh's own credential", async (t) => {
	const api = await fakeApi(t, both);
	const fake = installFakeGh(t, { "secret set": { code: 0 } });
	const ctx = makeCtx({ env: { ...fake.env, POCKET_GITHUB_PAT: "github_pat_x" }, apiBaseUrl: api.baseUrl });
	await ensureBootstrapToken(ctx, fork);

	assert.ok(api.seen.length >= 2);
	assert.ok(api.seen.every((s) => s.auth === "Bearer github_pat_x"));
	const set = fake.calls().find((c) => c.argv[0] === "secret" && c.argv[1] === "set");
	assert.equal(set.argv[2], "POCKET_BOOTSTRAP_TOKEN");
	assert.equal(set.stdin, "github_pat_x");
});

test("a token without actions:read is named as such", async (t) => {
	const api = await fakeApi(t, (req) => {
		if (req.url.endsWith("/actions/variables")) return { status: 200, body: { total_count: 0, variables: [] } };
		if (req.url.includes("/actions/runs")) return { status: 403, body: { message: "Resource not accessible by personal access token" } };
		return { status: 200, body: { permissions: { push: true } } };
	});
	await assert.rejects(
		verifyPat("github_pat_x", fork, { baseUrl: api.baseUrl }),
		(e) => /Actions: Read/.test(`${e.message} ${e.hint}`),
	);
});

test("a token that cannot push is named as such", async (t) => {
	const api = await fakeApi(t, (req) =>
		req.url.endsWith("/actions/variables")
			? { status: 200, body: { total_count: 0, variables: [] } }
			: { status: 200, body: { permissions: { push: false } } },
	);
	await assert.rejects(
		verifyPat("github_pat_x", fork, { baseUrl: api.baseUrl }),
		(e) => /Contents/.test(`${e.message} ${e.hint}`),
	);
});
