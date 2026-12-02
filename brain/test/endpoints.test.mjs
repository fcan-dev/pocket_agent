import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { init } from "../git.mjs";

// The custom-endpoint path, end to end: a fake OpenAI-compatible model server
// (the shape llama.cpp's `server` serves) plus a real brain pointed at it.

let brain;
let fake;
const brainPort = 8841;
const base = `http://127.0.0.1:${brainPort}`;
let fakeBase;
let workspace;

function sseChunk(res, id, delta, finishReason = null) {
	res.write(
		`data: ${JSON.stringify({
			id,
			object: "chat.completion.chunk",
			created: 1,
			model: "fake-model",
			choices: [{ index: 0, delta, finish_reason: finishReason }],
		})}\n\n`,
	);
}

before(async () => {
	fake = createServer((req, res) => {
		// A llama.cpp that has not loaded a gguf yet answers its model list late, so
			// a model chosen in the same breath as the endpoint must not wait on it.
			if (req.method === "GET" && req.url === "/slow/v1/models") {
				setTimeout(() => {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ data: [{ id: "slow-model" }] }));
				}, 500);
				return;
			}
			if (req.method === "GET" && req.url === "/v1/models") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ data: [{ id: "fake-model" }] }));
			return;
		}
		if (req.method === "POST" && req.url.endsWith("/chat/completions")) {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			sseChunk(res, "c1", { role: "assistant", content: "Hello" });
			sseChunk(res, "c1", { content: " world" });
			sseChunk(res, "c1", {}, "stop");
			res.write("data: [DONE]\n\n");
			res.end();
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((r) => fake.listen(0, "127.0.0.1", r));
	fakeBase = `http://127.0.0.1:${fake.address().port}/v1`;

	const brainDir = await mkdtemp(join(tmpdir(), "endpoints-brain-"));
	workspace = await mkdtemp(join(tmpdir(), "endpoints-ws-"));
	await init({ dir: workspace, branch: "main" });
	brain = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env: {
			...process.env,
			PORT: String(brainPort),
			BRAIN_DIR: brainDir,
			WORKSPACE: workspace,
		},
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
});

after(() => {
	brain?.kill();
	fake?.close();
});

async function postJson(path, body) {
	const res = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	return { status: res.status, body: await res.json() };
}

test("probe reads the endpoint's model list", async () => {
	const { status, body } = await postJson("/endpoints/probe", { baseUrl: fakeBase });
	assert.equal(status, 200);
	assert.deepEqual(body.models, ["fake-model"]);
});

test("probe fails for an unreachable endpoint", async () => {
	const { status, body } = await postJson("/endpoints/probe", { baseUrl: "http://127.0.0.1:1/v1" });
	assert.equal(status, 502);
	assert.ok(body.error);
});

test("a saved endpoint appears in the provider list", async () => {
	const { status } = await postJson("/config", {
		endpoints: [{ name: "Local", baseUrl: fakeBase }],
	});
	assert.equal(status, 200);
	const providers = await (await fetch(`${base}/providers`)).json();
	assert.ok(providers.providers.includes("local"), `got ${JSON.stringify(providers.providers)}`);
});

test("GET /models reports the endpoint's models", async () => {
	const body = await (await fetch(`${base}/models?provider=local`)).json();
	assert.deepEqual(body.models, ["fake-model"]);
});

test("chat round-trips through the custom endpoint", async () => {
	const { status, body } = await postJson("/config", { provider: "local", model: "fake-model" });
	assert.equal(status, 200);
	const chat = await postJson("/chat", { message: "hi" });
	assert.equal(chat.status, 200, JSON.stringify(chat.body));
	assert.equal(chat.body.reply, "Hello world");
});

test("GET /chat/history maps the transcript to ordered parts", async () => {
	const body = await (await fetch(`${base}/chat/history`)).json();
	assert.deepEqual(
		body.parts.map(({ id, messageId, ...rest }) => rest),
		[
			{ kind: "you", text: "hi" },
			{ kind: "text", text: "Hello world" },
		],
	);
});

test("a model chosen before its endpoint has reported is still usable", async () => {
	const fakeSlow = `${fakeBase.replace("/v1", "")}/slow/v1`;
	const saved = await postJson("/config", {
		endpoints: [{ name: "Slow", baseUrl: fakeSlow }],
		provider: "slow",
		model: "slow-model",
	});
	assert.equal(saved.status, 200);
	const chat = await postJson("/chat", { message: "hi" });
	assert.equal(chat.status, 200, JSON.stringify(chat.body));
	assert.equal(chat.body.reply, "Hello world");
});

test("aborting an idle conversation succeeds as a no-op", async () => {
	const { status, body } = await postJson("/chat/abort", {});
	assert.equal(status, 200);
	assert.equal(body.ok, true);
});

test("prompt preview shows the built-in preamble when none is set", async () => {
	const before = await (await fetch(`${base}/config`)).json();
	const sections = before.promptPreview;
	assert.deepEqual(
		sections.map((s) => s.title),
		["preamble", "how to work with you", "how to work here", "working directory"],
	);
	assert.equal(sections[0].locked, false);
	assert.match(sections[0].text, /Pocket Agent/);
	assert.equal(sections[1].locked, true);
	assert.equal(sections[2].locked, true);
	assert.equal(sections[3].locked, true);
});

test("prompt preview teaches how to behave with the person", async () => {
	const body = await (await fetch(`${base}/config`)).json();
	const how = body.promptPreview.find((s) => s.title === "how to work with you");
	assert.ok(how, `no behaviour section in ${JSON.stringify(body.promptPreview.map((s) => s.title))}`);
	assert.equal(how.locked, true, "the behaviour section must not be editable away");
	assert.match(how.text, /answered, not built on/);
	assert.match(how.text, /waits for a yes/);
	assert.match(how.text, /name both/);
	assert.match(how.text, /this is a phone/i);
});

test("prompt preview teaches how to work on this app", async () => {
	const body = await (await fetch(`${base}/config`)).json();
	const how = body.promptPreview.find((s) => s.title === "how to work here");
	assert.ok(how, `no how-to-work section in ${JSON.stringify(body.promptPreview.map((s) => s.title))}`);
	assert.equal(how.locked, true, "the how-to-work section must not be editable away");
	assert.match(how.text, /working directory/i);
	assert.match(how.text, /re-clone/);
	assert.match(how.text, /start the task over/);
	assert.match(how.text, /GitHub Actions/);
	assert.match(how.text, /commit and push tools/);
	assert.match(how.text, /say so in chat/);
	assert.match(how.text, /cannot install/i);
	assert.match(how.text, /only when the user asks/);
	assert.match(how.text, /Git pinned at the far right/);
	assert.match(how.text, /next to Chat/);
	assert.match(how.text, /any purpose they name/);
});

test("prompt preview shows the custom prompt once set", async () => {
	await postJson("/config", { systemPrompt: "Be brief." });
	const body = await (await fetch(`${base}/config`)).json();
	assert.equal(body.promptPreview[0].text, "Be brief.");
});

test("repo status reports the unpushed commit count", async () => {
	await writeFile(join(workspace, "a.txt"), "a");
	await postJson("/repo/shell/commit", { message: "first" });
	let body = await (await fetch(`${base}/repo/shell/status`)).json();
	assert.equal(body.ahead, 1);
	await writeFile(join(workspace, "b.txt"), "b");
	await postJson("/repo/shell/commit", { message: "second" });
	body = await (await fetch(`${base}/repo/shell/status`)).json();
	assert.equal(body.ahead, 2);
});
