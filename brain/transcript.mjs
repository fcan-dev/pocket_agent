// The chat transcript: pi-durable's durable entries folded into the ordered
// parts the app renders. Pure, so the pairing and truncation rules are pinned
// without a model or a server.
//
// A part is one of:
//   { id, kind: "you", text }
//   { id, kind: "thinking" | "text", messageId, text, truncated? }
//   { id, kind: "tool", messageId, callId, name, args, status: "running"|"ok"|"error",
//     output?, diff?, isError?, truncated? }
//
// The tool part merges the call and its result, keyed by callId, which is the
// pairing pi-durable already computes in `orderToolResults`.

/** Longest string argument value kept as-is; longer ones become `<N chars>`. */
export const ARG_LIMIT = 200;
/** How much retained tool output reaches the app. */
export const OUTPUT_LIMIT = 8192;
/** How much of an edit's diff reaches the app. */
export const DIFF_LIMIT = 16384;
/** How much assistant text or thinking reaches the app. */
export const TEXT_LIMIT = 32768;

/** What pi-durable says when a call has no result in the visible history. */
export const MISSING_RESULT_TEXT = "Tool result unavailable: history ends before this call completed.";

/** Collapse long string values so a whole file never crosses the wire. */
export function summarizeArgs(args) {
	const walk = (value) => {
		if (typeof value === "string") return value.length > ARG_LIMIT ? `<${value.length} chars>` : value;
		if (Array.isArray(value)) return value.map(walk);
		if (value !== null && typeof value === "object") {
			const out = {};
			for (const [key, nested] of Object.entries(value)) out[key] = walk(nested);
			return out;
		}
		return value;
	};
	return walk(args ?? {});
}

/** Keep the head and tail within [limit], marking what was dropped. */
export function capText(text, limit) {
	const value = String(text ?? "");
	if (value.length <= limit) return { text: value, truncated: false };
	const half = Math.floor(limit / 2);
	return {
		text: `${value.slice(0, half)}\n… [truncated ${value.length - limit} chars] …\n${value.slice(-half)}`,
		truncated: true,
	};
}

/** The visible text of any message. */
export function messageText(message) {
	const content = message?.content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content.map((part) => (part?.type === "text" ? part.text ?? "" : "")).join("");
	}
	return "";
}

function textPart(id, kind, messageId, text, limit) {
	const capped = capText(text, limit);
	return { id, kind, messageId, text: capped.text, ...(capped.truncated ? { truncated: true } : {}) };
}

/**
 * Fold the active entries of one conversation into the ordered parts.
 *
 * `entries` and `contributions` are parallel arrays from pi-durable's
 * `ContextView`: each entry with the model messages it contributes, after edits
 * and excluded stop reasons. Tool results are matched to their call by
 * `toolCallId`; a call whose result is missing becomes an error part, matching
 * pi-durable's own `orderToolResults`.
 */
export function toParts(entries, contributions) {
	const parts = [];
	const byCall = new Map();

	(entries ?? []).forEach((entry, index) => {
		if (entry?.kind !== "pi.user" && entry?.kind !== "pi.assistant" && entry?.kind !== "pi.tool-result") {
			// Resets, system prompts and compaction summaries are context, not transcript.
			return;
		}
		const messages = contributions?.[index] ?? entry?.model ?? [];
		for (const message of messages) {
			if (message?.role === "user") {
				const text = messageText(message);
				if (text) parts.push({ id: `u:${entry.id}`, kind: "you", text });
				continue;
			}
			if (message?.role === "assistant") {
				const messageId = `a:${entry.id}`;
				(message.content ?? []).forEach((block, i) => {
					if (block?.type === "thinking" && block.thinking) {
						parts.push(textPart(`${messageId}:${i}`, "thinking", messageId, block.thinking, TEXT_LIMIT));
					} else if (block?.type === "text" && block.text) {
						parts.push(textPart(`${messageId}:${i}`, "text", messageId, block.text, TEXT_LIMIT));
					} else if (block?.type === "toolCall") {
						const part = {
							id: `t:${block.id}`,
							kind: "tool",
							messageId,
							callId: block.id,
							name: block.name,
							args: summarizeArgs(block.arguments),
							status: "running",
						};
						byCall.set(block.id, part);
						parts.push(part);
					}
				});
				continue;
			}
			if (message?.role === "toolResult") {
				const part = byCall.get(message.toolCallId);
				if (part === undefined) continue;
				const out = capText(messageText(message), OUTPUT_LIMIT);
				part.status = message.isError ? "error" : "ok";
				part.output = out.text;
				part.isError = Boolean(message.isError);
				if (out.truncated) part.truncated = true;
				const diff = message.details?.diff;
				if (typeof diff === "string" && diff) {
					const capped = capText(diff, DIFF_LIMIT);
					part.diff = capped.text;
					if (capped.truncated) part.truncated = true;
				}
			}
		}
	});

	for (const part of parts) {
		if (part.kind === "tool" && part.status === "running") {
			part.status = "error";
			part.isError = true;
			part.output = MISSING_RESULT_TEXT;
		}
	}
	return parts;
}
