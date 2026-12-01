/**
 * The last step: something to scan.
 *
 * The phone has to reach the release through a browser where it is already
 * signed in to GitHub — that is how a private repo's APK can be downloaded
 * without the APK's own token, which does not exist until it is built. So the
 * handoff is a URL, and a QR when the machine can draw one.
 */
import { spawnSync } from "node:child_process";

export function releaseUrl(owner, name) {
	return `https://github.com/${owner}/${name}/releases/latest`;
}

function which(bin) {
	const result = spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" });
	return result.status === 0 ? result.stdout.trim() || null : null;
}

function run(bin, args) {
	const result = spawnSync(bin, args, { encoding: "utf8" });
	return result.status === 0 ? (result.stdout ?? "") : "";
}

const ASCIINOTES = {
	python: (url) =>
		`import qrcode,sys; qr=qrcode.QRCode(border=1); qr.add_data(${JSON.stringify(url)}); qr.print_ascii(invert=True)`,
};

/** QR if anything here can draw one, the URL always. */
export async function renderHandoff(url, deps = {}) {
	const has = deps.which ?? which;
	const exec = deps.run ?? run;

	let qr = "";
	if (has("qrencode")) {
		qr = exec("qrencode", ["-t", "ANSIUTF8", url]);
	} else if (has("python3")) {
		const probe = spawnSync("python3", ["-c", "import qrcode"], { encoding: "utf8" });
		if (probe.status === 0) {
			qr = exec("python3", ["-c", ASCIINOTES.python(url)]);
		}
	}

	const lines = [];
	lines.push("");
	if (qr.trim()) {
		lines.push(qr.replace(/\s+$/, ""));
	} else {
		lines.push("Install it from this page on the phone:");
	}
	lines.push("");
	lines.push(url);
	lines.push("");
	lines.push("Install, open, chat. Nothing to type.");
	lines.push("");
	return lines.join("\n");
}
