import assert from "node:assert/strict";
import test from "node:test";
import { createShipTools, parseBuildStatus, parseRepo } from "../ship.mjs";

function run(sha, status, conclusion, url = "https://example.com/run/1") {
	return JSON.stringify({
		workflow_runs: [{ head_sha: sha, status, conclusion, html_url: url }],
	});
}

function textOf(result) {
	return result.output.map((part) => part.text).join("");
}

test("parseRepo reads an https github url", () => {
	assert.deepEqual(parseRepo("https://github.com/acme/pocket_agent.git"), { owner: "acme", repo: "pocket_agent" });
});

test("a missing run is unknown rather than an error", () => {
	assert.equal(parseBuildStatus("not json", "abc").state, "unknown");
	assert.equal(parseBuildStatus("{}", "abc").state, "unknown");
});

test("maps the run states the Git screen shows", () => {
	assert.equal(parseBuildStatus(run("abc", "queued", null), "abc").state, "queued");
	assert.equal(parseBuildStatus(run("abc", "requested", null), "abc").state, "queued");
	assert.equal(parseBuildStatus(run("abc", "in_progress", null), "abc").state, "running");
	assert.equal(parseBuildStatus(run("abc", "completed", "success"), "abc").state, "success");
	assert.equal(parseBuildStatus(run("abc", "completed", "failure"), "abc").state, "failure");
	assert.equal(parseBuildStatus(run("abc", "completed", "cancelled"), "abc").state, "failure");
});

test("a shorter reported sha still matches", () => {
	assert.equal(parseBuildStatus(run("abc", "in_progress", null), "abcdef").state, "running");
});

function tools(git, extras = {}) {
	return createShipTools({
		dir: "/ws",
		credentials: () => ({ token: "secret-token", repoUrl: "https://github.com/acme/pocket_agent.git" }),
		git: {
			isRepo: () => true,
			status: async () => [],
			ahead: async () => 0,
			hasRemote: async () => true,
			head: async () => "abc1234",
			...git,
		},
		...extras,
	});
}

test("the push tool refuses when a provisioned key sits in the working copy", async () => {
	let pushed = false;
	const push = tools(
		{
			ahead: async () => 2,
			push: async () => {
				pushed = true;
				return { sha: "abc" };
			},
		},
		{ scan: () => ({ leaks: [{ path: "notes.md", names: ["model key"] }], skipped: ["big.bin"] }) },
	).find((tool) => tool.name === "push");
	const result = await push.execute();
	assert.equal(result.isError, true);
	assert.equal(pushed, false, "nothing went to GitHub");
	assert.match(textOf(result), /Refusing to push/);
	assert.match(textOf(result), /notes\.md \(model key\)/);
	assert.match(textOf(result), /Not checked: big\.bin/);
});

test("commit with a clean tree does not commit", async () => {
	let called = false;
	const commit = tools({
		commit: async () => {
			called = true;
		},
	}).find((tool) => tool.name === "commit");
	const result = await commit.execute({ message: "x" });
	assert.equal(result.isError, false);
	assert.match(textOf(result), /nothing to commit/i);
	assert.equal(called, false);
});

test("commit reports the new oid", async () => {
	const commit = tools({
		status: async () => [{ path: "a.kt", state: "modified" }],
		commit: async ({ message }) => {
			assert.equal(message, "ship it");
			return { oid: "deadbeef" };
		},
	}).find((tool) => tool.name === "commit");
	const result = await commit.execute({ message: "ship it" });
	assert.match(textOf(result), /deadbeef/);
	assert.match(textOf(result), /not pushed/i);
});

test("push with nothing ahead does not push", async () => {
	let called = false;
	const push = tools({
		push: async () => {
			called = true;
		},
	}).find((tool) => tool.name === "push");
	const result = await push.execute({});
	assert.match(textOf(result), /nothing to push/i);
	assert.equal(called, false);
});

test("push refuses to go out without a token and does not echo one it has", async () => {
	const missing = createShipTools({
		dir: "/ws",
		credentials: () => ({ token: "", repoUrl: "https://github.com/acme/pocket_agent.git" }),
		git: {
			isRepo: () => true,
			status: async () => [],
			ahead: async () => 1,
			hasRemote: async () => true,
		},
	}).find((tool) => tool.name === "push");
	const refused = await missing.execute({});
	assert.equal(refused.isError, true);
	assert.match(textOf(refused), /token/i);

	let recorded = "";
	const push = tools(
		{
			ahead: async () => 1,
			status: async () => [{ path: "a.kt", state: "modified" }],
			push: async ({ token, branch }) => {
				assert.equal(token, "secret-token");
				assert.equal(branch, "main");
				return { sha: "abc1234", ref: "main" };
			},
		},
		{ onPushed: (sha) => { recorded = sha; } },
	).find((tool) => tool.name === "push");
	const result = await push.execute({});
	assert.equal(recorded, "abc1234");
	assert.match(textOf(result), /abc1234/);
	assert.match(textOf(result), /uncommitted/);
	assert.doesNotMatch(textOf(result), /secret-token/);
	assert.equal(result.isError ?? false, false);
});

test("build describes a successful run without installing it", async () => {
	const build = tools(
		{},
		{
			fetchBuild: async (_url, token, sha) => {
				assert.equal(token, "secret-token");
				assert.equal(sha, "abc1234");
				return { state: "success", detail: "completed · success", runUrl: "https://example.com/run/1" };
			},
		},
	).find((tool) => tool.name === "build");
	const result = await build.execute({});
	assert.match(textOf(result), /succeeded/i);
	assert.match(textOf(result), /Install/);
	assert.match(textOf(result), /cannot install/i);
	assert.doesNotMatch(textOf(result), /secret-token/);
});
