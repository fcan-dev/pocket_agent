// Pocket Agent brain: a pi-durable harness behind a small local HTTP server.
// Runs on the phone inside the APK's bundled Node runtime.
//
// The shell repository (this repo on main; a push builds an APK):
//   POST   /repo/shell/clone   -> { url, token }
//   GET    /repo/shell/status  -> branch, remote, changed files, unpushed commit count
//   GET    /repo/shell/diff    -> unified diff of the working tree
//   POST   /repo/shell/commit  -> { message }
//   POST   /repo/shell/push    -> { token }, returns the pushed ref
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
//
// Chat tabs. Each tab is its own conversation; a run keeps going if the client
// disconnects, so leaving the app or the chat tab does not stop the model.
//   GET    /sessions                     { active, sessions: [{ id, title, busy, phase }] }
//   POST   /sessions                     open a tab
//   POST   /sessions/:id/close           close a tab (aborts it; the last tab is replaced)
//   GET    /sessions/:id/history
//   POST   /sessions/:id/stream          same SSE as /chat/stream
//   GET    /sessions/:id/watch           SSE of a run already in flight, until it finishes
//   POST   /sessions/:id/abort
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTarget } from "./repos.mjs";
import { fetchContextWindow, fetchModels, registerCustomEndpoints, slugify } from "./providers.mjs";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { createRegistry, defineExtension, Harness, LiveDoc, section, watchEvents } from "@earendil-works/pi-durable";
import { createStreamState, freshStreamPrefix, seedPartial, sseFrame, toStreamEvents } from "./stream.mjs";
import { clipTitle, loadBook, phaseFromLive, saveBook, withRoot } from "./sessions.mjs";
import { toParts } from "./transcript.mjs";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import * as repo from "./git.mjs";
import { createShipTools } from "./ship.mjs";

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
const SHELL = process.env.SHELL_PATH ?? "/system/bin/sh";
mkdirSync(WORKSPACE, { recursive: true });

/**
 * provider id -> env var that provider's api-key auth reads.
 * Matches the env vars in pi's built-in factories (packages/ai/src/providers).
 * OpenAI Codex is omitted: it authenticates with a ChatGPT subscription, not a key.
 * A few providers share one variable (Moonshot, OpenCode, Qwen, Cloudflare).
 */
const ENV_BY_PROVIDER = {
	"amazon-bedrock": "AWS_BEARER_TOKEN_BEDROCK",
	"ant-ling": "ANT_LING_API_KEY",
	anthropic: "ANTHROPIC_API_KEY",
	azure: "AZURE_OPENAI_API_KEY",
	baseten: "BASETEN_API_KEY",
	cerebras: "CEREBRAS_API_KEY",
	"cloudflare-ai-gateway": "CLOUDFLARE_API_KEY",
	"cloudflare-workers-ai": "CLOUDFLARE_API_KEY",
	deepseek: "DEEPSEEK_API_KEY",
	fireworks: "FIREWORKS_API_KEY",
	"github-copilot": "COPILOT_GITHUB_TOKEN",
	google: "GEMINI_API_KEY",
	"google-vertex": "GOOGLE_CLOUD_API_KEY",
	groq: "GROQ_API_KEY",
	huggingface: "HF_TOKEN",
	"kimi-coding": "KIMI_API_KEY",
	meta: "META_API_KEY",
	minimax: "MINIMAX_API_KEY",
	"minimax-cn": "MINIMAX_CN_API_KEY",
	mistral: "MISTRAL_API_KEY",
	moonshotai: "MOONSHOT_API_KEY",
	"moonshotai-cn": "MOONSHOT_API_KEY",
	nvidia: "NVIDIA_API_KEY",
	openai: "OPENAI_API_KEY",
	opencode: "OPENCODE_API_KEY",
	"opencode-go": "OPENCODE_API_KEY",
	openrouter: "OPENROUTER_API_KEY",
	"qwen-token-plan": "QWEN_TOKEN_PLAN_API_KEY",
	"qwen-token-plan-cn": "QWEN_TOKEN_PLAN_CN_API_KEY",
	"qwen-token-plan-individual": "QWEN_TOKEN_PLAN_API_KEY",
	radius: "RADIUS_API_KEY",
	together: "TOGETHER_API_KEY",
	typesafe: "TYPESAFE_API_KEY",
	"vercel-ai-gateway": "AI_GATEWAY_API_KEY",
	xai: "XAI_API_KEY",
	xiaomi: "XIAOMI_API_KEY",
	"xiaomi-token-plan-ams": "XIAOMI_TOKEN_PLAN_AMS_API_KEY",
	"xiaomi-token-plan-cn": "XIAOMI_TOKEN_PLAN_CN_API_KEY",
	"xiaomi-token-plan-sgp": "XIAOMI_TOKEN_PLAN_SGP_API_KEY",
	zai: "ZAI_API_KEY",
	"zai-coding-cn": "ZAI_CODING_CN_API_KEY",
};

