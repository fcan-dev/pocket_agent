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

/**
 * provider id -> the env var that provider's api-key auth reads. that provider's api-key auth reads.
 * Matches the env vars in pi's built-in factories (packages/ai/src/providers).
 * OpenAI Codex is omitted: it authenticates with a ChatGPT subscription, not a key.
 * A few providers share one variable (Moonshot, OpenCode, Qwen, Cloudflare).
 */
export const ENV_BY_PROVIDER = {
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
	"qwen-token-plan-individual": "QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY",
	"qwen-token-plan-individual-cn": "QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY",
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

/** Providers that take no API key: a subscription, or ambient cloud credentials. */
export const NO_KEY_PROVIDERS = ["openai-codex"];
