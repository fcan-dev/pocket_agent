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
//
// Provisioning: the GitHub token is baked into the build (assets/secrets/
// bootstrap.json, from the fork's Actions secret), and the model key and model
// choice are read at startup from the fork's Actions *variables* with it. See
// secrets.mjs for the order of say.
//   GET    /providers             { providers: [...] } built-ins plus custom endpoint slugs
//   GET    /models?provider=…     { models: [...] } catalog ids, or a probe for custom endpoints
//   POST   /endpoints/probe       { baseUrl } -> { models: [...] } (502 when unreachable)
//   POST   /config                { provider, model, apiKey, repoUrl, endpoints, systemPrompt, ... }
//   POST   /secrets/sync          re-read the fork's Actions variables (a key rotated on GitHub)
//   GET    /auth/github-token     the repo token, to the app only (per-launch token header)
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
import { ENV_BY_PROVIDER, fetchContextWindow, fetchModels, registerCustomEndpoints, slugify } from "./providers.mjs";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { builtinModels, getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/all";
import { createRegistry, defineExtension, Harness, LiveDoc, section } from "@earendil-works/pi-durable";
import { createStreamState, freshStreamPrefix, seedView, sseFrame, viewFrames } from "./stream.mjs";
import { clipTitle, loadBook, phaseFromLive, saveBook, withRoot } from "./sessions.mjs";
import { toParts } from "./transcript.mjs";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import * as repo from "./git.mjs";
import { createShipTools } from "./ship.mjs";
import { shellEnvironment } from "./shell.mjs";
import {
	clearOverrides,
	fetchVariables,
	noteOverrides,
	parseBootstrap,
	planProvisioning,
	secretValues,
	VARIABLE_KEYS,
} from "./secrets.mjs";
import { refusal, scanTree } from "./leakcheck.mjs";

const ctx = BACKGROUND_CONTEXT;

// Where the brain keeps its own state. Overridable so tests never write into the
// source tree (which is how config.json once got committed).
const DATA_DIR = process.env.BRAIN_DIR ?? dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(DATA_DIR, "config.json");
const DB_PATH = join(DATA_DIR, "session.sqlite");
const PID_PATH = join(DATA_DIR, "brain.pid");
// The GitHub token this build was baked with, when the fork set the Actions
// secret. Extracted once by the app; read once here.
const BOOTSTRAP_PATH = join(DATA_DIR, "bootstrap.json");
// The brain listens on 127.0.0.1, which every app on the phone can reach, so the
// routes that hand over a credential ask for the per-launch token the app gave
// the brain when it started it.
const LOCAL_TOKEN = process.env.BRAIN_LOCAL_TOKEN ?? "";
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
// pi's model catalog is data shipped inside pi-ai, generated at a date. New
// models arrive with a pi release, so the app shows how current this build's
// list is rather than leaving a stale one unexplained.
const CATALOG_AT = (() => {
	const at = getBuiltinModelDataGeneratedAt();
	return typeof at === "number" ? new Date(at).toISOString() : undefined;
})();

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

/**
 * Register a model id the endpoint has not reported yet, so choosing a model
 * never waits on its probe. The probe of a llama.cpp server that has not loaded
 * a gguf reports nothing, and a model picked seconds after the endpoint is
 * saved would otherwise fail the run with `no_model`.
 */
function ensureCustomModel(slug, modelId) {
	if (!modelId) return;
	const ids = customModels.get(slug) ?? [];
	if (ids.includes(modelId)) return;
	customModels.set(slug, [...ids, modelId]);
	syncCustomEndpoints();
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

/** The credential baked into this build, if the fork's Actions secret existed. */
function readBootstrap() {
	try {
		return parseBootstrap(readFileSync(BOOTSTRAP_PATH, "utf8"));
	} catch {
		return {};
	}
}
const bootstrap = readBootstrap();

/** What the last sync did, kept for Settings and /health. Never holds a value. */
let provisioning = { source: "none", bootstrap: false, at: undefined, variables: [], sources: {}, warnings: [] };

/**
 * Read the fork's Actions variables and apply them under the precedence in
 * secrets.mjs: Settings choices, then variables, then the baked bootstrap.
 *
 * A phone that boots offline keeps working on the keys it already has: a failed
 * read is a warning in Settings, not a dead chat.
 */
async function provision(reason) {
	const merged = { ...config };
	if (!merged.repoUrl && bootstrap.repoUrl) merged.repoUrl = bootstrap.repoUrl;
	if (!merged.repoToken && bootstrap.githubToken) merged.repoToken = bootstrap.githubToken;

	let variables = {};
	let failure = null;
	if (bootstrap.githubToken && merged.repoUrl) {
		try {
			variables = await fetchVariables(merged.repoUrl, bootstrap.githubToken);
		} catch (error) {
			// Node's fetch reports only "fetch failed" and keeps the reason in
			// `cause`; a wall of those on a phone is undiagnosable without it.
			const cause = error?.cause?.code ?? error?.cause?.message;
			failure = error instanceof Error ? (cause ? `${error.message}: ${cause}` : error.message) : String(error);
		}
	}

	const plan = planProvisioning({
		config: merged,
		variables,
		bootstrap,
		builtinProviders: BUILTIN_PROVIDER_IDS,
		endpointSlug: slugify,
		isKnownModel: (provider, modelId) => models.getModels(provider).some((model) => model.id === modelId),
	});
	config = { ...merged, ...plan.patch };
	saveConfig(config);
	applyKey(config.provider, config.apiKey);
	syncCustomEndpoints();
	for (const endpoint of config.endpoints ?? []) {
		if (!customModels.has(slugify(endpoint?.name))) void probeEndpoint(endpoint);
	}

	provisioning = {
		source: reason,
		bootstrap: Boolean(bootstrap.githubToken),
		at: new Date().toISOString(),
		variables: VARIABLE_KEYS.filter((key) => variables[key] !== undefined),
		sources: plan.sources,
		warnings: [...plan.warnings, ...(failure ? [`GitHub variables not read (${failure}); keeping what the phone already had.`] : [])],
	};
	return provisioning;
}

/** A build from a fork already has that fork as origin. Use it until Settings says otherwise. */
if (!config.repoUrl && repo.isRepo(WORKSPACE)) {
	const remote = repo.githubRemote(await repo.originUrl({ dir: WORKSPACE }));
	if (remote) {
		config = { ...config, repoUrl: remote };
		saveConfig(config);
	}
}

await provision("startup");
for (const endpoint of config.endpoints ?? []) void probeEndpoint(endpoint);

/** What the shell can do, which depends on whether the build carried git. */
const shellToolsText = () =>
	process.env.POCKET_GIT_BIN
		? `Coding tools are read, write, edit, and bash. The shell is Android's /system/bin/sh. It has no bash and no npm, but it has a real git, already authenticated with the repo token: status, log, diff, clone and push all work from the shell.

For this repo, prefer the commit and push tools. The Git screen and the build watcher follow what they did; a push from the shell is invisible to them.`
		: "Coding tools are read, write, edit, and bash. The shell is Android's /system/bin/sh. It has no bash, git, or npm.";

// How to behave with the person holding the phone. Without it the agent answers
// a question by editing files, or starts a feature without saying which shape it
// will take — the two ways a good agent becomes an annoying one. Locked, like the
// device facts: this is how the product behaves, not user writing.
const howToWorkWithTheUserText = () =>
	`A question is answered, not built on. Change the app only when the user asks for a change.

A small, obvious fix — a typo, one line, a bug you just diagnosed — is done and reported. No ceremony.

Anything bigger — a new screen, a behaviour change, a refactor — gets a few lines saying which shape you will give it, and waits for a yes. When two ways are real, name both, say which you would pick and why.

Do not write design documents here unless the user asks for one.

Before a long run of tool calls, say in one line what you are doing. At the end, say what changed, why, and what is still open. Keep it short: this is a phone.`;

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

${shellToolsText()}

The shell to keep: Chat on the left, then tabs the user adds for any purpose they name, Git pinned at the far right, Settings as the gear. A new tab sits next to Chat and can be anything they ask for. Do not replace that with a fixed menu of functions. When you change the top bar, leave Git at the far right.`;

// What the agent is, and where it works. The preamble is the user's to rewrite;
// the rest are facts about this device and are not.
// A push from chat has to surface on the Git screen, which only watches a sha
// it was given. Remember the last one either path pushed.
let lastPushedSha = "";

const shipTools = createShipTools({
	dir: WORKSPACE,
	credentials: () => ({ token: config.repoToken ?? "", repoUrl: config.repoUrl ?? "" }),
	scan: () => scanTree(WORKSPACE, secretValues(config, bootstrap)),
	onPushed: (sha) => {
		lastPushedSha = sha;
	},
});

const PocketAgent = defineExtension({
	name: "pocket-agent",
	tools: shipTools,
	sections: [
		section("preamble", () => config.systemPrompt?.trim() || DEFAULT_PREAMBLE, { tag: false }),
		section("how-to-work-with-the-user", howToWorkWithTheUserText, { tag: false }),
		section("how-to-work", howToWorkSectionText, { tag: false }),
		section("cwd", (input) => input.env?.cwd),
	],
});

/** The actual prompt the model receives: the app renders this, never re-derives it. */
const promptPreview = () => [
	{ title: "preamble", text: config.systemPrompt?.trim() || DEFAULT_PREAMBLE, locked: false },
	{ title: "how to work with you", text: howToWorkWithTheUserText(), locked: true },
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
			new NodeExecutionEnv({
				cwd: target.cwd ?? WORKSPACE,
				shellPath: SHELL,
				// The token is read per call, so a key saved in Settings is the one git
				// uses on the next command without restarting the brain.
				shellEnv: shellEnvironment({
					gitBin: process.env.POCKET_GIT_BIN,
					gitExec: process.env.POCKET_GIT_EXEC,
					home: process.env.HOME,
					token: config.repoToken,
				}),
			}),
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
		// One attachment, then the view: its first value says where the run stands,
		// and commits made before the listener is installed arrive folded into the
		// next one, so nothing between the two is lost.
		const state = createStreamState(freshStreamPrefix());
		stream = await conversation.watch(ctx);
		const live = stream.value?.docs?.["pi.live"] ?? {};
		const phase = phaseFromLive(live);
		send("status", { busy: live.run !== undefined, phase });
		for (const frame of seedView(stream.value, state)) send(frame.event, frame.data);
		stream.start(async (call) => {
			try {
				// A view that could not compute keeps its last value; the next one replaces it.
				if (call.kind !== "value") return;
				for (const frame of viewFrames(call.value, state)) send(frame.event, frame.data);
			} catch {
				// a bad view batch must not take the watch down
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

/**
 * The push guard: keys this phone was given must not ride into the repo the
 * agent pushes. Returns the refusal, or null when the working copy is clean.
 */
function guardSecrets(dir) {
	const secrets = secretValues(config, bootstrap);
	if (secrets.length === 0) return null;
	const { leaks, skipped } = scanTree(dir, secrets);
	return leaks.length > 0 ? refusal({ leaks, skipped }) : null;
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
				// Where the model key came from, so the app can say it out loud and a
				// fork that set nothing is visibly different from a broken sync.
				keySource: provisioning.sources?.apiKey?.name ?? (config.apiKey ? "settings" : "none"),
				bootstrap: provisioning.bootstrap,
				provisioned: provisioning.variables,
				catalogGeneratedAt: CATALOG_AT,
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
				// Never the key itself: this port answers to any app on the phone.
				keySet: Boolean(config.apiKey),
				systemPrompt: config.systemPrompt ?? "",
				endpoints: config.endpoints ?? [],
				promptPreview: promptPreview(),
				overridden: config.overridden ?? [],
				provisioning,
				catalogGeneratedAt: CATALOG_AT,
			});
		}

		// Pull the fork's variables again, after a key is rotated on GitHub.
		if (req.method === "POST" && req.url === "/secrets/sync") {
			await readBody(req);
			const report = await provision("sync");
			await configureSessions();
			return json(res, 200, { ok: true, ...report });
		}

		// The app's updater needs the GitHub token to read a private release. It is
		// the only route that gives the token back, and only to the app that started
		// this brain with a per-launch token of its own.
		if (req.method === "GET" && req.url === "/auth/github-token") {
			if (!LOCAL_TOKEN || req.headers["x-pocket-token"] !== LOCAL_TOKEN) {
				return json(res, 401, { error: "not the app" });
			}
			return json(res, 200, { token: config.repoToken ?? "", repoUrl: config.repoUrl ?? "" });
		}

		if (req.method === "POST" && req.url === "/config") {
			const body = JSON.parse((await readBody(req)) || "{}");
			if (typeof body.repoUrl === "string") {
				const canonical = repo.githubRemote(body.repoUrl);
				if (canonical) body.repoUrl = canonical;
			}
			const prior = config;
			config = { ...config, ...body };
			// A save in Settings is the user speaking: those keys stop following the
			// GitHub variables until they clear the override. Chat bodies do not mark
			// anything, so a turn can never quietly take a key out of GitHub's say.
			// `overridden` is the user's own list, so it can also be sent back empty.
			if (body.overridden !== undefined) config.overridden = Array.isArray(body.overridden) ? [...new Set(body.overridden)] : clearOverrides();
			else config.overridden = noteOverrides(prior, body);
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
			// …and the model chosen in the same request does not wait for it.
			if ((config.endpoints ?? []).some((e) => slugify(e?.name) === config.provider)) {
				ensureCustomModel(config.provider, config.model);
			}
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
				if (endpoint) ensureCustomModel(config.provider, config.model);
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
				const guard = guardSecrets(target.dir);
				if (guard) return json(res, 409, { error: guard });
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
