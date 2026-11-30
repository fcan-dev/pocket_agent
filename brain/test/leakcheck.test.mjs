import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { refusal, scanTree, shapeScan } from "../leakcheck.mjs";

// Two guards in one file: the push guard, which knows the exact strings the phone
// was given, and the bundle check, which only knows what a key looks like. The
// first protects a user's repo; the second protects a fork's build.

const tree = async (files) => {
	const dir = await mkdtemp(join(tmpdir(), "leak-"));
	for (const [path, content] of Object.entries(files)) {
		const target = join(dir, path);
		await mkdir(join(target, ".."), { recursive: true });
		await writeFile(target, content);
	}
	return dir;
};

test("a pasted key is found and named", async () => {
	const dir = await tree({ "notes.md": "my key is sk-abcdefghij0123456789 thanks\n", "clean.md": "nothing" });
	const { leaks, skipped } = scanTree(dir, [
		{ name: "model key", value: "sk-abcdefghij0123456789" },
		{ name: "repo token", value: "ghp_abcdefghijklmnopqrstuvwx" },
	]);
	assert.deepEqual(leaks, [{ path: "notes.md", names: ["model key"] }]);
	assert.deepEqual(skipped, []);
	const sentence = refusal({ leaks, skipped });
	assert.match(sentence, /Refusing to push/);
	assert.match(sentence, /notes\.md \(model key\)/);
});

test("an empty secret list guards nothing, and says so by finding nothing", async () => {
	const dir = await tree({ "notes.md": "sk-abcdefghij0123456789" });
	assert.deepEqual(scanTree(dir, []).leaks, []);
});

test("a file too big to read is reported as unchecked, not as clean", async () => {
	const dir = await tree({ "huge.txt": "x".repeat(300) });
	const { leaks, skipped } = scanTree(dir, [{ name: "model key", value: "x".repeat(300) }], { maxFileBytes: 100 });
	assert.deepEqual(leaks, []);
	assert.deepEqual(skipped, ["huge.txt"]);
	assert.match(refusal({ leaks, skipped }), /Not checked: huge\.txt/);
});

test("a build about to ship is checked for keys by shape alone", async () => {
	const dir = await tree({
		"assets/brain/main.mjs": "const key = 'github_pat_11ABCDEFG0abcdefghij0123456789';",
		"assets/brain/ok.mjs": "config.apiKey from the user",
	});
	const hits = shapeScan(dir);
	assert.equal(hits.length, 1, JSON.stringify(hits));
	assert.equal(hits[0].what, "GitHub token");
	assert.ok(hits[0].path.endsWith("main.mjs"));
});

test("the shape check does not trip over the words around a key", async () => {
	const dir = await tree({
		"README.md": "Set POCKET_MODEL_KEY to your OpenAI key, usually sk-... long enough to matter.",
		"test/fake.mjs": 'const token = "sk-live"; const other = "ghp_short";',
	});
	assert.deepEqual(shapeScan(dir), []);
});
