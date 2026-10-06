// Per-widget key-value storage.
//
// localStorage alone is not enough: every widget is served from one origin, so the
// browser store would be shared between them. Scoping by slug is the whole point.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { readCanvasManifest } from "./canvas.mjs";

/** Ids in the canvas manifest. The manifest is the authority, not the filesystem. */
export function listItemIds(root) {
	return readCanvasManifest(root).items.map((item) => item.id);
}

/**
 * A single JSON file holding one object per widget.
 *
 * Every read and write re-checks that the slug is still a real widget, so a widget
 * deleted mid-session stops being addressable instead of silently keeping storage.
 */
export function createWidgetStore({ file, root }) {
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

	const assertKnown = (id) => {
		if (!listItemIds(root).includes(id)) {
			throw new Error(`unknown item: ${id}`);
		}
	};

	return {
		get(id) {
			assertKnown(id);
			const stored = load()[id];
			return stored && typeof stored === "object" ? { ...stored } : {};
		},

		set(id, key, value) {
			assertKnown(id);
			const state = load();
			state[id] = { ...(state[id] ?? {}), [key]: value };
			save(state);
			return state[id];
		},

		remove(id, key) {
			assertKnown(id);
			const state = load();
			if (state[id]) {
				delete state[id][key];
				save(state);
			}
		},
	};
}
