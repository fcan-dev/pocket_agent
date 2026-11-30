import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { init } from "../git.mjs";

// The provisioning loop end to end: a baked bootstrap token, a fake GitHub that
// serves Actions variables, and a fake model server that reports which key it was
// actually called with. Nothing in this test ever types a secret: the phone reads
// them, which is the whole point of the feature.

const BRAIN_PORT = 8845;
const base = `http://127.0.0.1:${BRAIN_PORT}`;
const LOCAL_TOKEN = "launch-token-for-tests";

let brain;
let model;
let github;
let modelAuth = [];
let variables = {
	variables: [
		{ name: "POCKET_MODEL_KEY", value: "sk-from-variable" },
		{ name: "POCKET_PROVIDER", value: "local" },
		{ name: "POCKET_MODEL", value: "fake-model" },
	],
};
/** "ok" serves the list; "error" refuses, as a revoked token or an offline phone does. */
let githubMode = "ok";
let githubAuth = [];
let workspace;

async function post(path, body = {}) {
	const res = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	return { status: res.status, body: await res.json() };
}

const getJson = async (path, headers) => {
	const res = await fetch(`${base}${path}`, { headers });
	return { status: res.status, body: await res.json() };
};

before(async () => {
	model = createServer((req, res) => {
		if (req.method === "GET" && req.url.endsWith("/models")) {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ data: [{ id: "fake-model" }] }));
			return;
		}
		if (req.method === "POST" && req.url.endsWith("/chat/completions")) {
			modelAuth.push(req.headers.authorization ?? "");
			const send = (delta, finish = null) =>
				res.write(
					`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "fake-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
				);
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			send({ role: "assistant" });
			send({ content: "answered" });
			send({}, "stop");
			res.write("data: [DONE]\n\n");
			res.end();
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
	const modelBase = `http://127.0.0.1:${model.address().port}/v1`;

	github = createServer((req, res) => {
		if (githubMode === "error") {
			res.writeHead(403, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ message: "Bad credentials" }));
			return;
		}
		githubAuth.push(req.headers.authorization ?? "");
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ...variables, variables: variables.variables.filter((entry) => entry.value) }));
	});
	await new Promise((resolve) => github.listen(0, "127.0.0.1", resolve));

	const brainDir = await mkdtemp(join(tmpdir(), "provision-brain-"));
	workspace = await mkdtemp(join(tmpdir(), "provision-ws-"));
	await init({ dir: workspace, branch: "main" });
	// What the APK would have unpacked on first launch.
	await writeFile(
		join(brainDir, "bootstrap.json"),
		JSON.stringify({ githubToken: "ghp_bootstrap", repoUrl: "https://github.com/me/fork" }),
	);

	brain = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env: {
			...process.env,
			PORT: String(BRAIN_PORT),
			BRAIN_DIR: brainDir,
			WORKSPACE: workspace,
			GITHUB_API_BASE: `http://127.0.0.1:${github.address().port}`,
			BRAIN_LOCAL_TOKEN: LOCAL_TOKEN,
			// The endpoint the variables point at is this fake model server; the
			// brain learns its URL from a variable, below.
			POCKET_FAKE_MODEL_BASE: modelBase,
		},
		stdio: "ignore",
	});
	for (let i = 0; i < 60; i++) {
		try {
			if ((await fetch(`${base}/health`)).ok) break;
		} catch {
			// waiting
		}
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	// The endpoint itself cannot come from a variable in this test — its URL is
	// the loopback port the fake model server picked — so register it once, then
	// let the variables choose provider and model from here on.
	await post("/config", { endpoints: [{ name: "Local", baseUrl: modelBase }] });
	await post("/secrets/sync");
});

after(() => {
	brain?.kill();
	model?.close();
	github?.close();
});

test("the phone reads its model key from the fork's variables", async () => {
	assert.ok(githubAuth.every((header) => header === "Bearer ghp_bootstrap"), `it asked GitHub with the baked token: ${githubAuth.join(", ")}`);
	const health = await getJson("/health");
	assert.equal(health.body.bootstrap, true, "this build was baked with a bootstrap token");
	assert.equal(health.body.keySource, "POCKET_MODEL_KEY", "the key in use came from GitHub");
	assert.deepEqual(health.body.provisioned, ["POCKET_MODEL_KEY", "POCKET_PROVIDER", "POCKET_MODEL"]);
});

