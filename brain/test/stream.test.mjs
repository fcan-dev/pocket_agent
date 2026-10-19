import assert from "node:assert/strict";
import test from "node:test";
import { createStreamState, freshStreamPrefix, messageBlocks, seedPartial, sseFrame, toStreamEvents } from "../stream.mjs";

const entry = (text, thinking, tools = []) => {
	const content = [];
	if (thinking) content.push({ type: "thinking", thinking });
	if (text) content.push({ type: "text", text });
	for (const tool of tools) content.push({ type: "toolCall", id: tool.id, name: tool.name, arguments: tool.arguments ?? {} });
	return { kind: "pi.assistant", model: [{ role: "assistant", content }] };
};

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

test("text and thinking changes become part frames under one message id", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[
			{
				type: "message_update",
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
		{ event: "part_start", data: { id: "m1:0", kind: "thinking", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:0", delta: "let me " } },
		{ event: "part_start", data: { id: "m1:1", kind: "text", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:1", delta: "hi" } },
		{ event: "part_delta", data: { id: "m1:1", delta: " there" } },
	]);
});

test("a tool-call delta is not streamed to the app", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[{ type: "message_update", changes: [{ type: "toolcall_delta", contentIndex: 2, path: ["input", "cmd"], delta: "ls" }] }],
		state,
	);
	assert.deepEqual(frames, []);
});

test("a text_start carrying initial content streams it", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[{ type: "message_update", changes: [{ type: "text_start", contentIndex: 0, block: { type: "text", text: "seed" } }] }],
		state,
	);
	assert.deepEqual(frames, [
		{ event: "part_start", data: { id: "m1:0", kind: "text", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:0", delta: "seed" } },
	]);
});

test("message_end reconciles the open message and starts a new one next time", () => {
	const state = createStreamState();
	toStreamEvents([{ type: "message_update", changes: [{ type: "text_delta", contentIndex: 0, delta: "partial" }] }], state);
	const first = toStreamEvents([{ type: "message_end", entry: entry("the real answer", "thoughts") }], state);
	assert.deepEqual(first, [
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
	]);

	const second = toStreamEvents([{ type: "message_end", entry: entry("second", undefined) }], state);
	assert.equal(second[0].data.messageId, "m2");
});

test("a message_end for a tool result is not a message frame", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[{ type: "message_end", entry: { kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c" }] } }],
		state,
	);
	assert.deepEqual(frames, []);
});

test("tool execution becomes tool_start, tool_delta and tool_end frames", () => {
	const state = createStreamState();
	const frames = toStreamEvents(
		[
			{ type: "tool_execution_start", toolCallId: "c1", toolName: "bash", args: { command: "npm test" } },
			{ type: "tool_execution_update", toolCallId: "c1", toolName: "bash", output: { append: "ok\n" } },
			{ type: "tool_execution_update", toolCallId: "c1", toolName: "bash", output: { trimStart: 2, append: "1\n" } },
			{
				type: "tool_execution_end",
				toolCallId: "c1",
				toolName: "bash",
				entry: {
					kind: "pi.tool-result",
					model: [{ role: "toolResult", toolCallId: "c1", toolName: "bash", content: [{ type: "text", text: "ok" }], isError: false }],
				},
			},
		],
		state,
	);
	assert.deepEqual(frames, [
		{ event: "tool_start", data: { callId: "c1", name: "bash", args: { command: "npm test" } } },
		{ event: "tool_delta", data: { callId: "c1", output: { append: "ok\n" } } },
		{ event: "tool_delta", data: { callId: "c1", output: { trimStart: 2, append: "1\n" } } },
		{ event: "tool_end", data: { callId: "c1", name: "bash", output: "ok", isError: false, truncated: false } },
	]);
});

test("a tool that ended without a result is an error frame", () => {
	const state = createStreamState();
	const frames = toStreamEvents([{ type: "tool_execution_end", toolCallId: "c2", toolName: "read" }], state);
	assert.deepEqual(frames, [
		{ event: "tool_end", data: { callId: "c2", name: "read", output: "Tool failed without a result.", isError: true, truncated: false } },
	]);
});

test("a later turn does not reuse the previous turn's part ids", () => {
	const first = createStreamState("s1");
	const second = createStreamState("s2");
	const start = (state, text) =>
		toStreamEvents(
			[{ type: "message_update", changes: [{ type: "text_start", contentIndex: 0, block: { type: "text", text } }] }],
			state,
		);
	const a = start(first, "one");
	const b = start(second, "two");
	assert.equal(a[0].data.id, "s1:m1:0");
	assert.equal(a[0].data.messageId, "s1:m1");
	assert.equal(b[0].data.id, "s2:m1:0");
	assert.notEqual(a[0].data.id, b[0].data.id);

	const tool = (state) =>
		toStreamEvents([{ type: "tool_execution_start", toolCallId: "call_0", toolName: "read", args: {} }], state);
	assert.equal(tool(first)[0].data.callId, "s1:call_0");
	assert.equal(tool(second)[0].data.callId, "s2:call_0");

	const ended = toStreamEvents(
		[{ type: "message_end", entry: entry(undefined, undefined, [{ id: "call_0", name: "read" }]) }],
		createStreamState("s3"),
	);
	assert.equal(ended[0].data.messageId, "s3:m1");
	assert.equal(ended[0].data.blocks[0].callId, "s3:call_0");
	assert.match(freshStreamPrefix(), /^s[0-9a-z]+$/);
});

test("seedPartial emits the in-flight blocks under one message id", () => {
	const state = createStreamState();
	const frames = seedPartial({ content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "half" }] }, state);
	assert.deepEqual(frames, [
		{ event: "part_start", data: { id: "m1:0", kind: "thinking", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:0", delta: "hm" } },
		{ event: "part_start", data: { id: "m1:1", kind: "text", messageId: "m1" } },
		{ event: "part_delta", data: { id: "m1:1", delta: "half" } },
	]);
	// the resumed message keeps its id when its deltas and end arrive
	const more = toStreamEvents([{ type: "message_update", changes: [{ type: "text_delta", contentIndex: 1, delta: "!" }] }], state);
	assert.deepEqual(more, [{ event: "part_delta", data: { id: "m1:1", delta: "!" } }]);
});
