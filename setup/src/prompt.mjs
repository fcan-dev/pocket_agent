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
