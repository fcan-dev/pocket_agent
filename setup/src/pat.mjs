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

export function patUrl(owner, repo) {
	const params = new URLSearchParams({
		name: `pocket-agent-${repo}`,
		description: "Pocket Agent setup — read this repo, its variables and its releases",
		target_name: owner,
		expires_in: "90",
		contents: "write",
		variables: "read",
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
}

/** Step 4: ask for the PAT, prove it, and store it as the baked secret. */
export async function ensureBootstrapToken(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;

	let token = (ctx.env?.POCKET_GITHUB_PAT ?? "").trim();
	if (!token) {
		ctx.log.step("the APK needs a fine-grained GitHub token");
		ctx.log.warn(`open ${patUrl(fork.owner, fork.name)}`);
		token = await readSecret("Paste the token: ", ctx);
	}

	await verifyPat(token, fork, { baseUrl: ctx.apiBaseUrl, fetchImpl: ctx.fetchImpl });
	gh(ctx, ["secret", "set", "POCKET_BOOTSTRAP_TOKEN", "--repo", slug], { input: token });
	ctx.log.ok("baked token verified and stored");

	// Overwrite the local copy: nothing after this needs it, and the shortest
	// possible life for a secret in memory is the one nobody prints.
	ctx.pat = token;
	token = "";
}
