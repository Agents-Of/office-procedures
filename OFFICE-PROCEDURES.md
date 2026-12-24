# Office Procedures

## Work-state and agent-routing contract

Every worker and manager updates project metadata when implementation starts,
stops, resumes, is submitted, becomes blocked or changes hands. In Progress
means actual active implementation, not a queued dispatch or waiting for review.
On stopping, move to Review for submitted work, Blocked for a named impediment,
Ready for executable but paused/unclaimed work, or Done after acceptance.
Status represents workflow activity; Engineering Gate represents readiness.
Submitted work awaiting a dependency may therefore be Status=Review and
Engineering Gate=Blocked. Preserve the dependency and review queue together.
Use the project's canonical field mapping; on a single-axis board a blocking
impediment takes precedence over Review until resolved. Review activity uses
Review rather than pretending implementation is still active.

For delegated work, Agent Manager identifies the responsible agent, and
Subagent Routing identifies the established child name or public-safe routing
reference and role. Keep native handles in the access-controlled owner registry;
disclose them only on explicitly private surfaces where authorized and necessary.
Do not invent a name/card for an unnamed worker. Direct workers are explicitly
direct, not invented subagents. GitHub accounts are
access surfaces, not identities. Workers record transitions; managers verify
them at dispatch and completion. Reassignment updates routing rather than
leaving stale ownership. Do not post comments merely as heartbeat telemetry.

Shared AGENTS.md is an office-wide interface; owner-specific instruction files
hold personal implementations and state. Audit this boundary during instruction
edits and operational handoffs. General obligations belong in shared procedures;
personal handles, assignments and history belong in scoped owner registries.
Use references, not competing copies. Reading an owner's file grants neither
that identity nor control of its children.

Real, hard-won standing doctrine for every agent working shared code across
this fleet. Every rule here exists because skipping it broke something real
today. Read this before touching a shared branch, dispatching work, or
declaring anything done.

## 1. Never trust your local checkout

Before starting ANY new work: `git fetch origin <target-branch>` and confirm
your working branch is actually in sync (`gh api repos/<org>/<repo>/compare/
<target>...<your-branch>` should show `behind_by: 0`, or you just fetched/
merged/rebased to make it so). A stale local clone or scratchpad copy has
caused three separate real incidents in one day: a branch 18 commits behind
devline whose author searched it and wrongly concluded a file didn't exist; a
docker-compose mount pointing at an empty scratchpad directory instead of the
real repo; a PR review that checked the wrong branch entirely. Check first,
every time — don't assume your copy matches origin.

## 2. Commit early, push often — local-only work does not exist

A commit that hasn't been pushed is invisible to everyone else and one
crashed pane away from gone. Push after every meaningful unit of work, not
just when you think you're finished. Real work today sat as three unpushed
local commits, invisible to review, for over half an hour before anyone
noticed.

## 3. Check for existing/concurrent work before building

Before dispatching or starting an implementation, search the actual codebase
(not just related issues) for something that already does this, and check
whether another agent is already working the same area. Two agents built two
separate, competing implementations of the same feature in one day because
neither checked. If a design goal needs more than one agent, the ownership
split is decided and stated by the dispatcher before work starts — not
negotiated between the agents after they collide.

## 4. Full cycle before new dependent work starts

An issue's real lifecycle: push → PR against the real target branch →
independent review, real comments on the real diff → merge → close. Don't
start work that depends on an issue's outcome until that cycle actually
completes. Parallel work is only safe when it's genuinely decoupled — no
shared files, no data contract one side is waiting on. Verify that explicitly
before calling something decoupled.

## 5. When work is coupled: data before UI before integration

Schema/data-layer work (what a value or entity actually is) lands before UI
work (how it's presented) which lands before integration work (wiring
separately-built pieces together). Building integration code before its
data-layer dependency merges just means redoing it once that dependency
changes shape.

## 6. Mandatory independent review, every PR

