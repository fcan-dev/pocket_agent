import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ENDPOINT_NAME, leaksIn, noteOverrides, parseBootstrap, parseVariables, planProvisioning, secretValues } from "../secrets.mjs";

const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-");

test("a baked bootstrap says what it carries, and silence is not an error", () => {
	assert.deepEqual(parseBootstrap('{"githubToken":"ghp_x","repoUrl":"https://github.com/me/fork"}'), {
		githubToken: "ghp_x",
		repoUrl: "https://github.com/me/fork",
	});
	// A local build, a fork that set no secret, and a truncated asset all mean the
	// same thing: provision nothing, fall back to what Settings holds.
	assert.deepEqual(parseBootstrap(""), {});
	assert.deepEqual(parseBootstrap("not json"), {});
	assert.deepEqual(parseBootstrap('{"githubToken":"  "}'), {});
});

test("a model key baked into the build is read, and blank means none", () => {
	assert.deepEqual(parseBootstrap('{"modelKey":"sk-baked-123"}'), { modelKey: "sk-baked-123" });
	assert.deepEqual(parseBootstrap('{"modelKey":"  "}'), {});
});

test("the key comes from Settings, then a variable, then the build", () => {
	const fromBuild = planProvisioning({
		config: {},
		variables: {},
		bootstrap: { modelKey: "sk-baked-123" },
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.equal(fromBuild.patch.apiKey, "sk-baked-123");
	assert.deepEqual(fromBuild.sources.apiKey, { name: "the build", variable: false });

	const fromVariable = planProvisioning({
		config: {},
		variables: { POCKET_MODEL_KEY: "sk-live-123" },
		bootstrap: { modelKey: "sk-baked-123" },
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.equal(fromVariable.patch.apiKey, "sk-live-123", "a variable outranks the build");

	const fromSettings = planProvisioning({
		config: { apiKey: "sk-mine-123", overridden: ["apiKey"] },
		variables: { POCKET_MODEL_KEY: "sk-live-123" },
		bootstrap: { modelKey: "sk-baked-123" },
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.equal(fromSettings.patch.apiKey, undefined, "a key set on the phone is left alone");
});

test("a variable that is blank is the same as no variable", () => {
	const vars = parseVariables({
		variables: [
			{ name: "POCKET_MODEL_KEY", value: " sk-abc " },
			{ name: "POCKET_MODEL", value: "" },
			{ name: "POCKET_PROVIDER", value: "anthropic" },
			{ name: "UNRELATED", value: "x" },
		],
	});
	// Parsing keeps every variable; only the plan decides which ones are ours.
	assert.deepEqual(vars, { POCKET_MODEL_KEY: "sk-abc", POCKET_PROVIDER: "anthropic", UNRELATED: "x" });
	assert.deepEqual(parseVariables(undefined), {});
	assert.deepEqual(parseVariables({ variables: "nope" }), {});
});

test("GitHub variables fill in the endpoint, the key and the model", () => {
	const plan = planProvisioning({
		config: { provider: "openai", model: "gpt-4o-mini", apiKey: "", endpoints: [] },
		variables: {
			POCKET_MODEL_KEY: "sk-live",
			POCKET_PROVIDER: "anthropic",
			POCKET_MODEL: "claude-sonnet-4-5",
			POCKET_BASE_URL: "http://192.168.1.5:8080/v1",
		},
		builtinProviders: ["openai", "anthropic"],
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.equal(plan.patch.apiKey, "sk-live");
	assert.equal(plan.patch.provider, "anthropic");
	assert.equal(plan.patch.model, "claude-sonnet-4-5");
	assert.deepEqual(plan.patch.endpoints, [{ name: DEFAULT_ENDPOINT_NAME, baseUrl: "http://192.168.1.5:8080/v1" }]);
	assert.deepEqual(plan.sources.apiKey, { name: "POCKET_MODEL_KEY", variable: true });
	assert.deepEqual(plan.warnings, []);
});

test("what the user set in Settings outranks the variable next boot", () => {
	const plan = planProvisioning({
		config: { provider: "local", model: "qwen2.5", apiKey: "mine", endpoints: [], overridden: ["model", "apiKey"] },
		variables: { POCKET_MODEL_KEY: "sk-live", POCKET_MODEL: "claude-sonnet-4-5", POCKET_PROVIDER: "anthropic" },
		builtinProviders: ["anthropic"],
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.equal(plan.patch.model, undefined, "the model chosen on the phone stays chosen");
	assert.equal(plan.patch.apiKey, undefined);
	assert.equal(plan.patch.provider, "anthropic", "a key the user never touched still follows GitHub");
	assert.match(plan.sources.note, /model, apiKey/);
});

test("a base URL variable updates its endpoint instead of stacking another", () => {
	const plan = planProvisioning({
		config: { endpoints: [{ name: DEFAULT_ENDPOINT_NAME, baseUrl: "http://old/v1" }, { name: "Mac", baseUrl: "http://mac/v1" }] },
		variables: { POCKET_BASE_URL: "http://new/v1" },
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.deepEqual(plan.patch.endpoints, [
		{ name: DEFAULT_ENDPOINT_NAME, baseUrl: "http://new/v1" },
		{ name: "Mac", baseUrl: "http://mac/v1" },
	]);
});

test("a variable key lands on the local endpoint it names, not only on the built-in slot", () => {
	// A custom endpoint authenticates with its own key, so "set the key" has to
	// mean that one too — otherwise the phone reads the key and the request goes
	// out with the placeholder.
	const plan = planProvisioning({
		config: { provider: "local", endpoints: [{ name: "Local", baseUrl: "http://mac/v1", apiKey: "stale" }] },
		variables: { POCKET_MODEL_KEY: "sk-live" },
		builtinProviders: ["anthropic"],
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.deepEqual(plan.patch.endpoints, [{ name: "Local", baseUrl: "http://mac/v1", apiKey: "sk-live" }]);
	assert.equal(plan.patch.apiKey, "sk-live");

	const mine = planProvisioning({
		config: { provider: "local", endpoints: [{ name: "Local", baseUrl: "http://mac/v1", apiKey: "mine" }], overridden: ["apiKey"] },
		variables: { POCKET_MODEL_KEY: "sk-live" },
		builtinProviders: ["anthropic"],
		endpointSlug: slug,
		isKnownModel: () => true,
	});
	assert.equal(mine.patch.endpoints, undefined, "a key chosen on the phone stays chosen");
});

test("a model the catalog does not know is a warning, not a wall", () => {
	// pi's catalog is generated at a date; a model released after it must still work.
	const plan = planProvisioning({
		config: {},
		variables: { POCKET_PROVIDER: "anthropic", POCKET_MODEL: "claude-next-year" },
		builtinProviders: ["anthropic"],
		endpointSlug: slug,
		isKnownModel: () => false,
	});
	assert.equal(plan.warnings.length, 1);
	assert.match(plan.warnings[0], /does not know/);
	assert.match(plan.warnings[0], /update the app/);
	assert.equal(plan.patch.model, "claude-next-year", "it is applied anyway");

	const custom = planProvisioning({
		config: {},
		variables: { POCKET_PROVIDER: "github", POCKET_MODEL: "anything" },
		builtinProviders: ["anthropic"],
		endpointSlug: slug,
		isKnownModel: () => false,
	});
	assert.deepEqual(custom.warnings, [], "a local endpoint's model list is the server's own");
});

test("only the keys a save touched become overrides", () => {
	assert.deepEqual(noteOverrides({ overridden: ["endpoints"] }, { provider: "anthropic" }), ["endpoints", "provider"]);
	assert.deepEqual(noteOverrides({ overridden: [] }, {}), []);
	assert.deepEqual(noteOverrides({ overridden: ["model"] }, { systemPrompt: "be terse" }), ["model"]);
});

test("the push guard names the secret a file would publish", () => {
	const secrets = secretValues({ apiKey: "sk-live-1234567890", repoToken: "ghp_1234567890" }, { githubToken: "ghp_1234567890" });
	assert.ok(
		secretValues({}, { modelKey: "sk-baked-1234567890" }).some((entry) => entry.name === "baked model key"),
		"a key baked into the build is scanned for like any other",
	);
	assert.deepEqual(leaksIn("model: sk-live-1234567890", secrets), ["model key"]);
	assert.deepEqual(leaksIn("token ghp_1234567890 and key sk-live-1234567890", secrets), ["model key", "GitHub token", "baked GitHub token"]);
	assert.deepEqual(leaksIn("nothing to see", secrets), []);
	assert.deepEqual(secretValues({ apiKey: "ab", repoToken: "" }, {}), [], "a value too short to be a real key is not worth scanning for");
});
