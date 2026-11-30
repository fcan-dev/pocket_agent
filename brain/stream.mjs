// Flattens pi-durable's conversation view into the app's transcript frames.
//
// pi 1.5 removed its agent event stream: a renderer now reads state. One
// attachment (`conversation.watch()`) hands over the conversation view — a
// window over the transcript plus the built-in documents, `pi.live` among them —
// and everything the old events carried is in it: the in-flight partial
// (`live.generation.message`), the tool round (`live.tools`), whether the run is
// busy (`live.run`), and why the last run ended without an answer.
//
// So this is a reducer over successive view values: it remembers what it has
// already shown and emits only the difference, in the frame shape the app has
// always spoken — `part_start`/`part_delta` for streaming text and thinking, one
// authoritative `message` frame when an assistant message lands (so a dropped or
// replaced partial cannot linger), `tool_start`/`tool_delta`/`tool_end` keyed by
// `callId`, and `status`/`error`. Tool argument deltas are still not streamed;
// the row is complete and accurate when its message lands.
//
// Everything here is pure: a view in, frames out, testable without a model or a
// server.

import { phaseFromLive } from "./sessions.mjs";
import { DIFF_LIMIT, OUTPUT_LIMIT, capText, messageText, summarizeArgs } from "./transcript.mjs";

