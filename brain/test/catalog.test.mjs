import assert from "node:assert/strict";
import test from "node:test";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { DEFAULT_ENDPOINT_NAME as BRAIN_ENDPOINT_NAME } from "../secrets.mjs";
import { DEFAULT_ENDPOINT_NAME as SETUP_ENDPOINT_NAME, PROVIDERS } from "../../setup/src/providers.mjs";

/**
 * The setup tool carries its own copy of two facts the brain owns: the model a
 * provider starts with, and what a custom endpoint is called. Both drifted once
 * — openrouter's default was pi's CLI `provider/model` form, and the endpoint
 * had two names — so both are pinned here, against the catalog this build
 * actually ships.
 */
const models = builtinModels();

test("every setup default is a model this build can run", () => {
	for (const provider of PROVIDERS) {
		if (provider.id === "local" || !provider.defaultModel) continue;
		const ids = models.getModels(provider.id).map((model) => model.id);
		assert.ok(
			ids.includes(provider.defaultModel),
			`setup starts ${provider.id} on "${provider.defaultModel}", which pi-ai's catalog does not have`,
		);
	}
});

test("a model id carries no provider prefix", () => {
	for (const provider of PROVIDERS) {
		if (!provider.defaultModel) continue;
		assert.ok(
			!provider.defaultModel.startsWith(`${provider.id}/`),
			`${provider.defaultModel} is pi's provider/model form; the brain stores the provider separately`,
		);
	}
});

test("setup and the brain give a custom endpoint the same name", () => {
	assert.equal(SETUP_ENDPOINT_NAME, BRAIN_ENDPOINT_NAME);
	assert.equal(BRAIN_ENDPOINT_NAME, "Local");
});
