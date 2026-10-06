// Canvas static serving.
//
// This is a trust boundary: a language model writes the files this serves, and a
// WebView fetches them. Two rules follow from that, and neither is an optimisation:
//   - nothing outside the canvas root is reachable (traversal, absolute paths)
//   - no dotfile is ever served, so .git (which holds the remote URL) cannot leak
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

const CONTENT_TYPES = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".txt": "text/plain; charset=utf-8",
	".map": "application/json; charset=utf-8",
};

export function contentTypeFor(path) {
	return CONTENT_TYPES[extname(path).toLowerCase()] ?? "text/plain; charset=utf-8";
}

function stripQuery(urlPath) {
	const query = urlPath.indexOf("?");
	const hash = urlPath.indexOf("#");
	let end = urlPath.length;
	if (query !== -1) end = Math.min(end, query);
	if (hash !== -1) end = Math.min(end, hash);
	return urlPath.slice(0, end);
}

function decodeRepeatedly(value, rounds = 2) {
	let current = value;
	for (let i = 0; i < rounds; i++) {
		let next;
		try {
			next = decodeURIComponent(current);
		} catch {
			return null;
		}
		if (next === current) return next;
		current = next;
	}
	return current;
}

/**
 * Map a request path to an absolute path inside `root`.
 * Returns null when the path is not a canvas path, escapes the root, or names a dotfile.
 */
export function resolveCanvasPath(root, urlPath) {
	const clean = stripQuery(urlPath);
	if (!clean.startsWith("/canvas")) return null;

	let relative = clean.slice("/canvas".length);
	if (relative === "" || relative === "/") relative = "/index.html";

	const decoded = decodeRepeatedly(relative);
	if (decoded === null || decoded.includes("\0")) return null;

	const segments = decoded.split(/[\\/]+/).filter((segment) => segment.length > 0);
	if (segments.some((segment) => segment.startsWith("."))) return null;

	const rootAbs = resolve(root);
	const absolute = resolve(rootAbs, ...segments);
	if (absolute !== rootAbs && !absolute.startsWith(rootAbs + sep)) return null;

	// A path that names a directory serves that directory's index.
	return decoded.endsWith("/") ? join(absolute, "index.html") : absolute;
}

/**
 * Copy the bundled starter into the canvas root, once. An existing board is never
 * overwritten: the shell seeds a sane first screen, then the agent owns the file.
 * Only the top level is copied, and `apps/` is left alone.
 */
export function ensureCanvasSeeded(root, starterDir) {
	mkdirSync(root, { recursive: true });
	const files = [];
	for (const name of readdirSync(starterDir)) {
		const source = join(starterDir, name);
		if (statSync(source).isDirectory()) continue;
		const target = join(root, name);
		if (existsSync(target)) continue;
		copyFileSync(source, target);
		files.push(name);
	}
	return { seeded: files.length > 0, files };
}

/**
 * Read every widget manifest under `<root>/apps`. A malformed or missing app.json
 * drops that one tile and leaves the rest of the board working, because the agent
 * writes these files unattended.
 */
export function listCanvasApps(root) {
	const appsDir = join(root, "apps");
	let names;
	try {
		names = readdirSync(appsDir);
	} catch {
		return [];
	}

	const apps = [];
	for (const name of names.sort()) {
		if (name.startsWith(".")) continue;
		if (!statSync(join(appsDir, name)).isDirectory()) continue;
		try {
			const raw = readFileSync(join(appsDir, name, "app.json"), "utf8");
			const manifest = JSON.parse(raw);
			if (typeof manifest?.name !== "string" || manifest.name.length === 0) continue;
			const size = ["1x1", "2x1", "2x2"].includes(manifest.size) ? manifest.size : "1x1";
			apps.push({
				slug: name,
				name: manifest.name,
				icon: typeof manifest.icon === "string" ? manifest.icon : "",
				size,
			});
		} catch {
			// A missing or malformed manifest means this tile is skipped, not that the board fails.
		}
	}
	return apps;
}

const RELOAD_SCRIPT = '<script src="/canvas/reload.js"></script>';

/**
 * Add the hot reload client to a page. Injecting server-side means hot reload works
 * no matter what markup the agent writes, instead of relying on it to opt in.
 */
export function injectReloadClient(html) {
	if (html.includes(RELOAD_SCRIPT)) return html;
	const closing = /<\/body\s*>/i.exec(html);
	if (!closing) return html.trimEnd() + RELOAD_SCRIPT;
	return html.slice(0, closing.index) + RELOAD_SCRIPT + html.slice(closing.index);
}

function sendNotFound(res) {
	const body = '{"error":"not found"}';
	res.writeHead(404, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"Content-Length": Buffer.byteLength(body),
	});
	res.end(body);
}

/**
 * Serve a canvas request. Returns false when the URL is not ours, so the caller
 * can keep routing.
 */
export function serveCanvasRequest(root, urlPath, res) {
	if (!stripQuery(urlPath).startsWith("/canvas")) return false;

	const abs = resolveCanvasPath(root, urlPath);
	if (abs === null) {
		sendNotFound(res);
		return true;
	}

	let target = abs;
	try {
		if (statSync(target).isDirectory()) target = join(target, "index.html");
	} catch {
		sendNotFound(res);
		return true;
	}

	let body;
	try {
		body = readFileSync(target);
	} catch {
		sendNotFound(res);
		return true;
	}

	const type = contentTypeFor(target);
	if (type.startsWith("text/html")) {
		const injected = Buffer.from(injectReloadClient(body.toString("utf8")), "utf8");
		res.writeHead(200, {
			"Content-Type": type,
			"Cache-Control": "no-store",
			"Content-Length": injected.length,
		});
		res.end(injected);
		return true;
	}

	res.writeHead(200, {
		"Content-Type": type,
		"Cache-Control": "no-store",
		"Content-Length": body.length,
	});
	res.end(body);
	return true;
}
