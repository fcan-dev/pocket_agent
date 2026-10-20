import assert from "node:assert/strict";
import test from "node:test";
import { push } from "../git.mjs";
import { resolveTarget } from "../repos.mjs";

test("resolves the shell lane", () => {
	const target = resolveTarget("shell");
	assert.equal(target.branch, "main");
	assert.equal(target.triggersBuild, true);
});

test("an unknown target resolves to nothing", () => {
	assert.equal(resolveTarget("nope"), undefined);
});

test("the shell can be rooted explicitly, which the server does", () => {
	const target = resolveTarget("shell", { workspace: "/somewhere/workspace" });
	assert.equal(target.dir, "/somewhere/workspace");
});

// --- push routing ---
//
// isomorphic-git requires an http(s) remote, so a local bare repository cannot
// stand in for GitHub here. These tests cover our routing, with the git client
// injected; the protocol itself is isomorphic-git's to get right.

function fakeGit(overrides = {}) {
	const calls = [];
	return {
		calls,
		listRemotes: async () => {
			calls.push(["listRemotes"]);
			return [];
		},
		addRemote: async (args) => {
			calls.push(["addRemote", args.url]);
		},
		currentBranch: async () => "main",
		push: async (args) => {
			calls.push(["push", args.ref, args.remote]);
			return { ok: true, refs: {} };
		},
		...overrides,
	};
}

test("push creates origin from the given remote url, then pushes the target branch", async () => {
	const git = fakeGit();
	const result = await push(
		{ dir: "/tmp/whatever", token: "t", branch: "main", remoteUrl: "https://example.com/r.git" },
		{ git, http: {} },
	);

	assert.ok(
		git.calls.some(([name, url]) => name === "addRemote" && url === "https://example.com/r.git"),
		`expected addRemote with the given url, saw ${JSON.stringify(git.calls)}`,
	);
	assert.ok(
		git.calls.some(([name, ref, remote]) => name === "push" && ref === "main" && remote === "origin"),
		`expected a push of main to origin, saw ${JSON.stringify(git.calls)}`,
	);
	assert.equal(result.ref, "main");
});

test("push retargets origin when the remote url is a different repo", async () => {
	const git = fakeGit({
		listRemotes: async () => [{ remote: "origin", url: "https://github.com/acme/pocket_agent.git" }],
		setConfig: async (args) => {
			git.calls.push(["setConfig", args.path, args.value]);
		},
	});
	await push(
		{ dir: "/tmp/whatever", token: "", branch: "main", remoteUrl: "https://github.com/you/pocket_agent" },
		{ git, http: {} },
	);
	assert.ok(
		git.calls.some(
			([name, path, value]) =>
				name === "setConfig" && path === "remote.origin.url" && value === "https://github.com/you/pocket_agent.git",
		),
		`expected origin to move to the fork, saw ${JSON.stringify(git.calls)}`,
	);
	assert.ok(git.calls.some(([name]) => name === "push"));
});

test("push leaves origin when the remote url is the same repo", async () => {
	const git = fakeGit({
		listRemotes: async () => [{ remote: "origin", url: "https://github.com/you/pocket_agent.git" }],
		setConfig: async (args) => {
			git.calls.push(["setConfig", args.path, args.value]);
		},
	});
	await push(
		{ dir: "/tmp/whatever", token: "", branch: "main", remoteUrl: "https://github.com/you/pocket_agent" },
		{ git, http: {} },
	);
	assert.ok(!git.calls.some(([name]) => name === "setConfig" || name === "addRemote"));
	assert.ok(git.calls.some(([name]) => name === "push"));
});

test("push falls back to the repo's current branch when none is given", async () => {
	const git = fakeGit();
	const result = await push({ dir: "/tmp/whatever", token: "" }, { git, http: {} });
	assert.equal(result.ref, "main");
});
