// Pocket Agent brain: a pi-durable harness behind a small local HTTP server.
// Runs on the phone inside the APK's bundled Node runtime.
//
// Canvas (the hot layer, served to a WebView):
//   GET    /canvas/*              static files, no dotfiles, traversal guarded
//   GET    /canvas/apps.json      widget manifests for the board
//   GET    /canvas/events         SSE reload stream
//   GET    /canvas/kv/{slug}      a widget's own key-value store
//   PUT    /canvas/kv/{slug}/{k}  set one key
//   DELETE /canvas/kv/{slug}/{k}  remove one key
//
// Repositories (the permanent layer), target is `shell` or `canvas`:
//   POST   /repo/{target}/clone   -> { url, token }
//   GET    /repo/{target}/status  -> branch, remote, changed files, unpushed commit count
//   GET    /repo/{target}/diff    -> unified diff of the working tree
//   POST   /repo/{target}/commit  -> { message }
//   POST   /repo/{target}/push    -> { token }, returns the pushed ref
//
// Everything else:
//   GET    /health                brain, model and shell repo status
//   GET    /selftest              shell and file IO check
//   GET    /providers             { providers: [...] } built-ins plus custom endpoint slugs
//   GET    /models?provider=…     { models: [...] } catalog ids, or a probe for custom endpoints
//   POST   /endpoints/probe       { baseUrl } -> { models: [...] } (502 when unreachable)
//   POST   /config                { provider, model, apiKey, repoUrl, endpoints, systemPrompt, ... }
//   GET    /chat/history          { parts: [...] } the durable transcript as ordered parts
//   POST   /chat                  { message, provider?, model?, apiKey? } -> { reply }
//   POST   /chat/stream           { message, ... } -> SSE: part_* / message / tool_* / error / done
//   POST   /chat/abort            stop the run in flight
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureCanvasSeeded, readCanvasManifest, serveCanvasRequest } from "./canvas.mjs";
import { createWidgetStore } from "./kv.mjs";
import { ensureCanvasRepo, resolveTarget } from "./repos.mjs";
import { createSseHub, createWatcher } from "./reload.mjs";
import { fetchContextWindow, fetchModels, registerCustomEndpoints, slugify } from "./providers.mjs";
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
import { createRegistry, defineExtension, Harness, section, watchEvents } from "@earendil-works/pi-durable";
import { createStreamState, seedPartial, sseFrame, toStreamEvents } from "./stream.mjs";
import { toParts } from "./transcript.mjs";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import * as repo from "./git.mjs";

const ctx = BACKGROUND_CONTEXT;

// Where the brain keeps its own state. Overridable so tests never write into the
// source tree (which is how config.json once got committed).
const DATA_DIR = process.env.BRAIN_DIR ?? dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(DATA_DIR, "config.json");
const DB_PATH = join(DATA_DIR, "session.sqlite");
const PID_PATH = join(DATA_DIR, "brain.pid");
const PORT = Number(process.env.PORT ?? 8787);
// Identifies the build this brain came from. The app compares it before deciding to
// attach to an already-running brain, so an app update never talks to an old one.
const BUILD = process.env.BRAIN_BUILD ?? "dev";
const STARTED_AT = Date.now();

// The agent's working directory. Once a repo is cloned it is the repo root, so
// "edit your own source" is just editing files here.
const WORKSPACE = process.env.WORKSPACE ?? join(DATA_DIR, "workspace");
// The hot layer: widgets and miniapps the user builds. Served over HTTP.
const CANVAS_DIR = process.env.CANVAS_DIR ?? join(DATA_DIR, "canvas");
const SHELL = process.env.SHELL_PATH ?? "/system/bin/sh";
mkdirSync(WORKSPACE, { recursive: true });
mkdirSync(CANVAS_DIR, { recursive: true });
// Seed a sane first screen once. An existing board is never overwritten.
ensureCanvasSeeded(CANVAS_DIR, join(dirname(fileURLToPath(import.meta.url)), "starter"));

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

const DEFAULT_CONFIG = {
	provider: "openai",
	model: "gpt-4o-mini",
	apiKey: "",
	repoUrl: "",
	repoToken: "",
	canvasUrl: "",
	canvasToken: "",
	systemPrompt: "",
	endpoints: [],
};

/** The instructions the user may rewrite. Replacing this does not cost the agent its bearings. */
const DEFAULT_PREAMBLE =
	"You are Pocket Agent, a coding agent running on the user's phone. " +
	"Inspect files before changing them, keep changes small and focused, and say plainly what " +
	"you changed and why. The user reviews your changes and decides whether to commit and push them.";

