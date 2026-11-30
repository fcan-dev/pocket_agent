import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { builtinModels, builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { ENV_BY_PROVIDER, NO_KEY_PROVIDERS } from "../providers.mjs";

const pi = builtinModels();
const piProviders = pi.getProviders().map((provider) => provider.id);

// Spawns a real brain (no model call involved) to pin the shape of the two
// endpoints the shell's settings dialog and chat stream consume.

let child;
const port = 8834;
const base = `http://127.0.0.1:${port}`;

before(async () => {
	const brainDir = await mkdtemp(join(tmpdir(), "providers-brain-"));
	const workspace = await mkdtemp(join(tmpdir(), "providers-ws-"));
	child = spawn(process.execPath, ["server.mjs"], {
		cwd: new URL("..", import.meta.url).pathname,
		env: { ...process.env, PORT: String(port), BRAIN_DIR: brainDir, WORKSPACE: workspace },
		stdio: "ignore",
	});
	for (let i = 0; i < 60; i++) {
		try {
			if ((await fetch(`${base}/health`)).ok) return;
		} catch {
			// waiting
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error("brain never became healthy");
});

after(() => child?.kill());

test("every pi provider knows its env var, and the map knows no provider pi lacks", () => {
	// The brain hands a saved key to a built-in provider through that provider's
	// own env var. When pi renames a provider or adds one, the map goes stale in
	// silence and the model answers "no key" — so pin both directions.
	const ids = builtinProviders().map((provider) => provider.id);
	const missing = ids.filter((id) => !ENV_BY_PROVIDER[id] && !NO_KEY_PROVIDERS.includes(id));
	assert.deepEqual(missing, [], `pi 1.7 providers with no env var: ${missing.join(", ")}`);
	const stale = Object.keys(ENV_BY_PROVIDER).filter((id) => !ids.includes(id));
	assert.deepEqual(stale, [], `providers the map names that pi no longer has: ${stale.join(", ")}`);
});

test("GET /providers lists every built-in pi provider, in pi's order", async () => {
	const res = await fetch(`${base}/providers`);
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.deepEqual(body.providers, piProviders);
});

test("GET /models returns pi's catalog for a built-in provider", async () => {
	const res = await fetch(`${base}/models?provider=openai`);
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.deepEqual(
		body.models,
		pi.getModels("openai").map((model) => model.id),
	);
	const nvidia = await (await fetch(`${base}/models?provider=nvidia`)).json();
	assert.deepEqual(
		nvidia.models,
		pi.getModels("nvidia").map((model) => model.id),
	);
	assert.ok(nvidia.models.length > 0);
});

test("POST /chat/stream answers a bad run with error and done frames", async () => {
	// No API key configured in this brain: the run fails, and the stream must
	// still terminate with an `error` frame followed by `done`.
	const res = await fetch(`${base}/chat/stream`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ message: "hello", provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test-not-real" }),
	});
	assert.equal(res.status, 200);
	assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
	const raw = await res.text();
	const frames = raw
		.split("\n\n")
		.map((chunk) => chunk.split("\n").filter((l) => l.startsWith("event: ")).map((l) => l.slice(7))[0])
		.filter(Boolean);
	assert.ok(frames.includes("error"), `expected an error frame in: ${JSON.stringify(frames)}`);
	assert.equal(frames[frames.length - 1], "done");
});
