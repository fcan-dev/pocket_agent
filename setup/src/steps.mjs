/**
 * The steps, in the order a person lives them.
 *
 * Each one asks "is this already true?" before doing anything, so a lost
 * connection or a second run continues instead of starting over. Each one
 * verifies what it did, because the failure this tool exists to prevent is a
 * setup that says it worked and does not.
 */
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { SetupError } from "./errors.mjs";
import { gh } from "./gh.mjs";
import { askLine } from "./prompt.mjs";

/** git, in the clone. Errors carry its own words; they are usually the good ones. */
export function git(ctx, args, { cwd, allowFailure = false } = {}) {
	const result = spawnSync("git", args, {
		env: ctx.env ?? process.env,
		cwd,
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
	if (result.error) throw new SetupError(`could not run git: ${result.error.message}`, "Install git.");
	const out = { code: result.status ?? 1, stdout: (result.stdout ?? "").trim(), stderr: (result.stderr ?? "").trim() };
	if (out.code !== 0 && !allowFailure) {
		throw new SetupError(`git ${args.join(" ")} failed`, out.stderr || `exit ${out.code}`);
	}
	return out;
}

/** The remotes of a clone, as {name: url}; empty if it is not a clone. */
function remotes(dir, ctx) {
	const listing = git(ctx, ["-C", dir, "remote", "-v"], { allowFailure: true });
	if (listing.code !== 0) return {};
	const map = {};
	for (const line of listing.stdout.split("\n")) {
		const [name, url] = line.split(/\s+/);
		if (name && url) map[name] = url;
	}
	return map;
}

/** owner/name out of any GitHub remote URL, or null. */
export function remoteSlug(url) {
	const match = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url ?? "");
	return match ? `${match[1]}/${match[2]}` : null;
}

/**
 * Step 0: the clone. Into `--dir`, or wherever the person says, reusing a clone
 * that is already the right one.
 */
export async function ensureClone(ctx) {
	let dir = resolve(ctx.dir);
	const name = ctx.repo.split("/")[1];

	if (existsSync(resolve(dir, ".git"))) {
		const found = remotes(dir, ctx);
		const urls = Object.values(found);
		if (urls.some((url) => (remoteSlug(url) ?? "").split("/")[1] === name)) {
			ctx.log.ok(`reusing the clone at ${dir}`);
			return dir;
		}
		throw new SetupError(`${dir} is a clone of something else`, `Point --dir at a fresh path.`);
	}

	if (existsSync(dir) && readdirSync(dir).length > 0) {
		throw new SetupError(`${dir} exists and is not a clone`, `Pass --dir <path>, or remove it.`);
	}

	if (!ctx.dirExplicit && !ctx.yes) {
		dir = resolve(await askLine("Where should the clone live?", ctx, ctx.dir));
	}

	ctx.log.step(`cloning ${ctx.repo} into ${dir}`);
	gh(ctx, ["repo", "clone", ctx.repo, dir, "--", "--quiet"]);
	// origin becomes the fork in the next step; what this clone came from is the
	// thing it should be able to pull from later.
	git(ctx, ["-C", dir, "remote", "rename", "origin", "upstream"]);
	ctx.log.ok(`cloned ${ctx.repo}`);
	return dir;
}