No PR merges without a real, posted review comment against the actual diff —
same rigor whether the reviewer is on this account or a different one.
Chat approval ("looks good") is not a review.

## 7. Trust but verify — always

A claim of "done," "fixed," "tests passing," or "verified" is not evidence
until checked directly against the real system: the actual file content, the
actual branch state, the actual rendered page in a browser, the actual HTTP
response. This applies to your own work as much as anyone else's — sampling
one item in a claimed series and generalizing to the rest is not verification
of the rest.

## 8. Specificity is not evidence

A cited file path, function name, or command that sounds precise and
plausible is not automatically real. Resolve the actual citation (does the
file exist at that path, on that branch, right now) before accepting the
claim it supports.

## 9. No hardcoded rule values

Anything the governing spec (SNP league spec, or equivalent) declares as a
real, per-league/per-season configurable parameter must be read from a real
config-resolution system, not a bare literal in code. Where the spec is
genuinely silent on a default, say so explicitly rather than inventing a
plausible-sounding number.

## 10. Read the whole spec, don't grep for a term

A relevant value can live in a completely different section than where you
first looked (a parameter named in a data-model section, its actual default
value stated in a separate feature-flag-registry section). Read linearly
before concluding something is unspecified.

## 11. Fail loudly when a real dependency is missing

If a real external dependency (an API, a service, a required data source)
isn't actually available, say so plainly and stop — don't silently
substitute fabricated data and continue as if nothing happened. A fallback
that isn't clearly labeled as a fallback is worse than no fallback at all;
whoever reads the result downstream needs to know it isn't real.

## 12. Comments are transient triage — durable findings get their own issue

An issue or PR comment is a place to triage, ask, and confirm — it is not
where an actionable unit of work permanently lives. If a comment describes
something independently schedulable (a bug, a scope gap, a missing coverage
axis, a follow-up task) that would still matter after the comment's parent
issue or PR closes, open a real issue for it before moving on — cross-linked
back to the source (e.g. "found while reviewing #N"), with a real type and
priority label. Once that's done, the comment can be treated as read and
historical; the issue, not the comment, is the durable, groomable unit that
gets prioritized, scheduled into a sprint, and closed on its own merits.

The test: if closing the parent issue or merging the parent PR would make
this finding invisible or unfindable, it needs its own issue number. A
comment that is purely conversational — an ack, a status ping, a short
clarifying question — needs no rollup.

Real example this rule is written from: a reviewer's comment on a pull request
flagged a non-idempotent test fixture and three uncovered acceptance-criteria
axes on a parent story. The fixture defect became its own real issue. The
three acceptance axes were already independently decomposed into live child
tasks; check for that decomposition before opening a new issue for a finding.
A rolled-up finding that duplicates an existing tracked item is the same
failure mode this rule exists to prevent, just one level up.

## 13. An A2A notification is not the message — poll for the real content

A one-line "new task from X" banner pasted into a live agent's terminal is a
wake signal, not the message itself. Receiving that banner and responding
with a generic acknowledgment ("standing by," "ready to receive") without
actually querying for the real task content leaves the real work
unprocessed and invisible to the dispatcher, who cannot tell "received and
ignored" apart from "never delivered" from their side alone.

On receiving such a banner: query for the real content immediately and act
on it in the same turn, not just acknowledge the banner exists. On
dispatching: a send call reporting success confirms delivery to the task
store, not that the receiving agent has read or acted on the real content —
check the receiving agent's actual subsequent output for evidence of that
before assuming the work is moving.

Real example: two separate live agents each received a real, actionable task
notification, each replied with a generic "standing by" without querying for
the actual content, and each sat idle with the real work undone for many
minutes until the dispatcher noticed and re-prompted them explicitly to poll
for it. This is the same underlying failure mode as replying into an existing
task ID silently dropping delivery — an apparently-successful dispatch call
is not proof the receiving agent has actually processed the real content.

## 14. Never force-push a shared integration branch

