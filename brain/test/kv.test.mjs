import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createWidgetStore, listItemIds } from "../kv.mjs";

function makeRoot(...ids) {
	const root = mkdtempSync(join(tmpdir(), "kv-"));
	writeFileSync(
		join(root, "canvas.json"),
		JSON.stringify({ items: ids.map((id) => ({ id, kind: "webview" })) }),
	);
	return root;
}

const store = (root) => createWidgetStore({ file: join(root, "kv.json"), root });

test("lists the ids the manifest declares", () => {
	assert.deepEqual(listItemIds(makeRoot("clock", "notes")).sort(), ["clock", "notes"]);
});

test("lists nothing when there is no manifest", () => {
	assert.deepEqual(listItemIds("/definitely/not/here"), []);
});

test("sets and gets a value for a known item", () => {
	const s = store(makeRoot("clock"));
	s.set("clock", "zone", "Europe/Istanbul");
	assert.deepEqual(s.get("clock"), { zone: "Europe/Istanbul" });
});

test("keeps items isolated", () => {
	const s = store(makeRoot("clock", "notes"));
	s.set("clock", "k", "a");
	s.set("notes", "k", "b");
	assert.deepEqual(s.get("clock"), { k: "a" });
	assert.deepEqual(s.get("notes"), { k: "b" });
});

test("removes a key without touching the rest", () => {
	const s = store(makeRoot("clock"));
	s.set("clock", "a", 1);
	s.set("clock", "b", 2);
	s.remove("clock", "a");
	assert.deepEqual(s.get("clock"), { b: 2 });
});

test("refuses an id that is not in the manifest", () => {
	const s = store(makeRoot("clock"));
	assert.throws(() => s.set("nope", "a", 1), /unknown item/);
	assert.throws(() => s.get("nope"), /unknown item/);
	assert.throws(() => s.remove("nope", "a"), /unknown item/);
});

test("refuses an item that has left the manifest", () => {
	const root = makeRoot("clock");
	const s = store(root);
	s.set("clock", "a", 1);
	writeFileSync(join(root, "canvas.json"), JSON.stringify({ items: [] }));
	assert.throws(() => s.get("clock"), /unknown item/);
});

test("survives a corrupt store file", () => {
	const root = makeRoot("clock");
	writeFileSync(join(root, "kv.json"), "{not json");
	assert.deepEqual(store(root).get("clock"), {});
});

test("persists across instances", () => {
	const root = makeRoot("clock");
	store(root).set("clock", "zone", "UTC");
	assert.deepEqual(store(root).get("clock"), { zone: "UTC" });
});
