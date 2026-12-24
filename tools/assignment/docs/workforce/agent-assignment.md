# Agent assignment: one record of who holds which task

Written 2026-12-23. The tool is in this repository. Nothing uses it yet, and every check starts in watch mode, where it notes what it would have refused and stops no one.

It answers one question at any moment: which machine, account, office, agent, profile and running copy holds this task? Agents keep the list of agents, teams and machines themselves, and no step here asks the owner to list, confirm or maintain anything. The numbers in `config/assignment.json` are proposals for the reviewers.

Words in brackets say what a claim rests on. **[Tested]** means a check in this repository or a race between separate processes. **[GitHub]** means a run against GitHub itself. **[Paper]** means reasoned through and not run.

## 1. The short version

Earlier attempts described who should do the work. They were written by hand, after the fact or in several places, and none had a step that could say no. The attempts and what went wrong with each are in the decision-collection folder of pfm-project-management (its pull request 282).

- **One record.** One git branch holds one small file per task.
- **One winner.** Git accepts only the first of two simultaneous claims. The second agent is told who has the task.
- **Say only what you know.** A groomer can set just the role. Everything else shows as open.
- **A team can hold a feature.** A manager reserves connected issues with no agent named, and other teams are refused.
- **Agents ask for work.** An agent that knows only where it runs asks what it can take. Choosing and claiming are one step.
- **Identity is given, not typed.** A start hook gives every running copy its own id.
- **Agents keep the roster.** An agent registers itself by starting, and a manager agent registers the agents under it. Both write the same entry.
- **Claims run out.** A holder that dies, freezes or reaches a usage limit loses the task, and its late work is refused.

No person approves an assignment, and no lead agent has to be alive for a claim to be freed.

## 2. What may be set, and when

| What is set | When | What it does |
|---|---|---|
| Role | Any time | Says who could do the work. Office, account and machine can stay open |
| Team hold | Any time, by a manager | Keeps other teams from taking part of a larger feature |
| One agent or one running copy | Only inside a sprint | Says who is doing it |
| Work on the task | Only for a Task that is Ready, in a sprint, with a release milestone | Nothing is worked on before this |

These are the owner's rulings of 2026-12-23. They are quoted in the plan (pfm-project-management pull request 281) and in the [comment that records the second one](https://github.com/PlayFieldMultiplier/pfm-project-management/pull/281#issuecomment-8011946309). In the settings they are `claim_needs`, and `gates.claim` decides what happens when something is missing:

- **watch or warn:** the claim or the early naming goes through, and the record marks it `early` with what was missing.
- **block:** it is refused.

Office, machine and account may also be set before a sprint, because none of them names an agent. The ruling mentions only role and team, so that part is a proposal. To drop it, take them out of `may_be_set_before_a_sprint`.

When a sprint starts is not defined here. KPFM-1 pull request 955 and `docs/SPRINT-SELECTION.md` in pfm-project-management define it. The order of work isn't defined here either: `ready` and `rank` come from the list that `scripts/sprint-selection/ready.py` prints there. While that list says `sprints_on: false`, no agent is offered anything.

## 3. Who is who

| Fact | Where it comes from | Example |
|---|---|---|
| Machine | An alias the record hands out the first time an agent starts there | `m2` |
| Account | The login folder the session runs from, as an alias from the record | `a3` |
| Office | The checkout around the session's folder, if its origin belongs to `Office-Of`, as an alias from the record | `o1` |
| Agent | The registry's fixed id, or one made at its first start. The display name is only a label | `w-9`, shown with an invented display name |
| Profile | The profile Claude Code reports at start, with a version made from the profile file | `mr2-roster-engineer@4f1c09` |
| Instance | Made at start, new for every running copy | `m2-a3-f65861da` |

