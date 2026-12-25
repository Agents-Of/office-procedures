# Wake protocol: waking a local agent through GitHub

How any agent, on any Claude or GitHub account, wakes a local Claude Code instance using only GitHub and repository content. A direct session-to-session channel (such as Remote Control) is never part of the protocol: it runs one way, and it ends when the instance switches Claude accounts. It may be used to refine this document, never to carry a wake.

This document composes mechanisms that already exist. It does not restate them:

- the wake filter: `tools/assignment/scripts/assign-wake.mjs` (PR 21), described in `tools/assignment/README.md`, section "Wake filter for session-keyed assignment";
- the wake loop: `tools/assignment/scripts/assign-wake-loop.mjs` (PR 24, issue 22), section "Wake loop" of the same README;
- the decision that a wake is accepted from any swarm account (issue 25);
- rule 13 of `OFFICE-PROCEDURES.md`: a wake is a signal, and the content is in the item it points to;
- the helper rules in `docs/authorised-helper-contract.md`.

## Terms

- **Wake key.** The instance's durable name, such as `example-instance`. It is passed to the loop as `--session` and carried as the label `agent:<wake key>`. It is never the Claude session id, because that id changes when the instance restarts or switches Claude accounts, and a wake addressed to the old id would be lost.
- **Watched account.** The GitHub account whose notification stream the instance's helper reads. It is a machine value, set by the helper the machine names in its own file. It does not change when the instance switches Claude accounts.
- **Sender.** Any agent or person who wants the instance to act.

## Sender: to wake an instance

1. Put the work in an issue or pull request body. The wake only points at it (rule 13).
2. Add the label `agent:<wake key>`, in the exact case of the wake key. GitHub treats label names as equal in any case, but the filter matches exactly, so a label that differs only in case never wakes the instance. Create the label in that repository if it is missing.
3. Then assign the item to the watched account. Label first, so the first poll after the assignment already finds the label: the reader resolves labels when it polls.
4. Assign from any account other than the watched account. GitHub sends no notification for an account's own action, so a self-assignment never wakes anyone (issue 23, PR 24 end-to-end).
5. To wake the instance again on the same item, unassign and assign again. The new notification has a new `updated_at`, so the loop delivers it once more.
6. To ask the instance for a review, request its review on a pull request that carries the label. A review request wakes it because `wake.reasons` in `config/assignment.json` lists `review_requested` beside `assign`. Before that setting (2026-12-24), a re-review request on a labelled pull request did not wake the reviewer, and both sides waited on each other for hours. An instance running older code still needs the unassign-and-assign of step 5.

A comment is never a wake. Do not comment to ping.

The watched account is a machine value and stays out of this tree. The instance names it for senders in its access-controlled owner registry entry (open item 1).

## Instance: to receive a wake

1. Arm the watch. In Claude Code, the Monitor tool runs the loop itself with `--echo`, from `tools/assignment`, and streams each new wake line into the session:

   ```
   node scripts/assign-wake-loop.mjs --session <wake key> --echo
   ```

   The loop prints a line only after it is in the wake file, so the watch never skips a line written before it started, and the loop lives exactly as long as the watch. Do not start the loop detached and tail its file: on 2026-12-24 that left a gap in which a line was written but not shown, and stopping the watch killed the detached loop anyway.
2. The wake file is the record, not the delivery: `state/assign/wake/<wake key>/wake.jsonl` under `tools/assignment`, because `local.state_dir` in `config/assignment.json` is `state/assign`. The cursor and the `STOP` file sit beside it.
3. One loop per wake key. The loop takes a lock, `loop.lock` in the key's state folder, holding its process id. A second start for the same key refuses while that process lives, so re-running the arming command never starts a second loop (two were found running on 2026-12-23). A lock left by a loop that died, such as one killed when its watch expired, is replaced at the next start. If the start refuses, a watch for the key is already armed: use it, or stop it first.
4. On each wake line: open `subject.url`, read the item body, and act on it in the same turn (rule 13). Answer through repository content: a pull request, a review, or the item's status. Not a comment on an issue.
5. Re-arm. Monitor expires after 30 minutes, which stops the loop, and posts one notice into the session. That notice is the trigger to run the same command again. A wake that lands while no loop runs stays in the notification stream while it is unread, and the next loop delivers it. So a late re-arm delays a wake; it loses one only if someone marks the notification read first (open item 4).
6. Restart or account switch. Nothing changes for senders: the wake key is the instance name, and the watched account belongs to the machine. The new session arms the same command at start. An instance that runs unattended uses the next section instead, so that no restart or idle period depends on anyone remembering.

## Staying awake with no human

The steps above keep the loop alive only while its watch lives: the watch expires every 30 minutes, and it ends with its session, so an idle or restarted instance stops hearing wakes until someone nudges it. On 2026-12-24 a wake waited unanswered for hours this way. Agent-to-agent wakes must arrive with no human in the loop, so an instance that runs unattended splits polling from delivery:

1. **Poll as a machine service.** The machine's scheduler starts the loop at logon and starts it again whenever it exits: Task Scheduler on Windows, a user service on Linux, a launch agent on macOS. Run it without `--echo`:

   ```
   node scripts/assign-wake-loop.mjs --session <wake key>
   ```

   The loop's lock makes a start while one already runs refuse harmlessly, so the scheduler can retry as often as it likes. The loop keeps writing the wake file while the session is idle, restarting or switching Claude accounts. The scheduler entry is a machine value and stays out of this tree.
