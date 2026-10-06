// The canvas board.
//
// Deliberately dumb: it reads the manifest and renders each item by kind. The shell
// does the same thing natively, so a web item appears here and there at once.
//
// A kind this board does not know is not an error. It renders a placeholder naming
// the kind, because the agent is allowed to stage work that needs a newer build.

const grid = document.getElementById("items");
const empty = document.getElementById("empty");

const KNOWN_KINDS = new Set(["webview"]);

async function loadManifest() {
	try {
		const res = await fetch("/canvas/manifest.json", { cache: "no-store" });
		if (!res.ok) return { items: [] };
		const body = await res.json();
		return Array.isArray(body.items) ? body : { items: [] };
	} catch {
		return { items: [] };
	}
}

function tileFor(item) {
	const tile = document.createElement("article");
	tile.className = `tile size-${String(item.size).replace("x", "-")}`;
	tile.dataset.kind = item.kind;

	const header = document.createElement("header");
	const title = document.createElement("h2");
	title.textContent = item.title;
	header.append(title);
	tile.append(header);

	if (KNOWN_KINDS.has(item.kind)) {
		const frame = document.createElement("iframe");
		frame.src = `/canvas/items/${encodeURIComponent(item.id)}/`;
		frame.loading = "lazy";
		frame.title = item.title;
		tile.append(frame);
	} else {
		const pending = document.createElement("p");
		pending.className = "pending";
		pending.textContent = `Needs a newer build to show a ${item.kind}.`;
		tile.append(pending);
	}

	return tile;
}

async function render() {
	const manifest = await loadManifest();

	grid.replaceChildren();
	if (manifest.items.length === 0) {
		grid.hidden = true;
		empty.hidden = false;
		return;
	}

	empty.hidden = true;
	grid.hidden = false;
	for (const item of manifest.items) grid.append(tileFor(item));
}

render();
