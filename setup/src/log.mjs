/**
 * Three levels of narration, and no fourth.
 *
 * The output is a transcript of what happened, not a progress bar: `step` opens
 * a step, `ok` closes it with what it found, `warn` says something worked but
 * matters, and `fail` is the one line a person reads after a crash.
 */

export function createLog(out = process.stdout, err = process.stderr) {
	const line = (stream, text) => stream.write(`${text}\n`);
	return {
		say: (text) => line(out, text),
		step: (text) => line(out, `== ${text}`),
		ok: (text) => line(out, `\u2714 ${text}`),
		warn: (text) => line(out, `! ${text}`),
		fail: (text) => line(err, `\u2718 ${text}`),
	};
}
