import assert from "node:assert/strict";
import test from "node:test";
import { createStreamState, freshStreamPrefix, messageBlocks, seedView, sseFrame, viewFrames } from "../stream.mjs";

// pi 1.5 removed the agent event stream: a client reads the conversation view.
// These tests hand the reducer successive views, exactly as `conversation.watch()`
// delivers them, and pin the frames the app renders.

const assistantEntry = (id, { text, thinking, tools = [], stopReason } = {}) => {
	const content = [];
	if (thinking !== undefined) content.push({ type: "thinking", thinking });
	if (text !== undefined) content.push({ type: "text", text });
	for (const tool of tools) content.push({ type: "toolCall", id: tool.id, name: tool.name, arguments: tool.arguments ?? {} });
	return { id, kind: "pi.assistant", model: [{ role: "assistant", content, ...(stopReason ? { stopReason } : {}) }] };
};

const userEntry = (id, text) => ({ id, kind: "pi.user", model: [{ role: "user", content: text }] });

const toolResultEntry = (id, callId, text, isError = false) => ({
	id,
	kind: "pi.tool-result",
	model: [{ role: "toolResult", toolCallId: callId, toolName: "read", content: [{ type: "text", text }], isError }],
});

const view = (entries, live) => ({ entries, docs: live ? { "pi.live": live } : {} });

const events = (frames) => frames.map((frame) => frame.event);

test("sseFrame emits one event line, one data line, one blank line", () => {
	assert.equal(sseFrame("delta", { kind: "text", delta: "hi" }), 'event: delta\ndata: {"kind":"text","delta":"hi"}\n\n');
});

test("messageBlocks reads thinking, text and tool calls in order", () => {
	assert.deepEqual(
		messageBlocks({
			content: [
				{ type: "thinking", thinking: "hmm" },
				{ type: "text", text: "hello" },
				{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a" } },
			],
		}),
		[
			{ type: "thinking", text: "hmm" },
			{ type: "text", text: "hello" },
			{ type: "tool", callId: "c1", name: "read", args: { path: "a" }, status: "running" },
		],
	);
});

test("a tool call on a message that failed is already an error, not left running", () => {
	const blocks = messageBlocks({ stopReason: "error", content: [{ type: "toolCall", id: "c1", name: "write", arguments: { path: "x" } }] });
	assert.equal(blocks.length, 1);
	assert.equal(blocks[0].status, "error");
	assert.match(blocks[0].output, /failed before this tool ran/i);
});

test("attaching does not replay history the app already has", () => {
	const state = createStreamState("s1");
	const frames = seedView(
		view([userEntry(1, "hello"), assistantEntry(2, { text: "an older answer" })], { run: undefined }),
		state,
	);
	assert.deepEqual(frames, []);
	assert.deepEqual(events(viewFrames(view([userEntry(1, "hello"), assistantEntry(2, { text: "an older answer" })], {}), state)), []);
});

test("a generation already in flight is seeded, and keeps its id for the deltas that follow", () => {
	const state = createStreamState();
	const running = view([], { run: { taskId: 1, inputs: [], turns: 0 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "half" }] } } });
	assert.deepEqual(seedView(running, state), [
		{ event: "part_start", data: { id: "m1:0", kind: "thinking", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:0", delta: "hm" } },
		{ event: "part_start", data: { id: "m1:1", kind: "text", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:1", delta: "half" } },
	]);

	const more = viewFrames(running, state);
	assert.deepEqual(more, []); // nothing changed, so nothing is re-sent

	const grown = viewFrames(view([], { run: { taskId: 1, inputs: [], turns: 0 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "half a sentence" }] } } }), state);
	assert.deepEqual(grown, [{ event: "part_delta", data: { id: "m1:1", delta: " a sentence" } }]);
});

