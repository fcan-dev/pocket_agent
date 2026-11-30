// Commit, push, and build status as tools the model can call from chat.
// Pushing main is what starts the GitHub Actions APK build. The phone still
// installs that APK itself; these tools only get the release published.
import { obj, opt, str } from "@earendil-works/pi-schema";
import { refusal } from "./leakcheck.mjs";
import { defineTool } from "@earendil-works/pi-durable";
import * as gitDefault from "./git.mjs";

export function parseRepo(url) {
	const match = /github\.com[:/]+([^/]+)\/([^/.]+)/.exec(url ?? "");
	if (!match) return null;
	return { owner: match[1], repo: match[2] };
}

/**
 * One Actions run for a sha, in the same terms the Git screen uses.
 * A bad payload is "unknown" rather than a throw: not knowing yet is normal.
 */
export function parseBuildStatus(json, sha) {
	let runs;
	try {
		runs = JSON.parse(json)?.workflow_runs;
	} catch {
		return { state: "unknown", detail: "no run reported yet", runUrl: null };
	}
	if (!Array.isArray(runs)) return { state: "unknown", detail: "no run reported yet", runUrl: null };

	for (const run of runs) {
		const head = typeof run?.head_sha === "string" ? run.head_sha : "";
		if (!head) continue;
		if (!head.startsWith(sha) && !String(sha).startsWith(head)) continue;

		const status = typeof run.status === "string" ? run.status : "";
		const conclusion = typeof run.conclusion === "string" ? run.conclusion : null;
		const runUrl = typeof run.html_url === "string" && run.html_url ? run.html_url : null;
		let state = "unknown";
		if (status === "queued" || status === "requested") state = "queued";
		else if (status === "in_progress") state = "running";
		else if (status === "completed" && conclusion === "success") state = "success";
		else if (status === "completed") state = "failure";
		return { state, detail: conclusion ? `${status} · ${conclusion}` : status, runUrl };
	}

	return { state: "unknown", detail: "no run for this commit yet", runUrl: null };
}

export async function fetchBuildStatus(repoUrl, token, sha) {
	const parsed = parseRepo(repoUrl);
	if (!parsed || !sha) return null;
	const url = `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/actions/runs?head_sha=${encodeURIComponent(sha)}&per_page=5`;
	try {
		const response = await fetch(url, {
			headers: {
				Accept: "application/vnd.github+json",
				"User-Agent": "PocketAgent",
				...(token ? { Authorization: `Bearer ${token}` } : {}),
			},
			signal: AbortSignal.timeout(20_000),
		});
		if (!response.ok) return null;
		return parseBuildStatus(await response.text(), sha);
	} catch {
		return null;
	}
}

function say(text, isError = false) {
	return { output: [{ type: "text", text }], isError };
}

function describeBuild(status, sha) {
	const short = String(sha).slice(0, 7);
	if (!status) return `Could not reach GitHub to check the build for ${short}.`;
	if (status.state === "queued") return `The build for ${short} is queued.`;
	if (status.state === "running") return `The build for ${short} is running.`;
	if (status.state === "success") {
		return (
			`The build for ${short} succeeded. The new APK is published as a release. ` +
			`It shows up under Settings → Brain within about a minute as "Update available". ` +
			`The user taps Install. You cannot install the APK.`
		);
	}
	if (status.state === "failure") {
		const where = status.runUrl ? ` ${status.runUrl}` : "";
		return `The build for ${short} failed.${where}`;
	}
	return `No GitHub Actions run for ${short} yet. It can take a moment after the push.`;
}

/**
 * `commit`, `push`, and `build`. `credentials` is read at call time so a token
 * saved after startup is the one that pushes. `onPushed` lets the Git screen
 * watch a build that chat started.
 */
export function createShipTools({ dir, credentials, onPushed, git = gitDefault, fetchBuild = fetchBuildStatus, scan }) {
	const creds = () => credentials?.() ?? { token: "", repoUrl: "" };

	const commit = defineTool({
		name: "commit",
		description:
			"Commit every change in the working copy. Use only when the user asked to commit, push, ship, or update the app. Does not push, and does not start a build.",
		parameters: obj({
			message: str({ description: "Commit message" }),
		}),
		executionMode: "sequential",
		async execute(args) {
			try {
				if (!git.isRepo(dir)) return say("The repo is not cloned yet. Clone it from the Git screen.", true);
				const files = await git.status({ dir });
				if (files.length === 0) return say("Nothing to commit.");
				const result = await git.commit({ dir, message: args.message });
				return say(`Committed ${files.length} file(s) as ${result.oid}. Not pushed yet.`);
			} catch (error) {
				return say(error instanceof Error ? error.message : String(error), true);
			}
		},
	});

	const push = defineTool({
		name: "push",
		description:
			"Push main to GitHub. This starts the GitHub Actions build that publishes a new APK. Use only when the user asked to push, ship, or update the app. Commit first if there are uncommitted changes. You cannot install the APK; the user does that from Settings → Brain.",
		parameters: obj({}),
		executionMode: "sequential",
		async execute() {
			try {
				if (!git.isRepo(dir)) return say("The repo is not cloned yet. Clone it from the Git screen.", true);
				const { token, repoUrl } = creds();
				const dirty = await git.status({ dir });
				const ahead = await git.ahead({ dir });
				if (ahead === 0) {
					return say(
						dirty.length > 0
							? `Nothing is committed yet. ${dirty.length} changed file(s) still need a commit before they can be pushed.`
							: "Nothing to push.",
						dirty.length > 0,
					);
				}
				// Chat pushes through this tool, so it gets the same guard the Git
				// screen does: a provisioned key must not be published.
				const { leaks, skipped } = scan?.() ?? {};
				if (leaks?.length) return say(refusal({ leaks, skipped }), true);
				const hasRemote = await git.hasRemote({ dir });
				if (!hasRemote && !repoUrl) return say("No remote. Set the repo URL in Settings.", true);
				if (!token) return say("No GitHub token. Set it in Settings → Repo, then ask again.", true);
				const result = await git.push({ dir, token, branch: "main", remoteUrl: repoUrl || undefined });
				if (result.sha) onPushed?.(result.sha);
				const leftOut = dirty.length > 0 ? ` ${dirty.length} uncommitted file(s) were not included.` : "";
				return say(
					`Pushed ${result.sha} to main. GitHub Actions is building a new APK.${leftOut} ` +
						`Use the build tool to check progress. When it succeeds, the update appears under Settings → Brain; the user taps Install. You cannot install it.`,
				);
			} catch (error) {
				return say(error instanceof Error ? error.message : String(error), true);
			}
		},
	});

	const build = defineTool({
		name: "build",
		description:
			"Check the GitHub Actions run for a pushed commit. Omit sha to check the current HEAD. Call again later to see whether it is queued, running, built, or failed. A successful build is not installed until the user taps Install under Settings → Brain.",
		parameters: obj({
			sha: opt(str({ description: "Commit to check. Omit to check the current HEAD." })),
		}),
		async execute(args) {
			try {
				const sha = (args.sha ?? "").trim() || (await git.head?.({ dir })) || "";
				if (!sha) return say("No commit to check.", true);
				const { token, repoUrl } = creds();
				if (!repoUrl) return say("No repo URL. Set it in Settings.", true);
				const status = await fetchBuild(repoUrl, token, sha);
				return say(describeBuild(status, sha), status?.state === "failure");
			} catch (error) {
				return say(error instanceof Error ? error.message : String(error), true);
			}
		},
	});

	return [commit, push, build];
}
