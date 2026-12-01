# pocket-agent-setup

Set up your own private [Pocket Agent](https://github.com/pockettester/pocket_agent) fork and
install it on your phone — one command, ending with a QR code.

```bash
npx pocket-agent-setup
```

You need Node 20+, `git`, `openssl`, and the [GitHub CLI](https://cli.github.com) logged in, and
access to the private repo. The command clones, forks privately, enables Actions, creates the
signing key, writes the fork's secrets and variables, starts the build and waits for it.

| Option | |
|---|---|
| `--dir <path>` | where the clone goes (default `./pocket-agent`) |
| `--check` | say what would happen; write nothing |
| `--skip-model` | leave the model settings for Settings on the phone |
| `--repo <owner/name>` | the upstream repo (default `fcan-dev/pocket_agent`) |
| `--org <name>` | fork into that organisation instead of your own account |
| `--no-browser` | never open a browser; the URL is printed instead |
| `--yes` | never prompt; values from the environment |

Environment: `POCKET_GITHUB_PAT`, `POCKET_MODEL_KEY`.

It never replaces an existing signing key without asking: a new key cannot update an installed
app, and uninstalling that app deletes the agent's data.
