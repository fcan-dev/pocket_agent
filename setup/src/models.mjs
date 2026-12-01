/**
 * The model ids a provider will actually answer for.
 *
 * Asking the provider beats carrying a catalogue: a stale list is how somebody
 * picks a model that was retired, and the error only shows up in a chat that
 * never replies. Every entry here is a plain HTTP call; none of them need a new
 * dependency.
 *
 * `null` means "this provider cannot be listed" — the caller falls back to a
 * default and lets the person type an id.
 */
import { providerById } from "./providers.mjs";

function join(base, path) {
	return `${String(base).replace(/\/+$/, "")}${path}`;
}

export async function fetchModelIds(provider, { key, baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
	const spec = providerById(provider);
	if (!spec?.list) return null;

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		let url;
		const headers = { accept: "application/json" };
		if (spec.id === "openrouter") {
			url = baseUrl ? join(baseUrl, "/api/v1/models") : spec.list;
		} else if (spec.id === "local") {
			if (!baseUrl) return null;
			url = join(baseUrl, "/models");
		} else if (spec.id === "anthropic") {
			url = spec.list;
			headers["x-api-key"] = key;
			headers["anthropic-version"] = "2023-06-01";
		} else if (spec.id === "google") {
			url = `${spec.list}?key=${encodeURIComponent(key ?? "")}`;
		} else {
			if (!baseUrl) return null;
			url = join(baseUrl, spec.list);
			if (key) headers.authorization = `Bearer ${key}`;
		}

		const response = await fetchImpl(url, { headers, signal: controller.signal });
		if (!response.ok) return null;
		const body = await response.json();
		const data = Array.isArray(body) ? body : spec.id === "google" ? (body.models ?? []) : (body.data ?? []);
		const ids = data
			.map((m) => m?.id ?? m?.name ?? "")
			.map((id) => id.replace(/^models\//, ""))
			.filter(Boolean);
		// Keep the provider's own order: it is the order of what they recommend,
		// and alphabetical puts retired models first.
		return ids.length > 0 ? [...new Set(ids)] : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}
