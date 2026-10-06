// Hot reload client.
//
// The brain injects a reference to this file into every HTML response, so a widget
// gets live reload without opting in. Editing a file in the canvas reloads whatever
// is showing within about a second, with no build step anywhere.
(() => {
	if (window.__canvasReload) return;
	window.__canvasReload = true;

	const connect = () => {
		const source = new EventSource("/canvas/events");
		source.addEventListener("reload", () => {
			location.reload();
		});
		// EventSource reconnects on its own after an error, which is what we want
		// when the brain restarts underneath us.
	};

	connect();
})();
