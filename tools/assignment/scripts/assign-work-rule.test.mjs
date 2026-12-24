// What a task must be before anyone works on it, the order it is offered in, the import, and the hook's edges.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  Store,
  claim,
  levelOf,
  loadSettings,
  mintIdentity,
  reserve,
  route,
  submit,
  sync,
  take,
  unmet,
  workFor,
} from './assign.mjs';
import { withPeople, writePeople, configureOffice } from './validation/assign-testkit.mjs';
import { facts } from './assign-import.mjs';

const HOOK = fileURLToPath(new URL('./assign-hook.mjs', import.meta.url));
const s = loadSettings();
const R = 'playfieldmultiplier/leagueos'; // keys are normalised: OWNER/Name and owner/name are one repository
const withClaim = (mode) => ({ ...s, gates: { ...s.gates, default: { ...s.gates.default, claim: mode } } });
const people = [];
const fresh = (settings = s) => {
  const d = mkdtempSync(join(tmpdir(), 'wr-'));
  const remote = join(d, 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  return withPeople(new Store({ remote, cache: join(d, 'c'), settings }), people);
};
let n = 0;
const who = (o = {}) => {
  const me = mintIdentity({
    machine: 'm1',
    account: 'a1',
    office: 'o1',
    agent: `w-${++n}`,
    profile: 'mr2-roster-engineer@1',
    session: `s${n}`,
    ...o,
  });
  people.push(me);
  return me;
};
const issue = (i, o = {}) => ({
  repo: R,
  issue: String(i),
  title: `t${i}`,
  areas: ['roster'],
  priority: 'P1',
  type: 'Task',
  sprint: 'S1',
  milestone: '1.0.7',
  ready: true,
  ...o,
});
const key = (i) => `${R}#${i}`;

test('the shipped settings stop nobody: every gate is watch, and no repository says otherwise', () => {
  assert.deepEqual(Object.values(s.gates.default), ['watch', 'watch', 'watch', 'watch']);
  assert.deepEqual(s.gates.repos, {});
});

test('each need is found missing on its own, and a task that meets all of them has none', () => {
  const t = (o) => ({ kind: 'work', ready: true, facts: { type: 'Task', sprint: 'S1', milestone: '1.0.7' }, ...o });
  assert.deepEqual(unmet(s, t()), []);
  assert.deepEqual(unmet(s, t({ ready: false })), ['is not marked ready']);
  for (const [k, text] of [
    ['type', 'is not a Task'],
    ['sprint', 'is not in a sprint'],
    ['milestone', 'has no release'],
  ])
    assert.deepEqual(unmet(s, t({ facts: { ...t().facts, [k]: undefined } })), [text]);
  assert.equal(unmet(s, { kind: 'work' }).length, 4); // nobody has copied it in
  assert.throws(() => unmet({ claim_needs: { needs: ['typo'] } }, t()), /unknown need: typo/);
});

test('watch: an early claim goes through and the record says what was missing; block: it is refused', async () => {
  const S = fresh();
  await sync(S, who(), [issue(1, { sprint: undefined })]);
  assert.deepEqual((await claim(S, who(), { repo: R, issue: '1', branch: 'b' })).rec.early, ['is not in a sprint']);
  const B = fresh(withClaim('block'));
  await sync(B, who(), [issue(1, { sprint: undefined }), issue(2)]);
  await assert.rejects(claim(B, who(), { repo: R, issue: '1', branch: 'b' }), /#1 is not in a sprint/);
  await assert.rejects(claim(B, who(), { repo: R, issue: '3', branch: 'c' }), /is not a Task, is not marked ready/);
  assert.equal((await claim(B, who(), { repo: R, issue: '2', branch: 'd' })).rec.early, undefined);
});

test('asking for work never hands out a task that is not in a sprint, in watch too, and a review still opens', async () => {
  for (const mode of ['watch', 'block']) {
    const S = fresh(withClaim(mode));
    await sync(S, who(), [issue(1, { sprint: undefined }), issue(2)]);
    const e = who();
    const c = (await take(S, e)).rec;
    assert.equal(c.key, key(2));
    assert.equal(workFor(S.read(), S.s, who()).other['is not in a sprint'], 1);
    await submit(S, e, c.key, c.epoch, { head: 'a'.repeat(40) });
    assert.equal((await take(S, who({ profile: 'mr2-roster-reviewer@1' }))).rec.key, `${key(2)}+review`);
  }
});

test('before a sprint: a role and a team can be set and a team can hold it, but no one agent can be named', async () => {
  const S = fresh(withClaim('block'));
  const lead = who({ profile: 'lead@1' });
  const T = { repo: R, issue: '7' };
  await sync(S, who(), [issue(7, { sprint: undefined, areas: [] })]);
  await route(S, who(), { tasks: [T] }, { role: 'mr2-roster-engineer', team: 'red', machine: 'any', agent: 'any' });
  await reserve(S, lead, 'red', { name: 'f', repo: R, tasks: [T] });
  assert.equal(levelOf(S.read(), S.s, S.read().tasks[key(7)]), 'reserved');
  const name = { replace: { agent: 'any' } };
  await assert.rejects(
    route(S, who(), { tasks: [T] }, { agent: 'w-1' }, name),
    /#7 is not in a sprint, so it cannot name one agent yet/,
  );
  await assert.rejects(
    route(S, who(), { group: 'f' }, { instance: 'x' }),
    /#7 is not in a sprint, so it cannot name one instance yet/,
  );
  await assert.rejects(claim(S, who(), { ...T, branch: 'b' }), /is not in a sprint/);
  await sync(S, who(), [issue(7, { areas: [] })]); // now it is in one
  await route(S, who(), { tasks: [T] }, { agent: 'w-1' }, name);
  const W = fresh();
  await route(W, who(), { tasks: [T] }, { agent: 'w-1', role: 'x' });
  const r = W.read().tasks[key(7)].route;
  assert.deepEqual([r.agent.early, r.role.early], [true, undefined]);
});

test('the order: P0 first, then the place on the shared list, then newest', async () => {
  const S = fresh();
  await sync(S, who(), [
    issue(1, { rank: 2 }),
    issue(2, { rank: 1, priority: 'P3' }),
    issue(3, { priority: 'P0', rank: 9 }),
    issue(4),
    issue(5),
  ]);
  assert.deepEqual(
    workFor(S.read(), s, who()).can.map((t) => t.issue),
    ['3', '2', '1', '5', '4'],
  );
});

const raw = (number, o = {}) => ({ number, title: `t${number}`, state: 'open', labels: [], ...o });
const parent = (i) => `https://api.github.com/repos/${R}/issues/${i}`;

test('import: ready and the order come from the shared list, parents are followed to the top, pull requests are left out', () => {
  const issues = [
    [raw(10, { state: 'closed' }), raw(11, { parent_issue_url: parent(10) })],
    [
      raw(12, {
        parent_issue_url: parent(11),
        labels: [{ name: 'area:roster' }, { name: 'priority:P2' }],
        milestone: { title: '1.0.7' },
      }),
      raw(13, { pull_request: {} }),
    ],
  ];
  const board = { items: [{ content: { number: 12 }, sprint: { title: 'S1' } }, { content: {} }] };
  const list = { sprints_on: true, schedulable: [{ number: 12, priority: 'P1' }] };
  const out = facts(R, issues, list, board);
  assert.deepEqual(
    out.map((x) => x.issue),
    ['10', '11', '12'],
  );
  const t = out[2];
  assert.deepEqual(
    [t.areas, t.priority, t.milestone, t.parents, t.type, t.sprint, t.rank, t.ready],
    [['roster'], 'P1', '1.0.7', ['11', '10'], 'Task', 'S1', 1, true],
  );
  assert.equal(facts(R, issues, { ...list, sprints_on: false }, board)[2].ready, false);
  assert.equal(facts(R, issues)[2].ready, false);
  assert.equal(facts(R, issues)[2].priority, 'P2');
});

test('import: a loop in the parents ends', () => {
  const out = facts(R, [raw(1, { parent_issue_url: parent(2) }), raw(2, { parent_issue_url: parent(1) })]);
  assert.deepEqual(
    out.map((x) => x.parents),
    [['2'], ['1']],
  );
});

test('an issue closed on GitHub is no longer offered, and closed issues nobody recorded are not added', async () => {
  const S = fresh();
  await sync(S, who(), [issue(1)]);
  await sync(S, who(), [issue(1, { ready: false, closed: true }), issue(2, { ready: false, closed: true })]);
  assert.deepEqual(Object.keys(S.read().tasks), [key(1)]);
  assert.equal(workFor(S.read(), s, who()).can.length, 0);
});

const hook = (home, o, remote = join(home, 'gone.git')) => {
  configureOffice(home);
  return spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ session_id: 'q', cwd: home, ...o }),
    encoding: 'utf8',
    env: { ...process.env, ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'), ASSIGN_REMOTE: remote, ASSIGN_PPID: '5' },
  });
};
const start = { hook_event_name: 'SessionStart', source: 'startup', agent_type: 'e' };
test('a record that refuses writes stops the tool at once instead of trying again', async () => {
  const S = fresh();
  writeFileSync(join(S.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(claim(S, who(), { repo: R, issue: '1', branch: 'b' }), /record not writable, stop/);
});

test('hook: a session that starts while the record is out of reach stops nobody and registers at its next command', async () => {
  const S = fresh();
  const home = mkdtempSync(join(tmpdir(), 'wh-'));
  const file = () => JSON.parse(readFileSync(join(home, 'process-5.json')));
  const r = hook(home, start);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /not registered in the assignment record yet/);
  assert.equal(
    hook(home, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(home, 'a') } }).status,
    0,
  );
  const cmd = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'assign next' } };
  assert.equal(hook(home, cmd).status, 2);
  assert.equal(file().me, undefined);
  assert.equal(hook(home, cmd, S.remote).status, 0);
  assert.match(file().me.instance, /^m\d+-a\d+-/);
});

