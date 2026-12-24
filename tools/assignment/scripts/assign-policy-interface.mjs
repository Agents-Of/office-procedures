// The policy seam of the assignment engine. The engine knows records, leases and the write path. It does not know what a role,
// team, sprint, gate or identity means. A policy module is named by settings (policy.module) and exports install(engine),
// which returns the four named functions below plus its own commands. Nothing here names a role or a team.
//
// Each hook has a no-op default, so an engine with no policy keeps every task open, accepts every identity, and gates nothing.

// claimRefusal(w, s, me, task, branch) -> { kind, text, miss? } | undefined
//   Why this instance may not claim the task now: reservation, routing, claim needs, and review rules. undefined means allowed.
// reviewRecords(w, s, r, event) -> [record] | undefined
//   The review tasks to write when a holder submits ('submit') or reopens ('reopen') work. The engine writes what it is given.
// seating(w, s, me) -> { rec, first } | undefined
//   Refuses an identity the policy does not accept (it throws). Returns the agent record to write, and whether the agent is new.
// gateMode(s, repo, gate, w) -> 'off' | 'watch' | 'warn' | 'block'
//   The mode of one check in one repository. The engine refuses a merge only in 'block'.
// unmetNeeds(w, s, t) -> string[]
//   What a claim still lacks, recorded on the claim as an early note. Empty when nothing is missing.
// render(w, s) -> [[path, text]]
//   The views the policy keeps beside the record (for example a table of who has what). Written with each change.
export const NO_POLICY = Object.freeze({
  claimRefusal: () => undefined,
  reviewRecords: () => undefined,
  seating: () => undefined,
  gateMode: () => 'off',
  unmetNeeds: () => [],
  render: () => [],
  commands: Object.freeze({}),
});

let active = NO_POLICY;
// Installs a policy. Any hook it does not give keeps its no-op default.
export const setPolicy = (p = {}) => {
  active = Object.freeze({ ...NO_POLICY, ...p, commands: Object.freeze({ ...(p.commands || {}) }) });
  return active;
};
export const policy = () => active;
