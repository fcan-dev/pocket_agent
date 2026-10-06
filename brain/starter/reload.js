// Injected into every Canvas page by the brain.
//
// Two things live here, both of which a widget would otherwise have to opt into:
//   - hot reload, so editing a file updates what is on screen in about a second
//   - per-widget storage, scoped by slug, because every widget shares one origin
//     and a plain localStorage would leak between them
(() => {
	if (window.__canvasClient) return;
	window.__canvasClient = true;

	// --- hot reload ---
	const connect = () => {
		const source = new EventSource("/canvas/events");
		source.addEventListener("reload", () => {
			location.reload();
		});
		// EventSource reconnects on its own after an error, which is what we want
		// when the brain restarts underneath an open Canvas.
	};
	connect();

	// --- storage ---
	// Only a page served from /canvas/apps/<slug>/ has a store. The board itself
	// gets the API but no slug, so its calls are inert no-ops.
	const slug = /^\/canvas\/apps\/([^/]+)/.exec(location.pathname)?.[1];

	const url = (suffix) => `/canvas/kv/${encodeURIComponent(slug)}${suffix}`;

	const readValues = async (response) => {
		if (!response.ok) return {};
		try {
			return (await response.json()).values ?? {};
		} catch {
			return {};
		}
	};

	window.canvas = {
		slug: slug ?? null,
		kv: {
			async get() {
				if (!slug) return {};
				try {
					return await readValues(await fetch(url(""), { cache: "no-store" }));
				} catch {
					return {};
				}
			},
			async set(key, value) {
				if (!slug) return {};
				try {
					const response = await fetch(url(`/${encodeURIComponent(key)}`), {
						method: "PUT",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ value }),
					});
					return await readValues(response);
				} catch {
					return {};
				}
			},
			async delete(key) {
				if (!slug) return {};
				try {
					const response = await fetch(url(`/${encodeURIComponent(key)}`), { method: "DELETE" });
					return await readValues(response);
				} catch {
					return {};
				}
			},
		},
	};
})();
