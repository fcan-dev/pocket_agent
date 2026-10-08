import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { fetchModels, registerCustomEndpoints, slugify } from "../providers.mjs";

test("slugify turns a name into a stable provider id", () => {
	assert.equal(slugify("Local Mac"), "local-mac");
	assert.equal(slugify("llama.cpp server"), "llama-cpp-server");
	assert.equal(slugify("  "), "endpoint");
});

test("registerCustomEndpoints registers a provider with its baseUrl and models", () => {
	const models = createModels();
	registerCustomEndpoints(models, [
		{ name: "Local Mac", baseUrl: "http://192.168.1.50:8080/v1", models: ["my-model-q4_k_m"] },
	]);
	const provider = models.getProvider("local-mac");
	assert.ok(provider, "provider is registered under the slug");
	const list = models.getModels("local-mac");
	assert.deepEqual(
		list.map((m) => m.id),
		["my-model-q4_k_m"],
	);
	const entry = list[0];
	assert.equal(entry.api, "openai-completions");
	assert.equal(entry.provider, "local-mac");
	assert.equal(entry.baseUrl, "http://192.168.1.50:8080/v1");
	assert.ok(entry.contextWindow > 0);
});

test("registerCustomEndpoints is a sync: removed endpoints disappear", () => {
	const models = createModels();
	registerCustomEndpoints(models, [{ name: "One", baseUrl: "http://a/v1", models: ["m1"] }]);
	registerCustomEndpoints(models, [{ name: "Two", baseUrl: "http://b/v1", models: ["m2"] }]);
	assert.equal(models.getProvider("one"), undefined);
	assert.ok(models.getProvider("two"));
});

test("registerCustomEndpoints tolerates an endpoint that reports no models yet", () => {
	const models = createModels();
	registerCustomEndpoints(models, [{ name: "Fresh", baseUrl: "http://c/v1" }]);
	assert.ok(models.getProvider("fresh"));
	assert.deepEqual(models.getModels("fresh"), []);
});

test("fetchModels reads an OpenAI-shaped /models endpoint", async () => {
	const server = createServer((req, res) => {
		if (req.url === "/models") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ data: [{ id: "ggml-model" }, { id: "other" }] }));
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((r) => server.listen(0, "127.0.0.1", r));
	const port = server.address().port;
	try {
		assert.deepEqual(await fetchModels(`http://127.0.0.1:${port}`), ["ggml-model", "other"]);
	} finally {
		server.close();
	}
});

test("fetchModels throws when the server is unreachable", async () => {
	await assert.rejects(() => fetchModels("http://127.0.0.1:1/v1", 500));
});
