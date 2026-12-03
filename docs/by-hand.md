# Setup by hand

Everything `npx pocket-agent-setup` does, done by clicking. Use it if the command
cannot run on your machine, or to repair a fork by hand.

Your signing key and token live on your fork; nothing here is copied across, and
the GitHub steps come before the first install.

1. **Fork** the repo into your GitHub account, and make the fork **private**.
   Repository variables are readable by anyone who can see the repo, and your
   model key is one of them.

2. **Enable Actions** on the fork. Open its Actions tab and choose "I understand
   my workflows, go ahead and enable them." Workflows do not run until you do.
   Forking itself does not start a build.

3. **Create a signing key and store it on the fork.** Android treats a new APK as
   an update only when it is signed with the same certificate. On your machine:

   ```bash
   openssl req -x509 -newkey rsa:2048 -nodes \
     -keyout key.pem -out cert.pem -days 10000 -subj '/CN=Pocket Agent'
   openssl pkcs12 -export -inkey key.pem -in cert.pem \
     -name pocket -out pocket.p12 -passout 'pass:a-password'
   base64 -i pocket.p12 | tr -d '\n' | pbcopy   # Linux: base64 -w 0 pocket.p12
   rm key.pem cert.pem pocket.p12
   ```

   On the fork: **Settings → Secrets and variables → Actions** → secrets:

   | Secret | Value |
   |---|---|
   | `SIGNING_KEYSTORE_BASE64` | the base64 from the command above |
   | `SIGNING_STORE_PASSWORD` | `a-password` |
   | `SIGNING_KEY_ALIAS` | `pocket` |
   | `SIGNING_KEY_PASSWORD` | `a-password` |

   The first APK you install has to be built after these exist. An earlier build
   is signed with a throwaway debug key, and Android will not replace it;
   uninstalling that copy deletes the app's data.

4. **Give the fork its credentials**, in the same place:

   | Secret | Value |
   |---|---|
   | `POCKET_BOOTSTRAP_TOKEN` | a fine-grained PAT on the fork: Contents read/write, Variables read, Actions read, an expiry date |
   | `POCKET_MODEL_KEY` | your model provider's key — a secret, so the build bakes it in and nothing can read it back |

   | Variable | Value |
   |---|---|
   | `POCKET_PROVIDER` | a built-in id (`openrouter`, `openai`, `anthropic`, …) or a local endpoint name |
   | `POCKET_MODEL` | a model id, e.g. `openai/gpt-5-mini` |
   | `POCKET_BASE_URL` | only for a custom OpenAI-compatible server |

5. **Push any commit to `main` on the fork.** That runs the workflow and
   publishes `pocket-agent.apk` on the rolling `latest` release — one build, with
   the keys and settings already in it. Download it from the fork's release page
   and install it.

A fork that sets no `POCKET_BOOTSTRAP_TOKEN` still builds; the app then asks for
a token and a key in Settings and keeps them in its own `config.json` on the
device.
