/**
 * Questions, and answers.
 *
 * Everything here refuses to run without a terminal rather than hanging on a
 * pipe that will never answer: a setup that blocks forever looks like a hang,
 * and a hang is the worst failure to debug on a machine you have not set up yet.
 */
import { createInterface } from "node:readline/promises";
import { SetupError } from "./errors.mjs";

/** One echoed line, with a default that Enter accepts. */
export async function askLine(question, ctx, fallback) {
	if (!ctx.isTTY) {
		if (fallback !== undefined) return fallback;
		throw new SetupError("no terminal to ask where the clone should go", "Pass --dir <path>.");
	}
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		const answer = (await rl.question(`${question}${fallback ? ` (${fallback})` : ""} `)).trim();
		return answer || fallback || "";
	} finally {
		rl.close();
	}
}

/**
 * A secret typed in, with the echo off.
 *
 * readline still writes what it receives; muting that function is what keeps a
 * key off the screen and out of any terminal scrollback that gets pasted into an
 * issue. Pipes are refused: a key read from a pipe is a key written somewhere
 * else first.
 */
export async function readSecret(question, ctx) {
	if (!ctx.isTTY) {
		throw new SetupError("no terminal to read a secret", "Pass it in the environment instead, or run this in a terminal.");
	}
	const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
	const muted = () => {};
	const realWrite = rl._writeToOutput?.bind(rl);
	rl._writeToOutput = muted;
	try {
		process.stdout.write(question);
		const answer = (await rl.question("")).trim();
		process.stdout.write("\n");
		if (!answer) throw new SetupError("nothing was entered", "Run this again and paste a value.");
		return answer;
	} finally {
		if (realWrite) rl._writeToOutput = realWrite;
		rl.close();
	}
}
