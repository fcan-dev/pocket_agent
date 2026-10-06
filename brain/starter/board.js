// The board: lists whatever widgets exist under canvas/apps and frames each one.
// Deliberately dumb. It reads a manifest list from the brain and renders tiles, so
// a widget appears the moment its app.json exists.

const grid = document.getElementById("apps");
const empty = document.getElementById("empty");

async function loadApps() {
	try {
		const res = await fetch("/canvas/apps.json", { cache: "no-store" });
		if (!res.ok) return [];
		const body = await res.json();
		return Array.isArray(body.apps) ? body.apps : [];
	} catch {
		return [];
	}
}

function tileFor(app) {
	const tile = document.createElement("article");
	tile.className = `tile size-${String(app.size).replace("x", "-")}`;

	const header = document.createElement("header");
	const title = document.createElement("h2");
	title.textContent = app.name;
	header.append(title);

	const frame = document.createElement("iframe");
	frame.src = `/canvas/apps/${encodeURIComponent(app.slug)}/`;
	frame.loading = "lazy";
	frame.title = app.name;

	tile.append(header, frame);
	return tile;
}

async function render() {
	const apps = await loadApps();

	grid.replaceChildren();
	if (apps.length === 0) {
		grid.hidden = true;
		empty.hidden = false;
		return;
	}

	empty.hidden = true;
	grid.hidden = false;
	for (const app of apps) grid.append(tileFor(app));
}

render();
