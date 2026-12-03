import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The npm page and the repo page are the same page.
 *
 * npm renders the package's README, and the package is how people arrive: a
 * second, shorter copy would drift the moment either changed. One file, copied,
 * so a difference is a failing test rather than two documents that disagree.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the package README is the repo README", () => {
	assert.equal(read("../README.md"), read("../../README.md"));
});