const DEFAULT_CONFIG = {
	provider: "openai",
	model: "gpt-4o-mini",
	apiKey: "",
	repoUrl: "",
	repoToken: "",
	systemPrompt: "",
	endpoints: [],
};

/** The instructions the user may rewrite. Replacing this does not cost the agent its bearings. */
const DEFAULT_PREAMBLE =
	"You are Pocket Agent, a coding agent running on the user's phone. " +
	"Inspect files before changing them, keep changes small and focused, and say plainly what " +
	"you changed and why.";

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

// Every built-in pi ships, with that provider's own model catalog. Captured
// before custom endpoints register, so the dropdown order stays pi's order.
const models = builtinModels();
const BUILTIN_PROVIDER_IDS = models.getProviders().map((provider) => provider.id);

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

// How to behave on a device that cannot build itself, and the shell the product
// is growing into. The agent gets a fresh model session every turn, so without
// this it re-derives the app from scratch. Locked because these are facts about
// the device and the product, not user writing, and losing them is the failure
// this prevents. The preview and the prompt read this same string.
const howToWorkSectionText = () =>
	`The working directory is a git clone of your own source. Files under it are this app. The copy persists between sessions.

Work in that tree. Read a file before you change it. Build on what is already there. Do not re-clone the repo, discard the tree, or start the task over.

An edit is not live. It takes effect only after it is committed and pushed, GitHub Actions builds an APK, and the user installs it. Do not present an edit as already running.

Commit and push only when the user asks, including when they only say so in chat. Use the commit and push tools. If anything is uncommitted, commit first, then push. Do not commit or push through the shell.

Pushing main starts the build and publishes a new APK. After a push, use the build tool and report what it says. When the build succeeds, the update appears under Settings → Brain. The user taps Install. You cannot install the APK.

Coding tools are read, write, edit, and bash. The shell is Android's /system/bin/sh. It has no bash, git, or npm.

The shell to keep: Chat on the left, then tabs the user adds for any purpose they name, Git pinned at the far right, Settings as the gear. A new tab sits next to Chat and can be anything they ask for. Do not replace that with a fixed menu of functions. When you change the top bar, leave Git at the far right.`;

// What the agent is, and where it works. The preamble is the user's to rewrite;
// the rest are facts about this device and are not.
// A push from chat has to surface on the Git screen, which only watches a sha
// it was given. Remember the last one either path pushed.
let lastPushedSha = "";

const shipTools = createShipTools({
	dir: WORKSPACE,
	credentials: () => ({ token: config.repoToken ?? "", repoUrl: config.repoUrl ?? "" }),
	onPushed: (sha) => {
		lastPushedSha = sha;
	},
});

const PocketAgent = defineExtension({
	name: "pocket-agent",
	tools: shipTools,
	sections: [
		section("preamble", () => config.systemPrompt?.trim() || DEFAULT_PREAMBLE, { tag: false }),
		section("how-to-work", howToWorkSectionText, { tag: false }),
		section("cwd", (input) => input.env?.cwd),
	],
});

