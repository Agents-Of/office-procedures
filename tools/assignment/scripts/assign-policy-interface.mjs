// The hook seam of the assignment engine. The engine keeps the record, the leases and the write path. Every rule that decides
// who may do what comes from a module named by settings (policy.module), which exports install(engineApi) and returns these
// seven functions. Each hook has a no-op default, so an engine with no module refuses nothing, writes nothing extra and checks nothing.

// 1. claimRefusal(w, s, me, task, branch) -> { kind, text, miss? } | undefined
//    Purpose: says why a claim may not go ahead under the module's rules. Default: undefined (every claim is allowed).
// 2. reviewRecords(w, s, r, event) -> [record] | undefined
//    Purpose: gives the records to write when a holder submits ('submit') or reopens ('reopen') its work. Default: undefined (none).
// 3. seating(w, s, me) -> { rec, first } | undefined
//    Purpose: checks the identity that acts, and returns the typed record to bring up to date in the same write. Default: undefined.
// 4. gateMode(s, repo, check, w) -> 'off' | 'watch' | 'warn' | 'block'
//    Purpose: the mode of one check in one repository. The engine refuses a merge only in 'block'. Default: 'off'.
// 5. unmetNeeds(w, s, t) -> string[]
//    Purpose: what a claim still lacks, recorded on the claim as a note. Default: [] (nothing missing).
// 6. render(w, s) -> [[path, text]]
//    Purpose: the views the module keeps beside the record, written with each change. Default: [] (no views).
// 7. commands
//    Purpose: extra command-line commands, each a function ({ a, s, store, me, task }). Default: {} (none).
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
// Installs a module's hooks. Any hook it does not give keeps its no-op default.
export const setPolicy = (p = {}) => {
  active = Object.freeze({ ...NO_POLICY, ...p, commands: Object.freeze({ ...(p.commands || {}) }) });
  return active;
};
export const policy = () => active;