test("a new block starts its own part; tool-call arguments are not streamed", () => {
	const state = createStreamState();
	seedView(view([], {}), state);
	const frames = viewFrames(
		view([], {
			run: { taskId: 1, inputs: [], turns: 0 },
			generation: {
				attempt: 1,
				message: {
					role: "assistant",
					content: [{ type: "text", text: "look" }, { type: "toolCall", id: "c1", name: "read", arguments: { path: "a" } }],
				},
			},
		}),
		state,
	);
	assert.deepEqual(frames, [
		{ event: "part_start", data: { id: "m1:0", kind: "text", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:0", delta: "look" } },
		{ event: "status", data: { busy: true, phase: "responding" } },
	]);

	const moreArgs = viewFrames(
		view([], {
			run: { taskId: 1, inputs: [], turns: 0 },
			generation: {
				attempt: 1,
				message: {
					role: "assistant",
					content: [{ type: "text", text: "look" }, { type: "toolCall", id: "c1", name: "read", arguments: { path: "a-longer-path" } }],
				},
			},
		}),
		state,
	);
	assert.deepEqual(moreArgs, []);
});

test("the entry that ends a streamed message reuses its id, so parts are reconciled not duplicated", () => {
	const state = createStreamState();
	seedView(view([], {}), state);
	viewFrames(view([], { run: { taskId: 1, inputs: [], turns: 0 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "text", text: "part" }] } } }), state);

	const frames = viewFrames(
		view([assistantEntry(7, { text: "the real answer", thinking: "thoughts" })], { run: { taskId: 1, inputs: [], turns: 1 } }),
		state,
	);
	assert.deepEqual(frames, [
		{
			event: "message",
			data: {
				messageId: "m1",
				blocks: [
					{ type: "thinking", text: "thoughts" },
					{ type: "text", text: "the real answer" },
				],
			},
		},
		// the answer landed and no attempt is in flight: thinking, still busy until the run settles
		{ event: "status", data: { busy: true, phase: "thinking" } },
	]);
});

test("a later turn does not reuse the previous turn's part ids", () => {
	const first = createStreamState("s1");
	const second = createStreamState("s2");
	const streamOne = (state) =>
		viewFrames(view([], { run: { taskId: 1, inputs: [], turns: 0 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "text", text: "one" }] } } }), state);
	const one = streamOne(first);
	const two = streamOne(second);
	assert.equal(one[0].data.id, "s1:m1:0");
	assert.equal(one[0].data.messageId, "s1:m1");
	assert.equal(two[0].data.id, "s2:m1:0");

	const nextTurn = viewFrames(
		view([assistantEntry(9, { text: "one" })], { run: { taskId: 1, inputs: [], turns: 1 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "text", text: "two" }] } } }),
		first,
	);
	assert.deepEqual(events(nextTurn), ["message", "part_start", "part_delta"]);
	assert.equal(nextTurn[0].data.messageId, "s1:m1");
	assert.equal(nextTurn[1].data.messageId, "s1:m2");
	assert.equal(nextTurn[1].data.id, "s1:m2:0");
	assert.match(freshStreamPrefix(), /^s[0-9a-z]+$/);
});

test("a tool round becomes tool_start, tool_delta and tool_end frames", () => {
	const state = createStreamState();
	seedView(view([assistantEntry(3, { text: "reading", tools: [{ id: "c1", name: "read", arguments: { path: "notes.md" } }] })], { run: { taskId: 1, inputs: [], turns: 1 } }), state);

	const frames = viewFrames(
		view([assistantEntry(3, { text: "reading", tools: [{ id: "c1", name: "read", arguments: { path: "notes.md" } }] })], {
			run: { taskId: 1, inputs: [], turns: 1 },
			tools: [{ callId: "c1", name: "read", status: "running", output: "line 1\n" }],
		}),
		state,
	);
	assert.deepEqual(frames, [
		{ event: "tool_start", data: { callId: "c1", name: "read", args: { path: "notes.md" } } },
		{ event: "tool_delta", data: { callId: "c1", output: { append: "line 1\n" } } },
		{ event: "status", data: { busy: true, phase: "responding" } },
	]);

	const appended = viewFrames(
		view([assistantEntry(3, { text: "reading", tools: [{ id: "c1", name: "read", arguments: { path: "notes.md" } }] })], {
			run: { taskId: 1, inputs: [], turns: 1 },
			tools: [{ callId: "c1", name: "read", status: "running", output: "line 1\nline 2\n" }],
		}),
		state,
	);
	assert.deepEqual(appended, [{ event: "tool_delta", data: { callId: "c1", output: { append: "line 2\n" } } }]);

	const rewritten = viewFrames(
		view([assistantEntry(3, { text: "reading", tools: [{ id: "c1", name: "read", arguments: { path: "notes.md" } }] })], {
			run: { taskId: 1, inputs: [], turns: 1 },
			tools: [{ callId: "c1", name: "read", status: "running", output: "replaced" }],
		}),
		state,
	);
	assert.deepEqual(rewritten, [{ event: "tool_delta", data: { callId: "c1", output: { set: "replaced" } } }]);

	const entries = [
		assistantEntry(3, { text: "reading", tools: [{ id: "c1", name: "read", arguments: { path: "notes.md" } }] }),
		toolResultEntry(4, "c1", "the file"),
	];
	const ended = viewFrames(view(entries, { run: { taskId: 1, inputs: [], turns: 1 }, tools: [{ callId: "c1", name: "read", status: "done", entry: 4 }] }), state);
	assert.deepEqual(ended, [
		{ event: "tool_end", data: { callId: "c1", name: "read", output: "the file", isError: false, truncated: false } },
		// the round is over and the next attempt has not started: back to thinking
		{ event: "status", data: { busy: true, phase: "thinking" } },
	]);
});

