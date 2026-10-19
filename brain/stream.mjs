// Flattens pi-durable agent events into the app's transcript frames.
//
// The app renders one ordered list of parts. Streaming text and thinking become
// `part_start`/`part_delta`; when an assistant message ends, one authoritative
// `message` frame reconciles that message's parts, so a dropped or replaced
// partial cannot linger. Tool execution is its own small channel keyed by
// `callId`; tool-call argument deltas are deliberately not streamed — the row
// is complete and accurate at `message_end` a moment later.
//
// Everything here is pure so it is testable without a model.

import { DIFF_LIMIT, OUTPUT_LIMIT, capText, messageText, summarizeArgs } from "./transcript.mjs";

/** One SSE frame: `event:` line, one `data:` line, blank line. */
export function sseFrame(event, data) {
	return `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
}

/**
 * What the stream has assigned so far. Mutated by toStreamEvents/seedPartial.
 *
 * `prefix` is required for a turn the app will append to parts it already
 * shows. Each attachment otherwise numbers messages from `m1`, and the second
 * prompt in a session reuses the first reply's ids. The list keys on those
 * ids, so the follow-up collides and the chat stops rendering.
 */
export function createStreamState(prefix = "") {
	return { seq: 0, messageId: undefined, prefix };
}

/** A prefix that will not collide with one from an earlier turn, including across a brain restart. */
export function freshStreamPrefix() {
	return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function nextMessageId(state) {
	state.seq += 1;
	const local = `m${state.seq}`;
	return state.prefix ? `${state.prefix}:${local}` : local;
}

/** Tool rows are keyed by call id too, and some models repeat those across turns. */
function scopedCallId(state, callId) {
	if (!callId || !state.prefix) return callId;
	return `${state.prefix}:${callId}`;
}

/** The ordered blocks of an assistant message, in the shape the app renders. */
export function messageBlocks(message) {
	// Only a `toolUse` message starts a tool round; a call on any other terminal
	// message (a failed or truncated one) never runs, so it must not render as a
	// spinner the app waits on forever.
	const runsTools = message?.stopReason === undefined || message?.stopReason === "toolUse";
	const blocks = [];
	for (const part of message?.content ?? []) {
		if (part?.type === "thinking" && part.thinking) blocks.push({ type: "thinking", text: part.thinking });
		else if (part?.type === "text" && part.text) blocks.push({ type: "text", text: part.text });
		else if (part?.type === "toolCall") {
			blocks.push({
				type: "tool",
				callId: part.id,
				name: part.name,
				args: summarizeArgs(part.arguments),
				status: runsTools ? "running" : "error",
				...(runsTools ? {} : { output: "The model request failed before this tool ran." }),
			});
		}
	}
	return blocks;
}

/** The `tool_end` payload for one finish, with or without a result entry. */
export function toolResultData(event) {
	const result = event.entry?.model?.[0];
	if (result === undefined) {
		return {
			callId: event.toolCallId,
			name: event.toolName,
			output: "Tool failed without a result.",
			isError: true,
			truncated: false,
		};
	}
	const out = capText(messageText(result), OUTPUT_LIMIT);
	const data = {
		callId: event.toolCallId,
		name: result.toolName ?? event.toolName,
		output: out.text,
		isError: Boolean(result.isError),
		truncated: out.truncated,
	};
	const diff = result.details?.diff;
	if (typeof diff === "string" && diff) {
		const capped = capText(diff, DIFF_LIMIT);
		data.diff = capped.text;
		data.truncated = data.truncated || capped.truncated;
	}
	return data;
}

/**
 * Seed a generation that was already in flight when this stream attached (a run
 * resumed after a crash), so its partial does not appear out of thin air. Keeps
 * the message id that later deltas and the message's end will use.
 */
export function seedPartial(message, state) {
	if (message === undefined) return [];
	const frames = [];
	if (state.messageId === undefined) state.messageId = nextMessageId(state);
	const messageId = state.messageId;
	(message.content ?? []).forEach((block, contentIndex) => {
		const kind = block?.type === "thinking" ? "thinking" : block?.type === "text" ? "text" : undefined;
		if (kind === undefined) return;
		const id = `${messageId}:${contentIndex}`;
		frames.push({ event: "part_start", data: { id, kind, messageId } });
		const text = kind === "thinking" ? block.thinking : block.text;
		if (text) frames.push({ event: "part_delta", data: { id, delta: text } });
	});
	return frames;
}

/**
 * Map one batch of pi-durable agent events to stream frames.
 *
 * `message_update` carries the in-flight assistant message; `message_end`
 * carries its finished entry. Entries that are not assistant messages (tool
 * results, resets) are ignored here — tool results arrive through
 * `tool_execution_end`.
 */
export function toStreamEvents(events, state) {
	const frames = [];
	const ensureMessage = () => {
		if (state.messageId === undefined) state.messageId = nextMessageId(state);
		return state.messageId;
	};

	for (const event of events) {
		if (event.type === "message_update") {
			for (const change of event.changes ?? []) {
				if (change.type === "text_start" || change.type === "thinking_start") {
					const kind = change.type === "text_start" ? "text" : "thinking";
					const messageId = ensureMessage();
					const id = `${messageId}:${change.contentIndex}`;
					frames.push({ event: "part_start", data: { id, kind, messageId } });
					const text = kind === "text" ? change.block?.text : change.block?.thinking;
					if (text) frames.push({ event: "part_delta", data: { id, delta: text } });
				} else if (change.type === "text_delta" || change.type === "thinking_delta") {
					const messageId = ensureMessage();
					frames.push({ event: "part_delta", data: { id: `${messageId}:${change.contentIndex}`, delta: change.delta } });
				}
				// toolcall_start/delta, block, message: repaired at message_end.
			}
		} else if (event.type === "message_end") {
			const message = event.entry?.model?.[0];
			if (message?.role !== "assistant") continue;
			const messageId = ensureMessage();
			const blocks = messageBlocks(message).map((block) =>
				block.type === "tool" ? { ...block, callId: scopedCallId(state, block.callId) } : block,
			);
			frames.push({ event: "message", data: { messageId, blocks } });
			state.messageId = undefined;
		} else if (event.type === "tool_execution_start") {
			frames.push({
				event: "tool_start",
				data: { callId: scopedCallId(state, event.toolCallId), name: event.toolName, args: summarizeArgs(event.args) },
			});
		} else if (event.type === "tool_execution_update") {
			const output = event.output;
			if (output === undefined) continue;
			const callId = scopedCallId(state, event.toolCallId);
			if (output.set !== undefined) {
				frames.push({ event: "tool_delta", data: { callId, output: { set: output.set } } });
			} else {
				const delta = {};
				if (output.trimStart !== undefined) delta.trimStart = output.trimStart;
				if (output.append !== undefined) delta.append = output.append;
				frames.push({ event: "tool_delta", data: { callId, output: delta } });
			}
		} else if (event.type === "tool_execution_end") {
			const data = toolResultData(event);
			data.callId = scopedCallId(state, data.callId);
			frames.push({ event: "tool_end", data });
		}
	}
	return frames;
}
