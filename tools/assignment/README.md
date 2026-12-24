# Assignment record engine

The engine keeps one record of which holder has each task. The record is one git branch, and every change is a commit whose parent is the tip that was read. The engine holds the record, the leases, the write path and the merge checks. It holds no staffing rule. Every rule that decides who may do what comes from a policy module, through the seven hooks in `scripts/assign-policy-interface.mjs`. Settings are in `config/assignment.json`.

## Hooks

Each hook has a no-op default, so an engine with no module refuses nothing, writes nothing extra and checks nothing.

1. `claimRefusal(w, s, me, task, branch)`: says why a claim may not go ahead. Default: none.
2. `reviewRecords(w, s, r, event)`: gives the records to write on `submit` or `reopen`. Default: none.
3. `seating(w, s, me)`: checks the acting identity and returns the typed record to bring up to date. Default: none.
4. `gateMode(s, repo, check, w)`: the mode of one check in one repository. Default: `off`.
5. `unmetNeeds(w, s, t)`: what a claim still lacks, as a note on the claim. Default: none.
6. `render(w, s)`: the views the module keeps beside the record. Default: none.
7. `commands`: extra command-line commands. Default: none.

A module is named by `policy.module` in settings. It exports `install(engineApi)`, which returns these seven.

## Settings

`config/assignment.json` holds values only: the record remote and branch, the record kinds, the lease, the limits, the wake endpoint and the module name. The record remote is set for each deployment. It has no default.

## Machine values

Nothing that belongs to one machine is in this folder. Each machine names its own values in its own file, `state/assign/machine.json`, which git ignores:

- `github_helper`: the authorised GitHub helper of that machine, a command that takes `gh`'s arguments. Nothing is written to GitHub until it is named. A helper that starts with `git` is refused.

The state folder (`local.state_dir`) sits inside this folder. Nothing is read from the user's home folder by default.

## Pushing the record

The record is pushed only through the machine's authorised helper, the one named in its own file. A raw git credential is never used.

## Wake filter

`scripts/assign-wake.mjs` filters a notification stream for one session. The session identifier is the label on the item, carried as `agent:<session id>`. Its inputs:

- `filterWake(items, session)`: `items` is the notification list (objects with `reason` and `subject.labels`). It returns the items whose `reason` is `assign` and whose subject carries the session label exactly. A malformed item, or a list that is not an array, is refused. A session identifier that is not a plain identifier is refused.
- `readWake({ helper, endpoint, session, cwd })`: calls `<helper> api <endpoint>` with no shell. A live notification carries no labels, so for each `assign` item the reader reads the item's subject URL through the same helper to take its labels, then runs the pure filter. A failed label read refuses the whole wake.

The endpoint is `wake.endpoint` in settings. The fixtures in the tests are invented.

## Wake loop

The wake key passed as `--session` is the instance's durable name, not the Claude session id, so a wake survives a restart or a Claude account switch. How a sender wakes an instance, and how an instance arms and re-arms its watch, is in `../../docs/wake-protocol.md`.

`scripts/assign-wake-loop.mjs` polls the wake reader every `wake.interval_seconds` and writes each new matching item once to `state/assign/wake/<session id>/wake.jsonl`. A cursor beside it keeps the keys already delivered. The loop never sends a message into a session.

```
node scripts/assign-wake-loop.mjs --session <wake key> [--cycles <n>] [--echo]
```

`--echo` also prints each new wake line to stdout once it is in the wake file, so a watch can stream the loop instead of tailing the file. The loop takes a lock, `loop.lock` in the key's folder, and refuses to start while another loop for the same key lives; a lock left by a dead loop is replaced. It stops after `wake.max_cycles` cycles (0 means until stopped) or when the session's `STOP` file exists. A missing or invalid setting is refused, never defaulted.

## Running the tests

The tests are `scripts/*.test.mjs`. They create temporary folders and call git. Run them in an isolated container with bind mounts only, not on a host. The reporter is named explicitly:

```
node --test --test-reporter=tap scripts/*.test.mjs
```

Policy tests and the policy module are not in this folder. They move with the policy module to the policy repository (issue 291 of the project-management repository).