/** One SSE frame: `event:` line, one `data:` line, blank line. */
export function sseFrame(event, data) {
	return `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
}

/**
 * What one attachment has shown so far. Mutated by seedView/viewFrames.
 *
 * `prefix` is required for a turn the app will append to parts it already
 * shows. Each attachment otherwise numbers messages from `m1`, and the second
 * prompt in a session reuses the first reply's ids. The list keys on those
 * ids, so the follow-up collides and the chat stops rendering.
 */
export function createStreamState(prefix = "") {
	return {
		seq: 0,
		prefix,
		/** The in-flight assistant message: its id and what of each block was sent. */
		inflight: undefined,
		/** Entry ids already accounted for, so an attach never replays history. */
		seen: new Set(),
		/** callId -> summarized arguments, read off the assistant entry that called it. */
		args: new Map(),
		/** callId -> what of that tool has been sent. */
		tools: new Map(),
		/** Last status sent, so a change is one frame and not every frame. */
		busy: undefined,
		phase: undefined,
		/** runFailure outlives the run; surface each one only once. */
		failure: undefined,
	};
}

/** The view's live state (`pi.live`), or an empty one before the first run. */
function liveOf(view) {
	return view?.docs?.["pi.live"] ?? {};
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

/** Remember the entries a view already holds, and the arguments they call tools with. */
function noteEntries(view, state) {
	for (const entry of view?.entries ?? []) {
		if (entry?.id === undefined || state.seen.has(entry.id)) continue;
		state.seen.add(entry.id);
		if (entry.kind !== "pi.assistant") continue;
		for (const block of entry.model?.[0]?.content ?? []) {
			if (block?.type === "toolCall" && block.id !== undefined) {
				state.args.set(block.id, summarizeArgs(block.arguments));
			}
		}
	}
}

/**
 * Take the view as it is at attach: history is acknowledged without being
 * replayed (the app already has it from `/chat/history`), tools already running
 * are adopted where they stand, and only a generation already in flight is
 * seeded — so a run resumed after a crash does not appear out of thin air.
 * Returns the frames for that in-flight partial.
 */
export function seedView(view, state) {
	noteEntries(view, state);
	const live = liveOf(view);
	for (const slot of live.tools ?? []) {
		state.tools.set(slot.callId, {
			started: true,
			ended: slot.status === "done",
			output: slot.output ?? "",
		});
	}
	state.busy = live.run !== undefined;
	state.phase = phaseFromLive(live);
	state.failure = live.runFailure?.taskId;
	return streamInflight(live.generation?.message, state);
}

/** Diff the in-flight assistant message against what was already sent. */
function streamInflight(message, state) {
	const frames = [];
	if (message === undefined) return frames;
	if (state.inflight === undefined) state.inflight = { messageId: nextMessageId(state), blocks: [] };
	const { messageId, blocks } = state.inflight;
	(message.content ?? []).forEach((block, index) => {
		const kind = block?.type === "thinking" ? "thinking" : block?.type === "text" ? "text" : "other";
		const known = blocks[index];
		if (kind === "other") {
			if (known === undefined) blocks[index] = { kind: "other", sent: "" };
			return;
		}
		const text = kind === "thinking" ? (block.thinking ?? "") : (block.text ?? "");
		if (known === undefined || known.kind !== kind) {
			blocks[index] = { kind, sent: text };
			frames.push({ event: "part_start", data: { id: `${messageId}:${index}`, kind, messageId } });
			if (text) frames.push({ event: "part_delta", data: { id: `${messageId}:${index}`, delta: text } });
			return;
		}
		if (text === known.sent) return;
		if (text.startsWith(known.sent)) {
			frames.push({ event: "part_delta", data: { id: `${messageId}:${index}`, delta: text.slice(known.sent.length) } });
			known.sent = text;
		}
		// Otherwise the block was rewritten from a point we cannot resume from;
		// the `message` frame that follows reconciles it, as it always has.
	});
	blocks.length = Math.max(blocks.length, message.content?.length ?? 0);
	return frames;
}

/** The `tool_end` frames of slots that finished, from their result entries. */
function finishTool(slot, view, state, callId) {
	const entry = slot.entry === undefined ? undefined : (view.entries ?? []).find((item) => item?.id === slot.entry);
	const data = toolResultData({ entry, toolCallId: slot.callId, toolName: slot.name });
	data.callId = scopedCallId(state, callId);
	return { event: "tool_end", data };
}

/**
 * One revision of the conversation view, as frames.
 *
 * The order matters: entries first, because an assistant entry is the end of
 * the message the partial was streaming, and it reuses that message's id; then
 * the partial, which is a fresh message once its predecessor has landed; then
 * the tool round, whose arguments come from the entry that called it.
 */
export function viewFrames(view, state) {
	const frames = [];

	const before = state.seen;
	const fresh = (view.entries ?? []).filter((entry) => entry?.id !== undefined && !before.has(entry.id));
	noteEntries(view, state);
	for (const entry of fresh) {
		if (entry.kind !== "pi.assistant") continue;
		const message = entry.model?.[0];
		if (message?.role !== "assistant") continue;
		// The entry that ends a streamed message keeps that message's ids, so the
		// parts already on screen are reconciled rather than duplicated.
		const messageId = state.inflight ? state.inflight.messageId : nextMessageId(state);
		state.inflight = undefined;
		const blocks = messageBlocks(message).map((block) =>
			block.type === "tool" ? { ...block, callId: scopedCallId(state, block.callId) } : block,
		);
		frames.push({ event: "message", data: { messageId, blocks } });
	}

	const live = liveOf(view);
	frames.push(...streamInflight(live.generation?.message, state));

	for (const slot of live.tools ?? []) {
		const callId = scopedCallId(state, slot.callId);
		let tool = state.tools.get(slot.callId);
		if (tool === undefined) {
			tool = { started: false, ended: false, output: "" };
			state.tools.set(slot.callId, tool);
		}
		if (!tool.started) {
			tool.started = true;
			frames.push({ event: "tool_start", data: { callId, name: slot.name, args: state.args.get(slot.callId) ?? {} } });
		}
		if (slot.status === "done") {
			// pi clears a finished call's running output; `tool_end` carries the
			// retained result, so diffing the cleared output would only blank it.
			if (!tool.ended) {
				tool.ended = true;
				frames.push(finishTool(slot, view, state, slot.callId));
			}
			continue;
		}
		const output = slot.output ?? "";
		if (output !== tool.output) {
			if (output.startsWith(tool.output)) {
				frames.push({ event: "tool_delta", data: { callId, output: { append: output.slice(tool.output.length) } } });
			} else {
				frames.push({ event: "tool_delta", data: { callId, output: { set: output } } });
			}
			tool.output = output;
		}
	}

	const busy = live.run !== undefined;
	const phase = phaseFromLive(live);
	if (busy !== state.busy || phase !== state.phase) {
		state.busy = busy;
		state.phase = phase;
		frames.push({ event: "status", data: { busy, phase } });
	}

	const failure = live.runFailure;
	if (failure !== undefined && failure.taskId !== state.failure) {
		state.failure = failure.taskId;
		frames.push({ event: "error", data: { error: "run unanswered", reason: failure.reason ?? null, detail: failure.detail ?? null } });
	}

	return frames;
}
