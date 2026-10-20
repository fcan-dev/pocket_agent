import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import gitDefault from "isomorphic-git";
import { ahead, githubRemote, isRepo, originUrl, remotesMatch, setOrigin, status } from "../git.mjs";

const AUTHOR = { name: "Test", email: "test@example.com" };

async function freshRepo() {
	const dir = await mkdtemp(join(tmpdir(), "git-ahead-"));
	await gitDefault.init({ fs, dir, defaultBranch: "main" });
	return dir;
}

async function commit(dir, name, text) {
	fs.writeFileSync(join(dir, name), text);
	await gitDefault.add({ fs, dir, filepath: name });
	return gitDefault.commit({ fs, dir, message: name, author: AUTHOR });
}

async function markPushed(dir, oid, ref = "refs/remotes/origin/main") {
	await gitDefault.writeRef({ fs, dir, ref, value: oid });
}

test("ahead counts every commit when no remote ref exists", async () => {
	const dir = await freshRepo();
	await commit(dir, "one.txt", "1");
	await commit(dir, "two.txt", "2");
	assert.equal(await ahead({ dir }), 2);
});

test("ahead counts only the commits past the remote ref", async () => {
	const dir = await freshRepo();
	const first = await commit(dir, "one.txt", "1");
	await commit(dir, "two.txt", "2");
	await commit(dir, "three.txt", "3");
	await markPushed(dir, first);
	assert.equal(await ahead({ dir }), 2);
});

test("ahead is zero when the remote ref sits at HEAD", async () => {
	const dir = await freshRepo();
	await commit(dir, "one.txt", "1");
	const last = await commit(dir, "two.txt", "2");
	await markPushed(dir, last);
	assert.equal(await ahead({ dir }), 0);
});

test("ahead is zero for a non-repo", async () => {
	const dir = await mkdtemp(join(tmpdir(), "git-ahead-"));
	assert.equal(await ahead({ dir }), 0);
});

test("githubRemote drops a checkout token and ignores the .git suffix", () => {
	assert.equal(
		githubRemote("https://x-access-token:ghs_secret@github.com/you/pocket_agent"),
		"https://github.com/you/pocket_agent.git",
	);
	assert.equal(githubRemote("https://github.com/you/pocket_agent.git"), "https://github.com/you/pocket_agent.git");
	assert.equal(githubRemote("file:///tmp/pocket_agent"), undefined);
	assert.equal(remotesMatch("https://github.com/you/pocket_agent", "https://github.com/you/pocket_agent.git"), true);
});

test("setOrigin points a clone at another GitHub repo", async () => {
	const dir = await freshRepo();
	await gitDefault.addRemote({ fs, dir, remote: "origin", url: "https://github.com/acme/pocket_agent.git" });
	assert.equal(await setOrigin({ dir, url: "https://github.com/you/pocket_agent" }), true);
	assert.equal(await originUrl({ dir }), "https://github.com/you/pocket_agent.git");
	assert.equal(await setOrigin({ dir, url: "https://github.com/you/pocket_agent.git" }), false);
});

test("a depth-1 clone is a working copy isomorphic-git can read", async () => {
	const repo = fileURLToPath(new URL("../..", import.meta.url));
	const stage = await mkdtemp(join(tmpdir(), "git-shallow-"));
	const dir = join(stage, "ws");
	try {
		execFileSync("git", ["clone", "--depth", "1", "--branch", "main", `file://${repo}`, dir], { stdio: "ignore" });
		assert.equal(isRepo(dir), true);
		assert.deepEqual(await status({ dir }), []);
		assert.equal(await ahead({ dir }), 0);
	} finally {
		await rm(stage, { recursive: true, force: true });
	}
});