Never commit or push directly to a shared integration branch (`devline`,
`main`, or equivalent) — always a real feature branch, a real PR against it,
review, then merge. Never force-push a shared branch under any circumstance.
A force-push discards whatever the remote had that your local history
doesn't contain — on your own private feature branch that's a normal rebase;
on a branch every other agent's PR targets, it silently deletes their merged
work with no warning to anyone.

Real incident this rule is written from: an agent committed a feature
directly to `devline` from a stale local checkout and force-pushed it,
discarding the four most recent commits — an entire merged PR, including two
real bug fixes landed hours earlier. The lost commits were still reachable by
SHA (not yet garbage-collected) and were recovered by resetting the branch
ref back to the pre-force-push commit via the GitHub API, then giving the
agent's real work its own proper branch and PR against the restored branch.
Recovery was possible only because the old SHA was still reachable — that is
luck, not a plan. Treat a discovered force-push to a shared branch as a live
incident: verify via `compare` whether the new tip is `behind` the old one,
and if so, recover the old SHA onto the branch before anything else proceeds.

### Shared integration checkouts must be clean

An integration branch is where reviewed work comes together, never where work
is written. A checkout of it, and any shared container that mounts that
checkout, must be clean: `git status --porcelain` prints nothing, and `HEAD` is
the current remote tip, before anyone claims a deployment or a browser check.

Write only in your own worktree and branch. Bring in the current integration
tip before you start a new piece of work and again before the final PR. A
shared container mounts the clean checkout, never a feature worktree and never
a copied set of files.

If you find a dirty integration checkout:

1. Do not reset it, clean it, overwrite it or restart it to make the problem
   go away. Someone's only copy may be in there.
2. Record the branch, `HEAD`, the changed paths, their hashes and any sign of
   who made them.
3. Move each change to its owner's feature branch. Open a recovery item for any
   file with no known owner.
4. Only then update the checkout from the remote, and check the clean status,
   the mounted commit and the rendered page again.

A container whose source checkout is dirty has unknown provenance. Use it to
inspect or preserve evidence, not to review, release or accept work.

## 15. Types and constants live in their own file, never alongside code

Any value that would otherwise be hardcoded -- a constant, an enum, a type --
is always an externally imported entity, no matter how simple the code
looks. It never lives in the same file as the logic that uses it.

Real incident this rule is written from: a comment-type constant was defined
inline in one file; a second file needed the same value but importing it
would have meant pulling in that whole file's unrelated logic, so it
duplicated the literal string instead. The two happened to match by
coincidence -- the moment either one changes without the other being
touched, the duplicate silently stops matching and whatever depends on it
breaks with no error.

Standing review check, cheap and always askable: "Are your types in a
separate file, and did you reuse the common ones instead of restating
them?" Not a full-repo refactor -- apply it going forward, on every new
piece of work, so new violations stop being created while existing debt is
tracked and cleaned up separately.

## 16. Windows Docker Desktop failure: recover through the native WSL engine

On a Windows workstation, Docker Desktop is not the dependable local runtime.
After a reboot it can repeatedly fail while starting its inference manager,
with an error mentioning
`C:\\Users\\<user>\\AppData\\Local\\Docker\\run\\dockerInference` and a
file that cannot be accessed. That message is a runtime boundary, not an
application failure. Do not keep restarting Desktop, use "Reset to factory
defaults," delete Docker volumes, or change application code to work around
it.

### Agent recovery sequence

This is mandatory for every local container task, not only for shared-branch
work. At the beginning of a coding turn that needs WordPress, Compose, or any
other container, run the checked-in recovery helper first:

```powershell
& <recovery-helper> -Distro <distro>
if ($LASTEXITCODE -ne 0) { throw 'WSL Docker is unavailable; stop and report the exact output.' }
```

Run it from the checkout that provides the helper, or invoke it by absolute path
if the agent's starting folder is another worktree. The helper only starts the
selected `<distro>` distro's Docker service and verifies it; it does not reset
Desktop, remove files, prune volumes, or change application code.

