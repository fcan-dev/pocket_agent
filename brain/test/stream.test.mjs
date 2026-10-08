import assert from "node:assert/strict";
import test from "node:test";
import {
	assistantText,
	assistantThinking,
	authoritative,
	createStreamState,
	needsCorrection,
	sseFrame,
	toStreamEvents,
} from "../stream.mjs";

const entry = (text, thinking) => {
	const content = [];
	if (thinking) content.push({ type: "thinking", thinking });
	if (text) content.push({ type: "text", text });
	return { kind: "pi.assistant", model: [{ role: "assistant", content }] };
};

test("sseFrame emits one event line, one data line, one blank line", () => {
	assert.equal(sseFrame("delta", { kind: "text", delta: "hi" }), 'event: delta\ndata: {"kind":"text","delta":"hi"}\n\n');
});

test("assistantText reads string and part content", () => {
	assert.equal(assistantText({ content: "plain" }), "plain");
	assert.equal(
		assistantText({ content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "hello" }, { type: "toolCall", input: {} }] }),
		"hello",
	);
	assert.equal(assistantText(undefined), "");
});

test("assistantThinking reads only thinking parts", () => {
	assert.equal(
		assistantThinking({ content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "hello" }] }),
		"hmm",
	);
	assert.equal(assistantThinking({ content: "plain" }), "");
});

test("text and thinking deltas become delta frames and accumulate", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[
			{
				type: "message_update",
				usage: {},
				changes: [
					{ type: "thinking_start", contentIndex: 0, block: { type: "thinking", thinking: "" } },
					{ type: "thinking_delta", contentIndex: 0, delta: "let me " },
					{ type: "text_start", contentIndex: 1, block: { type: "text", text: "" } },
					{ type: "text_delta", contentIndex: 1, delta: "hi" },
					{ type: "text_delta", contentIndex: 1, delta: " there" },
				],
			},
		],
		state,
	);
	assert.deepEqual(frames, [
		{ event: "delta", data: { kind: "thinking", delta: "let me " } },
		{ event: "delta", data: { kind: "text", delta: "hi" } },
		{ event: "delta", data: { kind: "text", delta: " there" } },
	]);
	assert.equal(state.sent.text, "hi there");
	assert.equal(state.sent.thinking, "let me ");
});

test("a tool-call delta is not streamed to the shell", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[{ type: "message_update", usage: {}, changes: [{ type: "toolcall_delta", contentIndex: 2, path: ["input", "cmd"], delta: "ls" }] }],
		state,
	);
	assert.deepEqual(frames, []);
});

test("a start event carrying initial content streams it", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[{ type: "message_update", usage: {}, changes: [{ type: "text_start", contentIndex: 0, block: { type: "text", text: "seed" } }] }],
		state,
	);
	assert.deepEqual(frames, [{ event: "delta", data: { kind: "text", delta: "seed" } }]);
});

test("consecutive assistant messages are separated in the streamed text", () => {
	const state = createStreamState();
	toStreamEvents(
		[{ type: "message_update", usage: {}, changes: [{ type: "text_delta", contentIndex: 0, delta: "first" }] }],
		state,
	);
	const frames = toStreamEvents(
		[
			{
				type: "message_update",
				usage: {},
				changes: [
					{ type: "text_start", contentIndex: 0, block: { type: "text", text: "" } },
					{ type: "text_delta", contentIndex: 0, delta: "second" },
				],
			},
		],
		state,
	);
	assert.deepEqual(frames[0], { event: "delta", data: { kind: "text", delta: "\n\n" } });
	assert.equal(state.sent.text, "first\n\nsecond");
});

test("no correction when the transcript matches what streamed", () => {
	const state = createStreamState();
	toStreamEvents(
		[
			{ type: "message_update", usage: {}, changes: [{ type: "text_delta", contentIndex: 0, delta: "hello" }] },
			{ type: "message_end", entry: entry("hello", undefined) },
		],
		state,
	);
	assert.equal(needsCorrection(state), false);
});

test("correction fires when the final message replaced the partial", () => {
	const state = createStreamState();
	toStreamEvents(
		[
			{ type: "message_update", usage: {}, changes: [{ type: "text_delta", contentIndex: 0, delta: "partial" }] },
			{ type: "message_end", entry: entry("the real answer", "thoughts") },
		],
		state,
	);
	assert.equal(needsCorrection(state), true);
	assert.deepEqual(authoritative(state), { text: "the real answer", thinking: "thoughts" });
});

test("a tool-only turn in between does not leave a stray separator in the transcript", () => {
	const state = createStreamState();
	toStreamEvents(
		[
			{ type: "message_update", usage: {}, changes: [{ type: "text_delta", contentIndex: 0, delta: "checking" }] },
			{ type: "message_end", entry: entry("checking", undefined) },
			{ type: "message_end", entry: entry(undefined, undefined) }, // tool round, no text
			{
				type: "message_update",
				usage: {},
				changes: [
					{ type: "text_start", contentIndex: 0, block: { type: "text", text: "" } },
					{ type: "text_delta", contentIndex: 0, delta: "done" },
				],
			},
			{ type: "message_end", entry: entry("done", undefined) },
		],
		state,
	);
	assert.deepEqual(authoritative(state), { text: "checking\n\ndone", thinking: "" });
});