function loadConfig() {
	try {
		return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
	} catch {
		return { ...DEFAULT_CONFIG };
	}
}

function saveConfig(next) {
	writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2));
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

// Custom (local) endpoints: config holds what the user entered; the model lists are
// probed and kept in memory only, since they are a property of the server, not of us.
const customModels = new Map();
// The context window each endpoint reported at /props, kept in memory like the
// model list: a property of the running server, not of the user's config.
const customWindows = new Map();
const customSlugs = () => (config.endpoints ?? []).map((e) => slugify(e?.name));

function syncCustomEndpoints() {
	registerCustomEndpoints(
		models,
		(config.endpoints ?? []).map((e) => ({
			...e,
			models: customModels.get(slugify(e?.name)) ?? [],
			contextWindow: customWindows.get(slugify(e?.name)),
		})),
	);
}

async function probeEndpoint(endpoint) {
	const slug = slugify(endpoint?.name);
	try {
		customModels.set(slug, await fetchModels(endpoint.baseUrl));
	} catch {
		// Unreachable now: the list stays empty and the app can probe on demand.
	}
	// llama.cpp reports the loaded context at /props; other servers do not.
	customWindows.set(slug, await fetchContextWindow(endpoint.baseUrl));
	syncCustomEndpoints();
}

syncCustomEndpoints();
for (const endpoint of config.endpoints ?? []) void probeEndpoint(endpoint);

// The paths the agent needs to know. Device facts, not user writing: they are shown
// read-only in the app and must not be editable, so the prompt preview and the prompt
// itself read the same string.
const pathsSectionText =
	() =>
		`Your working directory is a git clone of your own source, so files under it are your own ` +
		`implementation. The canvas lives at ${CANVAS_DIR}: everything listed in its canvas.json is ` +
		`what the user sees on screen. Write there to add something the user can see immediately.`;

// How to behave on a device that cannot build itself. The agent gets a fresh
// model session every turn, so without this it re-derives the app from scratch;
// the section is locked because these are facts about the device, not user
// writing, and losing them is exactly the failure this prevents.
const howToWorkSectionText =
	() =>
		`Work from the existing working copy; it persists between sessions. Read the files you are ` +
		`about to change and build on what is already there — never re-clone the repo, discard the ` +
		`tree, or start the task over from scratch. ` +
		`There are two speeds of change. The canvas under ${CANVAS_DIR} is live: write there and the ` +
		`user sees it immediately. The Kotlin app and the brain's JavaScript are not: your edit only ` +
		`takes effect after the user commits and pushes, CI builds an APK, and the user installs it, ` +
		`so never present a build-required change as already live. ` +
		`Your tools are read, write, edit and bash. The shell is Android's /system/bin/sh, which has ` +
		`no bash, git or npm; commits and pushes happen in the app's Git screen. The user reviews ` +
		`every change and decides what is committed and pushed.`;

// What the agent is, and where it works. The preamble is the user's to rewrite; the
// paths are facts about this device and are not.
const PocketAgent = defineExtension({
	name: "pocket-agent",
	sections: [
		section("preamble", () => config.systemPrompt?.trim() || DEFAULT_PREAMBLE, { tag: false }),
		section("paths", pathsSectionText, { tag: false }),
		section("how-to-work", howToWorkSectionText, { tag: false }),
		section("cwd", (input) => input.env?.cwd),
	],
});

/** The actual prompt the model receives: the app renders this, never re-derives it. */
const promptPreview = () => [
	{ title: "preamble", text: config.systemPrompt?.trim() || DEFAULT_PREAMBLE, locked: false },
	{ title: "paths", text: pathsSectionText(), locked: true },
	{ title: "how to work here", text: howToWorkSectionText(), locked: true },
	{ title: "working directory", text: WORKSPACE, locked: true },
];

const registry = createRegistry();
registry.install(CodingTools);
registry.install(PocketAgent);

const harness = await Harness.open(
	await openNodeSqliteStorage(DB_PATH),
	{
		models,
		registry,
		env: (target) =>
			new NodeExecutionEnv({ cwd: target.cwd ?? WORKSPACE, shellPath: SHELL }),
	},
	ctx,
);
const root = await harness.root(ctx, {
	agent: { model: { provider: config.provider, modelId: config.model }, cwd: WORKSPACE },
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
			if (raw.length > 2_000_000) reject(new Error("body too large"));
		});
		req.on("end", () => resolve(raw));
		req.on("error", reject);
	});
}

function json(res, code, body) {
	const text = JSON.stringify(body);
	res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
	res.end(text);
}

