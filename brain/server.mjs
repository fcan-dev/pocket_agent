// Pocket Agent brain — a pi-durable harness behind a tiny local HTTP server.
// Runs on the phone inside Termux:  node server.mjs
//
// Endpoints:
//   GET  /health          -> { ok, provider, model }
//   POST /config          -> { provider, model, apiKey }  (persisted to config.json)
//   POST /chat            -> { message, provider?, model?, apiKey? } -> { reply }
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { cerebrasProvider } from "@earendil-works/pi-ai/providers/cerebras";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { fireworksProvider } from "@earendil-works/pi-ai/providers/fireworks";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { groqProvider } from "@earendil-works/pi-ai/providers/groq";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { togetherProvider } from "@earendil-works/pi-ai/providers/together";
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const ctx = BACKGROUND_CONTEXT;
const CONFIG_PATH = new URL("./config.json", import.meta.url).pathname;
const DB_PATH = new URL("./session.sqlite", import.meta.url).pathname;
const PID_PATH = new URL("./brain.pid", import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 8787);
const STARTED_AT = Date.now();

/** provider id -> env var the built-in provider factory reads. */
const ENV_BY_PROVIDER = {
	openai: "OPENAI_API_KEY",
	anthropic: "ANTHROPIC_API_KEY",
	google: "GEMINI_API_KEY",
	openrouter: "OPENROUTER_API_KEY",
	groq: "GROQ_API_KEY",
	deepseek: "DEEPSEEK_API_KEY",
	mistral: "MISTRAL_API_KEY",
	xai: "XAI_API_KEY",
	together: "TOGETHER_API_KEY",
	fireworks: "FIREWORKS_API_KEY",
	cerebras: "CEREBRAS_API_KEY",
};

const FACTORIES = [
	openaiProvider,
	anthropicProvider,
	googleProvider,
	openrouterProvider,
	groqProvider,
	deepseekProvider,
	mistralProvider,
	xaiProvider,
	togetherProvider,
	fireworksProvider,
	cerebrasProvider,
];

const DEFAULT_CONFIG = { provider: "openai", model: "gpt-4o-mini", apiKey: "" };

function loadConfig() {
	try {
		return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
	} catch {
		return { ...DEFAULT_CONFIG };
	}
}

function saveConfig(config) {
	writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

/** Point the provider's env var at the key we were given, so auth resolves. */
function applyKey(provider, apiKey) {
	const envVar = ENV_BY_PROVIDER[provider];
	if (envVar && apiKey) process.env[envVar] = apiKey;
}

let config = loadConfig();
applyKey(config.provider, config.apiKey);

const models = createModels();
for (const factory of FACTORIES) models.setProvider(factory());

const harness = await Harness.open(await openNodeSqliteStorage(DB_PATH), { models, registry: createRegistry() }, ctx);
const root = await harness.root(ctx, {
	agent: { model: { provider: config.provider, modelId: config.model } },
});
harness.resume();

/** The submission's `answer` is an entry id; pull the text out of that entry. */
function entryText(entry) {
	const message = entry?.model?.[0];
	if (!message) return "";
	const content = message.content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) return content.map((part) => part?.text ?? "").join("");
	return "";
}

async function ask(message) {
	const settled = await (await root.submit({ type: "input", content: message }, ctx)).wait(ctx);
	if (settled.status !== "done") {
		// `detail` carries the provider's own error (e.g. "401: Missing Authentication header").
		return { error: `run ${settled.status}`, reason: settled.reason ?? null, detail: settled.detail ?? null };
	}
	const page = await root.entries({}, 50, undefined, ctx);
	const entry = page.items.find((e) => e.id === settled.answer) ?? page.items.find((e) => e.kind === "pi.assistant");
	return { reply: entryText(entry) };
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
			if (raw.length > 1_000_000) reject(new Error("body too large"));
		});
		req.on("end", () => resolve(raw));
		req.on("error", reject);
	});
}

function send(res, code, body) {
	const json = JSON.stringify(body);
	res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(json) });
	res.end(json);
}

const server = createServer(async (req, res) => {
	try {
		if (req.method === "GET" && req.url === "/health") {
			return send(res, 200, {
				ok: true,
				bundled: true,
				node: process.version,
				pid: process.pid,
				uptimeMs: Date.now() - STARTED_AT,
				provider: config.provider,
				model: config.model,
				keySet: Boolean(config.apiKey),
			});
		}

		if (req.method === "POST" && req.url === "/config") {
			const body = JSON.parse((await readBody(req)) || "{}");
			config = { ...config, ...body };
			saveConfig(config);
			applyKey(config.provider, config.apiKey);
			await root.configure({ model: { provider: config.provider, modelId: config.model } }, ctx);
			return send(res, 200, { ok: true, provider: config.provider, model: config.model });
		}

		if (req.method === "POST" && req.url === "/chat") {
			const body = JSON.parse((await readBody(req)) || "{}");
			if (body.provider || body.model || body.apiKey) {
				config = {
					...config,
					provider: body.provider ?? config.provider,
					model: body.model ?? config.model,
					apiKey: body.apiKey ?? config.apiKey,
				};
				saveConfig(config);
				applyKey(config.provider, config.apiKey);
				await root.configure({ model: { provider: config.provider, modelId: config.model } }, ctx);
			}
			const result = await ask(String(body.message ?? ""));
			return send(res, result.error ? 500 : 200, result);
		}

		send(res, 404, { error: "not found" });
	} catch (error) {
		send(res, 500, { error: error instanceof Error ? error.message : String(error) });
	}
});

server.listen(PORT, "127.0.0.1", () => {
	// The app reads this to reap a brain left over from a previous launch.
	try {
		writeFileSync(PID_PATH, String(process.pid));
	} catch {
		// not fatal
	}
	console.log(`pocket-agent brain listening on http://127.0.0.1:${PORT}`);
	console.log(`provider=${config.provider} model=${config.model} key=${config.apiKey ? "set" : "MISSING"}`);
});
