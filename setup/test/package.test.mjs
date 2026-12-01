import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("package.json can be published with provenance", () => {
	const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	// npm publish --provenance refuses a package with no repository: the
	// attestation has to point at the commit it was built from.
	assert.equal(pkg.repository?.url, "git+https://github.com/earendil-works/pocket_agent.git");
	assert.equal(pkg.engines.node, ">=20");
	assert.deepEqual(pkg.files, ["src"]);
});
