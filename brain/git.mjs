// Repo operations for the on-device working copies, using isomorphic-git (pure JS,
// so no git binary is needed on Android).
//
// `push` and `clone` accept an optional `deps` bag so their routing can be tested
// without a network: isomorphic-git requires an http(s) remote and cannot push to a
// local path, so a local bare repository cannot stand in for GitHub in a test.
import fs from "node:fs";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import gitDefault from "isomorphic-git";
import httpDefault from "isomorphic-git/http/node";

const AUTHOR = { name: "Pocket Agent", email: "pocket-agent@localhost" };

const auth = (token) => (token ? { username: "x-access-token", password: token } : undefined);

/**
 * An https GitHub remote, with any checkout token removed.
 * `owner/repo` and `owner/repo.git` are the same remote.
 */
export function githubRemote(url) {
	const raw = String(url ?? "").trim();
	if (!raw) return undefined;
	let parsed;
	try {
		parsed = new URL(raw);
	} catch {
		return undefined;
	}
	if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") return undefined;
	const path = parsed.pathname.replace(/^\/+/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
	const parts = path.split("/");
	if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
	return `https://github.com/${parts[0]}/${parts[1]}.git`;
}

export function remotesMatch(a, b) {
	const norm = (url) => githubRemote(url) ?? String(url ?? "").trim().replace(/\.git$/i, "").replace(/\/+$/, "");
	const left = norm(a);
	const right = norm(b);
	return left !== "" && left === right;
}

export async function originUrl({ dir }, deps = {}) {
	const git = deps.git ?? gitDefault;
	try {
		const remotes = await git.listRemotes({ fs, dir });
		return remotes.find((entry) => entry.remote === "origin")?.url;
	} catch {
		return undefined;
	}
}

/** Point origin at `url`, adding it when the clone has no remote yet. */
export async function setOrigin({ dir, url }, deps = {}) {
	const git = deps.git ?? gitDefault;
	const next = githubRemote(url) ?? String(url ?? "").trim();
	if (!next) return false;
	const current = await originUrl({ dir }, deps);
	if (remotesMatch(current, next)) return false;
	if (current) {
		await git.setConfig({ fs, dir, path: "remote.origin.url", value: next });
	} else {
		await git.addRemote({ fs, dir, remote: "origin", url: next });
	}
	return true;
}

export function isRepo(dir) {
	return fs.existsSync(path.join(dir, ".git"));
}

export async function init({ dir, branch = "main" }) {
	fs.mkdirSync(dir, { recursive: true });
	await gitDefault.init({ fs, dir, defaultBranch: branch });
	return { dir, branch };
}

export async function clone({ dir, url, token, branch }, deps = {}) {
	const git = deps.git ?? gitDefault;
	const http = deps.http ?? httpDefault;
	fs.mkdirSync(dir, { recursive: true });
	await git.clone({
		fs,
		http,
		dir,
		url,
		ref: branch,
		singleBranch: true,
		onAuth: () => auth(token),
	});
	return { url, dir, branch };
}

export async function branchName({ dir }, deps = {}) {
	const git = deps.git ?? gitDefault;
	try {
		return (await git.currentBranch({ fs, dir, fullname: false })) ?? undefined;
	} catch {
		return undefined;
	}
}
export { branchName as branch };

async function headOid(dir) {
	try {
		return await gitDefault.resolveRef({ fs, dir, ref: "HEAD" });
	} catch {
		return undefined;
	}
}

/** The commit a build check follows when the caller does not name one. */
export async function head({ dir }) {
	return headOid(dir);
}

export async function hasRemote({ dir, remote = "origin" }, deps = {}) {
	const git = deps.git ?? gitDefault;
	try {
		const remotes = await git.listRemotes({ fs, dir });
		return remotes.some((entry) => entry.remote === remote);
	} catch {
		return false;
	}
}

/** Changed files between HEAD and the working tree. */
export async function status({ dir }) {
	if (!isRepo(dir)) return [];
	const matrix = await gitDefault.statusMatrix({ fs, dir });
	const rows = [];
	for (const [filepath, head, workdir, stage] of matrix) {
		if (head === 1 && workdir === 1 && stage === 1) continue;
		const state = head === 0 ? "added" : workdir === 0 ? "deleted" : "modified";
		rows.push({ path: filepath, state });
	}
	return rows.sort((a, b) => a.path.localeCompare(b.path));
}

function readWorkdir(dir, filepath) {
	try {
		return fs.readFileSync(path.join(dir, filepath), "utf8");
	} catch {
		return "";
	}
}

async function readHead(dir, oid, filepath) {
	if (!oid) return "";
	try {
		const { blob } = await gitDefault.readBlob({ fs, dir, oid, filepath });
		return Buffer.from(blob).toString("utf8");
	} catch {
		return "";
	}
}

/** Unified diff of the working tree against HEAD. */
export async function diff({ dir }) {
	if (!isRepo(dir)) return "";
	const oid = await headOid(dir);
	const pieces = [];
	for (const row of await status({ dir })) {
		let before = "";
		let after = "";
		try {
			before = await readHead(dir, oid, row.path);
			after = row.state === "deleted" ? "" : readWorkdir(dir, row.path);
		} catch {
			continue;
		}
		if (before === after) continue;
		if (before.includes("\u0000") || after.includes("\u0000")) {
			pieces.push(`Binary file ${row.path} changed\n`);
			continue;
		}
		pieces.push(createTwoFilesPatch(`a/${row.path}`, `b/${row.path}`, before, after, "", "", { context: 3 }));
	}
	return pieces.join("\n");
}

/** Stage everything and commit. Returns the new commit oid. */
export async function commit({ dir, message }) {
	for (const row of await status({ dir })) {
		if (row.state === "deleted") await gitDefault.remove({ fs, dir, filepath: row.path });
		else await gitDefault.add({ fs, dir, filepath: row.path });
	}
	const oid = await gitDefault.commit({
		fs,
		dir,
		message: message?.trim() || "Update from Pocket Agent",
		author: AUTHOR,
	});
	return { oid };
}

/**
 * Commits on the current branch that the remote does not have yet.
 *
 * The walk stops at `refs/remotes/origin/<branch>`. A repo that never pushed has
 * no such ref, in which case every commit counts: a local repo with commits and
 * no remote still has things to push.
 */
export async function ahead({ dir }) {
	if (!isRepo(dir)) return 0;
	const branch = (await branchName({ dir })) ?? "main";
	let remoteOid;
	try {
		remoteOid = await gitDefault.resolveRef({ fs, dir, ref: `refs/remotes/origin/${branch}` });
	} catch {
		remoteOid = null;
	}
	let oid;
	try {
		oid = await gitDefault.resolveRef({ fs, dir, ref: branch });
	} catch {
		return 0;
	}
	// Walk the first-parent chain back to the remote ref. isomorphic-git's log
	// yields commit objects without oids, so the walk reads them one at a time.
	const seen = new Set();
	let count = 0;
	while (oid && !seen.has(oid)) {
		seen.add(oid);
		if (oid === remoteOid) return count;
		const { commit } = await gitDefault.readCommit({ fs, dir, oid });
		count++;
		oid = commit.parent?.[0] ?? null;
	}
	return count;
}

/**
 * Push the target's branch to origin, creating the branch on the remote when it
 * does not exist yet. The user should never have to create it on GitHub first.
 */
export async function push({ dir, token, branch, remoteUrl }, deps = {}) {
	const git = deps.git ?? gitDefault;
	const http = deps.http ?? httpDefault;

	const ref = branch ?? (await branchName({ dir }, deps)) ?? "main";

	// The URL in Settings is where this phone pushes. A clone that still
	// points at the repo it was built from follows that URL.
	if (remoteUrl) await setOrigin({ dir, url: remoteUrl }, deps);

	const result = await git.push({
		fs,
		http,
		dir,
		remote: "origin",
		ref,
		onAuth: () => auth(token),
	});

	// The app watches the run that builds this commit, so it needs the commit.
	const sha = await headOid(dir);

	return { ref, sha, ...result };
}