test("a chat runs on the variable's key without the user ever typing one", async () => {
	modelAuth = [];
	const chat = await post("/chat", { message: "hi" });
	assert.equal(chat.status, 200, JSON.stringify(chat.body));
	assert.equal(chat.body.reply, "answered");
	assert.deepEqual(modelAuth, ["Bearer sk-from-variable"], "the provider was called with the variable's key");
});

test("config reports where each value came from, and never the value", async () => {
	const config = await getJson("/config");
	assert.equal(config.body.provider, "local");
	assert.equal(config.body.model, "fake-model");
	assert.equal(config.body.keySet, true);
	assert.equal(config.body.apiKey, undefined, "the key is never handed over the local port");
	assert.ok(!config.body.overridden.includes("apiKey"), "nothing on the phone has taken the key out of GitHub's say");
	assert.equal(config.body.provisioning.sources.apiKey.name, "POCKET_MODEL_KEY");
	assert.deepEqual(config.body.provisioning.warnings, []);
	assert.ok(typeof config.body.catalogGeneratedAt === "string", "the app can show how current pi's model list is");
});

test("the repo token is for the app alone", async () => {
	const anonymous = await getJson("/auth/github-token");
	assert.equal(anonymous.status, 401, "another app on the phone cannot ask for it");
	const app = await getJson("/auth/github-token", { "x-pocket-token": LOCAL_TOKEN });
	assert.equal(app.status, 200);
	assert.equal(app.body.token, "ghp_bootstrap");
	assert.equal(app.body.repoUrl, "https://github.com/me/fork");
});

test("a choice made in Settings survives the next sync; a rotated key still lands", async () => {
	await post("/config", { model: "other-model" });
	variables = {
		variables: [
			{ name: "POCKET_MODEL_KEY", value: "sk-rotated" },
			{ name: "POCKET_PROVIDER", value: "local" },
			{ name: "POCKET_MODEL", value: "second-model" },
		],
	};
	const synced = await post("/secrets/sync");
	assert.equal(synced.status, 200);

	const config = await getJson("/config");
	assert.equal(config.body.model, "other-model", "the phone's choice outranks the variable");
	assert.ok(config.body.overridden.includes("model"), JSON.stringify(config.body.overridden));

	modelAuth = [];
	const chat = await post("/chat", { message: "hi again" });
	assert.equal(chat.status, 200, JSON.stringify(chat.body));
	assert.deepEqual(modelAuth, ["Bearer sk-rotated"], "a key the user never overrode follows GitHub");

	// Give GitHub its say back.
	await post("/config", { overridden: [] });
	await post("/secrets/sync");
	assert.equal((await getJson("/config")).body.model, "second-model");
	variables = {
		variables: [
			{ name: "POCKET_MODEL_KEY", value: "sk-from-variable" },
			{ name: "POCKET_PROVIDER", value: "local" },
			{ name: "POCKET_MODEL", value: "fake-model" },
		],
	};
	await post("/secrets/sync");
});

test("when GitHub cannot be reached the phone keeps working on what it had", async () => {
	githubMode = "error";
	const synced = await post("/secrets/sync");
	assert.equal(synced.status, 200);
	assert.ok(synced.body.warnings.some((warning) => /not read/.test(warning)), JSON.stringify(synced.body));

	modelAuth = [];
	const chat = await post("/chat", { message: "offline" });
	assert.equal(chat.status, 200, JSON.stringify(chat.body));
	assert.deepEqual(modelAuth, ["Bearer sk-from-variable"], "the last good key is still the one in use");
	githubMode = "ok";
});

test("a push carrying a provisioned key is refused before anything leaves the phone", async () => {
	// The agent's own failure mode: it reads a key off the phone and writes it
	// into the repo it is about to push.
	await writeFile(join(workspace, "notes.md"), "the key is sk-from-variable\n");
	const dirty = await post("/repo/shell/commit", { message: "note" });
	assert.equal(dirty.status, 200);
	const blocked = await post("/repo/shell/push", { token: "ghp_bootstrap" });
	assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
	assert.match(blocked.body.error, /Refusing to push/);
	assert.match(blocked.body.error, /notes\.md/);
	assert.match(blocked.body.error, /model key/);

	// With the file gone the guard steps aside: the push then fails on the
	// network, which is the ordinary problem, not this one.
	await writeFile(join(workspace, "notes.md"), "nothing secret here");
	await post("/repo/shell/commit", { message: "clean" });
	const pushed = await post("/repo/shell/push", { token: "ghp_bootstrap" });
	assert.doesNotMatch(String(pushed.body.error ?? ""), /Refusing to push/);
});