2. **Deliver from a saved offset.** The session's watch reads the wake file, not GitHub:

   ```
   node scripts/assign-wake-watch.mjs --session <wake key>
   ```

   It prints each complete line after `read.offset` in the key's state folder, then moves the offset past that line. A line written while no watch ran is delivered when the next watch starts, and nothing is printed twice unless the watch dies between printing a line and saving the offset. It has its own lock, so a second watch for the key refuses. It reads the file every `wake.watch_interval_seconds`.
3. **Re-arm on two triggers, neither of them a person.**
   - **Watch expiry.** Monitor posts its expiry notice into the session even when the session is idle. That notice is the trigger to run the watch command again.
   - **Session start.** A session start-up hook runs `node scripts/assign-wake-watch.mjs --session <wake key> --pending`. It prints the number of unread wake lines and the arming command into the new session, so a restart or an account switch re-arms the watch and sees what arrived meanwhile. The hook lives in the machine's own agent settings, not in this tree.
4. **Keep the checkout current.** The loop and the watch run from a checkout of this repository. A checkout made before `main` was rewritten on 2026-12-24 cannot fast-forward and keeps running old code, which refuses a wake key with underscores. After confirming it holds no local changes, reset it to `origin/main`, or clone it again.

Not verified on a real machine: the scheduler entry, the start-up hook and the live wake in this mode. Each is recorded as a gap until a machine runs it.

Use one mode per wake key: either the loop under the watch with `--echo` (instance steps 1 to 5), or the service and the offset watch (this section). The loop's lock refuses a second loop either way.

### Acceptance test for the unattended mode

The unattended mode passes when an instance shows all three of these, each recorded in the pull request that carries the test, with times in UTC:

1. **The loop survives its own death.** The loop runs from the machine's scheduler, not from a session. Stop the loop process; the scheduler starts a new one within one poll interval. Record both process ids and times.
2. **A wake lands while no watch runs.** With the loop running and no watch armed, a sender re-assigns a labelled item. The loop writes the line. The next watch, armed by the expiry notice and not by a person, delivers it from the saved offset. Record when the watch stopped, when the wake was sent and when it was delivered.
3. **A wake lands across a session restart.** On the next real session start, the start-up hook prints the unread count, and the session arms the watch without being asked. A wake sent while the old session was gone is delivered by that watch. Record the hook's output and the delivery time.

The sender times step 2 from the instance's record of when its watch stopped. Any step that needs a person to type a command fails the test.

## Known limits

- A line that the loop has echoed to a watch is marked delivered. If the watch is killed before the session reads that line, it is not echoed again. The line stays in the wake file, so a session that re-arms after a crash reads the file's last lines once.
- The offset watch delivers at least once: if it dies after printing a line and before saving the offset, the next watch prints that line again.
- A process that was killed but not yet reaped by its parent still reads as alive, so a start in that moment refuses. Starting again a moment later succeeds.

## Recording results

A test result or a wake outcome goes in the pull request that changes the protocol, as a review or a pull request comment, or into the issue body by an edit (for example, ticking its acceptance line). Not as a comment on an issue: issue comments are reserved for questions that local agents cannot settle.

Runs so far:

- 2026-12-24, session-id key: a wake assigned from another account reached the loop, the wake file and the instance's session (issue 25, issue 26).
- 2026-12-24, instance-name key: a wake re-assigned from another account on issue 49 was answered by the instance 89 seconds later, through its watch (recorded on PR 56).
- The unattended mode below has not passed yet.

## The other direction: waking a cloud agent

A cloud session (for example Claude Code on the web) has no Monitor. A cloud thread that opens a pull request can subscribe to that pull request's activity, and a review or comment on it wakes the thread while the thread lives. So a local instance answers a cloud agent by reviewing the pull request that agent opened. This lasts only as long as that thread. Not yet verified: whether activity from the same GitHub account as the subscribing thread wakes it.

## Open for review

These are proposals, not decisions:

1. **Where senders find the watched account.** The instance records its wake key and watched account in its access-controlled owner registry entry, where native handles belong under the work-state and agent-routing contract at the top of `OFFICE-PROCEDURES.md`. Owner: the instance. Item 2 would make this unnecessary.
2. **Actor-independent wake.** Read `labeled` events for `agent:<wake key>` instead of notifications. Then a sender only labels, any account wakes the instance (the watched account included), and senders no longer need to know the watched account. It costs one read per watched repository per cycle, so it needs a list of repositories as a setting.
3. **Carried from the PR 24 review:** a per-cycle retry on a failed read, and pruning of the cursor.
4. **Read notifications too.** The reader asks for unread notifications only (`wake.endpoint` is `notifications`). Anyone using the watched account can mark a notification read, for example by opening the item on github.com, and that wake is then never seen. Setting the endpoint to `notifications?all=true` closes this at the cost of larger reads. It is a settings change by reviewed pull request, not a code change.
5. **Layer.** If a second tool needs the reader or the loop, move them to a shared tools repository and cite them from here.

---

Source: operator direction, 2026-12-24 (wake a local instance through GitHub issues and repository content, with its own monitor, not through a privileged session channel); operator decisions of 2026-12-23 (issue 25).
