// Secret provisioning: where a fork's credentials come from, and in whose say.
//
// GitHub Actions secrets cannot be read back — the API returns their names, never
// their values — so the fork's setup splits in two, and each half travels by the
// channel that can carry it:
//
//   * the GitHub token is baked into the APK at build time (a workflow can read
//     secrets; the phone cannot). It arrives as a build asset, and it is the one
//     credential with a small blast radius: the fork this app already pushes to.
//   * the model key, and optionally the provider, model and endpoint, are repo
//     *variables*, which the API does return. The brain reads them with the
//     baked token at startup, so rotating a key means editing a variable, not
//     rebuilding an APK — and the key itself never sits in an archived artifact.
//
// Order of say, highest first: something the user set in Settings, then a GitHub
// variable, then the baked bootstrap. Settings marks the keys it has written as
// `overridden`, which is what keeps a variable from walking back over a choice
// made on the phone on the next boot.
//
// Nothing in here touches the network or the disk: `planProvisioning` is a pure
// function, so the precedence rules are pinned by plain tests.

/** The variables this app understands, in the order they are reported. */
export const VARIABLE_KEYS = ["POCKET_MODEL_KEY", "POCKET_PROVIDER", "POCKET_MODEL", "POCKET_BASE_URL", "POCKET_ENDPOINT_NAME"];

/**
 * The endpoint a `POCKET_BASE_URL` variable registers; its provider id is the
 * slug of this name. Setup writes this name itself for a local endpoint and
 * carries the same default (`setup/src/providers.mjs`) for the rest; a test
 * keeps the two equal, because two names for one endpoint is how a person ends
 * up with "Local" and "GitHub" pointing at the same server.
 */
export const DEFAULT_ENDPOINT_NAME = "Local";

/**
 * The baked build asset (`assets/secrets/bootstrap.json`, extracted once on first
 * launch). Anything missing or malformed means "this build has no bootstrap",
 * which is the state of a local build and of a fork that has not set the secret.
 */
export function parseBootstrap(text) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		return {};
	}
	const token = typeof parsed?.githubToken === "string" ? parsed.githubToken.trim() : "";
	const repoUrl = typeof parsed?.repoUrl === "string" ? parsed.repoUrl.trim() : "";
	// The model key can ride in the build too: a secret is write-only, so baking it
	// at build time is the only way to use one.
	const modelKey = typeof parsed?.modelKey === "string" ? parsed.modelKey.trim() : "";
	return {
		...(token ? { githubToken: token } : {}),
		...(repoUrl ? { repoUrl } : {}),
		...(modelKey ? { modelKey } : {}),
	};
}

/**
 * GitHub's variable payload (`{ variables: [{ name, value }] }`) to a name ->
 * value map, with blank values dropped: an empty variable is the same as none,
 * and it must not wipe a working key.
 */
export function parseVariables(payload) {
	const list = Array.isArray(payload?.variables) ? payload.variables : [];
	const out = {};
	for (const entry of list) {
		const name = typeof entry?.name === "string" ? entry.name.trim() : "";
		const value = typeof entry?.value === "string" ? entry.value.trim() : "";
		if (name && value) out[name] = value;
	}
	return out;
}

/** The variable a key came from, for the "where did this come from" line. */
function sourceOf(name) {
	return { name, variable: true };
}

/** The APK itself, when the value was baked in at build time. */
function sourceOfBuild() {
	return { name: "the build", variable: false };
}

/**
 * Decide what the config should say, given the GitHub variables and what the
 * user has already chosen on the phone.
 *
 * `isKnownModel(provider, modelId)` answers from pi's own catalog. An unknown
 * model is a warning, never a block: pi's catalog is generated at a date, and a
 * model released the week this APK was built must still be usable.
 *
 * Returns `{ patch, sources, warnings }`. The caller merges `patch` into the
 * config and keeps `sources`/`warnings` to show the user.
 */
