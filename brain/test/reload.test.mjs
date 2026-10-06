import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSseHub, createWatcher, isIgnoredWatchPath } from "../reload.mjs";

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const makeRoot = () => mkdtempSync(join(tmpdir(), "watch-"));

test("ignores anything whose whole segment is .git", () => {
	assert.equal(isIgnoredWatchPath(".git/HEAD"), true);
	assert.equal(isIgnoredWatchPath("apps/x/.git/index"), true);
	assert.equal(isIgnoredWatchPath(".git"), true);
});

test("does not ignore a name that merely starts with .git", () => {
	assert.equal(isIgnoredWatchPath(".gitignore"), false);
	assert.equal(isIgnoredWatchPath("apps/x/.gitignore"), false);
});

test("fires once for a burst of writes", async () => {
	const root = makeRoot();
	const seen = [];
	const watcher = createWatcher({ root, debounceMs: 80, onChange: (p) => seen.push(p) });
	writeFileSync(join(root, "a.txt"), "1");
	writeFileSync(join(root, "b.txt"), "2");
	writeFileSync(join(root, "c.txt"), "3");
	await delay(400);
	watcher.close();
	assert.equal(seen.length, 1, `expected 1 coalesced event, saw ${seen.length}`);
});

test("stays silent for writes under .git", async () => {
	const root = makeRoot();
	mkdirSync(join(root, ".git"), { recursive: true });
	const seen = [];
	const watcher = createWatcher({ root, debounceMs: 80, onChange: (p) => seen.push(p) });
	writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/canvas");
	writeFileSync(join(root, ".git", "index"), "binary");
	await delay(400);
	watcher.close();
	assert.equal(seen.length, 0, `expected no events, saw ${seen}`);
});

test("survives a missing root", async () => {
	const watcher = createWatcher({ root: "/definitely/not/here", debounceMs: 50, onChange: () => {} });
	await delay(50);
	watcher.close();
});

test("shutting down stops events", async () => {
	const root = makeRoot();
	const seen = [];
	const watcher = createWatcher({ root, debounceMs: 50, onChange: () => seen.push(1) });
	watcher.close();
	writeFileSync(join(root, "after.txt"), "x");
	await delay(300);
	assert.equal(seen.length, 0);
});

// --- SSE hub ---

function fakeResponse() {
	const chunks = [];
	return {
		chunks,
		writableEnded: false,
		setHeader() {},
		writeHead() {},
		write(chunk) {
			chunks.push(chunk);
			return true;
		},
		end() {
			this.writableEnded = true;
		},
		on(event, handler) {
			if (event === "close") this._onClose = handler;
		},
	};
}

test("subscribe sends an opening comment and receives broadcasts", () => {
	const hub = createSseHub();
	const res = fakeResponse();
	hub.subscribe(res);
	assert.equal(hub.size, 1);
	assert.match(res.chunks[0], /^: connected/);

	hub.broadcast("reload", { path: "index.html" });
	const last = res.chunks.at(-1);
	assert.match(last, /^event: reload/);
	assert.match(last, /data: \{"path":"index.html"\}/);
	assert.match(last, /\n\n$/);
});

test("a closed subscriber is dropped", () => {
	const hub = createSseHub();
	const res = fakeResponse();
	hub.subscribe(res);
	res._onClose?.();
	assert.equal(hub.size, 0);
	hub.broadcast("reload", {});
	assert.equal(res.chunks.length, 1, "no broadcast after close");
});

test("a first write into a new nested directory reports the file, not its ancestors", async () => {
	const root = makeRoot();
	mkdirSync(join(root, "apps", "weather"), { recursive: true });
	const seen = [];
	const watcher = createWatcher({ root, debounceMs: 80, onChange: (p) => seen.push(p) });
	writeFileSync(join(root, "apps", "weather", "index.html"), "<html>");
	await delay(400);
	watcher.close();
	assert.equal(seen.length, 1, `expected 1 event, saw ${JSON.stringify(seen)}`);
	assert.equal(seen[0], join("apps", "weather", "index.html"));
});
