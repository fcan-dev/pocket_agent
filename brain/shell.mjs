/**
 * The environment the agent's shell runs with.
 *
 * Android has no bash, no git and no HOME worth the name, so the app supplies
 * all three: git lives in the APK's native lib directory (the only place an app
 * may execute from), the repo token arrives as a credential helper rather than
 * as a file, and HOME points at a writable directory so `git config --global`
 * has somewhere to go.
 *
 * Nothing here touches the disk or the network: a plain function, pinned by
 * plain tests.
 */

/** The name the credential helper answers with. GitHub accepts any non-empty user for a PAT. */
const TOKEN_USER = "x-access-token";

/** Where the token comes from, in the shell that git spawns for the helper. */
const CREDENTIAL_HELPER = `!f() { echo username=${TOKEN_USER}; echo "password=$POCKET_GIT_TOKEN"; }; f`;

/**
 * @param {{ gitBin?: string, gitExec?: string, home?: string, token?: string }} parts
 *   `gitBin` is the directory holding the `git` symlink, `gitExec` the directory
 *   holding git's helper binaries. Both are absent when the build carries no git.
 */
export function shellEnvironment({ gitBin, gitExec, home, token } = {}) {
	const env = {
		// Never block a run waiting on a username: an unauthenticated clone must fail.
		GIT_TERMINAL_PROMPT: "0",
		// The phone has no /etc/gitconfig, and a stray one must not change behaviour.
		GIT_CONFIG_NOSYSTEM: "1",
	};

	if (home) env.HOME = home;
	if (gitBin) env.PATH = `${gitBin}:/system/bin:/system/xbin`;
	if (gitExec) env.GIT_EXEC_PATH = gitExec;

	if (token) {
		// git reads these as if they were a config file, so the token is never
		// written anywhere and never appears in a command line a log could keep.
		env.POCKET_GIT_TOKEN = token;
		env.GIT_CONFIG_COUNT = "4";
		env.GIT_CONFIG_KEY_0 = "credential.helper";
		env.GIT_CONFIG_VALUE_0 = CREDENTIAL_HELPER;
		env.GIT_CONFIG_KEY_1 = "user.name";
		env.GIT_CONFIG_VALUE_1 = "Pocket Agent";
		env.GIT_CONFIG_KEY_2 = "user.email";
		env.GIT_CONFIG_VALUE_2 = "pocket-agent@users.noreply.github.com";
		// The working copy was written by this app; ownership checks would refuse it.
		env.GIT_CONFIG_KEY_3 = "safe.directory";
		env.GIT_CONFIG_VALUE_3 = "*";
	}

	return env;
}
