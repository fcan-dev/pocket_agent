/**
 * The signing key.
 *
 * Android only accepts a new APK as an update when it carries the same
 * certificate as the installed one, so this key is created once and then lives
 * only as four Actions secrets. That is also why replacing it is a question and
 * never a default: rotating it orphans every install that already exists.
 *
 * `openssl` rather than `keytool`, so the PC needs no JDK. Gradle reads the
 * PKCS12 file by its extension, which is what the `.p12` name is for.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { SetupError } from "./errors.mjs";
import { gh } from "./gh.mjs";
import { askLine } from "./prompt.mjs";

const SECRETS = ["SIGNING_KEYSTORE_BASE64", "SIGNING_STORE_PASSWORD", "SIGNING_KEY_ALIAS", "SIGNING_KEY_PASSWORD"];
const ALIAS = "pocket";

export function randomPassword() {
	return randomBytes(24).toString("base64url");
}

function openssl(args, password) {
	const result = spawnSync("openssl", args, {
		encoding: "utf8",
		env: { ...process.env, POCKET_KS_PASS: password },
	});
	if (result.status !== 0) {
		throw new SetupError("openssl could not build the signing key", (result.stderr ?? "").trim() || `exit ${result.status}`);
	}
}

/** A PKCS12 keystore on disk, at `dir/pocket.p12`. The caller deletes it. */
export async function createKeystore(dir, password) {
	const key = join(dir, "key.pem");
	const cert = join(dir, "cert.pem");
	const p12 = join(dir, "pocket.p12");
	openssl(
		["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "10000", "-subj", "/CN=Pocket Agent"],
		password,
	);
	openssl(["pkcs12", "-export", "-inkey", key, "-in", cert, "-name", ALIAS, "-out", p12, "-passout", "env:POCKET_KS_PASS"], password);
	return p12;
}

export async function keystoreBase64(path) {
	return readFileSync(path).toString("base64");
}

async function secretNames(ctx, slug) {
	const { stdout } = gh(ctx, ["secret", "list", "--repo", slug, "--json", "name", "--jq", ".[].name"]);
	return stdout
		.split("\n")
		.map((line) => line.split(/\s+/)[0])
		.filter(Boolean);
}

/**
 * Step 3: four secrets, or a refusal.
 *
 * The store password is generated and never printed or passed as an argument:
 * it goes to openssl in the environment and to gh on stdin. Nothing needs to
 * know it, so nothing gets the chance to leak it.
 */
export async function ensureKeystore(ctx, fork) {
	const slug = `${fork.owner}/${fork.name}`;
	const before = await secretNames(ctx, slug);
	const signing = before.filter((name) => name.startsWith("SIGNING_"));

	if (signing.length > 0) {
		if (!ctx.isTTY) {
			throw new SetupError(
				"a signing key is already set — refusing to replace the signing key non-interactively",
				`Installing with the existing key is fine. To rotate it on purpose, set the SIGNING_* secrets by hand on ${slug}.`,
			);
		}
		const answer = await askLine("A signing key is already set. Replace it? (y/N)", ctx, "N");
		if (!/^y(es)?$/i.test(answer)) {
			throw new SetupError("the signing key was left alone", "Nothing was written.");
		}
	}

	ctx.log.step("creating the signing key");
	const dir = mkdtempSync(join(tmpdir(), "pa-keystore-"));
	try {
		const password = randomPassword();
		const p12 = await createKeystore(dir, password);
		const base64 = await keystoreBase64(p12);
		const values = {
			SIGNING_KEYSTORE_BASE64: base64,
			SIGNING_STORE_PASSWORD: password,
			SIGNING_KEY_ALIAS: ALIAS,
			SIGNING_KEY_PASSWORD: password,
		};
		for (const name of SECRETS) {
			gh(ctx, ["secret", "set", name, "--repo", slug], { input: values[name] });
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}

	const after = await secretNames(ctx, slug);
	const missing = SECRETS.filter((name) => !after.includes(name));
	if (missing.length > 0) {
		throw new SetupError(`the signing key did not land: ${missing.join(", ")}`, `Set them by hand on ${slug}.`);
	}
	ctx.log.ok("signing key written (4 secrets)");
}
