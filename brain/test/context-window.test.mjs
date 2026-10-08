import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { fetchContextWindow, registerCustomEndpoints } from "../providers.mjs";

// A local endpoint's real context window decides how much the model may answer
// before pi-durable sees stopReason "length" and ends the run. These pin the
// probe and the model record it feeds.

test("fetchContextWindow reads llama.cpp's n_ctx from /props", async () => {
	const fake = createServer((req, res) => {
		if (req.method === "GET" && req.url === "/props") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ default_generation_settings: { n_ctx: 65536 } }));
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((r) => fake.listen(0, "127.0.0.1", r));
	const baseUrl = `http://127.0.0.1:${fake.address().port}/v1`;
	try {
		assert.equal(await fetchContextWindow(baseUrl), 65536);
	} finally {
		fake.close();
	}
});

test("fetchContextWindow is undefined for a server without /props", async () => {
	const fake = createServer((_req, res) => {
		res.writeHead(404);
		res.end();
	});
	await new Promise((r) => fake.listen(0, "127.0.0.1", r));
	const baseUrl = `http://127.0.0.1:${fake.address().port}/v1`;
	try {
		assert.equal(await fetchContextWindow(baseUrl), undefined);
	} finally {
		fake.close();
	}
});

test("a registered endpoint's model carries the probed context and a matching cap", () => {
	const models = createModels();
	registerCustomEndpoints(models, [
		{ name: "Local", baseUrl: "http://x/v1", models: ["m"], contextWindow: 65536 },
	]);
	const [model] = models.getModels("local");
	assert.equal(model.contextWindow, 65536);
	assert.equal(model.maxTokens, 65536 - 4096);
});

test("an endpoint without a probe keeps the fallback window and derives the cap", () => {
	const models = createModels();
	registerCustomEndpoints(models, [{ name: "Local", baseUrl: "http://x/v1", models: ["m"] }]);
	const [model] = models.getModels("local");
	assert.equal(model.contextWindow, 32768);
	// The 4096 cap made pi-durable end the run mid-task; the cap must now be the
	// room the window leaves for an answer.
	assert.equal(model.maxTokens, 32768 - 4096);
});
