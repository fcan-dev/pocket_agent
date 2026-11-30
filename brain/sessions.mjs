// Chat tabs. Each tab is one pi-durable conversation. The book is the list the
// app shows — closing a tab forgets it here, and the transcript stays in the
// database — so a subagent conversation never appears as a tab.
import { readFileSync, writeFileSync } from "node:fs";

export const DEFAULT_TITLE = "New chat";

/** One line, capped, for a tab. Empty input stays empty so the caller can keep the placeholder. */
export function clipTitle(text) {
	const line = String(text ?? "").replace(/\s+/g, " ").trim();
	if (!line) return "";
	return line.length > 28 ? `${line.slice(0, 27)}…` : line;
}

/**
 * What the status line should say. `pi.live.run` is present exactly while the
 * conversation is working. Before any tokens, and while the newest block is
 * thinking, that is "thinking"; visible text or a tool call is "responding".
 */
export function phaseFromLive(live) {
	if (!live?.run) return "idle";
	const content = live.generation?.message?.content ?? [];
	for (let i = content.length - 1; i >= 0; i--) {
		const block = content[i];
		if (!block || typeof block !== "object") continue;
		if (block.type === "text" && block.text) return "responding";
		if (block.type === "toolCall") return "responding";
		if (block.type === "thinking") return "thinking";
	}
	// A call that parks (`sleeping`, `waiting`) is not work happening now, so it
	// leaves the line on thinking rather than pretending the model is answering.
	const tools = live.tools ?? [];
	if (tools.some((tool) => tool.status === "running" || tool.status === "pending")) return "responding";
	return "thinking";
}

export function loadBook(path) {
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8"));
		const sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
		return {
			active: idText(parsed.active),
			sessions: sessions
				.map((session) => ({
					id: idText(session?.id),
					title: typeof session?.title === "string" && session.title.trim() ? session.title : DEFAULT_TITLE,
					titled: Boolean(session?.titled),
				}))
				.filter((session) => session.id),
		};
	} catch {
		return { active: undefined, sessions: [] };
	}
}

/** pi-durable ids are numbers; the book and the URL keep them as decimal strings. */
function idText(value) {
	const text = typeof value === "number" || typeof value === "string" ? String(value) : "";
	return /^[1-9]\d*$/.test(text) ? text : undefined;
}

export function saveBook(path, book) {
	writeFileSync(path, JSON.stringify(book, null, 2));
}

/**
 * First launch has no book: the root conversation is the first tab. A book that
 * already lists sessions is kept as-is, so closing the root tab stays closed.
 */
export function withRoot(book, rootId) {
	const root = String(rootId);
	const sessions = (book?.sessions ?? []).filter((session) => session?.id);
	if (sessions.length === 0) {
		return { active: root, sessions: [{ id: root, title: "Chat", titled: false }] };
	}
	const active = sessions.some((session) => session.id === book.active) ? book.active : sessions[0].id;
	return { active, sessions };
}