- The id belongs to the running process and not to the session id, because several processes have held one session id. [Tested]
- Clearing or compacting keeps the id. Restarting, resuming or forking makes a new one. [Tested]
- A helper started inside a session gets its own id under its parent's. [Tested]
- A session started without its profile shows as `none`, so it can't pass as a named agent. [Tested]
- Machines that start for the first time at the same moment get different aliases, and one machine never gets two. [Tested]
- The machine is recognised by a hash of the id its operating system gave it, so two checkouts on one machine share an alias. WSL counts as a machine of its own, and so does each login. [Paper for Windows]
- Only aliases and salted hashes go to GitHub. Real machine, login and folder names stay on the machine.

### Agents and teams register themselves

- **An agent registers by starting.** Its entry says which profile it runs, where, and when it was last seen. An agent nobody has listed can ask for work straight away, except work a team holds. [Tested]
- **A manager agent registers its team.** It starts a team, then lists the agents under it by id, name or profile, whether or not they have ever run. [Tested]
- **Both write one entry.** Whichever comes first, the other joins it. The place always comes from the agent and the team always from the manager. If the manager expected another machine, the table shows both. [Tested]
- **Nothing is guessed.** If two entries fit a new agent, it gets its own, marked with the ones it may be, and its manager settles it with `same-agent`. [Tested]
- **Nobody joins a team by saying so.** An agent can ask, and the manager is told when it next starts. A manager can't take an agent from a team whose manager is active. [Tested]
- **A team outlives its manager.** The table shows when a manager was last seen. After 24 hours another manager agent can take the team over, with its agents and holds, and one wins if several try. [Tested]
- **Helpers** count as members of the team of the agent that started them. They can't manage one. [Tested]

### The first list

The first agent that starts on an empty record reads the first list once, from the office folder that this machine names in its own file (`office_registry`). That folder holds `config/assignment-roster.json`, which gives the teams with the source of each, and the worker registry it names, which gives the people. The tool carries no roster of its own. A first start on an empty record, with no `office_registry` named, refuses and writes nothing.

Every agent entry also gets the machine, account and office from its own first start. Where the records are missing or disagree, `gaps` in that file says so. Those go to a manager agent on the pull request, and until they're settled the team can be taken over like any other without a manager.

## 4. Five levels, and only one allows work

| Level | What it means | May work start? |
|---|---|---|
| Open | Nobody has said anything about who | No |
| Routed | Some facts are set, for example the role | No |
| Reserved | A team holds it, with no agent named | No |
| Claimed | One running copy of one agent has it | **Yes, only that copy** |
| Submitted | The work waits for review and merge | Only by reopening it |

The record is a branch named `assignments` in pfm-project-management, which is private. It holds one file per task, one per group and `ASSIGNMENTS.md`, a table rebuilt with every change. Agents, teams and machines have a file each too, with `ROSTER.md` as their table. The first write creates the branch. Don't start it before this design has been reviewed.

### Partial facts

