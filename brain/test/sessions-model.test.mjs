import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { clipTitle, loadBook, phaseFromLive, saveBook, withRoot } from "../sessions.mjs";

test("phaseFromLive ignores a failure that outlives the run, and a parked call is still thinking", () => {
	// pi 1.5 keeps `runFailure` in pi.live until the next run starts, and a tool
	// may park (`sleeping`, `waiting`) instead of running. Neither is work the
	// model is doing now.
	assert.equal(phaseFromLive({ runFailure: { taskId: "t", reason: "model_error" } }), "idle");
	assert.equal(phaseFromLive({ run: { taskId: "t" }, tools: [{ status: "sleeping" }] }), "thinking");
	assert.equal(phaseFromLive({ run: { taskId: "t" }, tools: [{ status: "waiting" }] }), "thinking");
	assert.equal(phaseFromLive({ run: { taskId: "t" }, tools: [{ status: "pending" }] }), "responding");
});

test("clipTitle keeps a short line and caps a long one", () => {
	assert.equal(clipTitle("  fix the\nscroll  "), "fix the scroll");
	assert.equal(clipTitle(""), "");
	assert.equal(clipTitle("x".repeat(28)), "x".repeat(28));
	assert.equal(clipTitle("x".repeat(29)), `${"x".repeat(27)}…`);
});

test("phaseFromLive is idle until a run exists", () => {
	assert.equal(phaseFromLive(undefined), "idle");
	assert.equal(phaseFromLive({}), "idle");
	assert.equal(phaseFromLive({ run: { taskId: "t" } }), "thinking");
});

test("phaseFromLive follows the newest block", () => {
	const run = { taskId: "t" };
	assert.equal(
		phaseFromLive({ run, generation: { message: { content: [{ type: "thinking", thinking: "hmm" }] } } }),
		"thinking",
	);
	assert.equal(
		phaseFromLive({
			run,
			generation: { message: { content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "hi" }] } },
		}),
		"responding",
	);
	assert.equal(
		phaseFromLive({ run, generation: { message: { content: [{ type: "toolCall", id: "c" }] } } }),
		"responding",
	);
	assert.equal(phaseFromLive({ run, tools: [{ status: "running" }] }), "responding");
});

test("an empty book starts on the root conversation and a closed root stays closed", async () => {
	const dir = await mkdtemp(join(tmpdir(), "sessions-book-"));
	const path = join(dir, "sessions.json");
	assert.deepEqual(withRoot(loadBook(path), "1"), {
		active: "1",
		sessions: [{ id: "1", title: "Chat", titled: false }],
	});
	const closed = { active: "2", sessions: [{ id: "2", title: "New chat", titled: false }] };
	saveBook(path, closed);
	assert.deepEqual(withRoot(loadBook(path), "1"), closed);
	assert.match(await readFile(path, "utf8"), /"id": "2"/);
});