test("a tool that ends with no result entry is an error frame", () => {
	const state = createStreamState();
	seedView(view([], {}), state);
	const frames = viewFrames(view([], { tools: [{ callId: "c2", name: "read", status: "done" }] }), state);
	assert.deepEqual(
		frames.filter((frame) => frame.event === "tool_end"),
		[{ event: "tool_end", data: { callId: "c2", name: "read", output: "Tool failed without a result.", isError: true, truncated: false } }],
	);
});

test("a tool already running at attach is adopted where it stands, not restarted", () => {
	const state = createStreamState();
	const running = view(
		[assistantEntry(3, { tools: [{ id: "c1", name: "bash", arguments: { command: "ls" } }] })],
		{ run: { taskId: 1, inputs: [], turns: 1 }, tools: [{ callId: "c1", name: "bash", status: "running", output: "already\n" }] },
	);
	assert.deepEqual(seedView(running, state), []);

	const more = viewFrames(view(running.entries, { run: { taskId: 1, inputs: [], turns: 1 }, tools: [{ callId: "c1", name: "bash", status: "running", output: "already\nmore\n" }] }), state);
	assert.deepEqual(more, [{ event: "tool_delta", data: { callId: "c1", output: { append: "more\n" } } }]);
});

test("status frames follow the run, and only when it changes", () => {
	const state = createStreamState();
	seedView(view([], { run: { taskId: 1, inputs: [], turns: 0 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "text", text: "hi" }] } } }), state);
	assert.deepEqual(events(viewFrames(view([], { run: { taskId: 1, inputs: [], turns: 0 }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "text", text: "hi" }] } } }), state)), []);

	const idle = viewFrames(view([assistantEntry(5, { text: "hi" })], {}), state);
	assert.deepEqual(
		idle.filter((frame) => frame.event === "status"),
		[{ event: "status", data: { busy: false, phase: "idle" } }],
	);
	// the same view twice sends nothing: the reducer only ever reports a difference
	assert.deepEqual(events(viewFrames(view([assistantEntry(5, { text: "hi" })], {}), state)), []);
});

test("a run that ended without an answer is reported once, and a stale one at attach is not", () => {
	const failed = view([], { runFailure: { taskId: 12, inputs: [], reason: "model_error", detail: "401: Missing Authentication header" } });
	const late = createStreamState();
	seedView(view([], {}), late);
	assert.deepEqual(
		viewFrames(failed, late).filter((frame) => frame.event === "error"),
		[{ event: "error", data: { error: "run unanswered", reason: "model_error", detail: "401: Missing Authentication header" } }],
	);
	assert.deepEqual(viewFrames(failed, late), []);

	const attached = createStreamState();
	seedView(failed, attached);
	assert.deepEqual(viewFrames(failed, attached), []);
});

test("tool call ids are scoped per attachment, as the app's part list keys on them", () => {
	const first = createStreamState("s1");
	const second = createStreamState("s2");
	const start = (state) => viewFrames(view([], { tools: [{ callId: "call_0", name: "read", status: "running" }] }), state).find((frame) => frame.event === "tool_start");
	assert.equal(start(first).data.callId, "s1:call_0");
	assert.equal(start(second).data.callId, "s2:call_0");
});
