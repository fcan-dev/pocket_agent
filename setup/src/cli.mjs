#!/usr/bin/env node
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { SetupError } from "./errors.mjs";
import { createLog } from "./log.mjs";
import { preflight } from "./preflight.mjs";

export const UPSTREAM_REPO = "earendil-works/pocket_agent";

const HELP = `pocket-agent-setup — your own private Pocket Agent, built by CI

Usage
  npx pocket-agent-setup [options]

What it does
  clones the private repo, forks it privately, turns its Actions on, writes the
  signing key and the settings into that fork, starts the build, and prints a QR
  code. Scan it on the phone, install, talk to it.

Options
  --dir <path>     where the clone goes (default ./pocket-agent)
  --check          say what would happen; write nothing
  --skip-model     do not ask for provider/model/key; the phone will say it is missing
  --repo <owner/n> the upstream repo (default earendil-works/pocket_agent)
  --yes            never prompt; values come from the environment
  -h, --help       this text

Environment
  POCKET_GITHUB_PAT   the fine-grained token, instead of typing it
  POCKET_MODEL_KEY    the model key, instead of typing it
`;

/** Everything the run needs, from argv. Unknown options are ours to refuse. */
export function parseCliArgs(argv) {
	let values;
	try {
		({ values } = parseArgs({
			args: argv,
			strict: true,
			allowPositionals: false,
			options: {
				help: { type: "boolean", short: "h", default: false },
				check: { type: "boolean", default: false },
				dir: { type: "string", default: "./pocket-agent" },
				"skip-model": { type: "boolean", default: false },
				repo: { type: "string", default: UPSTREAM_REPO },
				yes: { type: "boolean", default: false },
			},
		}));
	} catch (error) {
		// node's own wording is "Unknown option '--nope' ..."; keep ours lowercase
		// so the one thing a person greps for does not depend on node's version.
		const message = String(error?.message ?? error);
		if (/unknown option/i.test(message)) {
			throw new SetupError("unknown option", "Run npx pocket-agent-setup --help.");
		}
		throw new SetupError(message, "Run npx pocket-agent-setup --help.");
	}

	return {
		help: values.help,
		// Whether --dir was actually given, which `values` cannot tell us: it is
		// defaulted either way, and the prompt is only skipped for an explicit one.
		dirExplicit: argv.includes("--dir"),
		check: values.check,
		dir: values.dir,
		skipModel: values["skip-model"],
		yes: values.yes,
		repo: values.repo,
	};
}

/**
 * The run. Task 9 fills in the steps; until then this is the shell they land in:
 * preflight, help, or the --check preview of what would follow.
 */
export async function run(opts, env = process.env) {
	const log = createLog();
	if (opts.help) {
		process.stdout.write(HELP);
		return 0;
	}

	const ctx = {
		repo: opts.repo,
		dir: opts.dir,
		dirExplicit: opts.dirExplicit,
		log,
		env,
		isTTY: Boolean(process.stdout.isTTY),
		yes: opts.yes,
		skipModel: opts.skipModel,
	};

	try {
		await preflight(ctx);
	} catch (error) {
		if (!(error instanceof SetupError)) throw error;
		log.fail(error.message);
		if (error.hint) log.warn(error.hint);
		return 1;
	}

	if (opts.check) {
		for (const line of whatWouldHappen(ctx)) log.step(line);
		return 0;
	}

	log.step(`setting up ${opts.repo}`);
	return 0;
}

/** The --check preview: one line per step that a real run would then take. */
function whatWouldHappen(ctx) {
	return [
		`would clone ${ctx.repo} into ${ctx.dir}`,
		`would fork ${ctx.repo} privately`,
		'would write the signing key (4 secrets)',
		ctx.skipModel ? 'would leave the model settings alone' : 'would write the model settings (3 variables)',
		'would start the build and wait for it',
	];
}

const invoked = process.argv[1] ? fileURLToPath(import.meta.url) === process.argv[1] : false;
if (invoked) {
	try {
		process.exitCode = await run(parseCliArgs(process.argv.slice(2)));
	} catch (error) {
		createLog().fail(error instanceof SetupError ? error.message : String(error?.stack ?? error));
		if (error instanceof SetupError && error.hint) createLog().warn(error.hint);
		process.exitCode = 1;
	}
}
