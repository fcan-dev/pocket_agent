# A real git in the agent's shell

2026-12-02 · Pocket Agent · design (the largest of the set)

## Intent

The prompt tells the agent its shell has no git, and that is true: the commit
and push tools use isomorphic-git in-process, and `/system/bin/sh` has nothing
to run. So the agent cannot `git log` the repo it is editing, cannot see what a
commit actually changed, cannot clone anything else, and cannot use the one tool
every coding model has been trained on.

The APK already proves the mechanism: it carries Termux's Node as `libnode.so`
and executes it out of the native lib directory, the only place Android 10+
lets an app execute from. Git goes the same way.

## What changes

**Build (`tools/prepare-git.sh`, after `prepare-node.sh`).** Termux's `git`
2.56.1, its HTTPS transport `git-remote-http`, and the seven shared libraries
that chain needs (`libcurl`, `libnghttp2`, `libnghttp3`, `libngtcp2`,
`libngtcp2_crypto_ossl`, `libssh2`, `libiconv`, `libpcre2-8` — zlib, OpenSSL and
libc come from the Node bundle). Renamed to `lib*.so`, versioned `NEEDED` names
patched by `sofix.py`, then a check that every `NEEDED` name resolves inside the
APK or to a system library. ~8.7 MB uncompressed.

**Runtime (`GitRuntime.kt`).** On brain start, `filesDir/git/bin/git` and
`filesDir/git/libexec/git-core/git-remote-https` are created as symlinks into
`nativeLibraryDir`. A symlink in app data is fine: the kernel resolves it, and
the file it lands on is the executable one. `POCKET_GIT_BIN`, `POCKET_GIT_EXEC`
and `HOME` are passed to the brain.

**The shell's environment (`brain/shell.mjs`).** `PATH` starts with the git bin
directory, `GIT_EXEC_PATH` points at the helpers, `GIT_TERMINAL_PROMPT=0` so an
unauthenticated clone fails instead of hanging, and the repo token arrives as a
`credential.helper` — a shell function reading `$POCKET_GIT_TOKEN`. The token is
never in a file and never on a command line.

**The prompt** stops saying there is no git, and asks the agent to prefer the
commit/push tools for this repo so the Git screen and the build watcher see what
happened — a shell push is invisible to them.

## Not in this change

- The ~180 `libexec/git-core` builtins. Git dispatches builtins itself; only
  `git-remote-http`/`https` are real programs.
- The optional scripts (`git submodule`, `filter-branch`, `p4`, `send-email`)
  and shell completions. `git submodule` will not work; nothing else in the
  agent's daily use does.
- bash. The shell stays `/system/bin/sh`.
- npm. Node is there; a package manager is a separate question.

## Calls I made

- Credentials in the environment, as the user asked: a shell `git push` works
  and walks around the Git screen. The prompt says so, and the tools remain the
  preferred path.
- Symlinks rather than a copy: a copy would be executed from app data, which
  Android refuses.
- A build-time dependency check, because a missing `NEEDED` only shows up on a
  phone, at the moment someone types `git clone`.

## The one thing this cannot prove here

Whether the extracted `libgit.so` actually runs on the device. The ELF graph and
the file set are checked; the execution needs the next build and an install.
