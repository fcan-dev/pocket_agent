import assert from "node:assert/strict";
import test from "node:test";
import { shellEnvironment } from "../shell.mjs";

const git = { gitBin: "/data/app/lib/git", gitExec: "/data/app/lib/git/libexec/git-core", home: "/data/user/0/app/files/brain" };

test("the shell finds the git the APK carries", () => {
	const env = shellEnvironment(git);
	assert.equal(env.PATH, "/data/app/lib/git:/system/bin:/system/xbin");
	assert.equal(env.GIT_EXEC_PATH, "/data/app/lib/git/libexec/git-core");
	assert.equal(env.HOME, "/data/user/0/app/files/brain");
});

test("a build without git leaves PATH alone", () => {
	const env = shellEnvironment({ home: "/home" });
	assert.equal(env.PATH, undefined);
	assert.equal(env.GIT_EXEC_PATH, undefined);
	assert.equal(env.GIT_TERMINAL_PROMPT, "0", "a clone must fail, not hang on a prompt");
});

test("the token is a helper, not a config value", () => {
	const env = shellEnvironment({ ...git, token: "ghp_secret" });
	const count = Number(env.GIT_CONFIG_COUNT);
	assert.ok(count > 0);
	for (let i = 0; i < count; i += 1) {
		assert.equal(typeof env[`GIT_CONFIG_KEY_${i}`], "string", `key ${i} exists`);
		assert.equal(typeof env[`GIT_CONFIG_VALUE_${i}`], "string", `value ${i} exists`);
	}
	// The value names the variable; the token itself is only in its own variable.
	const helper = env.GIT_CONFIG_VALUE_0;
	assert.match(helper, /POCKET_GIT_TOKEN/);
	assert.ok(!helper.includes("ghp_secret"), "the helper must not carry the token");
	assert.equal(env.POCKET_GIT_TOKEN, "ghp_secret");
});

test("no token, no credential helper", () => {
	const env = shellEnvironment(git);
	assert.equal(env.GIT_CONFIG_COUNT, undefined);
	assert.equal(env.POCKET_GIT_TOKEN, undefined);
});
