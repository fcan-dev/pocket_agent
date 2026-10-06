import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { contentTypeFor, parseManifest, resolveCanvasPath } from "../canvas.mjs";

test("resolves a normal file inside the root", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/index.html"), "/root/index.html");
});

test("resolves a directory request to its index.html", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/apps/weather/"), "/root/apps/weather/index.html");
	assert.equal(resolveCanvasPath("/root", "/canvas"), "/root/index.html");
});

test("refuses traversal out of the root", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/../../etc/passwd"), null);
	assert.equal(resolveCanvasPath("/root", "/canvas/..%2f..%2fetc/passwd"), null);
});

test("refuses any path touching .git", () => {
	assert.equal(resolveCanvasPath("/root", "/canvas/.git/config"), null);
	assert.equal(resolveCanvasPath("/root", "/canvas/apps/x/.git/HEAD"), null);
	assert.equal(resolveCanvasPath("/root", "/canvas/.gitignore"), null);
});

test("maps content types", () => {
	assert.equal(contentTypeFor("a.html"), "text/html; charset=utf-8");
	assert.equal(contentTypeFor("a.js"), "text/javascript; charset=utf-8");
	assert.equal(contentTypeFor("a.css"), "text/css; charset=utf-8");
	assert.equal(contentTypeFor("a.unknown"), "text/plain; charset=utf-8");
});

// --- manifest parsing ---
// The agent writes canvas.json unattended, so one bad entry must never blank the canvas.

test("parses a well formed manifest", () => {
	const { items } = parseManifest(JSON.stringify({ items: [{ id: "clock", kind: "webview", title: "Clock", size: "2x1" }] }));
	assert.deepEqual(items, [{ id: "clock", kind: "webview", title: "Clock", size: "2x1" }]);
});

test("defaults kind to webview and title to the id", () => {
	const { items } = parseManifest(JSON.stringify({ items: [{ id: "clock" }] }));
	assert.equal(items[0].kind, "webview");
	assert.equal(items[0].title, "clock");
});

test("keeps an unknown kind, so the shell can show a placeholder", () => {
	const { items } = parseManifest(JSON.stringify({ items: [{ id: "gauge", kind: "native-gauge" }] }));
	assert.equal(items[0].kind, "native-gauge");
});

test("drops an entry with no usable id", () => {
	const { items } = parseManifest(JSON.stringify({ items: [{ kind: "webview" }, { id: "" }, { id: "../../etc" }, { id: "ok" }] }));
	assert.deepEqual(items.map((i) => i.id), ["ok"]);
});

test("keeps the first of a duplicate id", () => {
	const { items } = parseManifest(JSON.stringify({ items: [{ id: "a", title: "first" }, { id: "a", title: "second" }] }));
	assert.equal(items.length, 1);
	assert.equal(items[0].title, "first");
});

test("falls back to 1x1 for an unknown size", () => {
	const { items } = parseManifest(JSON.stringify({ items: [{ id: "a", size: "9x9" }] }));
	assert.equal(items[0].size, "1x1");
});

test("a malformed manifest is an empty canvas, not an error", () => {
	assert.deepEqual(parseManifest("{not json").items, []);
	assert.deepEqual(parseManifest("null").items, []);
	assert.deepEqual(parseManifest(JSON.stringify({ items: "nope" })).items, []);
	assert.deepEqual(parseManifest(JSON.stringify({ items: [null, 7, "x"] })).items, []);
});

// --- integration: the real server, with a temp canvas dir ---

let child;
let base;
let canvasDir;

async function waitForHealth(url, attempts = 60) {
	for (let i = 0; i < attempts; i++) {
		try {
			const res = await fetch(`${url}/health`);
			if (res.ok) return true;
		} catch {
			// not up yet
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error("brain never became healthy");
}

before(async () => {
	canvasDir = await mkdtemp(join(tmpdir(), "canvas-"));
	await writeFile(join(canvasDir, "index.html"), "<html><body>hi</body></html>");
	await mkdir(join(canvasDir, ".git"), { recursive: true });
	await writeFile(join(canvasDir, ".git", "config"), "SECRET_REMOTE_URL");

	const brainDir = await mkdtemp(join(tmpdir(), "braindata-"));
	const workspace = await mkdtemp(join(tmpdir(), "workspace-"));
	// A fixed port per file. These ranges used to be random and overlapping, so
	// two files could pick the same port when the suite runs in parallel: one brain
	// lost the bind, and the other file's tests then talked to the wrong canvas.
	const port = 8831;
	base = `http://127.0.0.1:${port}`;

	child = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env: {
			...process.env,
			PORT: String(port),
			CANVAS_DIR: canvasDir,
			WORKSPACE: workspace,
			BRAIN_DIR: brainDir,
		},
		stdio: "ignore",
	});
	await waitForHealth(base);
});

after(() => {
	child?.kill();
});

test("serves a canvas file with no-store", async () => {
	const res = await fetch(`${base}/canvas/index.html`);
	assert.equal(res.status, 200);
	assert.equal(res.headers.get("cache-control"), "no-store");
	assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
	assert.match(await res.text(), /hi/);
});

test("serves the directory index", async () => {
	const res = await fetch(`${base}/canvas/`);
	assert.equal(res.status, 200);
});

test("returns 404 for the git config, and never leaks it", async () => {
	const res = await fetch(`${base}/canvas/.git/config`);
	assert.equal(res.status, 404);
	const body = await res.text();
	assert.ok(!body.includes("SECRET_REMOTE_URL"), "must not leak the remote url");
});

test("returns 404 for traversal", async () => {
	const res = await fetch(`${base}/canvas/../../brain/config.json`);
	assert.equal(res.status, 404);
});
