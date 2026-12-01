/**
 * A `ctx` for tests that never touches the network, never prompts, and always
 * writes into a fresh directory.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const quiet = { step() {}, ok() {}, warn() {}, fail() {} };

export function makeCtx(overrides = {}) {
	return {
		repo: "o/r",
		dir: join(mkdtempSync(join(tmpdir(), "pa-")), "pocket-agent"),
		env: process.env,
		log: quiet,
		isTTY: false,
		yes: false,
		skipModel: false,
		...overrides,
	};
}
