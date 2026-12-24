# Assignment and claim tool

The tool records which agent holds each task. The record is one git branch, and every change is a commit whose parent is the tip that was read. Settings are in `config/assignment.json`. The design is in `docs/workforce/agent-assignment.md`.

## Platforms tested

Tested on one machine only: the machine that holds the office registry, Windows 11, with one login, in PowerShell and Git Bash. Not yet tested: any other machine; Linux, macOS and WSL distributions as hosts; Codex and other non-Claude-Code harnesses; cmd.exe. A reviewer who runs it elsewhere should record the platform in this section.

## Seeding and caches

- The tool ships no seed data. Its first roster is read only from the office registry that the machine names in its own file (`office_registry`). With no registry named, the first start refuses and writes nothing.
- Caches and state sit under `local.state_dir` in `config/assignment.json`, resolved inside this folder. The user's home folder is never a default: with no login folder named, the hook refuses to register. A test (`scripts/assign.test.mjs`) runs a mutant that restores a home-folder default and asserts that the test fails.

## Machine values

Nothing that belongs to one machine is in this folder. Each machine names its own values in its own file, `state/assign/machine.json`, which is ignored by git:

- `github_helper`: the authorised GitHub helper of that machine, a command that takes `gh`'s arguments. Nothing is written to GitHub until it is named. A helper that starts with `git` is refused.
- `claude_login_folder`: the Claude Code login folder, unless the `CLAUDE_CONFIG_DIR` environment variable is set. There is no home-folder default.

The state folder (`local.state_dir` in the settings) and the caches under it sit inside this folder. Nothing is read from the user's home folder by default.

## Pushing the record

The record is pushed only through the machine's authorised helper, the one named in its own file. A raw git credential is never used.

## Wake filter for instance-name keying

Ruling (operator, 2026-12-23): agent instances do not get their own GitHub accounts. Thousands of agents share one account. An agent may use the notification stream of any account it can log in as, and filter from there, but may not claim an account of its own. Identity is the wake key, the instance's durable name (docs/wake-protocol.md), carried as the label `agent:<wake key>` on the work item and in its Next actor field. Assignment uses the shared account. Wake is a filter over that account's notification stream.

`scripts/assign-wake.mjs` implements the filter. Its inputs:

- `filterWake(items, session, reasons)`: `items` is the notification list (an array of objects with `reason` and `subject.labels`), and `session` is the wake key (the instance's durable name, not a session id). It returns the items whose `reason` is one of `reasons` (from `wake.reasons` in `config/assignment.json`: `assign` and `review_requested`) and whose subject carries the label `agent:<wake key>` exactly. A malformed item, or a list that is not an array, is refused with an error and matches nothing. A wake key that is not a plain name is refused.
- `readWake({ helper, endpoint, session, cwd, reasons })`: calls `<helper> api <endpoint>` with no shell. A live notification carries no labels, so for each item with a listed reason the reader makes a second read of the item's subject URL (an issue or pull request on api.github.com) through the same helper, takes the labels from that read, and only then runs the pure filter. A failed label read refuses the whole wake. `helper` is the machine's `github_helper` from its own file. `endpoint` is `wake.endpoint` in `config/assignment.json`, which is `notifications`. A helper that starts with `git` is refused.

The label and the endpoint are settings or inputs, never values written into the code for one session or one machine. The fixtures are invented. A live notification has no `subject.labels`, which the reader resolves from the subject URL as described above; a reviewer who runs it against the live endpoint should record the shape it receives.

## Wake loop

The wake key passed as `--session` is the instance's durable name, not the Claude session id, so a wake survives a restart or a Claude account switch. How a sender wakes an instance, and how an instance arms and re-arms its watch, is in `../../docs/wake-protocol.md`.

`scripts/assign-wake-loop.mjs` polls the wake reader every `wake.interval_seconds` (in `config/assignment.json`) and writes each new matching item once to the instance's wake file, `state/assign/wake/<wake key>/wake.jsonl` (one JSON line per item). A cursor file beside it keeps the keys already delivered, keyed by notification id and `updated_at`, so a second cycle with no new item adds nothing. The loop never sends a message into a session; delivery is the orchestrator's separate step.

```
node scripts/assign-wake-loop.mjs --session <wake key> [--cycles <n>] [--echo]
```

`--echo` also prints each new wake line to stdout once it is in the wake file, so a watch can stream the loop instead of tailing the file. The loop takes a lock, `loop.lock` in the key's folder, and refuses to start while another loop for the same key lives; a lock left by a dead loop is replaced. It stops after `wake.max_cycles` cycles (0 means until stopped) or when the session's `STOP` file exists. `--cycles` overrides the bound for one run. A missing or invalid setting is refused, never defaulted.

## Wake watch

`scripts/assign-wake-watch.mjs --session <wake key>` prints each complete line of the key's wake file after the saved read offset (`read.offset`, beside the wake file), then moves the offset past it. A line written while no watch ran is delivered at the next start. It takes its own lock (`watch.lock`), reads every `wake.watch_interval_seconds`, and stops at the key's `STOP` file. `--pending` prints the unread count and the arming command and exits, for a session start-up hook. How the loop and the watch keep an unattended instance awake is in `../../docs/wake-protocol.md`, section "Staying awake with no human".

## Running the tests

The tests are `scripts/*.test.mjs`. They create temporary folders and call git. Run them in an isolated container with bind mounts only, not on a host.

The reporter is named explicitly, so the output and the exit code do not depend on the Node version's default reporter. Run from this folder:

```
node --test --test-reporter=tap scripts/assign.test.mjs scripts/assign-github.test.mjs scripts/assign-roster.test.mjs scripts/assign-route.test.mjs scripts/assign-work-rule.test.mjs
```

---

Source: operator direction of 2026-12-23 (layer map: shared mechanisms and contracts belong in the shared procedures repository; machine-specific values stay in each machine's own configuration).
