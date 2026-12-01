/**
 * Every GitHub action this tool takes goes through `gh`.
 *
 * gh owns the credential: it injects it per invocation, writes nothing to the
 * global git config, and knows how to set a secret without the value ever
 * appearing in an argument list. That is worth a dependency on a binary a
 * GitHub user already has.
 */
import { spawnSync } from "node:child_process";
import { SetupError } from "./errors.mjs";

/**
 * Run gh. Throws unless `allowFailure`; a failure carries gh's own words, since
 * "must have admin rights" is more useful than anything we would write.
 */
export function gh(ctx, args, { input, allowFailure = false } = {}) {
	const result = spawnSync("gh", args, {
		env: ctx.env ?? process.env,
		input: input ?? "",
		encoding: "utf8",
		maxBuffer: 32 * 1024 * 1024,
	});
	if (result.error) {
		throw new SetupError(`could not run gh: ${result.error.message}`, "Is gh installed? https://cli.github.com");
	}
	const out = {
		code: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: (result.stderr ?? "").trim(),
	};
	if (out.code !== 0 && !allowFailure) {
		throw new SetupError(`gh ${args.join(" ")} failed`, out.stderr || `exit ${out.code}`);
	}
	return out;
}

/** gh, parsed as JSON. `--input -` is how bodies travel without touching argv. */
export function ghJson(ctx, args, opts = {}) {
	const { stdout } = gh(ctx, args, opts);
	try {
		return JSON.parse(stdout);
	} catch {
		throw new SetupError(`gh ${args.join(" ")} did not return JSON`, stdout.slice(0, 200));
	}
}
