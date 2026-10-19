import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import test, { after, before } from "node:test";

let child;
const port = 8861;
const base = `http://127.0.0.1:${port}`;

before(async () => {
	const brainDir = await mkdtemp(join(tmpdir(), "sessions-brain-"));
	const workspace = await mkdtemp(join(tmpdir(), "sessions-ws-"));
	child = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env: { ...process.env, PORT: String(port), BRAIN_DIR: brainDir, WORKSPACE: workspace },
		stdio: "ignore",
	});
	for (let i = 0; i < 60; i++) {
		try {
			if ((await fetch(`${base}/health`)).ok) return;
		} catch {
			// waiting
		}
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	throw new Error("brain never became healthy");
});

after(() => child?.kill());

async function post(path, body = {}) {
	const res = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	return { status: res.status, body: await res.json() };
}

test("a fresh brain has one chat tab", async () => {
	const body = await (await fetch(`${base}/sessions`)).json();
	assert.equal(body.sessions.length, 1);
	assert.equal(body.sessions[0].title, "Chat");
	assert.equal(body.sessions[0].busy, false);
	assert.equal(body.sessions[0].phase, "idle");
	assert.equal(body.active, body.sessions[0].id);
});

test("opening a tab starts an empty conversation and closing it leaves one", async () => {
	const first = await (await fetch(`${base}/sessions`)).json();
	const created = await post("/sessions");
	assert.equal(created.status, 200);
	assert.equal(created.body.title, "New chat");
	assert.notEqual(created.body.id, first.sessions[0].id);

	const history = await (await fetch(`${base}/sessions/${created.body.id}/history`)).json();
	assert.deepEqual(history.parts, []);

	const closed = await post(`/sessions/${created.body.id}/close`);
	assert.equal(closed.status, 200);
	assert.equal(closed.body.sessions.length, 1);
	assert.equal(closed.body.sessions[0].id, first.sessions[0].id);

	const missing = await fetch(`${base}/sessions/${created.body.id}/history`);
	assert.equal(missing.status, 404);
});

test("closing the last tab replaces it instead of leaving none", async () => {
	const before = await (await fetch(`${base}/sessions`)).json();
	const closed = await post(`/sessions/${before.sessions[0].id}/close`);
	assert.equal(closed.status, 200);
	assert.equal(closed.body.sessions.length, 1);
	assert.notEqual(closed.body.sessions[0].id, before.sessions[0].id);
	assert.equal(closed.body.sessions[0].title, "New chat");
});

test("aborting an idle tab succeeds", async () => {
	const { sessions } = await (await fetch(`${base}/sessions`)).json();
	const aborted = await post(`/sessions/${sessions[0].id}/abort`);
	assert.equal(aborted.status, 200);
	assert.equal(aborted.body.ok, true);
});
