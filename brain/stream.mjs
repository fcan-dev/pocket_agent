// Flattens pi-durable agent events into the shell's chat stream.
//
// The shell renders one bubble per turn. `delta` frames append as partials
// commit (at most every 100 ms in pi-durable); when the run settles, the
// authoritative transcript is compared with what streamed, and a single
// `correct` frame replaces the bubble if they disagree. The comparison is
// what makes dropped or replaced partials self-healing, so the app can append
// deltas blindly.
//
// Everything here is pure so it is testable without a model.

const SEP = "\n\n";

/** One SSE frame: `event:` line, one `data:` line, blank line. */
export function sseFrame(event, data) {
	return `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
}

/** The visible text of an assistant message. */
export function assistantText(message) {
	const content = message?.content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content.map((part) => (part?.type === "text" ? part.text ?? "" : "")).join("");
	}
	return "";
}

/** The model's private reasoning, if the provider produced any. */
export function assistantThinking(message) {
	const content = message?.content;
	if (Array.isArray(content)) {
		return content.map((part) => (part?.type === "thinking" ? part.thinking ?? "" : "")).join("");
	}
	return "";
}

/** What has streamed so far, and the final entries seen. Mutated by toStreamEvents. */
export function createStreamState() {
	return { sent: { text: "", thinking: "" }, finals: [] };
}

/**
 * Map one batch of pi-durable agent events to stream frames.
 *
 * `text_start`/`thinking_start` carry the block's initial content and mark a
 * new assistant message, which is separated from the previous one. Tool calls
 * and full `block`/`message` replacements are deliberately ignored here: a
 * replacement invalidates the accumulated deltas, which the authoritative
 * `correct` frame repairs at settle.
 */
export function toStreamEvents(events, state) {
	const frames = [];
	const append = (kind, delta) => {
		if (!delta) return;
		state.sent[kind] += delta;
		frames.push({ event: "delta", data: { kind, delta } });
	};

	for (const event of events) {
		if (event.type === "message_update") {
			for (const change of event.changes) {
				if (change.type === "text_start") {
					if (state.sent.text) append("text", SEP);
					append("text", change.block?.text ?? "");
				} else if (change.type === "thinking_start") {
					if (state.sent.thinking) append("thinking", SEP);
					append("thinking", change.block?.thinking ?? "");
				} else if (change.type === "text_delta") {
					append("text", change.delta);
				} else if (change.type === "thinking_delta") {
					append("thinking", change.delta);
				}
			}
		} else if (event.type === "message_end") {
			state.finals.push(event.entry);
		}
	}
	return frames;
}

/** The authoritative text and thinking of the finished assistant entries. */
export function authoritative(state) {
	const texts = state.finals.map((e) => assistantText(e?.model?.[0]).trim()).filter(Boolean);
	const thoughts = state.finals.map((e) => assistantThinking(e?.model?.[0]).trim()).filter(Boolean);
	return { text: texts.join(SEP), thinking: thoughts.join(SEP) };
}

/** True when the streamed bubble and the finished transcript disagree. */
export function needsCorrection(state) {
	const auth = authoritative(state);
	return auth.text !== state.sent.text || auth.thinking !== state.sent.thinking;
}
