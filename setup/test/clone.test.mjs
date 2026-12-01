import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { ensureClone } from "../src/steps.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";
import { makeCtx } from "../testing/ctx.mjs";

const CLONE_OK = {
	code: 0,
	sh: 'mkdir -p "$FAKE_ARG3" && git -C "$FAKE_ARG3" init -q && git -C "$FAKE_ARG3" remote add origin https://github.com/o/r',
};

test("clones into the requested dir", async (t) => {
	const fake = installFakeGh(t, { "repo clone": CLONE_OK });
	const ctx = makeCtx({ env: fake.env });
	const got = await ensureClone(ctx);
	assert.equal(got, resolve(ctx.dir));
	const first = fake.calls()[0].argv.join(" ");
	assert.match(first, /^repo clone o\/r /);
	assert.ok(existsSync(join(ctx.dir, ".git")));
	const remotes = spawnSync("git", ["-C", ctx.dir, "remote"], { encoding: "utf8" }).stdout;
	assert.equal(remotes.trim(), "upstream");
});

test("reuses an existing clone", async (t) => {
	const fake = installFakeGh(t, {});
	const ctx = makeCtx({ env: fake.env });
	mkdirSync(ctx.dir, { recursive: true });
	spawnSync("git", ["-C", ctx.dir, "init", "-q"]);
	spawnSync("git", ["-C", ctx.dir, "remote", "add", "origin", "https://github.com/o/r"]);
	await ensureClone(ctx);
	assert.equal(fake.calls().filter((c) => c.argv[0] === "repo").length, 0);
});

test("refuses a directory that is not a clone", async (t) => {
	const fake = installFakeGh(t, {});
	const ctx = makeCtx({ env: fake.env });
	mkdirSync(ctx.dir, { recursive: true });
	writeFileSync(join(ctx.dir, "notes.txt"), "mine");
	await assert.rejects(ensureClone(ctx), /is not a clone/);
});