export function planProvisioning({ config, variables, bootstrap, isKnownModel, builtinProviders, endpointSlug }) {
	const overridden = new Set(Array.isArray(config?.overridden) ? config.overridden : []);
	const patch = {};
	const sources = {};
	const warnings = [];
	const wants = (key) => !overridden.has(key);

	const name = (variables.POCKET_ENDPOINT_NAME ?? DEFAULT_ENDPOINT_NAME).trim() || DEFAULT_ENDPOINT_NAME;
	const slug = endpointSlug(name);

	// An endpoint from a variable is merged by URL, so re-deploying a fork does
	// not accumulate one entry per base URL the user ever pointed at.
	if (variables.POCKET_BASE_URL && wants("endpoints")) {
		const baseUrl = variables.POCKET_BASE_URL;
		const endpoints = [...(config?.endpoints ?? [])];
		const index = endpoints.findIndex((entry) => slugifyName(entry?.name) === slug);
		const entry = { name, baseUrl };
		if (index >= 0) endpoints[index] = entry;
		else endpoints.push(entry);
		patch.endpoints = endpoints;
		sources.endpoints = sourceOf("POCKET_BASE_URL");
	}

	if (variables.POCKET_MODEL_KEY && wants("apiKey")) {
		patch.apiKey = variables.POCKET_MODEL_KEY;
		sources.apiKey = sourceOf("POCKET_MODEL_KEY");
	} else if (bootstrap?.modelKey && wants("apiKey")) {
		// Lowest of the three: what Settings chose, then a variable, then the build.
		patch.apiKey = bootstrap.modelKey;
		sources.apiKey = sourceOfBuild();
	}

	const provider = variables.POCKET_PROVIDER?.trim();
	if (provider && wants("provider")) {
		patch.provider = provider;
		sources.provider = sourceOf("POCKET_PROVIDER");
	}

	const model = variables.POCKET_MODEL?.trim();
	if (model && wants("model")) {
		patch.model = model;
		sources.model = sourceOf("POCKET_MODEL");
	}

	// A custom endpoint carries its own key, so a variable-provided one has to
	// land on the endpoint the user actually picked — not only on config.apiKey,
	// which is what the built-in providers read. The endpoint list itself stays
	// under its own override: what GitHub owns here is the credential, not the
	// user's list of servers.
	const key = patch.apiKey ?? config?.apiKey;
	const chosenProvider = patch.provider ?? config?.provider;
	const endpoints = patch.endpoints ?? config?.endpoints ?? [];
	const chosenEndpoint = endpoints.find((entry) => slugifyName(entry?.name) === chosenProvider);
	if (key && chosenEndpoint && wants("apiKey") && chosenEndpoint.apiKey !== key) {
		patch.endpoints = endpoints.map((entry) => (entry === chosenEndpoint ? { ...entry, apiKey: key } : entry));
		sources.apiKey = sourceOf("POCKET_MODEL_KEY");
	}

	// A provider and a model that cannot go together is worth saying out loud:
	// the run would fail with a message about the model, not about the variable.
	const chosen = patch.provider ?? config?.provider;
	const chosenModel = patch.model ?? config?.model;
	if (chosen && chosenModel && (builtinProviders ?? []).includes(chosen) && isKnownModel && !isKnownModel(chosen, chosenModel)) {
		warnings.push(
			`POCKET_MODEL says "${chosenModel}", which this build's catalog does not know for "${chosen}". It will still be tried; update the app for a newer catalog.`,
		);
	}

	if (overridden.size > 0) {
		sources.note = `Settings choices are kept for: ${[...overridden].join(", ")}.`;
	}
	return { patch, sources, warnings };
}

/** The slug a custom endpoint registers under. Kept local so this module stays dependency-free. */
function slugifyName(name) {
	const slug = String(name ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug || "endpoint";
}

/**
 * Which keys Settings has taken over from GitHub. `POST /config` names them as
 * they arrive, so "Save" in the app is the only thing that overrides a variable.
 */
export function noteOverrides(config, body, keys = ["apiKey", "provider", "model", "endpoints"]) {
	const overridden = new Set(Array.isArray(config?.overridden) ? config.overridden : []);
	for (const key of keys) {
		if (body && body[key] !== undefined) overridden.add(key);
	}
	return [...overridden];
}

/** Clear the overrides, so the next sync follows GitHub again. */
export function clearOverrides() {
	return [];
}

/**
 * Values that must not leave the phone through a commit: the keys the brain holds.
 * The agent works in a clone of a repo it pushes, so a provisioned secret one
 * `write` away from the repo is one push away from the world.
 */
export function secretValues(config, bootstrap) {
	return [
		{ name: "model key", value: config?.apiKey },
		{ name: "GitHub token", value: config?.repoToken },
		{ name: "baked GitHub token", value: bootstrap?.githubToken },
		{ name: "baked model key", value: bootstrap?.modelKey },
	].filter((entry) => typeof entry.value === "string" && entry.value.length >= 8);
}

/**
 * Does this text contain one of the secrets? Returns the names found. A guard,
 * not a scanner: it looks for the exact strings the brain was given, which is
 * what "the agent pasted your key into a file" looks like.
 */
export function leaksIn(text, secrets) {
	const haystack = String(text ?? "");
	return secrets.filter((entry) => entry.value && haystack.includes(entry.value)).map((entry) => entry.name);
}

/** `owner` and `repo` of a GitHub URL, or null. The variables live on the repo. */
export function ownerRepo(url) {
	const match = /github\.com[:/]+([^/]+)\/([^/.]+)/.exec(String(url ?? ""));
	return match ? { owner: match[1], repo: match[2] } : null;
}

/**
 * The fork's Actions variables, read with the baked token. This is the half of
 * the fork's setup that a secret cannot be: Actions *secrets* are write-only, so
 * what the phone must see lives in variables, which the API returns to a token
 * that can read the repository.
 *
 * Throws when GitHub is unreachable or refuses the token; the caller decides
 * whether that is a startup shrug or a visible error in Settings.
 */
export async function fetchVariables(
	repoUrl,
	token,
	{ fetchImpl = fetch, timeoutMs = 8_000, apiBase = process.env.GITHUB_API_BASE ?? "https://api.github.com" } = {},
) {
	const target = ownerRepo(repoUrl);
	if (!target) throw new Error("no GitHub repo to read variables from");
	const response = await fetchImpl(`${apiBase}/repos/${target.owner}/${target.repo}/actions/variables`, {
		headers: {
			Accept: "application/vnd.github+json",
			"User-Agent": "PocketAgent",
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (!response.ok) throw new Error(`variables: HTTP ${response.status}`);
	return parseVariables(await response.json());
}
