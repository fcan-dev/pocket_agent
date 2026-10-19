// The shell lane: this repo on main. A push builds an APK.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_DATA_DIR = process.env.BRAIN_DIR ?? dirname(fileURLToPath(import.meta.url));

export function resolveTarget(name, roots = {}) {
	if (name !== "shell") return undefined;
	const dataDir = roots.dataDir ?? DEFAULT_DATA_DIR;
	return {
		name: "shell",
		dir: roots.workspace ?? process.env.WORKSPACE ?? join(dataDir, "workspace"),
		branch: "main",
		triggersBuild: true,
	};
}