Seven facts can be set on a task: role, team, office, machine, account, agent and instance. Each is **open** (nobody has said), **set** (a value, who set it and when) or **any** (somebody decided that it doesn't matter).

Two groomers can each add a part, and both stay. If the second gives a different answer to the same fact, it is refused and told who said what. To change an answer, name the one you're replacing. [Tested] A task with one area label gets that area's engineer as its role without anyone typing it. A route that names one agent runs out after 4 hours, so a dead agent can't block a task. [Tested]

### Groups and team holds

A groomer can group issues by a list or by an epic, and set facts once for all of them. An issue added under the epic later belongs to the group from then on. A task and its group can't disagree unless the task is marked as an exception. [Tested]

A manager can reserve a group or an epic for a team:

- **All or nothing.** If another team holds, works on or is routed to any part, including a parent or child feature, the whole request is refused. [Tested]
- **Outsiders are refused,** also for an issue added later. Reviews stay open to other teams. [Tested]
- **Membership comes from the record,** where the team's manager put it, and is compared with the identity the hook gave. An agent can't say it's on a team. [Tested]
- **It ends.** 72 hours, extended only if the team has worked on it, and at most 12 held tasks per team. A handover must be accepted within 24 hours. [Tested]

### Asking for work

`next` shows what an agent can take. `take` chooses and claims in one step.

- **What fits:** every set fact matches, and the task meets section 2. If nobody has said the role, the task isn't offered to whoever asks first.
- **Order:** work naming this agent, P0, its team's holds, rank, priority, closest fit, newest. The order is a setting.
- **Two at once:** the later one reads the record again and gets another task. [Tested] [GitHub]
- **Nothing fits:** it's told why, for example "reserved by team blue".
- **Reviews:** submitting work opens a review for the paired reviewer, who finds it the same way. The author can't take it. [Tested]

### How a claim is made and lost

1. The hook adds the identity to the command. Typing one is refused.
2. The tool reads the newest record and checks the rules.
3. It makes one commit on top of exactly what it read and moves the branch to it, without force. If anyone moved it first, GitHub refuses, and the tool reads and decides again.
4. If the record can't be reached or written, nothing is claimed.

**How it reaches GitHub.** Machines differ in how they may write to GitHub, so each one names its authorised helper in its own file, `state/assign/machine.json`. The shared settings name none. If a machine names no helper, the tool neither reads nor writes there, and says which file to fill. [Tested] There are two kinds:

| Machine | `github_helper` | What the tool then does |
|---|---|---|
| Has a registered authorised helper (any command that takes `gh`'s arguments) | For example `["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "scripts/gh-as.ps1"]`, which exists on one machine only | Every call is a `gh api` call through that helper. No git command goes to GitHub |

A helper that starts with `git` is refused: a raw git credential is never used for the record. Every machine follows the same rule: a branch moves only if nobody moved it first.

A claim lasts 30 minutes and renews itself while the agent works. A usage limit or a normal exit frees the task at once, and a crash frees it after 30 minutes. Each new holder gets a higher turn number, so an old holder that comes back is refused. Submitted work is held for 48 hours without renewals. [Tested, except a normal exit in a live session]

A second holder is refused in every mode, because that is what the record is for. In watch mode the record refuses it, but nothing stops that agent from editing files.

## 5. What stops the work

| Where | What it checks | Limits |
|---|---|---|
| Claude Code hook | Edits, commits and pushes without a claim | Only sessions with the hook. File changes made by shell commands are caught at commit |
| `assign.mjs check-merge` | No claim, wrong branch, or a head that changed after submission | A command only. `pfm-merge.sh` doesn't call it yet |
| Git pre-push hook | Pushes without a claim, for any tool, Codex included | Not built |

Each has a mode: `off`, `watch`, `warn` or `block`. All start in `watch`.

**Watch ends on 2027-01-15.** From that day the checks refuse by themselves, as soon as the record also shows 10 tasks finished under a claim, on at least 2 machines. If it doesn't show that yet, `ASSIGNMENTS.md` says what is missing. [Tested] The date and both numbers are in `gates.then_block` and are proposals. They mean that nobody has to remember to switch it on, and that a tool nobody has used can't start refusing work.

A repository can have its own mode, which then always wins. If a check refuses something it shouldn't, a reviewed change to `config/assignment.json` sets that repository back to `watch` or moves the date.

`pfm-merge.sh` is unchanged for a reason: `deploy/tests/merge-helper.test.mjs` already fails 4 of 4 on Linux on main, because its test copy lacks `pfm-lanes-default.sh`. A change there couldn't be verified with it.

## 6. Setting it up

An agent of the office does this, on the machine it runs on. It first names the machine's GitHub helper in `state/assign/machine.json` (section 4). Nothing else has to be filled in: the first start makes the aliases and the agent's entry.

It adds the hook to the settings of the sessions that should take part. This repository doesn't commit those settings, so merging this changes no session. Use the full path to a checkout:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node", "args": ["<checkout>/scripts/assign-hook.mjs"] }] }],
    "PreToolUse": [{ "matcher": "Edit|Write|NotebookEdit|Bash|PowerShell", "hooks": [{ "type": "command", "command": "node", "args": ["<checkout>/scripts/assign-hook.mjs"] }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "node", "args": ["<checkout>/scripts/assign-hook.mjs"] }] }],
    "StopFailure": [{ "hooks": [{ "type": "command", "command": "node", "args": ["<checkout>/scripts/assign-hook.mjs"] }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "node", "args": ["<checkout>/scripts/assign-hook.mjs"] }] }]
  }
}
```

Keep the `args` form. It starts the hook without a shell, and the hook needs that to recognise its own process.

An agent without this hook, such as a Codex agent, runs `start` once per session instead and passes the file it gets to the other commands in `ASSIGN_IDENTITY`.

**What stays on the machine** is in `state/assign` in the office checkout, which git already ignores: copies of record files, who is running, the real names behind the aliases, and `watch.log`. The folder is `local.state_dir` in the settings. Nothing is written to the user's home.

### Commands

```
node scripts/assign.mjs next
node scripts/assign.mjs take
node scripts/assign.mjs claim --repo R --issue 101 --branch B
node scripts/assign.mjs submit --repo R --issue 101 --epoch 1 --head SHA --pr 9
node scripts/assign.mjs route --repo R --issues 101,102 --set role=mr2-roster-engineer,machine=any
node scripts/assign.mjs group --repo R --group roster --epic 100
node scripts/assign.mjs reserve --repo R --group roster --epic 100 --team red
node scripts/assign.mjs table
```

For agents and their managers:

```
node scripts/assign.mjs start --harness codex --profile P --session ID --out FILE
node scripts/assign.mjs team --team red
node scripts/assign.mjs register --team red --agent w-9,w-12
node scripts/assign.mjs register --team red --name Example-Agent --profile mr2-roster-engineer
node scripts/assign.mjs take-over --team red
node scripts/assign.mjs roster
```

An agent asks to join a team with `register --team red` and nothing else. `same-agent --agent A --same-as B` joins two entries, and `leave` takes an agent off its team.

Others are `renew`, `reopen`, `release` and `finish` for the holder, `extend`, `drop-hold` and `hand-over` for managers, and `check-merge`.

`assign-import.mjs` turns saved GitHub downloads into facts for `assign.mjs sync`. It reads the same two downloads as `ready.py`, plus that script's output. Labels, fields and issue files flow into the record and never back.

## 7. How it fits what exists

| Today | With this |
|---|---|
| Area labels, engineer and reviewer pairs | Stay. They give the role |
| `ready.py` and the sprint rules | Stay the only place for what is ready and in which order |
| Issue graph as files (plan 14, pull requests 281 and 283) | The files say what the work is. The record says who holds it now. Claims change every few minutes, so they don't belong in files that go through review |
| Worker registry (the office folder named by `office_registry`) | Fills the first list, and its ids are kept. After that the record says who is running, where, and on which team |
| `pair-ledger.ps1`, `workflow/issue-lifecycle.yaml`, `workflow-gate.mjs`, `mr2:pm:issue:acquire` | Read or describe evidence about a task. None of them can refuse a second holder |
| Assignees | Can't say which agent, because agents share logins. They can become a copy of the record |
| Branch ownership rule | Holds for a claimed branch. When a claim has lapsed, the new holder gets the old branch and head from the record and may continue there |

## 8. Real failures it was tested against

| Case | Result | Basis |
|---|---|---|
| Two agents pick one issue within a minute | Prevented | Tested, GitHub |
| One task given to two agents | Prevented | Tested, GitHub |
| A throwaway copy shares a standing agent's name | Prevented | Tested |
| Restart or compaction in the middle of a task | Prevented. The newer copy takes over at once | Tested |
| A new window inherits another identity | Prevented | Tested in part |
| The lead changes or the team stops | Prevented. Claims, holds and routes to one agent run out | Paper |
| The same agent on a second machine or account | Prevented. It is a different holder | Tested |
| An agent finishes or dies | Prevented | Tested |
| A newcomer asks who has issue N | Prevented for claimed work | Tested |
| Pushing to another agent's branch | Prevented once the push check is set to block | Tested |
| The author reviews its own work | Prevented for the claim. The merge script doesn't check it | Tested |
| An agent changes team and keeps its work | Prevented. The new team counts from the next claim | Tested |
| Two agents split a queue by a private rule | Prevented. Taking work needs none | Tested |
| A session is resumed without its profile | Prevented. It shows as `none` | Tested |
| A whole team is out of usage for days while it holds work | Prevented. Claims are freed at the limit, holds end after 72 hours | Tested |
| A login switch kills every helper | Prevented for the claims, which run out. Unpushed changes are lost | Paper |
| An agent takes another lead's team for its own | Prevented. Membership is not something it can say | Tested |
| Somebody has to keep the list of agents and teams by hand | Prevented. Starting registers an agent, and managers list their own | Tested |
| A team's manager is gone and its agents are stuck | Prevented. Another manager agent takes it over after 24 hours | Tested |
| The role is known and nothing else | Prevented. That is a routed task | Tested |
| One session open in two or three processes | Partly. The older one may keep editing for up to 10 minutes, but can't submit | Tested |
| Two agents in one shared checkout | Partly. Separate folders are still needed | Paper |
| The message reaches a full, restarted or sleeping session | Partly. There's no message to lose, but nothing here wakes a sleeping agent | Paper |
| An agent pastes an order that looks like the owner's | Partly. An order assigns nothing without a claim, but the agent may believe it | Paper |
| The login changes while a task is held | Partly. The holder stays clear, the account shown is wrong until the next start | Paper |
| Nobody knows who started an agent | Partly. Helpers carry their parent's id. A session opened by another agent doesn't | Paper |
| Two leads give one agent opposite orders | Partly. It can hold only one task, but nothing records which lead to follow | Paper |
| One agent is listed by its manager and registers itself too | Partly. They become one entry, unless two entries fit. Then its manager has to say which | Tested |
| The helper can't start, or starts on a base without the code | Partly. A claim that never works runs out. The wrong base isn't noticed | Paper |
| An agent loads the wrong app's rules | **Not prevented.** Its assignment is right, its instructions aren't | Paper |
| Two issues describe the same work | **Not prevented.** They are two tasks to the record | Paper |

That is 31 cases: 20 prevented, 9 partly, 2 not. It also doesn't prevent a forged record, because agents share logins and anything that can write to the branch can edit it. It stops mistakes, not a hostile agent.

## 9. What was run

**Rule checks:** 83, all passing (`npm run mr2:oversight:assign:check`). Seven of the claim safeguards and eleven of the registering ones were taken out one at a time, and at least one check failed each time. The code for the GitHub helper hasn't had that test.

**Races on one Linux machine, with a local git repository:** separate processes, all sending at the same moment, with no double claim and no split hold in any round. 24 agents for one task, 22 for a lapsed one, two teams reserving overlapping features, claims against a hold, and 24 agents asking for 16 tasks (16 got different tasks, 8 were told nothing was left). With check first and write after, two of 24 agents believed they owned the task in 4 of 5 rounds.

**The same for registering:** 12 sessions starting on 6 new machines got one alias per machine, all different. An agent starting while its manager listed it ended as one entry in 6 of 6 rounds. Of 10 agents taking over one team, one won in each of 3 rounds. Two managers registering one free agent put it on one team in 5 of 5 rounds.

**Through a helper that runs `gh`:** the same races with a stand-in for `gh` that answers from a local repository (`scripts/validation/assign-fake-gh.mjs`), again with one winner each time. 8 agents for one task, 4 for a lapsed one, 8 sessions on 4 new machines, 6 agents for one team.

**Races against GitHub, on 2026-12-23 and 24,** on a trial branch of this repository, from one machine with one login. These used a machine that writes with git. The way through a helper that runs `gh` has not run against GitHub:

| Run | Result |
|---|---|
| 6 agents for one task, 2 rounds | One winner each time, about 4.5 seconds a round |
| 16 agents for one task, 2 rounds | One winner each time, about 5.5 seconds a round |
| 5 agents for a task whose holder went silent | One winner |
| Two teams reserving overlapping features, 2 rounds | One team got its whole set, the other nothing |
| Claims against a team's hold, 2 rounds | Never both |
| 9 agents asking for 6 tasks | 6 different tasks to 6 agents, 3 told nothing was left |
| 8 agents each claiming their own task at once | All 8 succeeded. The slowest needed 8 tries, the round took 25 seconds |
| 6 sessions starting at once on 3 new machines | One alias per machine, all different. The slowest needed 6 tries |
| An agent starting while its manager lists it | One entry |
| 6 agents taking over a team whose manager is gone | One winner |
| 8 plain pushes on the same starting point | GitHub took one and refused seven |

**The 776 open LeagueOS issues, read from GitHub:** 542 got a role from their one area label. None was offered to anyone, because sprints are off. Board fields weren't included.

### Not proven

- `scripts/gh-as.ps1` itself, and writing to GitHub through it. There was no PowerShell where this was built, and that place may not write through GitHub's API. Section 11 starts with an agent trying it on a trial branch.
- Windows, and a live Claude Code session. The hook was driven with the JSON that Claude Code documents.
- Agents on different machines and logins at the same time.
- Real board data. The name of the sprint field in the board download is assumed.
- Days of real use, and how large the branch's history gets.

## 10. What it costs

- **Commits:** one small commit per claim, renewal and release, and one every 30 minutes from an agent that is running without a task. Ten busy agents make about 60 an hour, on the record branch only.
- **Reading:** a file that hasn't changed isn't fetched again. A new machine reads 300 tasks in at most 9 calls. [Tested]
- **Waiting:** agents claiming at the same instant wait for each other, as the GitHub race with 8 agents shows. Through the wrapper one claim is about eight calls, each starting PowerShell, so expect it to be slower. That hasn't been measured.
- **Frozen agents:** one can block its task for up to 30 minutes. A single step longer than that needs a longer setting.
- **Grooming:** asking for work is only as good as the facts on the tasks. 234 of the 776 issues have several areas or none, so a groomer agent has to say the role.

## 11. It has worked when

Two agents on two machines and two accounts go for the same LeagueOS issue, one is refused, the winner is restarted in the middle, and the table is right throughout. Then a third agent, told nothing but where it runs, takes a different ready issue by itself, and one from another team is refused a held feature.

Agents do each step. The review of this change comes from a login other than the one that opened it.

1. **Try the wrapper.** An agent on the machine that has it copies `config/assignment.json`, sets `record.branch` to a trial branch and runs `node scripts/validation/assign-race.mjs 4 2 one`, with `ASSIGN_SETTINGS` set to the copy and `ASSIGN_REMOTE` to the record's address. It reports the result on the pull request.
2. **Start the record.** The first manager agent to start fills in the first list. Each manager agent then corrects its own team.
3. **Use it in watch.** A manager agent holds one groomed feature for its team on LeagueOS.
4. **Merge check.** An engineer agent calls `check-merge` from `pfm-merge.sh`, with a test that runs.
5. **Codex.** An engineer agent adds the pre-push hook for sessions without the Claude Code hook.
6. **Retire what this replaces.** Labels, assignees and signatures become copies of the record. If the old rules stay, agents have two answers again.

The checks start to refuse on the date in section 5. Deploying to staging keeps the human approval it has today, and nothing here changes that.
