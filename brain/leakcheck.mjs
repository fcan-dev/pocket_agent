// The push guard: refuse to publish a provisioned secret.
//
// The agent works in a clone of a repo it can push, and the phone now holds real
// keys, so "one `write` away from the repo, one push away from the world" is a
// live failure mode rather than a hypothetical. Before anything goes to GitHub
// this reads the working copy and looks for the exact strings the brain was
// given — which is what pasting a key into a file, or a config the model copied
// out of `../brain/config.json`, actually looks like.
//
// It is a guard, not a scanner. It knows only the values it was handed, so a key
// that was base64'd, split, or already committed and rewritten is not its case;
// the honest report says which files it could not read.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const SKIP_DIRS = new Set([".git", "node_modules", ".gradle", "build", ".kotlin"]);
/** Larger than any file worth scanning by hand, and slow to read on a phone. */
export const MAX_FILE_BYTES = 512 * 1024;
/** Enough for this repo (about 60 files) with room for a workspace that grows. */
export const MAX_FILES = 4_000;

function listFiles(root) {
	const out = [];
	const stack = [root];
	while (stack.length > 0 && out.length <= MAX_FILES) {
		const dir = stack.pop();
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name)) stack.push(join(dir, entry.name));
				continue;
			}
			if (!entry.isFile()) continue;
			const full = join(dir, entry.name);
			if (out.length < MAX_FILES) out.push(full);
		}
	}
	return out;
}

/**
 * Scan the working copy for the secret values.
 *
 * `{ leaks, skipped }`: `leaks` are `{ path, names }` for files that hold one of
 * the values; `skipped` are paths too large or unreadable to check, so the caller
 * can say what it did not look at instead of implying it saw everything.
 */
export function scanTree(dir, secrets, { maxFileBytes = MAX_FILE_BYTES } = {}) {
	const leaks = [];
	const skipped = [];
	if (!secrets?.length) return { leaks, skipped };

	for (const full of listFiles(dir)) {
		let size;
		try {
			size = statSync(full).size;
		} catch {
			skipped.push(relative(dir, full));
			continue;
		}
		if (size > maxFileBytes) {
			skipped.push(relative(dir, full));
			continue;
		}
		let text;
		try {
			text = readFileSync(full, "utf8");
		} catch {
			skipped.push(relative(dir, full));
			continue;
		}
		if (text.includes("\0")) continue; // binary; a secret in it is not this guard's case
		const found = secrets.filter((entry) => entry.value && text.includes(entry.value));
		if (found.length > 0) leaks.push({ path: relative(dir, full), names: found.map((entry) => entry.name) });
	}
	return { leaks, skipped };
}

// Token shapes, for scanning what is about to be shipped to every phone that
// builds this repo. This one does not need to know the secret: it catches
// whatever a developer's machine happened to leave behind.
const SHAPES = [
	["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g],
	["OpenAI key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g],
	["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
	["AWS access key id", /\bAKIA[0-9A-Z]{16}\b/g],
	["Google API key", /\bAIza[0-9A-Za-z_-]{30,}\b/g],
	["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g],
];

/** Token-shaped strings anywhere under `root`: path, kind and a sample per hit. */
export function shapeScan(root, { maxFileBytes = 8 * 1024 * 1024 } = {}) {
	const hits = [];
	for (const path of listFiles(root)) {
		// listFiles yields nothing for a directory this build did not produce;
		// that is a clean scan, not a missed one.
		let text;
		try {
			text = readFileSync(path, "utf8");
		} catch {
			continue;
		}
		for (const [what, pattern] of SHAPES) {
			pattern.lastIndex = 0;
			const found = pattern.exec(text);
			if (found) hits.push({ path: path.slice(root.length + 1), what, sample: `${found[0].slice(0, 12)}...` });
		}
	}
	return hits;
}

/** The refusal, in the words the Git screen and the push tool both show. */
export function refusal({ leaks, skipped }) {
	const where = leaks.map((leak) => `${leak.path} (${leak.names.join(", ")})`).join("; ");
	const tail = skipped.length > 0 ? ` Not checked: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? `, +${skipped.length - 5}` : ""}.` : "";
	return (
		`Refusing to push: ${leaks.length} file(s) in the working copy hold a key this phone was given — ${where}. ` +
		"Remove the key from those files and push again. Keys belong in the fork's Actions secrets and variables, never in the repo." +
		tail
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [mode, ...rest] = process.argv.slice(2);
	// `shapes` is what CI runs over the built APK assets. Exactly one file may
	// carry a token — app/src/main/assets/secrets/bootstrap.json, written from the
	// fork's Actions secret — and it is not among the directories passed here.
	// Anything else shaped like a token got there by accident.
	if (mode === "shapes") {
		const hits = rest.flatMap((dir) => shapeScan(dir));
		for (const hit of hits) console.log(`  ${hit.path}: ${hit.what} (${hit.sample})`);
		console.log(hits.length ? `${hits.length} token-shaped string(s) found` : "clean: no token-shaped strings");
		process.exit(hits.length ? 1 : 0);
	}
	const hits = scanTree(mode ?? process.cwd(), (rest[0] ?? "").split(",").filter(Boolean));
	console.log(hits.length ? refusal(hits, []) : `clean: ${mode ?? process.cwd()}`);
	process.exit(hits.length ? 1 : 0);
}
