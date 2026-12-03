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
import { chooseModel, chooseProvider } from "./choose.mjs";
import { fetchModelIds } from "./models.mjs";
import { DEFAULT_ENDPOINT_NAME, slugify } from "./providers.mjs";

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
	// The fork lands in an org when one is named — a fork and its upstream cannot
	// share an owner, which is also why the canonical repo cannot be forked by the
	// person who owns it.
	const owner = ctx.org || login;
	const slug = `${owner}/${name}`;

	const existing = gh(ctx, ["api", `repos/${slug}`], { allowFailure: true });
	if (existing.code !== 0) {
		ctx.log.step(`forking ${ctx.repo}${ctx.org ? ` into ${ctx.org}` : ""}`);
		gh(ctx, ["repo", "fork", ctx.repo, ...(ctx.org ? ["--org", ctx.org] : []), "--remote=false"]);
	}

	let fork = ghJson(ctx, ["api", `repos/${slug}`]);
	// Forking a public upstream gives a public fork, and a public fork publishes
	// the model key (repository variables are readable) and an APK with a GitHub
	// token baked into it. Make it private here rather than sending the person to
	// a settings page to discover why it matters.
	if (!fork?.private) {
		gh(ctx, ["api", "-X", "PATCH", `repos/${slug}`, "-F", "private=true"], { allowFailure: true });
		fork = ghJson(ctx, ["api", `repos/${slug}`]);
	}
	if (!fork?.private) {
		throw new SetupError(`${slug} is not private`, `Make it private in Settings → General, then run this again.`);
	}

	git(ctx, ["-C", dir, "remote", "remove", "origin"], { allowFailure: true });
	git(ctx, ["-C", dir, "remote", "add", "origin", `https://github.com/${slug}`]);
	ctx.log.ok(`fork: ${slug} (private)`);
	return { owner, name, url: `https://github.com/${slug}` };
}

/**
 * Step 1b: an existing fork has to carry upstream's commits.
 *
 * A fork moves only when someone moves it. Setup run a second time against an
 * existing fork clones upstream, points origin at the fork, and builds the
 * fork's `main` — which is whatever the last build left there. Without this,
 * "run setup again" quietly produces an APK of the old code.
 *
 * Fast-forward only. A fork the phone has committed to cannot be synced without
 * losing those commits, and that is the person's decision: it is a warning, and
 * the build goes ahead with what the fork has.
 */
export async function ensureForkSynced(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;
	const head = (repo) =>
		gh(ctx, ["api", `repos/${repo}/commits/main`, "--jq", ".sha"], { allowFailure: true }).stdout.trim();

	const forkHead = head(slug);
	const upstream = head(ctx.repo);
	if (!forkHead || !upstream) {
		ctx.log.warn(`could not read ${slug}@main or ${ctx.repo}@main; building what the fork has`);
		return false;
	}
	if (forkHead === upstream) {
		ctx.log.ok(`fork is at ${ctx.repo}@main`);
		return true;
	}

	ctx.log.step(`syncing ${slug} with ${ctx.repo}@main`);
	const result = gh(ctx, ["repo", "sync", slug, "--source", ctx.repo, "--branch", "main"], { allowFailure: true });
	if (result.code === 0) {
		ctx.log.ok(`fork fast-forwarded to ${upstream.slice(0, 7)}`);
		return true;
	}
	ctx.log.warn(
		`${slug} has commits ${ctx.repo}@main does not (the phone pushes its own edits there), so it cannot fast-forward. ` +
			"The build will use what the fork has; merge them and run this again for the new code.",
	);
	return false;
}

/** Step 2: the fork's Actions have to be on before a build can exist. */
export async function ensureActions(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;
	gh(ctx, ["api", "-X", "PUT", `repos/${slug}/actions/permissions`, "-F", "enabled=true"]);
	gh(ctx, ["workflow", "enable", "android.yml", "--repo", slug]);
	ctx.log.ok("Actions and the Android workflow are on");
}

/**
 * Step 5: the model — provider and model as variables, the key as a secret.
 *
 * Provider and model are read back by the phone at startup, so they are
 * variables. The key is not: it is a secret, the build bakes it in
 * (tools/bake-bootstrap.sh), and Settings on the phone can override it. A
 * variable would be readable by anyone who can see the repo, and the phone never
 * needs to read the key back from GitHub.
 *
 * A local endpoint is the exception in the shape of what it writes: the brain
 * registers it under a name, and the provider id is that name's slug. It needs no
 * key at all.
 */
