import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { run } from "../src/cli.mjs";
import { parseCliArgs } from "../src/cli.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";

const NAMES = ["SIGNING_KEYSTORE_BASE64", "SIGNING_STORE_PASSWORD", "SIGNING_KEY_ALIAS", "SIGNING_KEY_PASSWORD"];
// Provider and model are variables; the key is a secret now.
const VARS = ["POCKET_MODEL", "POCKET_PROVIDER"];

async function fakeApi(t) {
	const server = createServer((req, res) => {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify(req.url.endsWith("/actions/variables") ? { total_count: 0, variables: [] } : { permissions: { push: true } }));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	return `http://127.0.0.1:${server.address().port}`;
}

function happyTable() {
	return {
		"auth status": { code: 0 },
		"api repos/o/r": { body: { private: true } },
		"repo clone": { code: 0, sh: 'mkdir -p "$FAKE_ARG3" && git -C "$FAKE_ARG3" init -q && git -C "$FAKE_ARG3" remote add origin https://github.com/o/r' },
		"api user": { stdout: "me\n" },
		"api repos/me/r/actions/variables --jq": { stdout: VARS.join("\n") + "\n" },
		// not there yet, then there: the fork happens once and is verified after
		"api repos/me/r": [{ code: 1, stderr: "gh: Not Found (HTTP 404)" }, { body: { private: true, permissions: { push: true, admin: true } } }],
		"repo fork": { code: 0 },
		"api -X PUT repos/me/r/actions/permissions": { code: 0 },
		"workflow enable android.yml": { code: 0 },
		// Read before the signing key exists, after it, and after the model key.
		"secret list --repo me/r": [
			{ stdout: "" },
			{ stdout: NAMES.join("\n") + "\n" },
			{ stdout: [...NAMES, "POCKET_MODEL_KEY"].join("\n") + "\n" },
		],
		"secret set": { code: 0 },
		"api -X POST repos/me/r/actions/variables": { code: 0 },
		"workflow run android.yml": { code: 0 },
		"run list --repo me/r": { stdout: "4242\n" },
		"run watch 4242": { code: 0 },
	};
}

/**
 * A log that keeps what it was told. run() takes its log, so a test never has to
 * patch process.stdout — which also carries the test reporter's own output.
 */
function capture() {
	const chunks = { out: "", err: "" };
	return {
		chunks,
		log: {
			say: (s) => (chunks.out += `${s}\n`),
			step: (s) => (chunks.out += `== ${s}\n`),
			ok: (s) => (chunks.out += `ok ${s}\n`),
			warn: (s) => (chunks.out += `! ${s}\n`),
			fail: (s) => (chunks.err += `fail ${s}\n`),
		},
	};
}

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const opts = (extra = {}) => ({
	...parseCliArgs(["--dir", join(mkdtempSync(join(tmpdir(), "run-")), "pocket-agent"), "--repo", "o/r"]),
	...extra,
});

test("the whole run calls gh in the order the design fixes", async (t) => {
	const baseUrl = await fakeApi(t);
	const fake = installFakeGh(t, happyTable());
	const env = { ...fake.env, POCKET_GITHUB_PAT: "github_pat_x", POCKET_MODEL_KEY: "sk-or-1" };
	const capture_ = capture();
	const code = await run(opts({ apiBaseUrl: baseUrl, log: capture_.log }), env);
	assert.equal(code, 0);
	assert.match(capture_.chunks.out, /releases\/latest/);

	const spoken = fake.calls().map((c) => c.argv.join(" "));
	const ordered = [
		"auth status",
		"api repos/o/r",
		"repo clone o/r",
		"api user --jq .login",
		"repo fork o/r --remote=false",
		"api -X PUT repos/me/r/actions/permissions",
		"workflow enable android.yml",
		"secret set POCKET_BOOTSTRAP_TOKEN",
		"secret list --repo me/r",
		"secret set SIGNING_KEYSTORE_BASE64",
		"api -X POST repos/me/r/actions/variables",
		"secret set POCKET_MODEL_KEY",
		"workflow run android.yml",
		"run list --repo me/r",
		"run watch 4242",
	];
	let at = -1;
	for (const want of ordered) {
		const next = spoken.findIndex((s, i) => i > at && s.startsWith(want));
		assert.ok(next > at, `expected ${want} after ${spoken[at] ?? "start"}; got:\n${spoken.join("\n")}`);
		at = next;
	}
});

test("a failure stops at that step and prints its hint", async (t) => {
	const baseUrl = await fakeApi(t);
	const table = happyTable();
	table["secret set"] = { code: 1, stderr: "gh: Must have admin rights to Repository. (HTTP 403)" };
	const fake = installFakeGh(t, table);
	const env = { ...fake.env, POCKET_GITHUB_PAT: "github_pat_x", POCKET_MODEL_KEY: "sk-or-1" };
	const capture_ = capture();
	const code = await run(opts({ apiBaseUrl: baseUrl, log: capture_.log }), env);
	assert.equal(code, 1);
	assert.match(capture_.chunks.out + capture_.chunks.err, /admin rights/);
	assert.ok(!fake.calls().some((c) => c.argv[0] === "workflow" && c.argv[1] === "run"));
});

test("no secret reaches stdout", async (t) => {
	const baseUrl = await fakeApi(t);
	const fake = installFakeGh(t, happyTable());
	const env = { ...fake.env, POCKET_GITHUB_PAT: "github_pat_x", POCKET_MODEL_KEY: "sk-or-1" };
	const capture_ = capture();
	await run(opts({ apiBaseUrl: baseUrl, log: capture_.log }), env);
	const printed = capture_.chunks.out + capture_.chunks.err;
	assert.ok(!printed.includes("sk-or-1"));
	assert.ok(!printed.includes("github_pat_x"));
});

test("a token that cannot read variables stops before the signing key exists", async (t) => {
	const server = createServer((req, res) => {
		res.writeHead(req.url.endsWith("/actions/variables") ? 403 : 200, { "content-type": "application/json" });
		res.end(JSON.stringify(req.url.endsWith("/actions/variables") ? { message: "nope" } : { permissions: { push: true } }));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	const baseUrl = `http://127.0.0.1:${server.address().port}`;

	const fake = installFakeGh(t, happyTable());
	const env = { ...fake.env, POCKET_GITHUB_PAT: "github_pat_x", POCKET_MODEL_KEY: "sk-or-1" };
	const capture_ = capture();
	const code = await run(opts({ apiBaseUrl: baseUrl, log: capture_.log }), env);

	assert.equal(code, 1);
	assert.equal(
		fake.calls().filter((c) => c.argv[0] === "secret" && c.argv[2]?.startsWith("SIGNING_")).length,
		0,
		"a bad token must not leave a signing key behind that the next run refuses to replace",
	);
});
