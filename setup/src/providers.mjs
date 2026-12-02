/**
 * The providers worth offering, in the order a person is likely to want them.
 *
 * The brain knows about forty ids; a menu of forty is not a choice. These five
 * cover the keys people actually have, plus `local`, and anything else can still
 * be typed by id — the list is a shortcut, not a gate.
 */
export const PROVIDERS = [
	{
		id: "openrouter",
		label: "openrouter (one key, many models)",
		needsKey: true,
		// An OpenRouter model id, not pi's CLI `provider/model` form: the brain
		// stores the provider separately, so the prefix would be part of the id.
		defaultModel: "openai/gpt-5-mini",
		list: "https://openrouter.ai/api/v1/models",
	},
	{ id: "openai", label: "openai", needsKey: true, defaultModel: "gpt-5-mini", list: "/models" },
	{ id: "anthropic", label: "anthropic", needsKey: true, defaultModel: "claude-sonnet-4-5", list: "https://api.anthropic.com/v1/models" },
	{ id: "google", label: "google (Gemini)", needsKey: true, defaultModel: "gemini-2.5-pro", list: "https://generativelanguage.googleapis.com/v1beta/models" },
	{
		id: "local",
		label: "local endpoint (llama.cpp, LM Studio, Ollama)",
		needsKey: false,
		defaultModel: "",
		list: "/models",
	},
];

export function providerById(id) {
	const wanted = String(id ?? "").trim();
	return PROVIDERS.find((p) => p.id === wanted);
}

/**
 * The endpoint name the brain registers a `POCKET_BASE_URL` under.
 * `brain/secrets.mjs` carries the same default for the case setup never writes
 * the variable; a test in `brain/test/catalog.test.mjs` keeps them equal.
 */
export const DEFAULT_ENDPOINT_NAME = "Local";

/** The same slug the brain gives an endpoint; its provider id has to match. */
export function slugify(name) {
	const slug = String(name ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug || "endpoint";
}
