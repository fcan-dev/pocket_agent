import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import gitDefault from "isomorphic-git";
import { ahead, isRepo, status } from "../git.mjs";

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
