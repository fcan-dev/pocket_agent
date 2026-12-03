/**
 * The one credential the APK carries.
 *
 * It has to be a fine-grained PAT, because GitHub cannot mint one through the
 * API: somebody has to open a page and paste. The page is prefilled with exactly
 * the three permissions the phone needs, and the token is then *used* — by this
 * process, with no `gh` in between — so a token missing `variables: read` fails
 * here instead of on the phone a build later.
 */
import { SetupError } from "./errors.mjs";
import { gh } from "./gh.mjs";
import { readSecret } from "./prompt.mjs";
import { openUrl } from "./browser.mjs";

export function patUrl(owner, repo) {
	const params = new URLSearchParams({
		name: `pocket-agent-${repo}`,
		description: "Pocket Agent setup — read this repo, its variables, its releases and its builds",
		target_name: owner,
		expires_in: "90",
		contents: "write",
		variables: "read",
		// The Git screen watches the build this repo runs; without it the watcher
		// gets a 403 and reports that it could not check.
		actions: "read",
		metadata: "read",
	});
	return `https://github.com/settings/personal-access-tokens/new?${params}`;
}

const API = "https://api.github.com";

async function get(token, baseUrl, path, fetchImpl) {
	const response = await fetchImpl(`${baseUrl}${path}`, {
		headers: {
			authorization: `Bearer ${token}`,
			accept: "application/vnd.github+json",
			"x-github-api-version": "2022-11-28",
		},
	});
	let body = null;
	try {
		body = await response.json();
	} catch {}
	return { status: response.status, body };
}

/**
 * Prove the token can do the three things the phone will ask of it, now, while
 * the person is still at the keyboard.
 */
export async function verifyPat(token, fork, { baseUrl = API, fetchImpl = globalThis.fetch } = {}) {
	const slug = `${fork.owner}/${fork.name}`;

	const repo = await get(token, baseUrl, `/repos/${slug}`, fetchImpl);
	if (repo.status !== 200) {
		throw new SetupError(`the token cannot read ${slug}`, `Give the token Contents: Read and write, on ${slug} only.`);
	}
	if (repo.body?.permissions?.push !== true) {
		throw new SetupError("the token cannot push", "Give the token Contents: Read and write.");
	}

	const variables = await get(token, baseUrl, `/repos/${slug}/actions/variables`, fetchImpl);
	if (variables.status !== 200) {
		throw new SetupError("the token cannot read repository variables", "Give the token Variables: Read.");
	}

	// One run is enough to prove the permission; an empty list is still a 200.
	const runs = await get(token, baseUrl, `/repos/${slug}/actions/runs?per_page=1`, fetchImpl);
	if (runs.status !== 200) {
		throw new SetupError("the token cannot read this repo's builds", "Give the token Actions: Read.");
	}
}

/**
 * Step 4: ask for the PAT, prove it, and store it as the baked secret.
 *
 * The prefilled page cannot express two things the token needs: that it is
 * limited to this one repository, and (in practice) the Variables permission.
 * So the person finishes the form by hand, and a token that fails the check is
 * asked for again rather than ending a run that has already cloned and forked.
 */
export async function ensureBootstrapToken(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;
	const ask = ctx.readSecret ?? ((question) => readSecret(question, ctx));

	ctx.log.step("the APK needs a fine-grained GitHub token (GitHub cannot make one for you)");
	const url = patUrl(fork.owner, fork.name);
	const opened = ctx.isTTY && !ctx.noBrowser ? openUrl(url) : false;
	ctx.log.warn(opened ? `opened ${url}` : `open ${url}`);
	// The form defaults to "All repositories" and no URL parameter changes that
	// (tried). This token ends up inside an APK, so the narrow choice is the one
	// that matters most.
	ctx.log.warn(`Repository access: click "Only select repositories" and tick ${fork.name} (the default is ALL)`);
	ctx.log.warn("Repository permissions: Contents → Read and write, Variables → Read, Actions → Read");

	let token = (ctx.env?.POCKET_GITHUB_PAT ?? "").trim();
	let attempts = 0;
	for (;;) {
		if (!token) token = await ask("Paste the token: ", ctx);
		try {
			await verifyPat(token, fork, { baseUrl: ctx.apiBaseUrl, fetchImpl: ctx.fetchImpl });
			break;
		} catch (error) {
			attempts += 1;
			// Nowhere to ask again (a pipe or an env-provided token): fail with the
			// real reason rather than pretending to retry.
			if (!(error instanceof SetupError) || !ctx.isTTY || attempts >= 3) throw error;
			ctx.log.fail(error.message);
			if (error.hint) ctx.log.warn(error.hint);
			ctx.log.warn("Nothing has been written. Fix the token in the browser tab, or make a new one.");
			token = "";
		}
	}

	gh(ctx, ["secret", "set", "POCKET_BOOTSTRAP_TOKEN", "--repo", slug], { input: token });
	ctx.log.ok("baked token verified and stored");

	// Overwrite the local copy: nothing after this needs it, and the shortest
	// possible life for a secret in memory is the one nobody prints.
	ctx.pat = token;
	token = "";
}
