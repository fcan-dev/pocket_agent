import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { branchName, push } from "../git.mjs";
import { ensureCanvasRepo, resolveTarget } from "../repos.mjs";

const makeDir = () => mkdtempSync(join(tmpdir(), "repo-"));

// --- target table ---

test("resolves the shell lane", () => {
	const target = resolveTarget("shell");
	assert.equal(target.branch, "main");
	assert.equal(target.triggersBuild, true);
});

test("resolves the canvas lane", () => {
	const target = resolveTarget("canvas");
	assert.equal(target.branch, "canvas");
	assert.equal(target.triggersBuild, false);
});

test("an unknown target resolves to nothing", () => {
	assert.equal(resolveTarget("nope"), undefined);
});

test("targets can be rooted explicitly, which the server does", () => {
	const target = resolveTarget("canvas", { canvas: "/somewhere/canvas" });
	assert.equal(target.dir, "/somewhere/canvas");
});

// --- local canvas initialisation ---

test("initialises a canvas repo on the canvas branch", async () => {
	const dir = makeDir();
	const result = await ensureCanvasRepo(dir, "canvas");
	assert.equal(result.initialised, true);
	assert.ok(existsSync(join(dir, ".git")));
	assert.equal(await branchName({ dir }), "canvas");
});

test("initialising twice is a no-op", async () => {
	const dir = makeDir();
	await ensureCanvasRepo(dir, "canvas");
	const again = await ensureCanvasRepo(dir, "canvas");
	assert.equal(again.initialised, false);
});

test("leaves a gitignore behind so the repo is usable", async () => {
	const dir = makeDir();
	await ensureCanvasRepo(dir, "canvas");
	assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /\.log/);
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
		currentBranch: async () => "canvas",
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
		{ dir: "/tmp/whatever", token: "t", branch: "canvas", remoteUrl: "https://example.com/r.git" },
		{ git, http: {} },
	);

	assert.ok(
		git.calls.some(([name, url]) => name === "addRemote" && url === "https://example.com/r.git"),
		`expected addRemote with the given url, saw ${JSON.stringify(git.calls)}`,
	);
	assert.ok(
		git.calls.some(([name, ref, remote]) => name === "push" && ref === "canvas" && remote === "origin"),
		`expected a push of canvas to origin, saw ${JSON.stringify(git.calls)}`,
	);
	assert.equal(result.ref, "canvas");
});

test("push leaves an existing origin alone", async () => {
	const git = fakeGit({
		listRemotes: async () => [{ remote: "origin", url: "https://example.com/r.git" }],
	});
	await push({ dir: "/tmp/whatever", token: "", branch: "canvas", remoteUrl: "https://elsewhere/r.git" }, { git, http: {} });
	assert.ok(!git.calls.some(([name]) => name === "addRemote"), "must not re-add origin");
	assert.ok(git.calls.some(([name]) => name === "push"));
});

test("push falls back to the repo's current branch when none is given", async () => {
	const git = fakeGit();
	const result = await push({ dir: "/tmp/whatever", token: "" }, { git, http: {} });
	assert.equal(result.ref, "canvas");
});
