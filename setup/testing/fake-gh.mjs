/**
 * A stand-in for `gh` that answers from a table and writes down every call.
 *
 * The CLI is nothing but a sequence of `gh` invocations, so the cheapest honest
 * test is to put a fake in front of it: a real executable on PATH, so spawn works
 * exactly as it does in production, and a `calls.jsonl` the test reads back.
 */
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FAKE = `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const dir = process.env.FAKE_GH_DIR;
const argv = process.argv.slice(2);
let stdin = "";
if (!process.stdin.isTTY) {
	stdin = await new Promise((resolve) => {
		let s = "";
		process.stdin.on("data", (c) => (s += c));
		process.stdin.on("end", () => resolve(s));
		process.stdin.on("error", () => resolve(s));
	});
}
appendFileSync(dir + "/calls.jsonl", JSON.stringify({ argv, stdin }) + "\\n");

const table = existsSync(dir + "/responses.json")
	? JSON.parse(readFileSync(dir + "/responses.json", "utf8"))
	: {};
const spoken = argv.join(" ");
const key = Object.keys(table)
	.filter((k) => spoken.startsWith(k))
	.sort((a, b) => b.length - a.length)[0];
let chosen = key ? table[key] : { code: 1, stderr: "unexpected gh call: " + spoken };
let r = chosen;
if (Array.isArray(chosen)) {
	const counterPath = dir + "/counters.json";
	const counters = existsSync(counterPath) ? JSON.parse(readFileSync(counterPath, "utf8")) : {};
	const seen = counters[key] ?? 0;
	writeFileSync(counterPath, JSON.stringify({ ...counters, [key]: seen + 1 }));
	r = chosen[Math.min(seen, chosen.length - 1)];
}
if (r.sh) {
	// A response that has to leave something behind (a clone, a file) runs here,
	// in the caller's cwd, with the last argument available as FAKE_LAST_ARG.
	const { spawnSync } = await import("node:child_process");
	const done = spawnSync("sh", ["-c", r.sh], {
		cwd: process.cwd(),
		env: {
			...process.env,
			...Object.fromEntries(argv.slice(0, 10).map((a, i) => ["FAKE_ARG" + i, a])),
			FAKE_LAST_ARG: argv[argv.length - 1],
		},
		encoding: "utf8",
	});
	if (done.status !== 0) {
		process.stderr.write(done.stderr || "fake sh failed");
		process.exit(done.status ?? 1);
	}
}
if (r.stdout) process.stdout.write(r.stdout);
if (r.body !== undefined) process.stdout.write(JSON.stringify(r.body));
if (r.stderr) process.stderr.write(r.stderr);
process.exit(r.code ?? 0);
`;

/**
 * Install the fake for one test. Returns the directory holding it, an `env` that
 * puts it first on PATH, and `calls()` — the invocations in order, with the
 * stdin each one read (that is how secret values are checked for leakage).
 */
export function installFakeGh(t, responses = {}) {
	const dir = mkdtempSync(join(tmpdir(), "fake-gh-"));
	const bin = join(dir, "gh");
	writeFileSync(bin, FAKE, { mode: 0o755 });
	chmodSync(bin, 0o755);
	writeFileSync(join(dir, "responses.json"), JSON.stringify(responses, null, 2));

	const env = {
		...process.env,
		PATH: `${dir}:${process.env.PATH ?? ""}`,
		FAKE_GH_DIR: dir,
	};

	const helper = {
		dir,
		env,
		calls() {
			const path = join(dir, "calls.jsonl");
			if (!existsSync(path)) return [];
			return readFileSync(path, "utf8")
				.split("\n")
				.filter(Boolean)
				.map((line) => JSON.parse(line));
		},
		setResponses(next) {
			writeFileSync(join(dir, "responses.json"), JSON.stringify(next, null, 2));
		},
		reset() {
			writeFileSync(join(dir, "calls.jsonl"), "");
		},
	};

	t.after?.(() => {
		// the temp dir is small and the OS cleans tmpdir; nothing to restore
		// because each test passes `env` explicitly instead of mutating PATH
	});
	return helper;
}
