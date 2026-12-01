import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { randomPassword, createKeystore, keystoreBase64, ensureKeystore } from "../src/keystore.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";
import { makeCtx, quiet } from "../testing/ctx.mjs";

const SECRETS = ["SIGNING_KEYSTORE_BASE64", "SIGNING_STORE_PASSWORD", "SIGNING_KEY_ALIAS", "SIGNING_KEY_PASSWORD"];
const fork = { owner: "me", name: "r", url: "https://github.com/me/r" };

test("creates a p12 openssl can read back", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ks-"));
	const password = randomPassword();
	const p12 = await createKeystore(dir, password);
	const read = spawnSync(
		"openssl",
		["pkcs12", "-in", p12, "-passin", "env:POCKET_KS_PASS", "-nokeys", "-clcerts"],
		{ encoding: "utf8", env: { ...process.env, POCKET_KS_PASS: password } },
	);
	assert.equal(read.status, 0, read.stderr);
	assert.match(read.stdout, /BEGIN CERTIFICATE/);
});

test("existing secrets stop and ask; --yes alone does not answer", async (t) => {
	const fake = installFakeGh(t, {
		"secret list --repo me/r": { stdout: "SIGNING_KEYSTORE_BASE64\n" },
	});
	const ctx = makeCtx({ env: fake.env, yes: true, isTTY: false });
	await assert.rejects(ensureKeystore(ctx, fork), /signing key/);
	assert.equal(fake.calls().filter((c) => c.argv[0] === "secret" && c.argv[1] === "set").length, 0);
});

test("writes four secrets, and the password and blob never reach argv or stdout", async (t) => {
	const fake = installFakeGh(t, {
		"secret list --repo me/r": [
			{ stdout: "" },
			{ stdout: SECRETS.map((name) => `${name}\t2026-12-01`).join("\n") + "\n" },
		],
		"secret set": { code: 0 },
	});
	const lines = [];
	const log = { ...quiet, step: (s) => lines.push(s), ok: (s) => lines.push(s), warn: (s) => lines.push(s) };
	await ensureKeystore(makeCtx({ env: fake.env, log }), fork);

	const sets = fake.calls().filter((c) => c.argv[0] === "secret" && c.argv[1] === "set");
	assert.deepEqual(sets.map((c) => c.argv[2]).sort(), [...SECRETS].sort());

	const blob = sets.find((c) => c.argv[2] === "SIGNING_KEYSTORE_BASE64").stdin.trim();
	assert.match(blob, /^[A-Za-z0-9+/=]+$/);
	assert.ok(blob.length > 1000);

	const password = sets.find((c) => c.argv[2] === "SIGNING_STORE_PASSWORD").stdin.trim();
	assert.ok(password.length >= 16);
	// on stdin, never in an argument list
	assert.ok(fake.calls().every((c) => !c.argv.join(" ").includes(password)));
	assert.ok(fake.calls().every((c) => !c.argv.join(" ").includes(blob)));
	// and never narrated
	assert.ok(lines.every((l) => !l.includes(password) && !l.includes(blob)));
});

test("the base64 of a keystore decodes back to a p12", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ks-"));
	const p12 = await createKeystore(dir, randomPassword());
	const decoded = Buffer.from(await keystoreBase64(p12), "base64");
	assert.deepEqual(decoded, readFileSync(p12));
});
