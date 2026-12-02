import test from "node:test";
import assert from "node:assert/strict";
import { startBuild, waitForBuild } from "../src/steps.mjs";
import { releaseUrl, renderHandoff } from "../src/handoff.mjs";
import { installFakeGh } from "../testing/fake-gh.mjs";
import { makeCtx } from "../testing/ctx.mjs";

const fork = { owner: "me", name: "r", url: "https://github.com/me/r" };
const URL_ = "https://github.com/me/r/releases/latest";

test("dispatches then finds the run it just started", async (t) => {
	const fake = installFakeGh(t, {
		"workflow run android.yml": { code: 0 },
		"run list --repo me/r": { stdout: "4242\n" },
	});
	const id = await startBuild(makeCtx({ env: fake.env }), fork);
	assert.equal(id, 4242);
	const spoken = fake.calls().map((c) => c.argv.join(" "));
	assert.equal(spoken[0], "workflow run android.yml --repo me/r --ref main");
});

test("a failed run names the failing step", async (t) => {
	const fake = installFakeGh(t, {
		"run watch 4242": { code: 1, stderr: "X build failed" },
		"run view 4242": { stdout: "Build debug APK\n" },
	});
	await assert.rejects(waitForBuild(makeCtx({ env: fake.env }), fork, 4242), /Build debug APK/);
});

test("handoff always prints the URL", async () => {
	const out = await renderHandoff(URL_, { draw: () => "" });
	assert.match(out, /^https:\/\/github\.com\/me\/r\/releases\/latest$/m);
	assert.match(out, /Nothing to type/);
});

test("handoff draws the QR itself, with no tool to find", async () => {
	const out = await renderHandoff(URL_, { draw: (text) => `QR<${text}>\n` });
	assert.match(out, /QR<https:\/\/github\.com\/me\/r\/releases\/latest>/);
});

test("the bundled renderer produces a terminal QR", async () => {
	// Not a shape test: a code that came out empty or as text would still pass one.
	const out = await renderHandoff(URL_);
	assert.match(out, /[\u2580\u2584\u2588]/, "the QR is drawn in block characters");
});

test("the release URL is the fork's rolling release", () => {
	assert.equal(releaseUrl("me", "r"), URL_);
});