/** The actual prompt the model receives: the app renders this, never re-derives it. */
const promptPreview = () => [
	{ title: "preamble", text: config.systemPrompt?.trim() || DEFAULT_PREAMBLE, locked: false },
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

const SESSIONS_PATH = join(DATA_DIR, "sessions.json");
let book = withRoot(loadBook(SESSIONS_PATH), root.id);
saveBook(SESSIONS_PATH, book);

async function conversationFor(id) {
	const numeric = Number(id);
	if (!Number.isInteger(numeric)) return undefined;
	if (numeric === root.id) return root;
	return harness.conversation(numeric, ctx);
}

/** The first thing the user says names the tab. Later messages leave it. */
function noteTitle(id, message) {
	const session = book.sessions.find((item) => item.id === id);
	if (!session || session.titled) return;
	const title = clipTitle(message);
	if (!title) return;
	session.title = title;
	session.titled = true;
	saveBook(SESSIONS_PATH, book);
}

async function configureSessions() {
	const change = { model: { provider: config.provider, modelId: config.model }, cwd: WORKSPACE };
	const ids = new Set([String(root.id), ...book.sessions.map((session) => session.id)]);
	for (const id of ids) {
		const conversation = await conversationFor(id);
		if (conversation) await conversation.configure(change, ctx);
	}
}

async function createSession() {
	const conversation = await harness.createConversation(
		{
			ownership: { kind: "ownerless" },
			agent: { model: { provider: config.provider, modelId: config.model }, cwd: WORKSPACE },
		},
		ctx,
	);
	const session = { id: String(conversation.id), title: "New chat", titled: false };
	book.sessions.push(session);
	book.active = session.id;
	saveBook(SESSIONS_PATH, book);
	return { id: session.id, title: session.title, busy: false, phase: "idle" };
}

async function closeSession(id) {
	const conversation = await conversationFor(id);
	if (conversation) {
		try {
			await conversation.abort(ctx);
		} catch {
			// Closing the tab still wins when the abort itself fails.
		}
	}
	book.sessions = book.sessions.filter((session) => session.id !== id);
	if (book.sessions.length === 0) {
		await createSession();
		return;
	}
	if (!book.sessions.some((session) => session.id === book.active)) {
		book.active = book.sessions[book.sessions.length - 1].id;
	}
	saveBook(SESSIONS_PATH, book);
}

async function sessionPayload() {
	let changed = false;
	const sessions = [];
	for (const session of book.sessions) {
		const conversation = await conversationFor(session.id);
		if (!conversation) {
			changed = true;
			continue;
		}
		if (!session.titled) {
			try {
				const view = await conversation.context(ctx);
				const first = toParts(view.entries, view.contributions).find((part) => part.kind === "you" && part.text);
				const title = first ? clipTitle(first.text) : "";
				if (title) {
					session.title = title;
					session.titled = true;
					changed = true;
				}
			} catch {
				// A title can wait; the tab still lists.
			}
		}
		let phase = "idle";
		try {
			phase = phaseFromLive(await harness.snapshot(LiveDoc, conversation.id, ctx));
		} catch {
			phase = "idle";
		}
		sessions.push({
			id: session.id,
			title: session.title || "New chat",
			busy: phase !== "idle",
			phase,
		});
	}
	const ids = new Set(sessions.map((session) => session.id));
	if (book.sessions.length !== sessions.length) {
		book.sessions = book.sessions.filter((session) => ids.has(session.id));
		changed = true;
	}
	if (sessions.length === 0) {
		const created = await createSession();
		return { active: created.id, sessions: [created] };
	}
	if (!ids.has(book.active)) {
		book.active = sessions[0].id;
		changed = true;
	}
	if (changed) saveBook(SESSIONS_PATH, book);
	return { active: book.active, sessions };
}

/**
 * SSE for one conversation. A `message` submits a turn; without one, this only
 * watches a turn that is already running. The socket closing does not abort
 * the turn — leaving the app, or leaving the chat tab, has to keep the model
 * working. `done` is always the last frame.
 */
async function writeStream(res, conversation, message) {
	let stream;
	let open = true;
	const send = (event, data) => {
		if (!open) return;
		try {
			res.write(sseFrame(event, data));
		} catch {
			open = false;
		}
	};
	const closed = new Promise((resolve) => {
		res.on("close", () => {
			open = false;
			resolve();
		});
	});
	try {
		res.writeHead(200, {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-store",
			Connection: "keep-alive",
		});
		const live = await harness.snapshot(LiveDoc, conversation.id, ctx).catch(() => undefined);
		const phase = phaseFromLive(live);
		send("status", { busy: phase !== "idle", phase });

		const state = createStreamState(freshStreamPrefix());
		stream = await watchEvents(harness, conversation.id, ctx);
		for (const frame of seedPartial(stream.snapshot.generation?.message, state)) send(frame.event, frame.data);
		stream.start(async (events) => {
			try {
				for (const frame of toStreamEvents(events, state)) send(frame.event, frame.data);
				if (events.some((event) => event.type === "run_end")) send("status", { busy: false, phase: "idle" });
				else if (events.some((event) => event.type === "run_start")) send("status", { busy: true, phase: "thinking" });
			} catch {
				// a bad event batch must not take the watch down
			}
		});

		if (message != null) {
			let settled;
			try {
				settled = await (await conversation.submit({ type: "input", content: message }, ctx)).wait(ctx);
			} catch (error) {
				settled = { status: "error", reason: null, detail: error instanceof Error ? error.message : String(error) };
			}
			if (settled.status !== "done") {
				send("error", { error: `run ${settled.status}`, reason: settled.reason ?? null, detail: settled.detail ?? null });
			}
		} else if (phase !== "idle") {
			await Promise.race([conversation.waitForIdle(ctx), closed]);
		}
		// Stop the watch before the terminal frame so a late event cannot land after `done`.
		if (stream) {
			await stream.stop().catch(() => {});
			stream = undefined;
		}
		send("status", { busy: false, phase: "idle" });
		send("done", {});
	} catch (error) {
		if (!res.headersSent) throw error;
		send("error", { error: "run error", detail: error instanceof Error ? error.message : String(error) });
		send("done", {});
	} finally {
		if (stream) await stream.stop().catch(() => {});
		if (res.headersSent && !res.writableEnded) {
			try {
				res.end();
			} catch {
				// the client already left
			}
		}
	}
}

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
		pushedSha: lastPushedSha || undefined,
	};
}

