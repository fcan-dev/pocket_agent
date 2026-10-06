// The two permanent lanes.
//
//   shell  -> this repo on main. A push builds an APK.
//   canvas -> the widgets, on a canvas branch. A push builds nothing.
//
// They are separate directories and separate repositories on purpose: widget work
// must never dirty the shell's working tree, and vice versa.
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as git from "./git.mjs";

export const DEFAULT_DATA_DIR = process.env.BRAIN_DIR ?? dirname(fileURLToPath(import.meta.url));

export function resolveTarget(name, roots = {}) {
	const dataDir = roots.dataDir ?? DEFAULT_DATA_DIR;
	const table = {
		shell: {
			name: "shell",
			dir: roots.workspace ?? process.env.WORKSPACE ?? join(dataDir, "workspace"),
			branch: "main",
			triggersBuild: true,
		},
		canvas: {
			name: "canvas",
			dir: roots.canvas ?? process.env.CANVAS_DIR ?? join(dataDir, "canvas"),
			branch: "canvas",
			triggersBuild: false,
		},
	};
	return table[name];
}

export function listTargets(roots = {}) {
	return [resolveTarget("shell", roots), resolveTarget("canvas", roots)];
}

/**
 * A canvas with no remote is still a working repository: it is initialised locally
 * on the canvas branch so commits and history work with zero setup.
 */
export async function ensureCanvasRepo(dir, branch = "canvas") {
	if (existsSync(join(dir, ".git"))) return { initialised: false };
	await git.init({ dir, branch });
	const ignore = join(dir, ".gitignore");
	if (!existsSync(ignore)) writeFileSync(ignore, "*.log\n");
	return { initialised: true };
}
