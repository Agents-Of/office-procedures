// A small roster for the checks and races: four machines, a red team in office o1 and a blue team in office o2.
// Real sessions get all of this from the record. Here an identity made by hand is put on the roster it belongs to.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, agentById, iso, now, roleOf } from '../assign.mjs';

// An invented office registry, in a folder of the test's own: three teams and two workers, no real names.
export function inventedOffice() {
  const dir = mkdtempSync(join(tmpdir(), 'office-'));
  mkdirSync(join(dir, 'config'));
  mkdirSync(join(dir, 'pm', 'worker-registry'), { recursive: true });
  writeFileSync(
    join(dir, 'config', 'assignment-roster.json'),
    JSON.stringify({
      registry: 'pm/worker-registry/registry.json',
      teams: [
        { name: 'team-one', managers: ['owner'], members: 'rest-of-registry', source: 'test: owner' },
        { name: 'team-two', managers: ['peer:agent-beta'], members: 'managers', source: 'test: beta' },
        { name: 'team-three', managers: [], members: 'none', source: 'test: none' },
      ],
    }),
  );
  writeFileSync(
    join(dir, 'pm', 'worker-registry', 'registry.json'),
    JSON.stringify({
      owner: 'Owner Example',
      ownerCanonicalId: 'owner-example',
      workers: [
        { key: 'peer:agent-beta', displayName: 'Agent Beta', canonicalId: 'agent-beta', harness: 'test' },
        { key: 'peer:agent-gamma', displayName: 'Agent Gamma', canonicalId: 'agent-gamma', harness: 'test' },
      ],
    }),
  );
  return dir;
}
// Names an invented office registry in one machine's own file, so a first start has a roster to read. Idempotent.
export function configureOffice(home) {
  mkdirSync(home, { recursive: true });
  const f = join(home, 'machine.json');
  const cur = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  if (cur.office_registry) return cur.office_registry;
  const office_registry = inventedOffice();
  writeFileSync(f, JSON.stringify({ ...cur, office_registry }));
  return office_registry;
}

const machines = () =>
  Object.fromEntries(
    [1, 2, 3, 4].map((i) => [
      `m${i}`,
      {
        type: 'machine',
        machine: `m${i}`,
        key: `test-${i}`,
        accounts: Object.fromEntries([1, 2, 3, 4].map((a) => [`a${a}`, { key: `a${a}` }])),
        offices: Object.fromEntries([1, 2, 3, 4].map((o) => [`o${o}`, { key: `o${o}` }])),
      },
    ]),
  );
export const teamFor = (me) =>
  me.office === 'o1' ? 'red' : me.office === 'o2' || (me.office === 'o3' && me.account === 'a3') ? 'blue' : undefined;
const entry = (me) => ({
  type: 'agent',
  id: me.agent,
  name: me.agentName,
  team: teamFor(me),
  self: { profile: roleOf(me), machine: me.machine, account: me.account, office: me.office },
  seen: iso(now()),
});
export function fill(w, people) {
  if (!Object.keys(w.machines).length) Object.assign(w.machines, machines());
  for (const n of ['red', 'blue']) w.teams[n] ||= { type: 'team', name: n, managers: [], epoch: 1, at: iso(now()) };
  for (const me of people) {
    if (!agentById(w, me.agent)) w.agents[me.agent] = entry(me);
    const t = roleOf(me) === 'lead' && w.teams[teamFor(me)];
    if (t && !t.managers.includes(me.agent)) t.managers.push(me.agent);
  }
  return w;
}
// Every read shows the roster as if these people had registered long ago.
export function withPeople(store, people) {
  const read = store.read.bind(store);
  store.read = () => fill(read(), people);
  return store;
}
// The same roster written to a record that other processes will read.
export async function writePeople(store, people) {
  const w = fill({ machines: {}, teams: {}, agents: {} }, people);
  await store.change(() => ({ recs: Object.values(w).flatMap((x) => Object.values(x)), msg: 'test roster' }));
}
export const bareRecord = (dir) => {
  execFileSync('git', ['init', '-q', '--bare', dir]);
  return dir;
};
export { Store };
