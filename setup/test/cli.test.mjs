import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../src/cli.mjs";

test("defaults", () => {
	const o = parseCliArgs([]);
	assert.equal(o.dir, "./pocket-agent");
	assert.equal(o.repo, "fcan-dev/pocket_agent");
	assert.equal(o.check, false);
});

test("flags", () => {
	const o = parseCliArgs(["--check", "--dir", "/tmp/x", "--skip-model", "--yes", "--repo", "me/fork"]);
	assert.deepEqual(
		{ check: o.check, dir: o.dir, skipModel: o.skipModel, yes: o.yes, repo: o.repo },
		{ check: true, dir: "/tmp/x", skipModel: true, yes: true, repo: "me/fork" },
	);
});

test("--org names where the fork goes", () => {
	assert.equal(parseCliArgs([]).org, "");
	assert.equal(parseCliArgs(["--org", "pockettester"]).org, "pockettester");
});

test("unknown flag is a SetupError", () => {
	assert.throws(() => parseCliArgs(["--nope"]), /unknown option/);
});
