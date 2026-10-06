// Hot reload plumbing: a filtered filesystem watcher feeding an SSE hub.
//
// SSE rather than WebSocket because the channel is one-way and the browser
// reconnects on its own, which is exactly the behaviour we want when the brain
// restarts underneath an open Canvas.
import { watch } from "node:fs";
import { statSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * True when a path lies inside a .git directory.
 *
 * This matters more than it looks. Every commit rewrites many files under .git/,
 * so without this filter a commit would fire the reload channel and blank the
 * Canvas in the middle of the user's work.
 */
export function isIgnoredWatchPath(relativePath) {
	const parts = String(relativePath).split(/[\\/]+/);
	return parts.some((part) => part === ".git");
}

/**
 * Decides whether a raw watch event should turn into a reload.
 *
 * Two things are filtered beyond .git, both verified on macOS:
 *   - an event naming the watched root's own basename. FSEvents reports ancestors,
 *     so a change inside a subdirectory also arrives as the root's name.
 *   - an event naming a directory. Same ancestor reporting; the specific file event
 *     arrives in the same burst, so nothing is lost by dropping the coarse ones.
 * The .git filter is the one that matters: every commit rewrites files under .git/,
 * and without it a commit would blank the Canvas mid-edit.
 */
export function isReloadEvent({ root, filename, isDirectory }) {
	if (!filename) return false;
	if (filename === basename(root)) return false;
	if (isIgnoredWatchPath(filename)) return false;
	if (isDirectory(filename)) return false;
	return true;
}

/**
 * Coalesce filesystem changes into single notifications.
 * A missing root is not fatal: there is simply nothing to watch.
 */
export function createWatcher({ root, debounceMs = 120, onChange }) {
	let timer = null;
	let pending = null;
	let watcher = null;

	const isDirectory = (name) => {
		try {
			return statSync(join(root, name)).isDirectory();
		} catch {
			// A missing path is a deletion, which we do want to reload for.
			return false;
		}
	};

	try {
		watcher = watch(root, { recursive: true }, (_event, filename) => {
			const name = filename === null ? "" : String(filename);
			if (!isReloadEvent({ root, filename: name, isDirectory })) return;

			pending = name;
			if (timer !== null) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = null;
				const changed = pending ?? "";
				pending = null;
				try {
					onChange(changed);
				} catch {
					// A misbehaving listener must not take the watcher down.
				}
			}, debounceMs);
		});
	} catch {
		return { close() {} };
	}

	return {
		close() {
			if (timer !== null) clearTimeout(timer);
			timer = null;
			try {
				watcher?.close();
			} catch {
				// already gone
			}
			watcher = null;
		},
	};
}

/** Fan out reload events to every connected Canvas. */
export function createSseHub() {
	const clients = new Set();

	return {
		get size() {
			return clients.size;
		},

		subscribe(res) {
			res.writeHead(200, {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-store",
				Connection: "keep-alive",
			});
			res.write(": connected\n\n");
			clients.add(res);
			res.on("close", () => {
				clients.delete(res);
			});
		},

		broadcast(event, data) {
			const frame = `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
			for (const res of [...clients]) {
				try {
					res.write(frame);
				} catch {
					clients.delete(res);
				}
			}
		},

		closeAll() {
			for (const res of [...clients]) {
				try {
					res.end();
				} catch {
					// already gone
				}
			}
			clients.clear();
		},
	};
}
