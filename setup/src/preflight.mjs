/**
 * What has to exist before anything is changed.
 *
 * This is also where the access gate lives: a private repo a person cannot read
 * is the one failure no tool can fix for them, so it is named as itself rather
 * than arriving later as a clone error.
 */
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { SetupError } from "./errors.mjs";
import { gh } from "./gh.mjs";

const NODE_MINIMUM = 20;

/** A PATH lookup, so a test can pretend a binary is absent. */
export function defaultWhich(env) {
	return (bin) => {
		for (const dir of (env.PATH ?? "").split(delimiter)) {
			const path = join(dir, bin);
			try {
				accessSync(path, constants.X_OK);
				return path;
			} catch {}
		}
		return null;
	};
}

const REQUIRED = [
	["git", "Install git: https://git-scm.com/downloads"],
	["openssl", "Install OpenSSL — it signs the keystore: https://www.openssl.org"],
	["gh", "Install the GitHub CLI: https://cli.github.com"],
];

export async function preflight(ctx) {
	const { log, repo } = ctx;
	const env = ctx.env ?? process.env;
	const which = ctx.which ?? defaultWhich(env);

	const major = Number(process.versions.node.split(".")[0]);
	if (!(major >= NODE_MINIMUM)) {
		throw new SetupError(`Needs Node ${NODE_MINIMUM} or newer (this is ${process.version})`, "https://nodejs.org");
	}

	for (const [bin, hint] of REQUIRED) {
		if (!which(bin)) throw new SetupError(`${bin} is not installed`, hint);
	}
	log.ok("node, git, openssl and gh are installed");

	const status = gh(ctx, ["auth", "status"], { allowFailure: true });
	if (status.code !== 0) {
		throw new SetupError("gh is not logged in", "Run: gh auth login");
	}
	log.ok("gh is logged in");

	const access = gh(ctx, ["api", `repos/${repo}`], { allowFailure: true });
	if (access.code !== 0) {
		throw new SetupError(
			`no access to ${repo}`,
			`Ask its owner to add you as a collaborator on ${repo}, then run this again.`,
		);
	}
	log.ok(`can read ${repo}`);
}