export async function ensureVariables(ctx, fork) {
	if (ctx.skipModel) {
		ctx.log.warn("model settings left out — the phone will say they are missing, and Settings can add them");
		return [];
	}
	const slug = `${fork.owner}/${fork.name}`;
	const answers = ctx.answers ?? {};
	const ask = ctx.ask ?? ((question, fallback) => askLine(question, ctx, fallback));

	const spec = await chooseProvider(ctx);
	const isLocal = spec.id === "local";

	let baseUrl = answers.baseUrl;
	if (isLocal && !baseUrl) {
		baseUrl = (await ask("Endpoint base URL, e.g. http://192.168.1.9:8080/v1", "")).trim();
		if (!baseUrl) throw new SetupError("a local endpoint needs a base URL", "Settings → Endpoint can add one later; or pick a hosted provider.");
	}

	let key = answers.key;
	if (!key && spec.needsKey !== false) key = (ctx.env?.POCKET_MODEL_KEY ?? "").trim();
	if (!key && spec.needsKey !== false) key = await readSecret("Model API key: ", ctx);

	const models = answers.model ? null : await fetchModelIds(spec.id, { key, baseUrl, fetchImpl: ctx.fetchImpl });
	const model = await chooseModel(ctx, { provider: spec.id, models });
	const endpointName = answers.endpointName ?? DEFAULT_ENDPOINT_NAME;

	const values = {};
	if (isLocal) {
		values.POCKET_ENDPOINT_NAME = endpointName;
		values.POCKET_PROVIDER = slugify(endpointName);
		values.POCKET_BASE_URL = baseUrl;
		values.POCKET_MODEL = model;
	} else {
		values.POCKET_PROVIDER = spec.id;
		values.POCKET_MODEL = model;
		// A hosted provider can still point at a custom OpenAI-compatible server.
		if (baseUrl) values.POCKET_BASE_URL = baseUrl;
	}

	for (const [name, value] of Object.entries(values)) {
		gh(ctx, ["api", "-X", "POST", `repos/${slug}/actions/variables`, "--input", "-"], {
			input: JSON.stringify({ name, value }),
		});
	}

	// The key travels on stdin, like the signing key's password: never in argv,
	// where the process list and the shell history would keep it.
	if (!isLocal && key) {
		gh(ctx, ["secret", "set", "POCKET_MODEL_KEY", "--repo", slug], { input: key });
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

	if (!isLocal && key) {
		const { stdout: secrets } = gh(ctx, ["secret", "list", "--repo", slug, "--json", "name", "--jq", ".[].name"]);
		const landed = secrets.split("\n").map((line) => line.split(/\s+/)[0]).filter(Boolean);
		if (!landed.includes("POCKET_MODEL_KEY")) {
			throw new SetupError("POCKET_MODEL_KEY did not land as a secret", `Set POCKET_MODEL_KEY by hand on ${slug}, then build again.`);
		}
	}

	ctx.log.ok(`model settings written (${Object.keys(values).join(", ")})${!isLocal && key ? " + the key as a secret" : ""}`);
	return Object.keys(values);
}

export async function startBuild(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;
	ctx.log.step("starting the build");
	gh(ctx, ["workflow", "run", "android.yml", "--repo", slug, "--ref", "main"]);

	for (let attempt = 0; attempt < 30; attempt += 1) {
		const { stdout } = gh(ctx, ["run", "list", "--repo", slug, "--workflow", "android.yml", "--limit", "1", "--json", "databaseId", "--jq", ".[0].databaseId"], {
			allowFailure: true,
		});
		const id = Number(stdout.trim());
		if (Number.isFinite(id) && id > 0) {
			ctx.log.ok(`build ${id} queued`);
			return id;
		}
		await new Promise((resolve) => setTimeout(resolve, 2_000));
	}
	throw new SetupError("the build did not start", `Open the Actions tab on ${slug} and run Android by hand.`);
}

/** Wait for the run, and turn a red build into the name of the step that broke. */
export async function waitForBuild(ctx, fork, runId) {
	const slug = `${fork.owner}/${fork.name}`;
	ctx.log.step(`waiting for build ${runId} — about 12 minutes with caches warm`);
	const watched = gh(ctx, ["run", "watch", String(runId), "--repo", slug, "--exit-status"], { allowFailure: true });
	if (watched.code === 0) {
		ctx.log.ok(`build ${runId} is green`);
		return;
	}
	const failed = gh(ctx, ["run", "view", String(runId), "--repo", slug, "--json", "jobs", "--jq", '.jobs[] | select(.conclusion=="failure") | .name'], {
		allowFailure: true,
	});
	const names = failed.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	throw new SetupError(
		`build ${runId} failed${names.length ? ` in: ${names.join(", ")}` : ""}`,
		`https://github.com/${slug}/actions/runs/${runId}`,
	);
}
