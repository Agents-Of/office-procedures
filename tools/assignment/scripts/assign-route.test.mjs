// Partial assignment, groups, team holds and asking for work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  Store,
  mintIdentity,
  claim,
  route,
  sync,
  group,
  reserve,
  extendHold,
  dropHold,
  handOver,
  take,
  workFor,
  submit,
  reopen,
  release,
  renew,
  finish,
  levelOf,
  routeOf,
  table,
  loadSettings,
  leave,
} from './assign.mjs';
import { withPeople, writePeople } from './validation/assign-testkit.mjs';
const HOOK = fileURLToPath(new URL('./assign-hook.mjs', import.meta.url)),
  CLI = fileURLToPath(new URL('./assign.mjs', import.meta.url));
// These checks are about routing and holds, so a task only has to be ready. The full work rule has its own file.
const s = { ...loadSettings(), claim_needs: { needs: ['ready'] } };
const R = 'playfieldmultiplier/leagueos'; // keys are normalised: OWNER/Name and owner/name are one repository
let clock = Date.parse('2026-12-23T12:00:00Z');
const at = (ms) => {
  clock = ms;
  process.env.ASSIGN_NOW = String(ms);
};
const later = (m) => at(clock + m * 60e3);
at(clock);
const people = [];
const fresh = (settings = s) => {
  const d = mkdtempSync(join(tmpdir(), 'rt-'));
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
const red = (o) => who({ profile: 'lead@1', ...o }),
  blue = (o) => who({ profile: 'lead@1', office: 'o2', machine: 'm2', account: 'a2', ...o }),
  blueEng = (o) => who({ office: 'o2', machine: 'm2', account: 'a2', ...o });
const T = (issue, more) => ({ repo: R, issue: String(issue), ...more });
const K = (i) => `${R}#${i}`;
const no = (p, re) => assert.rejects(async () => p, re);
const H = 'a'.repeat(40);
const issue = (i, o = {}) => ({
  ...T(i),
  title: `t${i}`,
  areas: ['roster'],
  type: 'Task',
  sprint: 'S1',
  priority: 'P1',
  milestone: '1.0.7',
  parents: [],
  ready: true,
  ...o,
});
const lv = (S, i) => {
  const w = S.read();
  return levelOf(w, s, w.tasks[K(i)]);
};

test('only the role is known: any machine, account and office may take it, another role may not', async () => {
  const S = fresh(),
    g = who();
  await route(S, g, { tasks: [T(1)] }, { role: 'mr2-roster-engineer' }, { ready: true });
  assert.equal(lv(S, 1), 'routed');
  const row = table(S.read(), s)
    .split('\n')
    .find((l) => l.includes(K(1)));
  assert.match(row, /routed \| mr2-roster-engineer \| open \| open \| open \| open \| open \| open/);
  await no(claim(S, who({ profile: 'mr2-infra-engineer@1' }), T(1, { branch: 'x' })), /needs role mr2-roster-engineer/);
  const r = await take(S, who({ machine: 'm4', account: 'a4', office: 'o4' }));
  assert.equal(r.rec.key, K(1));
  assert.equal(r.rec.branch, 'claude/mr2-roster-engineer/1');
  assert.equal(lv(S, 1), 'claimed');
});
test('two groomers add different facts and both stay; a different answer to the same fact is refused with the name of who said it', async () => {
  const S = fresh(),
    a = who({ agentName: 'Quillon' }),
    b = who({ agentName: 'Ardvine' });
  await route(S, a, { tasks: [T(2)] }, { role: 'mr2-roster-engineer' });
  await route(S, b, { tasks: [T(2)] }, { machine: 'm3' });
  const c = routeOf(S.read(), s, S.read().tasks[K(2)]);
  assert.equal(c.role.value, 'mr2-roster-engineer');
  assert.match(c.role.by, /Quillon/);
  assert.match(c.machine.by, /Ardvine/);
  await no(
    route(S, b, { tasks: [T(2)] }, { role: 'mr2-infra-engineer' }),
    /role is already mr2-roster-engineer, set by Quillon/,
  );
  assert.equal((await route(S, b, { tasks: [T(2)] }, { role: 'mr2-roster-engineer' })).same, true);
  await no(route(S, b, { tasks: [T(2)] }, { role: 'x' }, { replace: { role: 'wrong' } }), /already/);
  await route(S, b, { tasks: [T(2)] }, { role: 'mr2-infra-engineer' }, { replace: { role: 'mr2-roster-engineer' } });
});
test('"any" is a decision and stays set; an unknown machine or field is refused', async () => {
  const S = fresh(),
    g = who();
  await route(S, g, { tasks: [T(3)] }, { machine: 'any' }, { ready: true });
  assert.equal(lv(S, 3), 'open');
  await no(route(S, g, { tasks: [T(3)] }, { machine: 'm1' }), /already any/);
  await no(route(S, g, { tasks: [T(3)] }, { machine: 'laptop' }), /not in the record/);
  await no(route(S, g, { tasks: [T(3)] }, { colour: 'x' }), /no field/);
});
test('routing a batch is all or nothing', async () => {
  const S = fresh(),
    g = who();
  await route(S, g, { tasks: [T(5)] }, { team: 'blue' });
  await no(route(S, g, { tasks: [T(4), T(5), T(6)] }, { team: 'red' }), /#5: team is already blue/);
  assert.deepEqual(Object.keys(S.read().tasks), [K(5)]);
});
test('a group gives its facts to its tasks; a conflict is refused both ways; an exception is explicit and visible', async () => {
  const S = fresh(),
    g = who();
  await group(S, g, { name: 'rosters', repo: R, tasks: [T(10), T(11)] });
  await route(S, g, { group: 'rosters' }, { machine: 'm2' });
  assert.equal(routeOf(S.read(), s, S.read().tasks[K(10)]).machine.via, 'group rosters');
  await route(S, g, { tasks: [T(10)] }, { role: 'mr2-roster-engineer' });
  await no(route(S, g, { tasks: [T(10)] }, { machine: 'm3' }), /group rosters says machine is m2/);
  await no(
    route(S, g, { group: 'rosters' }, { role: 'mr2-infra-engineer' }),
    /#10 already says role is mr2-roster-engineer/,
  );
  await route(S, g, { tasks: [T(11)] }, { machine: 'm3' }, { except: true });
  assert.deepEqual(
    [10, 11].map((i) => {
      const m = routeOf(S.read(), s, S.read().tasks[K(i)]).machine;
      return [m.value, m.via];
    }),
    [
      ['m2', 'group rosters'],
      ['m3', 'exception'],
    ],
  );
  await route(S, g, { tasks: [T(12)] }, { machine: 'm4' });
  await no(group(S, g, { name: 'rosters', tasks: [T(12)] }), /says machine is m4, the group says m2/);
  await no(group(S, g, { name: 'other', repo: R, tasks: [T(10)] }), /is in group rosters/);
});
test('one area label gives the role by itself; a person can say otherwise; two labels stay open', async () => {
  const S = fresh(),
    g = who();
  await sync(S, g, [issue(20), issue(21, { areas: ['roster', 'rules'] })]);
  const r = (i) => routeOf(S.read(), s, S.read().tasks[K(i)]).role;
  assert.deepEqual([r(20).value, r(20).via], ['mr2-roster-engineer', 'area label']);
  assert.equal(r(21), undefined);
  await route(S, g, { tasks: [T(20)] }, { role: 'mr2-infra-engineer' });
  assert.equal(r(20).value, 'mr2-infra-engineer');
  await sync(S, g, [issue(20, { priority: 'P0' })]);
  assert.equal(r(20).value, 'mr2-infra-engineer');
});
test('a route that names one agent runs out, so a dead agent cannot block a task', async () => {
  const S = fresh(),
    g = who();
  who({ agent: 'gone' });
  await no(route(S, g, { tasks: [T(22)] }, { agent: 'typo' }), /agent typo is not registered/);
  await route(S, g, { tasks: [T(22)] }, { agent: 'gone' });
  await no(claim(S, who(), T(22, { branch: 'b' })), /needs agent gone/);
  later(241);
  assert.equal((await claim(S, who(), T(22, { branch: 'b' }))).rec.status, 'claimed');
});
test('a team hold covers the set with no agent named: other teams refused, own team may claim, the level shows', async () => {
  const S = fresh(),
    m = red();
  await reserve(S, m, 'red', { name: 'postseason', repo: R, tasks: [T(30), T(31)] });
  assert.equal(lv(S, 30), 'reserved');
  await no(claim(S, blueEng(), T(30, { branch: 'b' })), /reserved by team red \(group postseason\)/);
  await no(claim(S, who({ office: 'o4' }), T(30, { branch: 'b' })), /reserved by team red/);
  await claim(S, who(), T(30, { branch: 'r' }));
  assert.equal(lv(S, 30), 'claimed');
  assert.equal(lv(S, 31), 'reserved');
  await no(reserve(S, who(), 'red', { name: 'x', repo: R, tasks: [T(39)] }), /does not manage team red/);
  await no(reserve(S, blue(), 'red', { name: 'x', repo: R, tasks: [T(39)] }), /does not manage team red/);
  await no(route(S, m, { tasks: [T(31)] }, { team: 'blue' }), /reserved by team red/);
});
test('overlapping holds are all or nothing, and a hold cannot swallow a task that another team is working on or was given', async () => {
  const S = fresh();
  await reserve(S, red(), 'red', { name: 'a', repo: R, tasks: [T(40), T(41)] });
  await no(
    reserve(S, blue(), 'blue', { name: 'b', repo: R, tasks: [T(41), T(42)] }),
    /#41 is in group a, reserved by team red/,
  );
  assert.equal(S.read().tasks[K(42)], undefined);
  assert.equal(S.read().groups.b, undefined);
  await claim(S, blueEng(), T(43, { branch: 'z' }));
  await no(reserve(S, red(), 'red', { name: 'c', repo: R, tasks: [T(43), T(44)] }), /#43 is held by/);
  await route(S, red(), { tasks: [T(45)] }, { team: 'blue' });
  await no(reserve(S, red(), 'red', { name: 'c', repo: R, tasks: [T(45)] }), /routed to team blue/);
});
test('an issue added to the feature later is covered at once, even one the record has never seen', async () => {
  const S = fresh(),
    g = who();
  await sync(S, g, [issue(51, { parents: ['50'] }), issue(52, { parents: ['51', '50'] })]);
  await reserve(S, red(), 'red', { name: 'feature', repo: R, epic: '50' });
  assert.equal(lv(S, 52), 'reserved');
  await sync(S, g, [issue(53, { parents: ['50'] })]);
  assert.equal(lv(S, 53), 'reserved');
  await no(claim(S, blueEng(), T(54, { branch: 'b', parents: ['50'] })), /reserved by team red/);
  await no(reserve(S, blue(), 'blue', { name: 'part', repo: R, epic: '51' }), /reserved by team red/);
  await no(reserve(S, blue(), 'blue', { name: 'part', repo: R, tasks: [T(53)] }), /reserved by team red/);
});
test('the whole feature cannot be held while another team holds a part of it', async () => {
  const S = fresh();
  await sync(S, who(), [issue(56, { parents: ['55'] }), issue(57, { parents: ['56', '55'] })]);
  await reserve(S, blue(), 'blue', { name: 'part', repo: R, epic: '56' });
  await no(reserve(S, red(), 'red', { name: 'whole', repo: R, epic: '55' }), /reserved by team blue/);
});
test('a team cannot hold more than its limit', async () => {
  const S = fresh();
  const many = (a, k) => Array.from({ length: k }, (_, i) => T(a + i));
  await reserve(S, red(), 'red', { name: 'a', repo: R, tasks: many(100, 8) });
  await no(
    reserve(S, red(), 'red', { name: 'b', repo: R, tasks: many(200, 5) }),
    /would hold 13 tasks, its limit is 12/,
  );
  await reserve(S, red(), 'red', { name: 'b', repo: R, tasks: many(200, 4) });
});
test('a hold runs out; it goes on only if the team has worked on it; a lapsed hold leaves the routing in place', async () => {
  const S = fresh(),
    m = red(),
    e = who();
  await reserve(S, m, 'red', { name: 'f', repo: R, tasks: [T(60), T(61)] });
  await route(S, m, { group: 'f' }, { role: 'mr2-roster-engineer' });
  later(60);
  await no(extendHold(S, m, 'f'), /has done nothing in f/);
  await claim(S, e, T(60, { branch: 'b' }));
  later(5);
  await extendHold(S, m, 'f');
  await release(S, e, K(60), 1);
  later(5);
  await no(extendHold(S, m, 'f'), /done nothing/);
  later(72 * 60 + 5);
  assert.equal(lv(S, 61), 'routed');
  await no(extendHold(S, m, 'f'), /not reserved now/);
  await reserve(S, blue(), 'blue', { name: 'f', repo: R });
  assert.equal(S.read().groups.f.hold.epoch, 2);
  await no(dropHold(S, m, 'f'), /does not manage team blue/);
});
test('handing a hold to another team: theirs at once, gone if they do not accept in time, and running claims finish', async () => {
  const S = fresh(),
    m = red(),
    e = who();
  await reserve(S, m, 'red', { name: 'g', repo: R, tasks: [T(70), T(71)] });
  await claim(S, e, T(70, { branch: 'b' }));
  await no(handOver(S, blue(), 'g', 'blue'), /does not manage team red/);
  await handOver(S, m, 'g', 'blue');
  await no(claim(S, who(), T(71, { branch: 'c' })), /reserved by team blue/);
  await renew(S, e, K(70), 1);
  await no(extendHold(S, m, 'g'), /does not manage team blue/);
  const u = S.read().groups.g.hold.until;
  await extendHold(S, blue(), 'g');
  assert.ok(S.read().groups.g.hold.until > u);
  await reserve(S, m, 'red', { name: 'h', repo: R, tasks: [T(72)] });
  await handOver(S, m, 'h', 'blue');
  later(24 * 60 - 5);
  assert.equal(lv(S, 72), 'reserved');
  later(7);
  assert.equal(lv(S, 72), 'open');
  await no(extendHold(S, blue(), 'h'), /not reserved now/);
});
test('an agent that knows only its place asks for work: best first, reasons for the rest, and the role it would need', async () => {
  const S = fresh(),
    g = who();
  await sync(S, g, [
    issue(80, { priority: 'P2' }),
    issue(81, { priority: 'P1', milestone: '1.0.8' }),
    issue(82, { priority: 'P1' }),
    issue(83, { priority: 'P0', areas: ['infra'] }),
    issue(84, { priority: 'P0', ready: false }),
    issue(85, { priority: 'P3' }),
    issue(86, { priority: 'P0' }),
  ]);
  await reserve(S, red(), 'red', { name: 'ours', repo: R, tasks: [T(85)] });
  await reserve(S, blue(), 'blue', { name: 'theirs', repo: R, tasks: [T(86)] });
  const asker = who();
  const f = workFor(S.read(), s, asker);
  assert.deepEqual(
    f.can.map((t) => t.issue),
    ['85', '82', '81', '80'],
  );
  assert.deepEqual(f.startRole, [{ key: K(83), role: 'mr2-infra-engineer' }]);
  assert.equal(f.other['not ready'], 1);
  assert.equal(f.other['reserved by team blue'], 1);
  const plain = who({ profile: 'none@0' });
  assert.equal(workFor(S.read(), s, plain).can.length, 0);
  assert.equal(workFor(S.read(), s, plain).startRole.length, 5);
  await no(take(S, plain), /nothing here fits .*4 needs role mr2-roster-engineer|nothing here fits .*5 needs role/);
  const e = who();
  assert.equal((await take(S, e)).rec.issue, '85');
  await no(take(S, e), /already holds/);
});
test('submitting opens the review for the paired reviewer; a changed head withdraws it', async () => {
  const S = fresh(),
    e = who(),
    rev = who({ profile: 'mr2-roster-reviewer@1' });
  await sync(S, e, [issue(90)]);
  const c = (await take(S, e)).rec;
  await submit(S, e, c.key, 1, { head: H });
  assert.deepEqual(
    workFor(S.read(), s, rev).can.map((t) => t.key),
    [`${K(90)}+review`],
  );
  assert.equal(workFor(S.read(), s, e).can.length, 0);
  await reopen(S, e, c.key, 1);
  assert.equal(workFor(S.read(), s, rev).can.length, 0);
  await submit(S, e, c.key, 1, { head: 'b'.repeat(40) });
  const v = (await take(S, rev)).rec;
  assert.equal(v.reviewHead, 'b'.repeat(40));
  assert.equal(v.branch, c.branch);
  await finish(S, rev, v.key, v.epoch);
});
test('routing cannot pull a task from under its holder', async () => {
  const S = fresh(),
    e = who();
  await claim(S, e, T(95, { branch: 'b' }));
  await no(route(S, e, { tasks: [T(95)] }, { machine: 'm2' }), /who does not fit machine m2/);
  await route(S, e, { tasks: [T(95)] }, { machine: 'm1' });
  await no(route(S, e, { tasks: [T(95)] }, { team: 'blue' }), /does not fit team blue/);
});
test('a team change does not take work away, and applies to the next claim', async () => {
  const S = fresh(),
    e = who(),
    lead = red();
  await reserve(S, lead, 'red', { name: 'r', repo: R, tasks: [T(96), T(97)] });
  await claim(S, e, T(96, { branch: 'b' }));
  await leave(S, lead, e.agent);
  await renew(S, e, K(96), 1);
  await release(S, e, K(96), 1);
  await no(claim(S, e, T(97, { branch: 'c' })), /reserved by team red/);
});
test('the commands and the start hook, end to end', async () => {
  const S = fresh(),
    d = mkdtempSync(join(tmpdir(), 'cli-'));
  const env = (id) => ({ ...process.env, ASSIGN_REMOTE: S.remote, ASSIGN_CACHE: join(d, 'c'), ASSIGN_IDENTITY: id });
  const ids = {};
  const cast = { groomer: who(), red: red(), blue: blue(), eng: who() };
  await writePeople(S, Object.values(cast));
  for (const [k, me] of Object.entries(cast)) writeFileSync((ids[k] = join(d, `${k}.json`)), JSON.stringify(me));
  const run = (as, ...a) => {
    const r = spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: env(ids[as]) });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const json = (r) => {
    assert.equal(r.code, 0, r.err);
    return JSON.parse(r.out);
  };
  writeFileSync(
    join(d, 'facts.json'),
    JSON.stringify([issue(201, { parents: ['200'] }), issue(202, { parents: ['200'] })]),
  );
  json(run('groomer', 'sync', '--file', join(d, 'facts.json')));
  json(run('groomer', 'route', '--repo', R, '--issues', '201,202', '--set', 'machine=any'));
  json(run('red', 'reserve', '--team', 'red', '--group', 'standings', '--repo', R, '--epic', '200'));
  const no_ = run('blue', 'reserve', '--team', 'blue', '--group', 'mine', '--repo', R, '--issues', '202');
  assert.equal(no_.code, 1);
  assert.match(no_.err, /reserved by team red/);
  assert.equal(json(run('eng', 'next')).of, 2);
  const got = json(run('eng', 'take'));
  assert.equal(got.claimed, K(202));
  const tb = run('eng', 'table').out;
  assert.match(tb, /claimed/);
  assert.match(tb, /reserved/);
  json(run('red', 'hand-over', '--group', 'standings', '--to', 'blue'));
  json(run('blue', 'extend', '--group', 'standings'));
  json(run('blue', 'drop-hold', '--group', 'standings'));
  assert.equal(lv(S, 201), 'routed');
  const home = join(d, 'home');
  mkdirSync(home);
  const h = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'SessionStart',
      source: 'startup',
      session_id: 'z',
      cwd: join(d, 'x'),
      agent_type: 'mr2-roster-engineer',
    }),
    encoding: 'utf8',
    env: { ...process.env, ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'), ASSIGN_REMOTE: S.remote, ASSIGN_CACHE: join(d, 'c2'), ASSIGN_PPID: '9' },
  });
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /You can take 1 tasks; the first is .*#201/);
  assert.equal(JSON.parse(readFileSync(join(home, 'process-9.json'))).me.machine, 'm5'); // the first four are taken
  assert.match(h.stdout, /on no team yet; you can still take open work/);
});
test('a task whose role nobody has said is not offered to whoever asks first; "any" offers it to all', async () => {
  const S = fresh(),
    e = who();
  await sync(S, e, [issue(210, { areas: ['roster', 'rules'] }), issue(211, { areas: [] })]);
  assert.deepEqual(
    [workFor(S.read(), s, e).can.length, workFor(S.read(), s, e).other['nobody has said the role']],
    [0, 2],
  );
  await route(S, e, { tasks: [T(211)] }, { role: 'any' });
  assert.deepEqual(
    workFor(S.read(), s, e).can.map((t) => t.issue),
    ['211'],
  );
  await route(S, e, { tasks: [T(210)] }, { role: 'mr2-rules-engineer' });
  const r = who({ profile: 'mr2-rules-engineer@1' });
  const c = (await claim(S, r, T(210, { branch: 'b' }))).rec;
  await submit(S, r, c.key, 1, { head: H });
  assert.equal(workFor(S.read(), s, who({ profile: 'mr2-rules-reviewer@1' })).can[0].key, `${K(210)}+review`);
});
