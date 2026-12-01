import test from "node:test";
import assert from "node:assert/strict";
import { openUrl } from "../src/browser.mjs";

test("opens the page with the platform's opener", () => {
	const ran = [];
	const ok = openUrl("https://example.test/x", {
		platform: "darwin",
		run: (cmd, args) => {
			ran.push([cmd, ...args]);
			return 0;
		},
	});
	assert.equal(ok, true);
	assert.deepEqual(ran[0], ["open", "https://example.test/x"]);
});

test("linux uses xdg-open, windows uses the shell", () => {
	const linux = [];
	openUrl("https://e.test", {
		platform: "linux",
		run: (cmd) => {
			linux.push(cmd);
			return 0;
		},
	});
	assert.deepEqual(linux, ["xdg-open"]);

	const win = [];
	openUrl("https://e.test", {
		platform: "win32",
		run: (cmd, args) => {
			win.push([cmd, ...args]);
			return 0;
		},
	});
	assert.equal(win[0][0], "cmd");
});

test("no opener is not an error", () => {
	const ok = openUrl("https://e.test", { platform: "darwin", run: () => 1 });
	assert.equal(ok, false);
});