test('hook: identity is added only to an assign command that stands alone', () => {
  const S = fresh();
  const home = mkdtempSync(join(tmpdir(), 'wh-'));
  hook(home, start, S.remote);
  const run = (command) => hook(home, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  assert.match(
    JSON.parse(run('node scripts/assign.mjs take').stdout).hookSpecificOutput.updatedInput.command,
    /^node scripts\/assign\.mjs take --as ".*\.json"$/,
  );
  for (const c of [
    'node scripts/assign.mjs take && echo hi',
    'node scripts/assign.mjs take; ls',
    'node scripts/assign.mjs take $(ls)',
  ])
    assert.equal(run(c).status, 2, c);
  assert.equal(run('ls && echo node scripts/assign.mjs').status, 0);
});

test('hook in watch mode: the same unclaimed branch is looked up once a minute, not at every edit', () => {
  const home = mkdtempSync(join(tmpdir(), 'wh-'));
  hook(home, start);
  const wt = join(home, 'wt');
  mkdirSync(wt);
  execFileSync('git', ['init', '-q', '-b', 'x/1', wt]);
  execFileSync('git', ['-C', wt, 'remote', 'add', 'origin', `https://github.com/${R}.git`]);
  for (let i = 0; i < 3; i++)
    assert.equal(
      hook(home, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(wt, 'a.txt') } })
        .status,
      0,
    );
  assert.ok(existsSync(join(home, 'watch.log')));
  assert.equal((readFileSync(join(home, 'watch.log'), 'utf8').match(/watch edit/g) || []).length, 1);
});

test('hook: a claim is remembered when it is made, so it is renewed before the first edit', async () => {
  const S = fresh();
  const home = mkdtempSync(join(tmpdir(), 'wh-'));
  hook(home, start, S.remote);
  const me = () => JSON.parse(readFileSync(join(home, 'process-5.json')));
  await claim(S, me().me, { repo: R, issue: '1', branch: 'b' });
  hook(
    home,
    {
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'node scripts/assign.mjs claim --issue 1' },
    },
    S.remote,
  );
  assert.equal(me().lease[me().me.instance].key, key(1));
});
