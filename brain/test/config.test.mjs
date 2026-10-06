import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";

let child;
let base;
let env;

async function getJson(path) {
	return (await fetch(`${base}${path}`)).json();
}

async function postJson(path, body) {
	const res = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	return res.json();
}

async function start() {
	child = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env,
		stdio: "ignore",
	});
	for (let i = 0; i < 60; i++) {
		try {
			if ((await fetch(`${base}/health`)).ok) return;
		} catch {
			// waiting
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error("brain never became healthy");
}

before(async () => {
	const canvasDir = await mkdtemp(join(tmpdir(), "cfg-canvas-"));
	const brainDir = await mkdtemp(join(tmpdir(), "cfg-brain-"));
	const workspace = await mkdtemp(join(tmpdir(), "cfg-ws-"));
	const port = 8950 + Math.floor(Math.random() * 40);
	base = `http://127.0.0.1:${port}`;
	env = { ...process.env, PORT: String(port), CANVAS_DIR: canvasDir, WORKSPACE: workspace, BRAIN_DIR: brainDir };
	await start();
});

after(() => child?.kill());

test("config reports the provider, model and an empty prompt by default", async () => {
	const config = await getJson("/config");
	assert.equal(typeof config.provider, "string");
	assert.equal(typeof config.model, "string");
	assert.equal(config.systemPrompt, "");
});

test("setting a system prompt stores it and returns it", async () => {
	await postJson("/config", { systemPrompt: "You are terse." });
	assert.equal((await getJson("/config")).systemPrompt, "You are terse.");
});

test("a system prompt survives a restart, since it is the user's own writing", async () => {
	await postJson("/config", { systemPrompt: "Persisted." });
	child.kill();
	await new Promise((r) => setTimeout(r, 600));
	await start();
	assert.equal((await getJson("/config")).systemPrompt, "Persisted.");
});

test("an empty prompt clears it back to the default", async () => {
	await postJson("/config", { systemPrompt: "" });
	assert.equal((await getJson("/config")).systemPrompt, "");
});
