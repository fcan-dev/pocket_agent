// Custom (local) LLM endpoints.
//
// A custom endpoint is an OpenAI-compatible server the user points at by URL
// (llama.cpp's `server` is the target: no key, models reported at /models). It
// becomes a pi-ai provider speaking the chat-completions API — never the
// Responses API, which local servers do not implement. The provider's id is a
// slug of its name; the name is display-only.
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { createProvider } from "@earendil-works/pi-ai/models";

/** The provider id a custom endpoint is registered under. */
export function slugify(name) {
	const slug = String(name ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug || "endpoint";
}

/**
 * The model ids a server reports at its OpenAI `/models` endpoint.
 * Throws when the server is unreachable or reports nothing — the caller decides
 * whether that is fatal (adding an endpoint) or just "no list yet" (a fresh
 * llama.cpp that has not loaded a gguf).
 */
export async function fetchModels(baseUrl, timeoutMs = 8000) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(`${String(baseUrl).trimEnd("/")}/models`, { signal: controller.signal });
		if (!res.ok) throw new Error(`model list: HTTP ${res.status}`);
		const body = await res.json();
		const ids = [...new Set((body?.data ?? []).map((m) => m?.id).filter(Boolean))];
		if (ids.length === 0) throw new Error("model list is empty");
		return ids;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The real context window a llama.cpp server has loaded, from its `/props`
 * endpoint. It lives at the server root while the OpenAI API lives under
 * `/v1`, so the base URL the user typed is not where it is. Returns undefined
 * when the server is not llama.cpp or does not answer — the caller keeps the
 * default rather than failing the endpoint.
 */
export async function fetchContextWindow(baseUrl, timeoutMs = 8000) {
	const root = String(baseUrl).trimEnd("/").replace(/\/v1$/, "");
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(`${root}/props`, { signal: controller.signal });
		if (!res.ok) return undefined;
		const body = await res.json();
		const n = body?.default_generation_settings?.n_ctx ?? body?.n_ctx;
		return Number.isFinite(n) && n > 0 ? n : undefined;
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * A minimal chat model record for a server-reported id. Local models are free;
 * the context window is the server's own when we could read it, a default
 * otherwise. The output cap is the room that window leaves for an answer: a
 * flat 4096 makes pi-durable see stopReason "length" and end the run mid-task,
 * so a long edit cannot finish in one turn. pi-ai still clamps the cap to what
 * fits the actual prompt.
 */
function modelFor(slug, baseUrl, id, contextWindow) {
	const window = Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : 32768;
	return {
		id,
		name: id,
		api: "openai-completions",
		provider: slug,
		baseUrl,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		reasoning: false,
		contextWindow: window,
		maxTokens: Math.max(1024, window - 4096),
	};
}

/** Slugs this module registered, so a sync can remove what dropped out. */
const registered = new Set();

/**
 * Make the registry match [endpoints]: registers, re-registers and removes
 * custom providers. [endpoints] entries are `{ name, baseUrl, apiKey?, models? }`;
 * `models` is the id list the caller last saw (the server probes /models when an
 * endpoint is added or its list is requested).
 */
export function registerCustomEndpoints(models, endpoints) {
	const next = new Set();
	for (const endpoint of endpoints ?? []) {
		const baseUrl = String(endpoint?.baseUrl ?? "").trim();
		if (!baseUrl) continue;
		const slug = slugify(endpoint?.name);
		const name = String(endpoint?.name ?? "").trim() || slug;
		const key = String(endpoint?.apiKey ?? "").trim();
		next.add(slug);
		models.setProvider(
			createProvider({
				id: slug,
				name,
				baseUrl,
				api: openAICompletionsApi(),
				models: (endpoint?.models ?? []).map((id) => modelFor(slug, baseUrl, id, endpoint?.contextWindow)),
				// A local server needs no key; the placeholder still gives the
				// request an Authorization header in the shape some servers expect.
				auth: {
					apiKey: {
						name: `${name} key`,
						resolve: async () => ({ auth: { apiKey: key || "none" }, source: "config" }),
					},
				},
			}),
		);
	}
	for (const slug of registered) {
		if (!next.has(slug)) models.deleteProvider(slug);
	}
	registered.clear();
	for (const slug of next) registered.add(slug);
}
