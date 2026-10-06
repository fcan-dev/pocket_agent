// Per-widget key-value storage.
//
// localStorage alone is not enough: every widget is served from one origin, so the
// browser store would be shared between them. Scoping by slug is the whole point.
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Directory names directly under `appsDir` that carry an app.json. */
export function listWidgetSlugs(appsDir) {
	let names;
	try {
		names = readdirSync(appsDir);
	} catch {
		return [];
	}

	const slugs = [];
	for (const name of names) {
		if (name.startsWith(".")) continue;
		try {
			const dir = join(appsDir, name);
			if (!statSync(dir).isDirectory()) continue;
			if (!statSync(join(dir, "app.json")).isFile()) continue;
			slugs.push(name);
		} catch {
			// Not a widget. Skip it rather than failing the listing.
		}
	}
	return slugs.sort();
}

/**
 * A single JSON file holding one object per widget.
 *
 * Every read and write re-checks that the slug is still a real widget, so a widget
 * deleted mid-session stops being addressable instead of silently keeping storage.
 */
export function createWidgetStore({ file, appsDir }) {
	const load = () => {
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8"));
			if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
			return parsed;
		} catch {
			// A corrupt or absent store is an empty store, never a crash.
			return {};
		}
	};

	const save = (state) => {
		mkdirSync(dirname(file), { recursive: true });
		const temporary = `${file}.tmp`;
		writeFileSync(temporary, JSON.stringify(state, null, 2));
		renameSync(temporary, file);
	};

	const assertKnown = (slug) => {
		if (!listWidgetSlugs(appsDir).includes(slug)) {
			throw new Error(`unknown widget: ${slug}`);
		}
	};

	return {
		get(slug) {
			assertKnown(slug);
			const stored = load()[slug];
			return stored && typeof stored === "object" ? { ...stored } : {};
		},

		set(slug, key, value) {
			assertKnown(slug);
			const state = load();
			state[slug] = { ...(state[slug] ?? {}), [key]: value };
			save(state);
			return state[slug];
		},

		remove(slug, key) {
			assertKnown(slug);
			const state = load();
			if (state[slug]) {
				delete state[slug][key];
				save(state);
			}
		},
	};
}
