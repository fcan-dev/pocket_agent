/**
 * The last step: something to scan.
 *
 * The phone has to reach the release through a browser where it is already
 * signed in to GitHub — that is how a private repo's APK can be downloaded
 * without the APK's own token, which does not exist until it is built. So the
 * handoff is a URL, drawn as a QR.
 *
 * The QR is drawn by this package, not by whatever the machine happens to have
 * installed. Probing for `qrencode` and for Python's `qrcode` module meant the
 * one step that cannot end in typing ended in a URL on every machine without
 * them, which was most of them.
 */
import qrcode from "qrcode-terminal";

export function releaseUrl(owner, name) {
	return `https://github.com/${owner}/${name}/releases/latest`;
}

/** Half-height blocks: a code that fits a terminal and still resolves on a phone. */
function drawQr(text) {
	let out = "";
	qrcode.generate(text, { small: true }, (qr) => {
		out = qr;
	});
	return out;
}

/** The QR, the URL under it, and one line saying what to do. */
export async function renderHandoff(url, deps = {}) {
	const draw = deps.draw ?? drawQr;
	const qr = draw(url);

	const lines = [];
	lines.push("");
	lines.push(qr.trim() ? qr.replace(/\s+$/, "") : "Scan the URL below on the phone:");
	lines.push("");
	lines.push(url);
	lines.push("");
	lines.push("Install, open, chat. Nothing to type.");
	lines.push("");
	return lines.join("\n");
}
