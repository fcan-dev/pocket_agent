/**
 * The only error this tool throws on purpose.
 *
 * Every failure a person can fix gets a message and a hint: the message says
 * what is missing, the hint says which command or page supplies it. Anything
 * else that escapes is a bug, and is printed with its stack.
 */
export class SetupError extends Error {
	constructor(message, hint = "") {
		super(message);
		this.name = "SetupError";
		this.hint = hint;
	}
}
