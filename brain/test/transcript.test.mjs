import assert from "node:assert/strict";
import test from "node:test";
import { ARG_LIMIT, MISSING_RESULT_TEXT, OUTPUT_LIMIT, capText, summarizeArgs, toParts } from "../transcript.mjs";

// The transcript the app renders: pi-durable entries folded into ordered parts.
// Pure, so the pairing and truncation rules are pinned without a model or a server.

test("summarizeArgs keeps short values and collapses long strings", () => {
	const long = "x".repeat(ARG_LIMIT + 50);
	assert.deepEqual(summarizeArgs({ path: "a.kt", content: long }), {
		path: "a.kt",
		content: `<${long.length} chars>`,
	});
});

test("summarizeArgs collapses long strings inside an array of edit blocks", () => {
	const old = "y".repeat(ARG_LIMIT + 1);
	assert.deepEqual(summarizeArgs({ edits: [{ oldText: old, newText: "short" }] }), {
		edits: [{ oldText: `<${old.length} chars>`, newText: "short" }],
	});
});

test("capText leaves short text alone", () => {
	assert.deepEqual(capText("hello", 100), { text: "hello", truncated: false });
});

test("capText keeps the head and tail with a marker", () => {
	const value = "a".repeat(60) + "b".repeat(60);
	const capped = capText(value, 40);
	assert.equal(capped.truncated, true);
	assert.ok(capped.text.startsWith("a".repeat(20)), capped.text);
	assert.ok(capped.text.endsWith("b".repeat(20)), capped.text);
	assert.match(capped.text, /truncated 80 chars/);
});

test("toParts folds user, thinking, text and tool call/result into ordered parts", () => {
	const long = "z".repeat(ARG_LIMIT + 10);
	const entries = [
		{ id: 1, kind: "pi.user" },
		{ id: 2, kind: "pi.assistant" },
		{ id: 3, kind: "pi.tool-result" },
	];
	const contributions = [
		[{ role: "user", content: "hello", timestamp: 1 }],
		[
			{
				role: "assistant",
				content: [
					{ type: "thinking", thinking: "let me look" },
					{ type: "text", text: "I'll edit it." },
					{ type: "toolCall", id: "c1", name: "edit", arguments: { path: "a.kt", edits: [{ oldText: long, newText: "short" }] } },
				],
			},
		],
		[
			{
				role: "toolResult",
				toolCallId: "c1",
				toolName: "edit",
				content: [{ type: "text", text: "Successfully replaced 1 block(s) in a.kt." }],
				details: { diff: "@@ -1 +1 @@\n-a\n+b" },
				isError: false,
			},
		],
	];

	assert.deepEqual(toParts(entries, contributions), [
		{ id: "u:1", kind: "you", text: "hello" },
		{ id: "a:2:0", kind: "thinking", messageId: "a:2", text: "let me look" },
		{ id: "a:2:1", kind: "text", messageId: "a:2", text: "I'll edit it." },
		{
			id: "t:c1",
			kind: "tool",
			messageId: "a:2",
			callId: "c1",
			name: "edit",
			args: { path: "a.kt", edits: [{ oldText: `<${long.length} chars>`, newText: "short" }] },
			status: "ok",
			output: "Successfully replaced 1 block(s) in a.kt.",
			diff: "@@ -1 +1 @@\n-a\n+b",
			isError: false,
		},
	]);
});

test("toParts marks a tool call with no result as an error, like pi-durable", () => {
	const entries = [
		{ id: 1, kind: "pi.assistant" },
		{ id: 2, kind: "pi.assistant" },
	];
	const contributions = [
		[{ role: "assistant", content: [{ type: "toolCall", id: "gone", name: "read", arguments: { path: "x" } }] }],
		[{ role: "assistant", content: [{ type: "text", text: "next" }] }],
	];
	const parts = toParts(entries, contributions);
	const tool = parts.find((p) => p.kind === "tool");
	assert.equal(tool.status, "error");
	assert.equal(tool.isError, true);
	assert.equal(tool.output, MISSING_RESULT_TEXT);
});

test("toParts truncates a large tool output", () => {
	const entries = [{ id: 1, kind: "pi.assistant" }, { id: 2, kind: "pi.tool-result" }];
	const contributions = [
		[{ role: "assistant", content: [{ type: "toolCall", id: "c", name: "bash", arguments: { command: "yes" } }] }],
		[
			{
				role: "toolResult",
				toolCallId: "c",
				toolName: "bash",
				content: [{ type: "text", text: "q".repeat(OUTPUT_LIMIT + 100) }],
				isError: false,
			},
		],
	];
	const part = toParts(entries, contributions).find((p) => p.kind === "tool");
	assert.equal(part.truncated, true);
	assert.match(part.output, /truncated 100 chars/);
});

test("toParts ignores bookkeeping entries", () => {
	const entries = [
		{ id: 1, kind: "pi.system" },
		{ id: 2, kind: "pi.compaction" },
	];
	const contributions = [
		[{ role: "system", content: "" }],
		[{ role: "user", content: "a summary is not something the user said" }],
	];
	assert.deepEqual(toParts(entries, contributions), []);
});
