// Repo operations for the on-device working copy, using isomorphic-git (pure JS,
// so no git binary is needed on Android).
import fs from "node:fs";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import git from "isomorphic-git";
import http from "isomorphic-git/http/node";

const AUTHOR = { name: "Pocket Agent", email: "pocket-agent@localhost" };

const auth = (token) => (token ? { username: "x-access-token", password: token } : undefined);

export function isRepo(dir) {
	return fs.existsSync(path.join(dir, ".git"));
}

export async function clone({ dir, url, token }) {
	fs.mkdirSync(dir, { recursive: true });
	await git.clone({
		fs,
		http,
		dir,
		url,
		singleBranch: true,
		onAuth: () => auth(token),
	});
	return { url, dir };
}

export async function branch({ dir }) {
	try {
		return (await git.currentBranch({ fs, dir, fullname: false })) ?? undefined;
	} catch {
		return undefined;
	}
}

async function headOid(dir) {
	try {
		return await git.resolveRef({ fs, dir, ref: "HEAD" });
	} catch {
		return undefined;
	}
}

/** Changed files between HEAD and the working tree. */
export async function status({ dir }) {
	if (!isRepo(dir)) return [];
	const matrix = await git.statusMatrix({ fs, dir });
	const rows = [];
	for (const [filepath, head, workdir, stage] of matrix) {
		if (head === 1 && workdir === 1 && stage === 1) continue; // unchanged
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
		const { blob } = await git.readBlob({ fs, dir, oid, filepath });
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
		if (row.state === "deleted") await git.remove({ fs, dir, filepath: row.path });
		else await git.add({ fs, dir, filepath: row.path });
	}
	const oid = await git.commit({
		fs,
		dir,
		message: message?.trim() || "Update from Pocket Agent",
		author: AUTHOR,
	});
	return { oid };
}

/** Push the current branch to origin. */
export async function push({ dir, token }) {
	const ref = (await branch({ dir })) ?? "main";
	const result = await git.push({
		fs,
		http,
		dir,
		remote: "origin",
		ref,
		onAuth: () => auth(token),
	});
	return { ref, ...result };
}
