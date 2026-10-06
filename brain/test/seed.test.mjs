import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ensureCanvasSeeded } from "../canvas.mjs";

const STARTER = new URL("../starter", import.meta.url).pathname;
const makeRoot = () => mkdtempSync(join(tmpdir(), "seed-"));

test("seeds the starter when index.html is absent", () => {
	const root = makeRoot();
	const result = ensureCanvasSeeded(root, STARTER);
	assert.equal(result.seeded, true);
	assert.ok(existsSync(join(root, "index.html")));
	assert.ok(result.files.includes("index.html"));
});

test("never overwrites an existing board", () => {
	const root = makeRoot();
	writeFileSync(join(root, "index.html"), "<html>mine</html>");
	const result = ensureCanvasSeeded(root, STARTER);
	assert.ok(!result.files.includes("index.html"), "must not rewrite the board");
	assert.equal(readFileSync(join(root, "index.html"), "utf8"), "<html>mine</html>");
});

test("creates the root when it does not exist", () => {
	const root = join(makeRoot(), "nested", "canvas");
	const result = ensureCanvasSeeded(root, STARTER);
	assert.equal(result.seeded, true);
	assert.ok(existsSync(join(root, "index.html")));
});

test("is idempotent", () => {
	const root = makeRoot();
	ensureCanvasSeeded(root, STARTER);
	const again = ensureCanvasSeeded(root, STARTER);
	assert.equal(again.seeded, false);
});

test("seeds a canvas manifest", () => {
	const root = makeRoot();
	ensureCanvasSeeded(root, STARTER);
	assert.ok(existsSync(join(root, "canvas.json")));
	assert.deepEqual(JSON.parse(readFileSync(join(root, "canvas.json"), "utf8")), { items: [] });
});

test("the seeded board carries no em-dash", () => {
	const root = makeRoot();
	ensureCanvasSeeded(root, STARTER);
	const html = readFileSync(join(root, "index.html"), "utf8");
	assert.ok(!html.includes("\u2014"), "no em-dash in the board");
});
