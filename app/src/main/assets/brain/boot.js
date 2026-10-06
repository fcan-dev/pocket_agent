// The brain that ships inside the APK. Spike version: proves the app can run its
// own bundled Node. The real pi-durable brain replaces this next.
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 8787);
const started = Date.now();

const server = createServer((req, res) => {
	const send = (code, body) => {
		const json = JSON.stringify(body);
		res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(json) });
		res.end(json);
	};

	if (req.method === "GET" && req.url === "/health") {
		return send(200, {
			ok: true,
			bundled: true,
			node: process.version,
			platform: process.platform,
			arch: process.arch,
			pid: process.pid,
			uptimeMs: Date.now() - started,
		});
	}

	if (req.method === "POST" && req.url === "/chat") {
		let raw = "";
		req.on("data", (chunk) => (raw += chunk));
		req.on("end", () => {
			let message = "";
			try {
				message = JSON.parse(raw || "{}").message ?? "";
			} catch {
				// ignore
			}
			send(200, { reply: `[bundled spike] you said: ${message}` });
		});
		return;
	}

	send(404, { error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => {
	console.log(`bundled brain listening on http://127.0.0.1:${PORT}`);
	console.log(`node ${process.version} on ${process.platform}/${process.arch}, pid ${process.pid}`);
});
