import test from "node:test";
import assert from "node:assert/strict";
import { ensureVariables } from "../src/steps.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";
import { makeCtx } from "../testing/ctx.mjs";

const fork = { owner: "me", name: "r", url: "https://github.com/me/r" };
const POST = "api -X POST repos/me/r/actions/variables";
const LIST = "api repos/me/r/actions/variables";
const SECRET_SET = "secret set POCKET_MODEL_KEY";
const SECRET_LIST = "secret list";

function happy(t, names, secrets = ["POCKET_MODEL_KEY"]) {
	return installFakeGh(t, {
		[POST]: { code: 0 },
		[LIST]: { stdout: names.map((n) => `${n}\t2026-12-01T00:00:00Z`).join("\n") + "\n" },
		[SECRET_SET]: { code: 0 },
		[SECRET_LIST]: { stdout: secrets.map((n) => `${n}\t2026-12-01T00:00:00Z`).join("\n") + "\n" },
	});
}

const answers = { provider: "openrouter", model: "openai/gpt-5-mini", key: "sk-or-1" };

test("writes provider and model as variables, the key as a secret", async (t) => {
	const fake = happy(t, ["POCKET_MODEL", "POCKET_PROVIDER"]);
	const names = await ensureVariables(makeCtx({ env: fake.env, answers }), fork);
	assert.deepEqual(names.sort(), ["POCKET_MODEL", "POCKET_PROVIDER"]);

	const posts = fake.calls().filter((c) => c.argv.join(" ").startsWith(POST));
	assert.equal(posts.length, 2, "the key is not a variable");
	const written = posts.map((c) => JSON.parse(c.stdin));
	assert.deepEqual(
		Object.fromEntries(written.map((w) => [w.name, w.value])),
		{ POCKET_MODEL: "openai/gpt-5-mini", POCKET_PROVIDER: "openrouter" },
	);

	// The build bakes it in; a variable would be readable by anyone who can see
	// the repo, and the phone never needs to read the key back from GitHub.
	const secret = fake.calls().find((c) => c.argv.join(" ").startsWith(SECRET_SET));
	assert.ok(secret, "the key is written as a secret");
	assert.equal(secret.stdin, "sk-or-1");
});

test("values travel on stdin, never in argv", async (t) => {
	const fake = happy(t, ["POCKET_MODEL", "POCKET_PROVIDER"]);
	await ensureVariables(makeCtx({ env: fake.env, answers }), fork);
	assert.ok(fake.calls().every((c) => !c.argv.join(" ").includes("sk-or-1")));
});

test("a custom endpoint adds POCKET_BASE_URL", async (t) => {
	const fake = happy(t, ["POCKET_BASE_URL", "POCKET_MODEL", "POCKET_PROVIDER"]);
	const names = await ensureVariables(
		makeCtx({ env: fake.env, answers: { ...answers, baseUrl: "http://192.168.1.9:8080" } }),
		fork,
	);
	assert.ok(names.includes("POCKET_BASE_URL"));
});

test("--skip-model writes nothing and says what will be missing", async (t) => {
	const fake = installFakeGh(t, {});
	const said = [];
	const ctx = makeCtx({ env: fake.env, skipModel: true, log: { step() {}, ok() {}, fail() {}, warn: (s) => said.push(s) } });
	assert.deepEqual(await ensureVariables(ctx, fork), []);
	assert.equal(fake.calls().length, 0);
	assert.match(said.join(" "), /model/i);
});

test("a local endpoint writes the name, its slug, the URL and the model — no key", async (t) => {
	const fake = happy(t, ["POCKET_BASE_URL", "POCKET_ENDPOINT_NAME", "POCKET_MODEL", "POCKET_PROVIDER"]);
	const names = await ensureVariables(
		makeCtx({ env: fake.env, answers: { provider: "local", baseUrl: "http://192.168.1.9:8080/v1", model: "qwen3-coder" } }),
		fork,
	);
	assert.deepEqual(names.sort(), ["POCKET_BASE_URL", "POCKET_ENDPOINT_NAME", "POCKET_MODEL", "POCKET_PROVIDER"]);

	const written = Object.fromEntries(
		fake.calls()
			.filter((c) => c.argv.join(" ").startsWith(POST))
			.map((c) => JSON.parse(c.stdin))
			.map((v) => [v.name, v.value]),
	);
	assert.equal(written.POCKET_PROVIDER, "local");
	assert.equal(written.POCKET_ENDPOINT_NAME, "Local");
	assert.equal(written.POCKET_BASE_URL, "http://192.168.1.9:8080/v1");
	assert.equal(written.POCKET_MODEL, "qwen3-coder");
	assert.equal("POCKET_MODEL_KEY" in written, false);
});

test("a variable that does not land is named", async (t) => {
	const fake = happy(t, ["POCKET_PROVIDER"]);
	await assert.rejects(ensureVariables(makeCtx({ env: fake.env, answers }), fork), /POCKET_MODEL/);
});

test("a key that does not land as a secret is named", async (t) => {
	const fake = happy(t, ["POCKET_MODEL", "POCKET_PROVIDER"], []);
	await assert.rejects(ensureVariables(makeCtx({ env: fake.env, answers }), fork), /POCKET_MODEL_KEY/);
});
