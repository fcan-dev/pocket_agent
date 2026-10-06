import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createWidgetStore, listWidgetSlugs } from "../kv.mjs";

function makeApps(...slugs) {
	const appsDir = join(mkdtempSync(join(tmpdir(), "apps-")), "apps");
	mkdirSync(appsDir, { recursive: true });
	for (const slug of slugs) {
		mkdirSync(join(appsDir, slug), { recursive: true });
		writeFileSync(join(appsDir, slug, "app.json"), JSON.stringify({ name: slug }));
	}
	return appsDir;
}

const store = (appsDir) =>
	createWidgetStore({ file: join(appsDir, "..", "kv.json"), appsDir });

test("lists only directories that carry an app.json", () => {
	const appsDir = makeApps("weather", "timer");
	mkdirSync(join(appsDir, "not-a-widget"), { recursive: true });
	assert.deepEqual(listWidgetSlugs(appsDir).sort(), ["timer", "weather"]);
});

test("lists nothing when there is no apps directory", () => {
	assert.deepEqual(listWidgetSlugs("/definitely/not/here"), []);
});

test("sets and gets a value for a known widget", () => {
	const s = store(makeApps("weather"));
	s.set("weather", "city", "Ankara");
	assert.deepEqual(s.get("weather"), { city: "Ankara" });
});

test("keeps widgets isolated", () => {
	const s = store(makeApps("weather", "timer"));
	s.set("weather", "city", "Ankara");
	s.set("timer", "city", "Nowhere");
	assert.deepEqual(s.get("weather"), { city: "Ankara" });
	assert.deepEqual(s.get("timer"), { city: "Nowhere" });
});

test("removes a key without touching the rest", () => {
	const s = store(makeApps("weather"));
	s.set("weather", "a", 1);
	s.set("weather", "b", 2);
	s.remove("weather", "a");
	assert.deepEqual(s.get("weather"), { b: 2 });
});

test("refuses an unknown slug", () => {
	const s = store(makeApps("weather"));
	assert.throws(() => s.set("nope", "a", 1), /unknown widget/);
	assert.throws(() => s.get("nope"), /unknown widget/);
	assert.throws(() => s.remove("nope", "a"), /unknown widget/);
});

test("refuses a widget that no longer exists", () => {
	const appsDir = makeApps("weather");
	const s = store(appsDir);
	s.set("weather", "a", 1);
	rmSync(join(appsDir, "weather"), { recursive: true, force: true });
	assert.throws(() => s.get("weather"), /unknown widget/);
});

test("survives a corrupt store file", () => {
	const appsDir = makeApps("weather");
	const file = join(appsDir, "..", "kv.json");
	writeFileSync(file, "{not json");
	const s = createWidgetStore({ file, appsDir });
	assert.deepEqual(s.get("weather"), {});
});

test("persists across instances", () => {
	const appsDir = makeApps("weather");
	store(appsDir).set("weather", "city", "Ankara");
	assert.deepEqual(store(appsDir).get("weather"), { city: "Ankara" });
});

import { rmSync } from "node:fs";
