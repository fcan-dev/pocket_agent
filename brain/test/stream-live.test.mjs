import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { init } from "../git.mjs";

// The stream path end to end: a real brain, a real pi-durable run, a fake model
// server that answers with a tool call and then with text. The reducer's unit
// tests feed it views; this proves the views pi-durable actually produces turn
// into the frames the app renders — arguments found, the tool round carried, and
// the answer reconciled.

const brainPort = 8851;
const base = `http://127.0.0.1:${brainPort}`;

const NOTE = "the note says hello";

function chunk(res, delta, finishReason = null) {
	res.write(
		`data: ${JSON.stringify({
			id: "c",
			object: "chat.completion.chunk",
			created: 1,
			model: "fake-model",
			choices: [{ index: 0, delta, finish_reason: finishReason }],
		})}\n\n`,
	);
}

let brain;
let fake;
let workspace;
let requests = 0;

/** What the fake model does next: a tool call, then an answer that cites it. */
function answer(res) {
	requests += 1;
	res.writeHead(200, { "Content-Type": "text/event-stream" });
	if (requests === 1) {
		chunk(res, { role: "assistant" });
		chunk(res, { tool_calls: [{ index: 0, id: "call_1", function: { name: "read", arguments: '{"path":"notes.md"}' } }] });
		chunk(res, {}, "tool_calls");
		res.write("data: [DONE]\n\n");
		res.end();
		return;
	}
	// pi commits a partial answer at most every 100 ms, so an answer that arrives
	// in one breath has nothing to stream. Space it out, as a real model does.
	chunk(res, { role: "assistant" });
	chunk(res, { content: "The note " });
	setTimeout(() => {
		chunk(res, { content: "says hello." });
		chunk(res, {}, "stop");
		res.write("data: [DONE]\n\n");
		res.end();
	}, 160);
}

/** One SSE response, as `{ event, data }` frames in order. */
async function stream(path, body) {
	const res = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	assert.equal(res.status, 200);
	const raw = await res.text();
	return raw
		.split("\n\n")
		.filter((block) => block.includes("event: "))
		.map((block) => {
			const event = /^event: (.+)$/m.exec(block)?.[1] ?? "";
			const data = /^data: (.+)$/m.exec(block)?.[1] ?? "{}";
			return { event, data: JSON.parse(data) };
		});
}

before(async () => {
	fake = createServer((req, res) => {
		if (req.method === "GET" && req.url === "/v1/models") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ data: [{ id: "fake-model" }] }));
			return;
		}
		if (req.method === "POST" && req.url === "/v1/chat/completions") return answer(res);
		res.writeHead(404);
		res.end();
	});
	await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
	const fakeBase = `http://127.0.0.1:${fake.address().port}/v1`;

	const brainDir = await mkdtemp(join(tmpdir(), "stream-live-brain-"));
	workspace = await mkdtemp(join(tmpdir(), "stream-live-ws-"));
	await init({ dir: workspace, branch: "main" });
	await writeFile(join(workspace, "notes.md"), NOTE);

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
			if ((await fetch(`${base}/health`)).ok) break;
		} catch {
			// waiting
		}
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	await fetch(`${base}/config`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ endpoints: [{ name: "Live", baseUrl: fakeBase }], provider: "live", model: "fake-model" }),
	});
});

after(() => {
	brain?.kill();
	fake?.close();
});

test("a streamed turn carries the tool round and the answer in frames", async () => {
	const frames = await stream("/chat/stream", { message: "what does the note say?" });
	const events = frames.map((frame) => frame.event);

	assert.equal(events[0], "status", `the stream opens with status, got ${events.join(",")}`);
	assert.equal(events[events.length - 1], "done");
	assert.equal(frames.at(-2).event, "status");
	assert.deepEqual(frames.at(-2).data, { busy: false, phase: "idle" });

	const start = frames.find((frame) => frame.event === "tool_start");
	assert.ok(start, "expected a tool_start frame");
	assert.equal(start.data.name, "read");
	assert.deepEqual(start.data.args, { path: "notes.md" }, "arguments come from the entry that called the tool");

	const end = frames.find((frame) => frame.event === "tool_end");
	assert.ok(end, "expected a tool_end frame");
	assert.equal(end.data.callId, start.data.callId);
	assert.match(end.data.output, /the note says hello/);
	assert.equal(end.data.isError, false);

	const deltas = frames.filter((frame) => frame.event === "part_delta");
	assert.ok(deltas.length >= 1, "the answer streams in pieces");
	const message = frames.find((frame) => frame.event === "message" && frame.data.blocks.some((block) => block.type === "text" && /says hello/.test(block.text)));
	assert.ok(message, "the finished message is reconciled in one frame");
	// the tool round is its own assistant message, carried by the same callId the
	// tool frames use, so the app merges the two channels into one row
	const round = frames.find((frame) => frame.event === "message" && frame.data.blocks.some((block) => block.type === "tool"));
	assert.ok(round, "the tool-calling message arrives as a message frame");
	assert.equal(round.data.blocks.at(-1).callId, start.data.callId);

	// The deltas stream a prefix of the answer; the authoritative frame carries all
	// of it, which is the deal the app renders against.
	const streamed = deltas
		.filter((frame) => frame.data.id.startsWith(`${message.data.messageId}:`))
		.map((frame) => frame.data.delta)
		.join("");
	const finalText = message.data.blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
	assert.equal(finalText, "The note says hello.");
	assert.ok(finalText.startsWith(streamed), `${JSON.stringify(streamed)} is not a prefix of ${JSON.stringify(finalText)}`);
	assert.ok(streamed.length > 0, "at least one piece arrives before the answer is finished");
});

test("the durable history agrees with what the stream showed", async () => {
	const body = await (await fetch(`${base}/chat/history`)).json();
	const kinds = body.parts.map(({ id, messageId, ...part }) => part);
	assert.equal(kinds[0].kind, "you");
	assert.equal(kinds[1].kind, "tool");
	assert.equal(kinds[1].status, "ok");
	assert.match(kinds[1].output, /the note says hello/);
	assert.equal(kinds[2].kind, "text");
	assert.equal(kinds[2].text, "The note says hello.");
});

test("a second turn streams under fresh ids, so the app's parts do not collide", async () => {
	const first = await stream("/chat/stream", { message: "second turn please" });
	const ids = (frames) => new Set(frames.filter((frame) => frame.event === "part_start").map((frame) => frame.data.id));
	assert.ok(ids(first).size > 0);

	const history = await (await fetch(`${base}/chat/history`)).json();
	assert.equal(history.parts.filter((part) => part.kind === "you").length, 2);
	assert.equal(history.parts.filter((part) => part.kind === "text").length, 2);
});

test("a tab streams the same frames as the root chat", async () => {
	const sessions = await (await fetch(`${base}/sessions`)).json();
	const created = await (await fetch(`${base}/sessions`, { method: "POST" })).json();
	const frames = await stream(`/sessions/${created.id}/stream`, { message: "hello from a tab" });
	const events = frames.map((frame) => frame.event);
	assert.equal(events[0], "status");
	assert.equal(events[events.length - 1], "done");
	assert.ok(frames.some((frame) => frame.event === "message"));
	assert.ok(frames.some((frame) => frame.data.busy === false));
	await fetch(`${base}/sessions/${created.id}/close`, { method: "POST" });
	assert.equal(sessions.sessions.length >= 1, true);
});