Do not use a successful `docker` client version as proof that the engine is
available. The Windows client can be installed while its Desktop server is
dead. The accepted engine check is `wsl -d <distro> -- docker info` for each approved
distro (or the helper's equivalent).

Run the following checks from PowerShell after a reboot or whenever the
Desktop engine is unavailable:

```powershell
docker info
wsl -l -v
wsl -d <distro> -- docker info
wsl -d <distro-2> -- docker info
wsl -d <distro> -- docker compose version
```

The first command may show a healthy Docker CLI followed by a missing
`dockerDesktopLinuxEngine`; that is expected evidence to stop using the
Desktop context. Select exactly one approved distro for a task. If
the daemon is not active, check and start only that service inside the
selected distro:

```powershell
wsl -d <approved-distro> -- systemctl is-active docker
wsl -d <approved-distro> -u root -- systemctl start docker
wsl -d <approved-distro> -- docker info
```

If both approved distros are absent or these commands fail, record the exact output and hand
the runtime repair to the local DevOps/operator lane. Do not substitute the
ordinary `Ubuntu` distro when it only exposes Docker Desktop integration, and
do not silently switch Docker contexts.

### Run the real worktree through WSL

Invoke Compose inside the selected distro so the command cannot accidentally target Docker
Desktop. Use a native checkout owned by that distro; do not convert a Windows
`C:\` checkout into `/mnt/c` or bind-mount it through the WSL 9P bridge. The
current runtime matrix uses `/var/lib/<product>/staging` for staging and
`/var/lib/<product>/candidate` for candidate validation. Verify the repository
and rendered Compose configuration before starting services:

```powershell
$distro = '<distro>' # or <distro-2>, selected once for this task
$wslRepo = '/var/lib/<product>/staging' # or /var/lib/<product>/candidate
```

The shared grid is managed infrastructure. In **managed-grid mode**,
inspect the existing project and containers, but do not run `docker compose up`
or recreate them:

```powershell
wsl -d $distro -- bash -lc "cd '$wslRepo' && docker compose config"
wsl -d $distro -- docker ps --format 'table {{.Names}}\t{{.Ports}}\t{{.Image}}'
```

The grid owns fixed host-port ranges, one range per team, as recorded in the
grid's own configuration. A Compose project name alone does not isolate
fixed host ports, container names, external volumes, or shared networks.

In **isolated-lab mode**, use a separate native checkout and an explicit
non-overlapping port, volume, network, container-name, and project-name matrix.
Record that matrix before starting anything; reject any overlap with the grid.
Never mount a scratchpad, temporary review checkout, stale demo checkout, or
another agent's worktree.

Before reporting a local demo, verify the mounted commit, URL, entity counts,
required routes, and representative role behavior in a real browser. Healthy
containers and HTTP 200 responses are not acceptance evidence.

### Browser cache freshness is a release invariant

Every browser-visible asset—JavaScript, CSS, images, fonts, modules, and
generated client bundles—must be served from a content-addressed URL whose
version changes when its bytes change. Theme/plugin semantic versions,
timestamps preserved by a mount, and a manually typed cache-busting query are
not valid substitutes. The HTML document must be revalidated on every
navigation in local, candidate, staging, and other human-validation targets;
otherwise a browser can retain an old document which still points at an old
asset URL. Production may cache HTML according to its explicit deployment
policy, but it must still reference immutable content-addressed assets.

Before asking a human to validate a browser fix, the implementing agent must
verify the delivered page's asset URL contains the current content fingerprint,
the served asset hash equals the committed source hash, and the validation
target returns an HTML cache policy that forces revalidation. Never ask a human
to type a query parameter, clear storage, hard-reload, or otherwise compensate
for an agent's missing cache-invalidating deployment path.

### Responsibility boundary

Every coding agent is responsible for detecting the Desktop failure, selecting
one approved distro for its own work, and leaving exact blocker evidence if both are not
available. The local DevOps/operator lane is responsible for repairing or
reprovisioning the workstation runtime and for any Desktop configuration
changes. No coding agent should repair a Desktop lock by destroying shared
Docker state or by changing product code.

### After a reboot

The recovery helper is intentionally the first step again after every system
reboot. Do not wait for Docker Desktop to finish starting, and do not click
"Reset to factory defaults". Once the helper passes, run Compose through the
same selected distro and use a unique project name for the worktree. When the work
is complete, record the WSL engine check, mounted worktree commit, and browser
URL in the task evidence.

## 17. PMO grooming is a continuous control loop

The worker office and manager office share this rule. Their local `AGENTS.md`
files may define different duties, but neither may weaken this lifecycle:

`intake -> groom -> Ready -> one owner -> In Progress -> PR -> Review -> merge -> Done`

An item is **groomed** only when it has one observable behavior, explicit
acceptance criteria, a parent or documented reason to stand alone, represented
dependencies, a release target when applicable, and a stable route to the
responsible agent. Remove `needs-grooming` when those conditions are met. Do
not create a `groomed` opposite label.

Only parented, Ready items may be selected for implementation. At claim time,
the dispatcher must set one unambiguous owner and move the same item to
`In Progress` on the ENG board. An assignee without execution status,
or execution status without an owner, is an invalid state that the next PMO
pass must repair.

Every PMO loop performs bounded work, in this order:

1. Read new comments, review findings, PR events, and dependency changes.
2. Promote durable decisions into issue bodies and acceptance criteria.
3. Create or reuse child issues for independently schedulable follow-up work.
4. Reparent issues when the actual product hierarchy becomes clearer.
5. Remove stale opposite-state labels and reconcile contradictory board states.
6. Select only Ready work for the next execution slice.
7. Disposition every active PR: merge, request changes, close as obsolete, or
   record a named external blocker.

Comments remain historical evidence. They are not the durable work model. A
comment that changes scope must produce a body update or a linked issue before
the parent is treated as groomed. Never manufacture a comment as a heartbeat;
the structured mutation is the evidence.

## 18. Shared office contract

Worker agents, manager agents, reviewers, and PMO agents must load
this file before shared-board or shared-branch work. The worker office owns
implementation and tests; the manager office owns routing, integration, and
board flow; PMO stewardship owns decomposition and acceptance. Those are
different duties on one lifecycle, not competing status systems.

When local office instructions disagree with this contract, stop and reconcile
the instructions before mutating code or board state. Do not create a second
ledger, duplicate status vocabulary, or parallel grooming label to work around
the disagreement.

## 19. Unicode/emoji handling is a hard requirement, every agent, every tool call

This agent ecosystem's identity system runs on emoji: in agent names, labels,
and real filesystem folder names. It shows up in strings, JSON field values,
filenames, and folder names, across every repository and every harness. The
operator stated it as an absolute rule, not a style preference: "Any single
piece of code you write that handles or searches for a string -- if it cannot
find unicode -- if it cannot deal with emoji -- it is a hard fail."

Real incident, 2026-09-21: plain Bash `grep` without `-a` silently
binary-mode-skipped matches in a session file with 296 real occurrences of
the field being searched for, producing a confident, wrong negative result
("field never set") that got reported as fact. A dedicated ripgrep-based
search tool found all 296 instantly with zero special handling.

Standing rule: never use plain Bash `grep` to search file *contents* in any
of these repos -- use a dedicated ripgrep-based tool (Claude Code's `Grep`
tool; Codex/Copilot's equivalent), confirmed UTF-8/emoji-safe by default. If
raw shell grep is genuinely unavoidable, pass `-a` unconditionally, every
time -- never conditionally on whether this particular content might have
emoji in it, because in this ecosystem it always might. A surprising
negative result on something well-established earns a second check with a
different tool before it is reported as fact.

Two more checks apply to any code that reads, compares or searches text:

- Open files as UTF-8 explicitly. Do not rely on the platform default, especially on Windows.
- Compare labels with care: the same emoji can be stored with or without a variation selector (U+FE0F).