function text(res, code, body) {
	res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" });
	res.end(body);
}

async function repoSummary(target) {
	const cloned = repo.isRepo(target.dir);
	const files = cloned ? await repo.status({ dir: target.dir }) : [];
	return {
		target: target.name,
		cloned,
		branch: cloned ? await repo.branchName({ dir: target.dir }) : undefined,
		configuredBranch: target.branch,
		hasRemote: cloned ? await repo.hasRemote({ dir: target.dir }) : false,
		triggersBuild: target.triggersBuild,
		files,
		ahead: cloned ? await repo.ahead({ dir: target.dir }) : 0,
	};
}

const sse = createSseHub();
const widgetStore = createWidgetStore({ file: join(DATA_DIR, "widgets.json"), root: CANVAS_DIR });
// A canvas with no remote is still a repository: local commits and history work
// with zero setup, and the first push creates the branch on the remote.
await ensureCanvasRepo(CANVAS_DIR, "canvas");
const watcher = createWatcher({
	root: CANVAS_DIR,
	onChange: (path) => sse.broadcast("reload", { path }),
});

const server = createServer(async (req, res) => {
	try {
		// The shell reads this to know which items to render.
		if (req.method === "GET" && (req.url ?? "").split("?")[0] === "/canvas/manifest.json") {
			return json(res, 200, readCanvasManifest(CANVAS_DIR));
		}

		// Live reload channel. The injected client subscribes here.
		if (req.method === "GET" && (req.url ?? "").split("?")[0] === "/canvas/events") {
			sse.subscribe(res);
			return;
		}

		// Per-widget storage, scoped by slug so one widget cannot read another's.
		const kvMatch = /^\/canvas\/kv\/([^/?]+)(?:\/([^/?]+))?$/.exec((req.url ?? "").split("?")[0]);
		if (kvMatch) {
			const slug = decodeURIComponent(kvMatch[1]);
			const key = kvMatch[2] === undefined ? undefined : decodeURIComponent(kvMatch[2]);
			try {
				if (req.method === "GET" && key === undefined) {
					return json(res, 200, { values: widgetStore.get(slug) });
				}
				if (req.method === "PUT" && key !== undefined) {
					const body = JSON.parse((await readBody(req)) || "{}");
					return json(res, 200, { values: widgetStore.set(slug, key, body.value) });
				}
				if (req.method === "DELETE" && key !== undefined) {
					widgetStore.remove(slug, key);
					return json(res, 200, { values: widgetStore.get(slug) });
				}
				return json(res, 405, { error: "method not allowed" });
			} catch (error) {
				return json(res, 404, { error: error instanceof Error ? error.message : String(error) });
			}
		}

		// Canvas files are served before anything else, since they are the hot path.
		if (serveCanvasRequest(CANVAS_DIR, req.url ?? "/", res)) return;

		if (req.method === "GET" && req.url === "/health") {
			const shell = resolveTarget("shell", { workspace: WORKSPACE, canvas: CANVAS_DIR });
			const summary = await repoSummary(shell);
			return json(res, 200, {
				ok: true,
				bundled: true,
				build: BUILD,
				node: process.version,
				pid: process.pid,
				uptimeMs: Date.now() - STARTED_AT,
				provider: config.provider,
				model: config.model,
				keySet: Boolean(config.apiKey),
				cwd: WORKSPACE,
				repoCloned: summary.cloned,
				repoBranch: summary.branch ?? null,
				repoUrl: config.repoUrl ?? "",
				changedFiles: summary.files.length,
			});
		}

		// Diagnostic: proves the execution environment (shell + file I/O) works on
		// this device, which is what the agent's read/write/edit/bash tools use.
		if (req.method === "GET" && req.url === "/selftest") {
			const env = new NodeExecutionEnv({ cwd: WORKSPACE, shellPath: SHELL });
			let output = "";
			const exec = await env.exec(
				"echo pocket-agent-shell-ok && pwd",
				{ onOutput: (chunk) => { output += chunk; } },
				ctx,
			);
			const name = `selftest-${Date.now()}.txt`;
			const wrote = await env.writeFile(name, "written by the agent environment", ctx);
			const back = await env.readTextFile(name, ctx);
			await env.remove(name, undefined, ctx);
			return json(res, 200, {
				ok: true,
				shellPath: SHELL,
				exitCode: exec.ok ? exec.value.exitCode : null,
				shellError: exec.ok ? null : String(exec.error?.message ?? exec.error),
				output: output.trim(),
				fileWrite: wrote.ok,
				fileRead: back.ok ? back.value : null,
			});
		}

		// The shell's provider dropdown. Sourced from the brain rather than the app
		// so a provider the agent adds to this file shows up with no second list to
		// keep in sync. Custom endpoints sit under the built-ins; a slug that would
		// collide with a built-in name is dropped rather than shadowing it.
		if (req.method === "GET" && req.url === "/providers") {
			const builtins = Object.keys(ENV_BY_PROVIDER);
			const customs = [...new Set(customSlugs())].filter((slug) => !builtins.includes(slug));
			return json(res, 200, { providers: [...builtins, ...customs] });
		}

		// The app probes before saving an endpoint, so an unreachable server is a
		// visible error instead of a silently dead entry.
		if (req.method === "POST" && req.url === "/endpoints/probe") {
			const body = JSON.parse((await readBody(req)) || "{}");
			try {
				return json(res, 200, { models: await fetchModels(String(body.baseUrl ?? "")) });
			} catch (error) {
				return json(res, 502, { error: error instanceof Error ? error.message : String(error) });
			}
		}

		// Model ids for a provider: the catalog for built-ins, a live probe for
		// custom endpoints (cached once it has answered).
		if (req.method === "GET" && (req.url ?? "").startsWith("/models")) {
			const provider = new URL(req.url, "http://x").searchParams.get("provider") ?? "";
			const endpoint = (config.endpoints ?? []).find((e) => slugify(e?.name) === provider);
			if (endpoint) {
				let ids = customModels.get(provider);
				if (!ids) {
					try {
						ids = await fetchModels(endpoint.baseUrl);
						customModels.set(provider, ids);
						customWindows.set(provider, await fetchContextWindow(endpoint.baseUrl));
						syncCustomEndpoints();
					} catch (error) {
						return json(res, 502, { error: error instanceof Error ? error.message : String(error) });
					}
				}
				return json(res, 200, { models: ids });
			}
			return json(res, 200, { models: models.getModels(provider).map((m) => m.id) });
		}

		if (req.method === "GET" && req.url === "/config") {
			return json(res, 200, {
				provider: config.provider,
				model: config.model,
				systemPrompt: config.systemPrompt ?? "",
				endpoints: config.endpoints ?? [],
				promptPreview: promptPreview(),
				// The canvas lane's backup remote, so the repo tab can show and edit it.
				canvasUrl: config.canvasUrl ?? "",
				canvasToken: config.canvasToken ?? "",
			});
		}

		if (req.method === "POST" && req.url === "/config") {
			const body = JSON.parse((await readBody(req)) || "{}");
			config = { ...config, ...body };
			saveConfig(config);
			applyKey(config.provider, config.apiKey);
			syncCustomEndpoints();
			// A freshly added or changed endpoint gets its model list in the
			// background; the first /models request fills it in if the probe
			// has not landed yet.
			for (const endpoint of body.endpoints ?? []) void probeEndpoint(endpoint);
			await root.configure({ model: { provider: config.provider, modelId: config.model }, cwd: WORKSPACE }, ctx);
			return json(res, 200, { ok: true, provider: config.provider, model: config.model });
		}

		/** Apply provider/model/key overrides from a chat body and re-point the harness. */
		async function applyChatOverrides(body) {
			if (body.provider || body.model || body.apiKey) {
				config = {
					...config,
					provider: body.provider ?? config.provider,
					model: body.model ?? config.model,
					apiKey: body.apiKey ?? config.apiKey,
				};
				saveConfig(config);
				applyKey(config.provider, config.apiKey);
				// A model id the endpoint has not reported yet (a hand-typed name)
				// is registered on demand so the run can start.
				const endpoint = (config.endpoints ?? []).find((e) => slugify(e?.name) === config.provider);
				if (endpoint && config.model) {
					const ids = customModels.get(config.provider) ?? [];
					if (!ids.includes(config.model)) {
						customModels.set(config.provider, [...ids, config.model]);
						syncCustomEndpoints();
					}
				}
				await root.configure({ model: { provider: config.provider, modelId: config.model }, cwd: WORKSPACE }, ctx);
			}
		}

		// The transcript the app renders: the durable entries folded into ordered
		// parts, tool calls paired with their results.
		if (req.method === "GET" && req.url === "/chat/history") {
			const view = await root.context(ctx);
			return json(res, 200, { parts: toParts(view.entries, view.contributions) });
		}

		if (req.method === "POST" && req.url === "/chat") {
			const body = JSON.parse((await readBody(req)) || "{}");
			await applyChatOverrides(body);
			const result = await ask(String(body.message ?? ""));
			return json(res, result.error ? 500 : 200, result);
		}

		// Stop a run: a hung or retrying model request must not hold the conversation
		// hostage. The stream endpoint settles it as an error followed by `done`.
		if (req.method === "POST" && req.url === "/chat/abort") {
			await root.abort(ctx);
			return json(res, 200, { ok: true });
		}

		// The streaming variant. Text and thinking frame at most every 100 ms inside
		// pi-durable, so parts fill in as the run proceeds; each assistant message is
		// reconciled by a `message` frame, tools stream separately, and `done` closes.
		if (req.method === "POST" && req.url === "/chat/stream") {
			const body = JSON.parse((await readBody(req)) || "{}");
			await applyChatOverrides(body);
			const message = String(body.message ?? "");

			res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
			const send = (event, data) => {
				try {
					res.write(sseFrame(event, data));
				} catch {
					// the client went away; the run itself runs to completion
				}
			};

			const state = createStreamState();
			const stream = await watchEvents(harness, root.id, ctx);
			// A generation already in flight when we attached (a run resumed after a
			// crash) is seeded so its partial does not appear out of thin air.
			for (const frame of seedPartial(stream.snapshot.generation?.message, state)) send(frame.event, frame.data);
			stream.start(async (events) => {
				try {
					for (const frame of toStreamEvents(events, state)) send(frame.event, frame.data);
				} catch {
					// a bad event batch must not take the watch down
				}
			});

			let settled;
			try {
				settled = await (await root.submit({ type: "input", content: message }, ctx)).wait(ctx);
			} catch (error) {
				settled = { status: "error", reason: null, detail: error instanceof Error ? error.message : String(error) };
			}
			if (settled.status !== "done") {
				send("error", { error: `run ${settled.status}`, reason: settled.reason ?? null, detail: settled.detail ?? null });
			}
			send("done", {});
			await stream.stop();
			res.end();
			return;
		}

		// Repository operations, generalised over the two permanent lanes:
		//   shell  -> main, a push builds an APK
		//   canvas -> a canvas branch, a push builds nothing
		const repoMatch = /^\/repo\/(shell|canvas)\/(clone|status|diff|commit|push)$/.exec((req.url ?? "").split("?")[0]);
		if (repoMatch) {
			const target = resolveTarget(repoMatch[1], { workspace: WORKSPACE, canvas: CANVAS_DIR });
			const action = repoMatch[2];
			const body = req.method === "POST" ? JSON.parse((await readBody(req)) || "{}") : {};
			const token = String(body.token ?? (target.name === "canvas" ? config.canvasToken : config.repoToken) ?? "");

			if (action === "clone") {
				const stored = target.name === "canvas" ? config.canvasUrl : config.repoUrl;
				const url = String(body.url ?? stored ?? "");
				if (!url) return json(res, 400, { error: "repo url required" });
				config = target.name === "canvas"
					? { ...config, canvasUrl: url, canvasToken: token }
					: { ...config, repoUrl: url, repoToken: token };
				saveConfig(config);
				await repo.clone({ dir: target.dir, url, token, branch: target.branch });
				return json(res, 200, { ok: true, ...(await repoSummary(target)) });
			}

			if (action === "status") {
				return json(res, 200, { ok: true, ...(await repoSummary(target)) });
			}

			if (action === "diff") {
				return text(res, 200, await repo.diff({ dir: target.dir }));
			}

			if (action === "commit") {
				const result = await repo.commit({ dir: target.dir, message: String(body.message ?? "") });
				return json(res, 200, { ok: true, ...result });
			}

			if (action === "push") {
				const remoteUrl = target.name === "canvas" ? config.canvasUrl : config.repoUrl;
				const hasOrigin = await repo.hasRemote({ dir: target.dir });
				if (!hasOrigin && !remoteUrl) {
					return json(res, 409, {
						error: target.name === "canvas" ? "no canvas remote configured" : "no shell remote configured",
					});
				}
				// A branch absent on the remote is created by the push itself, so a fresh
				// canvas needs no manual setup on GitHub.
				const result = await repo.push({ dir: target.dir, token, branch: target.branch, remoteUrl });
				return json(res, 200, { ok: true, ...result });
			}
		}

		json(res, 404, { error: "not found" });
	} catch (error) {
		json(res, 500, { error: error instanceof Error ? error.message : String(error) });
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
	console.log(`workspace=${WORKSPACE} shell=${SHELL}`);
	console.log(`canvas=${CANVAS_DIR}`);
	console.log(`build=${BUILD}`);
});
