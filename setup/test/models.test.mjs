import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { PROVIDERS, providerById } from "../src/providers.mjs";
import { fetchModelIds } from "../src/models.mjs";
import { chooseProvider, chooseModel } from "../src/choose.mjs";

async function api(t, handler) {
	const seen = [];
	const server = createServer((req, res) => {
		seen.push({ url: req.url, auth: req.headers.authorization ?? "", key: req.headers["x-api-key"] ?? "" });
		const { status = 200, body } = handler(req);
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(body));
	});
	await new Promise((r) => server.listen(0, "127.0.0.1", r));
	t.after(() => server.close());
	return { base: `http://127.0.0.1:${server.address().port}`, seen };
}

test("the list has a local option and a default per provider", () => {
	assert.ok(PROVIDERS.some((p) => p.id === "local" && p.needsKey === false));
	assert.equal(providerById("openrouter").defaultModel, "openrouter/openai/gpt-5-mini");
	assert.equal(providerById("nope"), undefined);
});

test("openrouter's catalogue is public", async (t) => {
	const { base } = await api(t, () => ({ body: { data: [{ id: "openrouter/openai/gpt-5-mini" }, { id: "openrouter/anthropic/claude-sonnet-4" }] } }));
	const ids = await fetchModelIds("openrouter", { baseUrl: base, fetchImpl: (u, o) => fetch(u, o) });
	assert.deepEqual(ids, ["openrouter/openai/gpt-5-mini", "openrouter/anthropic/claude-sonnet-4"]);
});

test("openai sends the key, local does not need one", async (t) => {
	const { base, seen } = await api(t, () => ({ body: { data: [{ id: "gpt-5-mini" }] } }));
	await fetchModelIds("openai", { key: "sk-x", baseUrl: base, fetchImpl: (u, o) => fetch(u, o) });
	assert.equal(seen[0].auth, "Bearer sk-x");

	const local = await api(t, () => ({ body: { data: [{ id: "qwen3-coder" }] } }));
	const ids = await fetchModelIds("local", { baseUrl: local.base, fetchImpl: (u, o) => fetch(u, o) });
	assert.deepEqual(ids, ["qwen3-coder"]);
	assert.match(local.seen[0].url, /\/models$/);
});

test("a provider that cannot list models falls back to typing", async (t) => {
	const ids = await fetchModelIds("mistral", { key: "k", fetchImpl: () => Promise.reject(new Error("no")) });
	assert.equal(ids, null);
});

test("provider pick by number, or by id", async () => {
	const asked = [];
	const ctx = { isTTY: true, ask: async (q) => (asked.push(q), "2"), log: { say() {}, warn() {} } };
	const openai = await chooseProvider(ctx);
	assert.equal(openai.id, "openai");

	const typed = await chooseProvider({ ...ctx, ask: async () => "groq" });
	assert.equal(typed.id, "groq");
});

test("model pick from the fetched list, by number", async () => {
	const ctx = { isTTY: true, ask: async (_q, d) => d, log: { say() {}, warn() {} } };
	const model = await chooseModel(ctx, {
		provider: "openrouter",
		models: ["openrouter/openai/gpt-5-mini", "openrouter/anthropic/claude-sonnet-4"],
	});
	assert.equal(model, "openrouter/openai/gpt-5-mini");
});

test("model pick falls back to the default when nothing can be listed", async () => {
	const ctx = { isTTY: true, ask: async () => "", log: { say() {}, warn() {} } };
	assert.equal(await chooseModel(ctx, { provider: "openrouter", models: null }), "openrouter/openai/gpt-5-mini");
});
