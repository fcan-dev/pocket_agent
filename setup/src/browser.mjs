/**
 * Put the page in front of the person instead of making them copy a URL.
 *
 * The one step this tool cannot do itself is mint a token — GitHub has no API
 * for it — so the least it can do is open the form. A machine with no opener is
 * not an error; the URL is printed either way.
 */
import { spawnSync } from "node:child_process";

export function openUrl(url, { platform = process.platform, run } = {}) {
	const execute = run ?? ((cmd, args) => spawnSync(cmd, args, { stdio: "ignore" }).status ?? 1);
	const attempts =
		platform === "darwin"
			? [["open", [url]]]
			: platform === "win32"
				? [["cmd", ["/c", "start", "", url]]]
				: [
						["xdg-open", [url]],
						["gio", ["open", url]],
					];

	for (const [cmd, args] of attempts) {
		try {
			if (execute(cmd, args) === 0) return true;
		} catch {}
	}
	return false;
}
