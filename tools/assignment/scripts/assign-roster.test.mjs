// Agents register themselves, managers register the agents under them, and nobody else has to keep a list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { inventedOffice, configureOffice } from './validation/assign-testkit.mjs';
import {
  Store,
  agentById,
  beat,
  childIdentity,
  claim,
  enroll,
  flat,
  leave,
  loadSettings,
  localKey,
  managerState,
  officeAt,
  register,
  reserve,
  route,
  rosterTable,
  sameAgent,
  seed,
  start,
  submit,
  sync,
  take,
  takeOver,
  team,
  teamOf,
} from './assign.mjs';

const HOOK = fileURLToPath(new URL('./assign-hook.mjs', import.meta.url));
const CLI = fileURLToPath(new URL('./assign.mjs', import.meta.url));
const s = { ...loadSettings(), claim_needs: { needs: ['ready'] } };
const R = 'playfieldmultiplier/leagueos'; // keys are normalised: OWNER/Name and owner/name are one repository
const H = 'a'.repeat(40);
let clock = Date.parse('2026-12-23T12:00:00Z');
const at = (ms) => {
  clock = ms;
  process.env.ASSIGN_NOW = String(ms);
};
const later = (hours) => at(clock + hours * 3600e3);
at(clock);
const no = (p, re) => assert.rejects(async () => p, re);
const fresh = (settings = s) => {
  const d = mkdtempSync(join(tmpdir(), 'ro-'));
  const remote = join(d, 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  return new Store({ remote, cache: join(d, 'c'), settings });
};
let n = 0;
// A real first start. The first roster is left out, so a test sees only what it makes; `undefined` puts it back in.
const begin = async (S, profile, o = {}, ...from) => {
  const place = { key: 'k1', login: 'l1', office: { folder: '/o', repo: 'Office-Of/X' }, session: `s${++n}` };
  return (await start(S, { ...place, profile, ...o }, ...(from.length ? from : [null]))).me;
};
const T = (issue, more) => ({ repo: R, issue: String(issue), ...more });
const issue = (i) => ({ ...T(i), title: `t${i}`, areas: ['roster'], type: 'Task', ready: true, parents: [] });
const people = (S) => Object.values(S.read().agents);
// Two teams with a live manager each.
const two = async () => {
  const S = fresh();
  const red = await begin(S, 'lead-red');
  const blue = await begin(S, 'lead-blue', { key: 'k2' });
  await team(S, red, 'red');
  await team(S, blue, 'blue');
  return { S, red, blue };
};

test('an agent registers itself by starting: aliases come from the record, and the same place keeps them', async () => {
  const S = fresh();
  const a = await begin(S, 'mr2-roster-engineer');
  assert.deepEqual([a.machine, a.account, a.office], ['m1', 'a1', 'o1']);
  const b = await begin(S, 'mr2-roster-engineer'); // a second copy: same agent, own instance
  assert.equal(b.agent, a.agent);
  assert.notEqual(b.instance, a.instance);
  const c = await begin(S, 'mr2-roster-engineer', { login: 'l2' });
  assert.deepEqual([c.machine, c.account, c.agent], ['m1', 'a2', a.agent]);
  const d = await begin(S, 'mr2-roster-engineer', { key: 'k2' });
  assert.deepEqual([d.machine, d.account, d.office], ['m2', 'a3', 'o2']);
  assert.notEqual(d.agent, a.agent); // the same profile on another machine is another agent
  assert.equal((await begin(S, 'x', { office: null })).office, undefined);
  const raw = JSON.stringify(S.read());
  for (const secret of ['"k1"', 'l1', '"/o"']) assert.ok(!raw.includes(secret), secret);
});

test('machines that start at the same moment get different aliases, and one machine never gets two', async () => {
  const S = fresh();
  const d = mkdtempSync(join(tmpdir(), 'par-'));
  for (const h of ['h1', 'h2', 'h3', 'h4', 'h5']) configureOffice(join(d, h));
  const run = (home, i) =>
    new Promise((res) => {
      const p = spawn(
        process.execPath,
        [CLI, 'start', '--profile', `p${i}`, '--session', `s${i}`, '--out', join(d, `${i}.json`)],
        {
          cwd: d,
          env: { ...process.env, ASSIGN_REMOTE: S.remote, ASSIGN_CACHE: join(d, `c${i}`), ASSIGN_HOME: join(d, home), CLAUDE_CONFIG_DIR: join(d, home, 'login') },
        },
      );
      let e = '';
      p.stderr.on('data', (x) => (e += x));
      p.on('close', (code) => res({ code, e, me: code === 0 && JSON.parse(readFileSync(join(d, `${i}.json`))) }));
    });
  const out = await Promise.all(['h1', 'h1', 'h1', 'h2', 'h2', 'h3', 'h4', 'h5'].map(run));
  for (const r of out) assert.equal(r.code, 0, r.e);
  const m = out.map((r) => r.me.machine);
  assert.equal(new Set(m.slice(0, 3)).size, 1);
  assert.equal(new Set(m.slice(3, 5)).size, 1);
  assert.equal(new Set(m).size, 5);
  assert.equal(new Set(out.map((r) => r.me.account)).size, 5);
  assert.equal(Object.keys(S.read().machines).length, 5);
});

test('an agent nobody has listed can still ask for work, but not for work held by a team', async () => {
  const { S, red } = await two();
  const e = await begin(S, 'mr2-roster-engineer');
  assert.equal(teamOf(S.read(), e), undefined);
  await sync(S, e, [issue(1), issue(2)]);
  await reserve(S, red, 'red', { name: 'held', repo: R, tasks: [T(2)] });
  await no(claim(S, e, T(2, { branch: 'b' })), /reserved by team red/);
  const got = await take(S, e);
  assert.equal(got.rec.issue, '1');
});

test('one record, agent first: it starts, then its manager registers it by profile', async () => {
  const { S, red } = await two();
  const e = await begin(S, 'mr2-roster-engineer');
  const before = people(S).length;
  const r = await enroll(S, red, 'red', { profile: 'mr2-roster-engineer', name: 'Roster engineer' });
  assert.equal(r.rec.id, e.agent);
  assert.equal(people(S).length, before);
  assert.equal(teamOf(S.read(), e), 'red');
  assert.equal((await enroll(S, red, 'red', { profile: 'mr2-roster-engineer' })).same, true); // saying it twice changes nothing
});

test('one record, manager first: listed before it has ever run, then it starts', async () => {
  const { S, red } = await two();
  const r = await enroll(S, red, 'red', { profile: 'mr2-roster-engineer', machine: 'm1' });
  const before = people(S).length;
  const elsewhere = await begin(S, 'mr2-roster-engineer', { key: 'k2' }); // another machine: not the one the manager meant
  assert.equal(teamOf(S.read(), elsewhere), undefined);
  const e = await begin(S, 'mr2-roster-engineer');
  const a = agentById(S.read(), e.agent);
  assert.equal(a.id, r.rec.id);
  assert.equal(teamOf(S.read(), e), 'red');
  assert.equal(a.self.machine, 'm1');
  assert.equal(people(S).length, before + 1);
});

test('one record, with a registry id given after the agent made up its own', async () => {
  const { S, red } = await two();
  const e = await begin(S, 'vorlund');
  await sync(S, e, [issue(5)]);
  await route(S, e, { tasks: [T(5)] }, { role: 'vorlund' });
  await take(S, e);
  const before = people(S).length;
  await enroll(S, red, 'red', { ids: ['reg-77'], name: 'Vorlund' });
  const w = S.read();
  assert.equal(people(S).length, before);
  assert.equal(agentById(w, e.agent).id, 'reg-77');
  assert.equal(teamOf(w, w.tasks[`${R}#5`].holder), 'red'); // the claim it already held is its own under the new id
  const rv = await begin(S, 'vorlund');
  await submit(S, e, `${R}#5`, 1, { head: H });
  await no(claim(S, { ...rv, agent: 'reg-77' }, T(5, { kind: 'review', branch: 'r' })), /author|needs role/);
});

test('a session whose own id is the registry id joins that entry, even when two agents share the name', async () => {
  const { S, red } = await two();
  await enroll(S, red, 'red', { ids: ['id-one'], name: 'Mendrik' });
  await enroll(S, red, 'red', { ids: ['id-two'], name: 'Mendrik' });
  const e = await begin(S, 'mendrik', { session: 'id-two' });
  assert.equal(agentById(S.read(), e.agent).id, 'id-two');
});

test('two entries fit: nothing is guessed, both ids show, and the manager settles it', async () => {
  const { S, red, blue } = await two();
  await enroll(S, red, 'red', { ids: ['id-one'], name: 'Mendrik' });
  await enroll(S, red, 'red', { ids: ['id-two'], name: 'Mendrik' });
  const e = await begin(S, 'mendrik');
  assert.deepEqual(agentById(S.read(), e.agent).maybe, ['id-one', 'id-two']);
  assert.equal(teamOf(S.read(), e), undefined);
  await no(enroll(S, red, 'red', { name: 'Mendrik' }), /3 agents fit that: .*Name the one you mean/);
  await no(sameAgent(S, blue, e.agent, 'id-two'), /manages neither/);
  await sameAgent(S, red, e.agent, 'id-two');
  const w = S.read();
  assert.equal(agentById(w, e.agent).id, 'id-two');
  assert.equal(w.agents[e.agent], undefined);
  assert.equal(teamOf(w, e), 'red');
  assert.ok(!('maybe' in w.agents['id-two']));
});

test('nobody can put itself on a team, and no manager can take an agent from a live one', async () => {
  const { S, red, blue } = await two();
  const e = await begin(S, 'mr2-roster-engineer');
  await no(enroll(S, e, 'red', { ids: [e.agent] }), /does not manage team red/);
  await register(S, e, { team: 'red' });
  assert.equal(teamOf(S.read(), e), undefined); // asking is not joining
  assert.match(rosterTable(S.read(), s), new RegExp(`\\| red \\| lead-red \\|.*${e.agent}`));
  await enroll(S, red, 'red', { ids: [e.agent] });
  assert.equal(agentById(S.read(), e.agent).asks, undefined);
  await no(enroll(S, blue, 'blue', { ids: [e.agent] }), /is on team red, managed by lead-red .*let it go/);
  await no(leave(S, blue, e.agent), /does not manage the team/);
  await leave(S, red, e.agent);
  await enroll(S, blue, 'blue', { ids: [e.agent] });
  assert.equal(teamOf(S.read(), e), 'blue');
  await no(enroll(S, blue, 'blue', { ids: ['typo'] }), /typo is not registered/);
  await no(enroll(S, blue, 'blue', { profile: 'x', machine: 'm9' }), /machine m9 is not in the record/);
});

test('a helper is on the team of the agent that started it, and cannot manage one', async () => {
  const { S, red } = await two();
  const kid = childIdentity(red, { profile: 'mr2-roster-engineer@1', runId: 'k' });
  await sync(S, red, [issue(9)]);
  await reserve(S, red, 'red', { name: 'g', repo: R, tasks: [T(9)] });
  assert.equal((await take(S, kid)).rec.holder.parent, red.agent);
  assert.equal(teamOf(S.read(), kid), 'red');
  await no(team(S, kid, 'mine'), /is a helper/);
  const twin = childIdentity(red, { agent: red.agent, profile: 'lead-red@0', runId: 'k2' }); // even under its manager's own id
  await no(enroll(S, twin, 'red', { profile: 'x' }), /does not manage/);
  await no(reserve(S, kid, 'red', { name: 'h', repo: R, tasks: [T(10)] }), /does not manage/);
});

test('a team whose manager has gone silent shows it, and another agent can take it over with its holds', async () => {
  const { S, red, blue } = await two();
  await reserve(S, red, 'red', { name: 'g', repo: R, tasks: [T(1)] });
  await no(takeOver(S, blue, 'red'), /managed by lead-red .*last seen/);
  later(20);
  await beat(S, blue);
  await no(takeOver(S, blue, 'red'), /managed by lead-red/);
  later(5);
  assert.equal(managerState(S.read(), s, 'red').state, 'gone');
  assert.equal(managerState(S.read(), s, 'blue').state, 'live');
  const r = await takeOver(S, blue, 'red');
  assert.equal(r.rec.epoch, 2);
  assert.equal(r.rec.was[0].managers[0], red.agent);
  assert.equal(teamOf(S.read(), blue), 'blue'); // it manages both and stays on its own
  await reserve(S, blue, 'red', { name: 'g', repo: R, tasks: [T(1), T(2)] });
  await no(reserve(S, red, 'red', { name: 'g2', repo: R, tasks: [T(3)] }), /does not manage team red/); // the old one comes back too late
  assert.equal(teamOf(S.read(), red), 'red');
});

test('a manager that works or only directs keeps its team; two takeovers at once have one winner', async () => {
  const { S, red, blue } = await two();
  later(20);
  await beat(S, red);
  later(20);
  await beat(S, blue);
  assert.equal(managerState(S.read(), s, 'red').state, 'live');
  later(10);
  const third = await begin(S, 'lead-three', { key: 'k3' });
  const S2 = new Store({ remote: S.remote, cache: `${S.cache}2`, settings: s });
  const out = await Promise.allSettled([takeOver(S, blue, 'red'), takeOver(S2, third, 'red')]);
  assert.equal(out.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(S.read().teams.red.managers.length, 1);
});

test('a second manager keeps the team alive, and who may manage is a setting', async () => {
  const { S, red, blue } = await two();
  const deputy = await begin(S, 'deputy');
  await no(team(S, blue, 'red', { addManager: blue.agent }), /does not manage team red/);
  await team(S, red, 'red', { addManager: deputy.agent });
  later(30);
  await beat(S, deputy);
  assert.equal(managerState(S.read(), s, 'red').state, 'live');
  await enroll(S, deputy, 'red', { profile: 'new-one' });
  S.s = { ...s, teams: { ...s.teams, manager_profiles: ['deputy'] } };
  await no(team(S, blue, 'green'), /may not manage a team/);
});

test('a manager that lists itself under its registry id still manages its team, and can leave it', async () => {
  const { S, red } = await two();
  await enroll(S, red, 'red', { ids: ['reg-1'], profile: 'lead-red' });
  assert.equal(agentById(S.read(), red.agent).id, 'reg-1');
  await enroll(S, red, 'red', { profile: 'one-more' });
  await leave(S, red);
  assert.equal(managerState(S.read(), s, 'red').state, 'none');
});

test('per-team limits come from the settings', async () => {
  const { S, red } = await two();
  S.s = { ...s, teams: { ...s.teams, per_team: { red: { max_held_tasks: 1 } } } };
  await no(reserve(S, red, 'red', { name: 'g', repo: R, tasks: [T(1), T(2)] }), /its limit is 1/);
});

test('the first roster is read from an office registry: teams, managers and every registry worker, each with its source', async () => {
  const office = inventedOffice();
  const reg = JSON.parse(readFileSync(join(office, 'pm', 'worker-registry', 'registry.json'), 'utf8'));
  const all = seed(office);
  const teams = all.filter((r) => r.type === 'team');
  const agents = all.filter((r) => r.type === 'agent');
  assert.equal(teams.length, 3);
  assert.equal(new Set(agents.map((a) => a.id)).size, reg.workers.length + 1);
  for (const r of all) assert.ok(r.listed.source, r.id || r.name);
  const S = fresh();
  const me = await begin(S, 'agent-beta', {}, office);
  const w = S.read();
  assert.equal(Object.keys(w.teams).length, 3);
  assert.equal(teamOf(w, me), 'team-two');
  assert.ok(w.teams['team-two'].managers.includes(agentById(w, me.agent).id));
  assert.equal(managerState(w, s, 'team-three').state, 'none');
  assert.equal(managerState(w, s, 'team-one').state, 'live');
  await takeOver(S, await begin(S, 'lead-blue', { key: 'k2' }), 'team-three'); // never had a manager: open at once
  await begin(S, 'later', { key: 'k3' }, undefined);
  assert.equal(Object.keys(S.read().teams).length, 3); // used once
});

test('no office registry configured: the first start refuses and writes no roster', async () => {
  const S = fresh();
  await no(start(S, { key: 'k1', login: 'l1', office: null, profile: 'agent-beta', session: 's1' }), /no office registry is configured/);
  const w = S.read();
  assert.deepEqual([Object.keys(w.teams).length, Object.keys(w.agents).length], [0, 0]);
});

test('the office is the checkout of an office repository around the folder, worktrees included', () => {
  const d = mkdtempSync(join(tmpdir(), 'of-'));
  const git = (...a) => execFileSync('git', a, { stdio: 'ignore' });
  const make = (dir, url) => {
    git('init', '-q', dir);
    git('-C', dir, 'remote', 'add', 'origin', url);
  };
  const office = join(d, 'office');
  make(office, 'https://github.com/Office-Of/KPFM-1.git');
  make(join(office, 'product'), 'git@github.com:PlayFieldMultiplier/LeagueOS.git');
  mkdirSync(join(office, 'product', 'src'));
  const a = officeAt(join(office, 'product', 'src'), s);
  assert.equal(a.repo, 'Office-Of/KPFM-1');
  git('-C', office, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
  git('-C', office, 'worktree', 'add', '-q', join(d, 'wt'));
  assert.equal(officeAt(join(d, 'wt'), s).folder, a.folder);
  assert.equal(officeAt(d, s), null);
  assert.equal(flat('C:\\Work\\Office\\'), 'c:/work/office');
  assert.equal(localKey(join(d, 'h')), localKey(join(d, 'h')));
  assert.notEqual(localKey(join(d, 'h')), localKey(join(d, 'h2')));
});

test('the hook and the commands, end to end: a manager starts a team, an agent asks to join, the manager is told', async () => {
  const S = fresh();
  const d = mkdtempSync(join(tmpdir(), 'he-'));
  const home = join(d, 'home');
  configureOffice(home);
  const env = { ...process.env, ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'), ASSIGN_REMOTE: S.remote, ASSIGN_CACHE: join(d, 'c') };
  const hook = (pid, o) => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ session_id: `x${pid}`, cwd: d, ...o }),
      encoding: 'utf8',
      env: { ...env, ASSIGN_NOW: String(clock), ASSIGN_PPID: String(pid) },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
  };
  const open = (pid, agent_type) =>
    hook(pid, { hook_event_name: 'SessionStart', source: 'startup', agent_type }).additionalContext;
  const cmd = (pid, command, extra = {}) => {
    const o = { tool_name: 'Bash', tool_input: { command }, ...extra };
    const line = hook(pid, { hook_event_name: 'PreToolUse', ...o }).updatedInput.command;
    const r = spawnSync(
      process.execPath,
      [
        CLI,
        ...line
          .split(' ')
          .slice(2)
          .map((x) => x.replace(/"/g, '')),
      ],
      { encoding: 'utf8', env },
    );
    hook(pid, { hook_event_name: 'PostToolUse', ...o });
    return { ...r, json: r.stdout && r.stdout.startsWith('{') ? JSON.parse(r.stdout) : null };
  };
  const A = 'node scripts/assign.mjs';
  assert.match(open(1, 'lead'), /on no team yet/);
  assert.equal(cmd(1, `${A} team --team green`).json.epoch, 1);
  assert.match(open(2, 'worker'), /can still take open work/);
  assert.equal(cmd(2, `${A} register --team green`).json.asks, 'green');
  const id = JSON.parse(readFileSync(join(home, 'process-2.json'))).me.agent;
  assert.match(open(3, 'lead'), new RegExp(`ask to join: ${id} \\(green\\)`));
  assert.equal(cmd(3, `${A} register --agent ${id} --team green`).json.team, 'green');
  assert.match(open(2, 'worker'), /You are on team green/);
  // A manager that only reads still shows it is alive.
  const seen = () => managerState(S.read(), s, 'green').since;
  const t = seen();
  later(1);
  hook(3, { hook_event_name: 'PostToolUse', tool_name: 'Read' });
  assert.ok(seen() > t);
  assert.match(cmd(3, `${A} roster`).stdout, /\| green \| lead \|/);
});
