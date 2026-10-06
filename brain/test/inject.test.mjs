import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { injectReloadClient } from "../canvas.mjs";

const SCRIPT = '<script src="/canvas/reload.js"></script>';

test("injects immediately before the closing body tag", () => {
	const out = injectReloadClient("<html><body><h1>hi</h1></body></html>");
	assert.ok(out.includes(`${SCRIPT}</body>`), out);
});

test("injects once, not twice", () => {
	const once = injectReloadClient("<html><body></body></html>");
	assert.equal(injectReloadClient(once), once);
});

test("handles an uppercase body tag", () => {
	const out = injectReloadClient("<HTML><BODY>x</BODY></HTML>");
	assert.ok(out.includes(SCRIPT), out);
});

test("appends when there is no closing body tag", () => {
	const out = injectReloadClient("<h1>fragment</h1>");
	assert.ok(out.trimEnd().endsWith(SCRIPT), out);
});

test("does not touch content without html", () => {
	assert.equal(injectReloadClient(""), SCRIPT);
});

// --- integration: only html responses are rewritten ---

let child;
let base;

before(async () => {
	const canvasDir = await mkdtemp(join(tmpdir(), "inject-canvas-"));
	await writeFile(join(canvasDir, "page.html"), "<html><body>page</body></html>");
	await writeFile(join(canvasDir, "data.json"), '{"reload":"/canvas/reload.js"}');
	const brainDir = await mkdtemp(join(tmpdir(), "inject-brain-"));
	const workspace = await mkdtemp(join(tmpdir(), "inject-ws-"));
	const port = 8900 + Math.floor(Math.random() * 90);
	base = `http://127.0.0.1:${port}`;

	child = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env: { ...process.env, PORT: String(port), CANVAS_DIR: canvasDir, WORKSPACE: workspace, BRAIN_DIR: brainDir },
		stdio: "ignore",
	});
	for (let i = 0; i < 60; i++) {
		try {
			if ((await fetch(`${base}/health`)).ok) break;
		} catch {
			// keep waiting
		}
		await new Promise((r) => setTimeout(r, 200));
	}
});

after(() => child?.kill());

test("an html response carries the reload client", async () => {
	const res = await fetch(`${base}/canvas/page.html`);
	const body = await res.text();
	assert.ok(body.includes(SCRIPT), body);
	assert.ok(body.includes("</body>"));
});

test("a json response is untouched", async () => {
	const res = await fetch(`${base}/canvas/data.json`);
	const body = await res.text();
	assert.equal(body, '{"reload":"/canvas/reload.js"}');
});
