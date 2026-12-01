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
import { gh, ghJson } from "./gh.mjs";
import { askLine, readSecret } from "./prompt.mjs";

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

/**
 * Step 1: the private fork.
 *
 * A fork made through the API keeps the upstream history and stays private, and
 * `origin` then points at it — so the phone clones what the person owns, while
 * `upstream` remains the thing they can pull from.
 */
export async function ensureFork(ctx) {
	const dir = ctx.dir;
	const login = gh(ctx, ["api", "user", "--jq", ".login"]).stdout.trim();
	if (!login) throw new SetupError("gh did not say who you are", "Run: gh auth login");
	const name = ctx.repo.split("/")[1];
	const slug = `${login}/${name}`;

	const existing = gh(ctx, ["api", `repos/${slug}`], { allowFailure: true });
	if (existing.code !== 0) {
		ctx.log.step(`forking ${ctx.repo}`);
		gh(ctx, ["repo", "fork", ctx.repo, "--remote=false"]);
	}

	const fork = ghJson(ctx, ["api", `repos/${slug}`]);
	if (!fork?.private) {
		throw new SetupError(`${slug} is not private`, `Make it private in Settings → General, then run this again.`);
	}

	git(ctx, ["-C", dir, "remote", "remove", "origin"], { allowFailure: true });
	git(ctx, ["-C", dir, "remote", "add", "origin", `https://github.com/${slug}`]);
	ctx.log.ok(`fork: ${slug} (private)`);
	return { owner: login, name, url: `https://github.com/${slug}` };
}

/** Step 2: the fork's Actions have to be on before a build can exist. */
export async function ensureActions(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;
	gh(ctx, ["api", "-X", "PUT", `repos/${slug}/actions/permissions`, "-F", "enabled=true"]);
	gh(ctx, ["workflow", "enable", "android.yml", "--repo", slug]);
	ctx.log.ok("Actions and the Android workflow are on");
}

const DEFAULT_PROVIDER = "openrouter";
const DEFAULT_MODEL = "openrouter/openai/gpt-5-mini";

/**
 * Step 5: the model, as repository variables.
 *
 * Variables, not secrets, because the phone has to read them back at startup and
 * a secret is write-only through the API. The key is safe there because nothing
 * can read this repo's variables without the baked token, and the push guard
 * refuses to commit it anywhere.
 */
export async function ensureVariables(ctx, fork) {
	if (ctx.skipModel) {
		ctx.log.warn("model settings left out — the phone will say they are missing, and Settings can add them");
		return [];
	}
	const slug = `${fork.owner}/${fork.name}`;
	const answers = ctx.answers ?? {};

	const provider = answers.provider ?? (await askLine("Model provider?", ctx, DEFAULT_PROVIDER));
	const model = answers.model ?? (await askLine("Model id?", ctx, DEFAULT_MODEL));
	let key = answers.key;
	if (!key) key = (ctx.env?.POCKET_MODEL_KEY ?? "").trim();
	if (!key) key = await readSecret("Model API key: ", ctx);

	const values = { POCKET_PROVIDER: provider, POCKET_MODEL: model, POCKET_MODEL_KEY: key };
	if (answers.baseUrl) values.POCKET_BASE_URL = answers.baseUrl;

	for (const [name, value] of Object.entries(values)) {
		gh(ctx, ["api", "-X", "POST", `repos/${slug}/actions/variables`, "--input", "-"], {
			input: JSON.stringify({ name, value }),
		});
	}

	const { stdout } = gh(ctx, ["api", `repos/${slug}/actions/variables`, "--jq", ".variables[].name"]);
	const present = stdout
		.split("\n")
		.map((line) => line.split(/\s+/)[0])
		.filter(Boolean);
	const missing = Object.keys(values).filter((name) => !present.includes(name));
	if (missing.length > 0) {
		throw new SetupError(`these variables did not land: ${missing.join(", ")}`, `Set them by hand on ${slug}.`);
	}

	ctx.log.ok(`model settings written (${Object.keys(values).join(", ")})`);
	return Object.keys(values);
}