const server = createServer(async (req, res) => {
	try {
		if (req.method === "GET" && req.url === "/health") {
			const shell = resolveTarget("shell", { workspace: WORKSPACE });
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

		// The shell's provider dropdown. Built-ins are pi's own list, in pi's order.
		// Custom endpoints sit under them; a slug that would collide with a
		// built-in name is dropped rather than shadowing it.
		if (req.method === "GET" && req.url === "/providers") {
			const customs = [...new Set(customSlugs())].filter((slug) => !BUILTIN_PROVIDER_IDS.includes(slug));
			return json(res, 200, { providers: [...BUILTIN_PROVIDER_IDS, ...customs] });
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
			});
		}

		if (req.method === "POST" && req.url === "/config") {
			const body = JSON.parse((await readBody(req)) || "{}");
			if (typeof body.repoUrl === "string") {
				const canonical = repo.githubRemote(body.repoUrl);
				if (canonical) body.repoUrl = canonical;
			}
			config = { ...config, ...body };
			saveConfig(config);
			if (config.repoUrl && repo.isRepo(WORKSPACE)) {
				await repo.setOrigin({ dir: WORKSPACE, url: config.repoUrl });
			}
			applyKey(config.provider, config.apiKey);
			syncCustomEndpoints();
			// A freshly added or changed endpoint gets its model list in the
			// background; the first /models request fills it in if the probe
			// has not landed yet.
			for (const endpoint of body.endpoints ?? []) void probeEndpoint(endpoint);
			await configureSessions();
			return json(res, 200, { ok: true, provider: config.provider, model: config.model });
		}

		/** Apply provider/model/key overrides from a chat body and re-point that conversation. */
		async function applyChatOverrides(body, conversation) {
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
				await conversation.configure({ model: { provider: config.provider, modelId: config.model }, cwd: WORKSPACE }, ctx);
			}
		}

		const sessionPath = (req.url ?? "").split("?")[0];
		const sessionMatch = /^\/sessions(?:\/([^/]+)\/(history|stream|abort|watch|close))?$/.exec(sessionPath);
		if (sessionMatch) {
			if (!sessionMatch[1]) {
				if (req.method === "GET") return json(res, 200, await sessionPayload());
				if (req.method === "POST") {
					await readBody(req);
					return json(res, 200, await createSession());
				}
				return json(res, 404, { error: "not found" });
			}
			const id = decodeURIComponent(sessionMatch[1]);
			const action = sessionMatch[2];
			const conversation = await conversationFor(id);
			const known = book.sessions.some((session) => session.id === id);
			if (!conversation || !known) return json(res, 404, { error: "no such session" });
			if (action === "history" && req.method === "GET") {
				const view = await conversation.context(ctx);
				return json(res, 200, { parts: toParts(view.entries, view.contributions) });
			}
			if (action === "abort" && req.method === "POST") {
				await readBody(req);
				await conversation.abort(ctx);
				return json(res, 200, { ok: true });
			}
			if (action === "close" && req.method === "POST") {
				await readBody(req);
				await closeSession(id);
				return json(res, 200, await sessionPayload());
			}
			if (action === "watch" && req.method === "GET") {
				await writeStream(res, conversation, null);
				return;
			}
			if (action === "stream" && req.method === "POST") {
				const body = JSON.parse((await readBody(req)) || "{}");
				await applyChatOverrides(body, conversation);
				const message = String(body.message ?? "");
				noteTitle(id, message);
				await writeStream(res, conversation, message);
				return;
			}
			return json(res, 404, { error: "not found" });
		}

		// The transcript the app renders: the durable entries folded into ordered
		// parts, tool calls paired with their results. These stay on the root
		// conversation; tabs use /sessions/:id/....
		if (req.method === "GET" && req.url === "/chat/history") {
			const view = await root.context(ctx);
			return json(res, 200, { parts: toParts(view.entries, view.contributions) });
		}

		if (req.method === "POST" && req.url === "/chat") {
			const body = JSON.parse((await readBody(req)) || "{}");
			await applyChatOverrides(body, root);
			const message = String(body.message ?? "");
			noteTitle(String(root.id), message);
			const result = await ask(message);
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
			await applyChatOverrides(body, root);
			const message = String(body.message ?? "");
			noteTitle(String(root.id), message);
			await writeStream(res, root, message);
			return;
		}

		// The shell repository: this repo on main. A push builds an APK.
		const repoMatch = /^\/repo\/shell\/(clone|status|diff|commit|push)$/.exec((req.url ?? "").split("?")[0]);
		if (repoMatch) {
			const target = resolveTarget("shell", { workspace: WORKSPACE });
			const action = repoMatch[1];
			const body = req.method === "POST" ? JSON.parse((await readBody(req)) || "{}") : {};
			const token = String(body.token ?? config.repoToken ?? "");

			if (action === "clone") {
				const raw = String(body.url ?? config.repoUrl ?? "");
				const url = repo.githubRemote(raw) ?? raw;
				if (!url) return json(res, 400, { error: "repo url required" });
				config = { ...config, repoUrl: url, repoToken: token };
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
				const remoteUrl = config.repoUrl;
				const hasOrigin = await repo.hasRemote({ dir: target.dir });
				if (!hasOrigin && !remoteUrl) {
					return json(res, 409, { error: "no shell remote configured" });
				}
				const result = await repo.push({ dir: target.dir, token, branch: target.branch, remoteUrl });
				if (result.sha) lastPushedSha = result.sha;
				return json(res, 200, { ok: true, ...result });
			}
		}

		json(res, 404, { error: "not found" });
	} catch (error) {
		json(res, 500, { error: error instanceof Error ? error.message : String(error) });
	}
});

// A build from a fork already has that fork as origin. Use it until the user
// picks a different URL in Settings.
if (!config.repoUrl && repo.isRepo(WORKSPACE)) {
	const remote = repo.githubRemote(await repo.originUrl({ dir: WORKSPACE }));
	if (remote) {
		config = { ...config, repoUrl: remote };
		saveConfig(config);
	}
}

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
	console.log(`build=${BUILD}`);
});
