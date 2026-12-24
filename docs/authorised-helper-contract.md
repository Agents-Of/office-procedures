# Authorised helper contract

Every GitHub write made by a tool goes through the authorised helper that the machine has registered in that machine's own configuration. A tool does not hold a token, and it does not call the GitHub API or the `gh` command directly to write.

## Rules

1. **The helper is named in config.** A tool reads the helper's name and invocation from its machine's configuration. The name is not hard-coded in a tool, in a shared file or in a shared document.
2. **Fail closed.** When the configuration names no helper, the tool stops before any GitHub call and reports the missing setting. It does not fall back to a default helper, a raw login or a stored credential.
3. **No private credential path.** A tool does not read, print, copy or store a credential, token or keyring entry, and it does not name a credential file in its code or documentation. The helper alone handles authentication.
4. **The helper is never copied between machines.** Each machine registers its own helper in its own configuration. A helper is not copied, linked or shared to another machine.
5. **Declared platforms.** A tool declares the platforms on which it has been tested. It is not run on a platform that its declaration does not cover.

## Example: one machine only

One machine office registers `scripts/gh-as.ps1` as its helper. That script exists only on that one machine. It is an example of a registered helper, not a requirement for any other machine, which names its own helper in its own configuration.

---

Source: operator direction of 2026-12-23 (layer map: machine-specific values stay in each machine's own configuration and never go to a shared repository).
