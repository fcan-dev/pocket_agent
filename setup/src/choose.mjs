/**
 * Two questions that used to be one free-text field each.
 *
 * A menu of five providers with the common one first, and models listed from the
 * provider rather than typed from memory. Typing a model id is still possible —
 * `other` and `c` are the escapes — but it is no longer the only way.
 */
import { PROVIDERS, providerById } from "./providers.mjs";
import { askLine } from "./prompt.mjs";

/** Printed once, above the provider prompt. */
export function providerMenu() {
	return PROVIDERS.map((p, i) => `  ${i + 1}) ${p.label}`).join("\n");
}

export async function chooseProvider(ctx) {
	const given = ctx.answers?.provider;
	if (given) return providerById(given) ?? { id: given, label: given, needsKey: true, defaultModel: "" };

	if (!ctx.isTTY) return PROVIDERS[0];
	const ask = ctx.ask ?? ((question, fallback) => askLine(question, ctx, fallback));

	ctx.log.say(providerMenu());
	const answer = (await ask("Provider (number, or an id)", "1")).trim();
	if (/^\d+$/.test(answer)) {
		const picked = PROVIDERS[Number(answer) - 1];
		if (picked) return picked;
	}
	return providerById(answer) ?? { id: answer, label: answer, needsKey: true, defaultModel: "" };
}

/**
 * The model a run that cannot ask takes: the default when the provider still
 * lists it, then the same family (`gpt-5-mini` finds `openai/gpt-5-mini` and
 * `gpt-5-mini:batch`), then whatever the provider lists first.
 *
 * The first entry is the worst of the three: a provider's order is not a
 * recommendation, and a retired default should not quietly become an unrelated
 * model. Saying which one it took is the point — silence is how a run ends up on
 * a model nobody chose.
 */
function pickWithoutAsking(ctx, spec, models) {
	const wanted = spec?.defaultModel ?? "";
	if (!wanted) return models[0];
	if (models.includes(wanted)) return wanted;

	// A tag (`:batch`, `:free`) and a vendor prefix are not part of the family:
	// `openai/gpt-5-mini:batch` is still the model this default names.
	const family = (id) => id.split(":")[0].split("/").pop();
	const wantedFamily = family(wanted);
	const related = models.find((id) => family(id) === wantedFamily);
	const picked = related ?? models[0];
	ctx.log?.warn?.(`the provider no longer lists "${wanted}"; using "${picked}"`);
	return picked;
}

export async function chooseModel(ctx, { provider, models }) {
	if (ctx.answers?.model) return ctx.answers.model;
	const spec = providerById(provider);

	if (!models || models.length === 0) {
		const fallback = spec?.defaultModel ?? "";
		if (!ctx.isTTY) return fallback;
		const ask = ctx.ask ?? ((question, d) => askLine(question, ctx, d));
		return (await ask("Model id", fallback)).trim() || fallback;
	}

	if (!ctx.isTTY) return pickWithoutAsking(ctx, spec, models);

	const ask = ctx.ask ?? ((question, d) => askLine(question, ctx, d));
	const filter = (await ask("Filter models? (Enter for all)", "")).trim().toLowerCase();
	const matches = (filter ? models.filter((m) => m.toLowerCase().includes(filter)) : models).slice(0, 20);
	if (matches.length === 0) return models[0];

	ctx.log.say(matches.map((m, i) => `  ${i + 1}) ${m}`).join("\n"));
	const pick = (await ask("Number, or c to type an id", "1")).trim();
	if (/^c|type/i.test(pick)) {
		return (await ask("Model id", spec?.defaultModel ?? "")).trim() || matches[0];
	}
	const n = Number(pick);
	return matches[Number.isInteger(n) && n >= 1 && n <= matches.length ? n - 1 : 0];
}
