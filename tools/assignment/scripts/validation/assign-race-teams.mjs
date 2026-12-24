// Separate processes racing on one record, for the team and routing rules. A real remote works as in assign-race.mjs.
//   node scripts/validation/assign-race-teams.mjs MODE ROUNDS [AGENTS]
// overlap: teams reserve overlapping sets. claimhold: one agent claims while the other team reserves. facts: two groomers say different things.
// samefact: many groomers answer the same fact differently. take: agents ask for work at once, with more agents than tasks.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mintIdentity, loadSettings, Store, sync, heldBy, groupOf, teamOf, stateOf, routeOf } from '../assign.mjs';
import { writePeople } from './assign-testkit.mjs';
const [MODE = 'overlap', R = 10, N = 24] = process.argv.slice(2);
const CLI = fileURLToPath(new URL('../assign.mjs', import.meta.url));
const s = loadSettings();
const root = mkdtempSync(join(tmpdir(), 'rt-'));
const REAL = process.env.ASSIGN_REMOTE;
const remote = REAL || join(root, 'r.git');
if (REAL && s.record.branch === 'assignments')
  throw new Error('refusing to race on the live record: set a trial branch in ASSIGN_SETTINGS');
if (!REAL) execFileSync('git', ['init', '-q', '--bare', remote]);
const tag = REAL ? Date.now().toString().slice(-6) : '';
const run = (args, i, id) =>
  new Promise((res) => {
    const p = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, ASSIGN_REMOTE: remote, ASSIGN_IDENTITY: id, ASSIGN_CACHE: join(root, `c${i}`) },
    });
    let o = '',
      e = '';
    p.stdout.on('data', (d) => (o += d));
    p.stderr.on('data', (d) => (e += d));
    p.on('close', (c) => res({ c, o, e }));
  });
let k = 0;
const people = [];
const id = (o) => {
  const at = 1 + (k % 4);
  const me = mintIdentity({ machine: `m${at}`, account: `a${at}`, agent: `w${k}`, session: `s${k}`, ...o });
  people.push(me);
  const f = join(root, `id${k++}.json`);
  writeFileSync(f, JSON.stringify(me));
  return f;
};
const lead = { red: id({ office: 'o1', profile: 'lead@1' }), blue: id({ office: 'o2', profile: 'lead@1' }) };
const eng = Array.from({ length: +N }, (_, i) => id({ office: i % 2 ? 'o2' : 'o1', profile: 'role-roster-engineer@1' }));
const S = new Store({ remote, cache: join(root, 'reader'), settings: s });
await writePeople(S, people);
const w = () => S.read();
const t = (i) => w().tasks[`o/r#${i}`];
let bad = 0,
  errors = 0,
  waited = 0;
const wins = {};
const t0 = Date.now();
const count = (x) => {
  wins[x] = (wins[x] || 0) + 1;
};
const fail = (r, m) => {
  bad++;
  console.log('round', r, m);
};
for (let i_ = 0; i_ < +R; i_++) {
  const r = `${tag}${i_}`;
  const n = (i) => `${r}0${i}`;
  let out;
  if (MODE === 'overlap') {
    // red wants 1-4, blue wants 3-6, each side sends several requests at once
    out = await Promise.all(
      Array.from({ length: 8 }, (_, i) => {
        const team = i % 2 ? 'blue' : 'red';
        const set = team === 'red' ? [1, 2, 3, 4] : [3, 4, 5, 6];
        return run(
          ['reserve', '--team', team, '--group', `${team}-${r}`, '--repo', 'o/r', '--issues', set.map(n).join(',')],
          i,
          lead[team],
        ).then((x) => ({ ...x, team }));
      }),
    );
    const rec = w();
    const held = [1, 2, 3, 4, 5, 6].map((i) => {
      const x = rec.tasks[`o/r#${n(i)}`];
      return x ? heldBy(groupOf(rec, x), s) : null;
    });
    const won = [...new Set(out.filter((x) => x.c === 0).map((x) => x.team))];
    count(won.join('+'));
    const want =
      won[0] === 'red' ? ['red', 'red', 'red', 'red', null, null] : [null, null, 'blue', 'blue', 'blue', 'blue'];
    if (won.length !== 1 || JSON.stringify(held) !== JSON.stringify(want)) fail(r, JSON.stringify({ won, held }));
    await run(['drop-hold', '--group', `${won[0]}-${r}`], 0, lead[won[0]]);
  } else if (MODE === 'claimhold') {
    // blue engineers claim task 2 while red reserves 1-3
    out = await Promise.all([
      run(
        ['reserve', '--team', 'red', '--group', `g-${r}`, '--repo', 'o/r', '--issues', [1, 2, 3].map(n).join(',')],
        0,
        lead.red,
      ),
      ...[1, 3, 5].map((i) => run(['claim', '--repo', 'o/r', '--issue', n(2), '--branch', `b/${r}/${i}`], i, eng[i])),
    ]);
    const x = t(n(2));
    const held = out[0].c === 0;
    const claims = out.slice(1).filter((y) => y.c === 0).length;
    count(held ? 'hold' : 'claim');
    if (held === claims > 0 || claims > 1 || (held && x.holder) || (!held && !x.holder) || (!held && t(n(1))))
      fail(r, { held, claims });
    if (!held)
      for (const i of [1, 3, 5]) await run(['release', '--repo', 'o/r', '--issue', n(2), '--epoch', '1'], i, eng[i]);
    else await run(['drop-hold', '--group', `g-${r}`], 0, lead.red);
  } else if (MODE === 'facts') {
    const facts = ['role=role-roster-engineer', 'machine=m2', 'account=a3', 'office=o1', 'team=red', 'agent=any'];
    out = await Promise.all(
      facts.map((f, i) => run(['route', '--repo', 'o/r', '--issue', n(1), '--set', f], i, eng[i])),
    );
    const c = Object.keys(t(n(1)).route).length;
    count(`${c} of 6 kept`);
    if (c !== 6) fail(r, c);
  } else if (MODE === 'samefact') {
    out = await Promise.all(
      eng.slice(0, 8).map((e, i) => run(['route', '--repo', 'o/r', '--issue', n(1), '--set', `role=role-${i}`], i, e)),
    );
    const won = out.flatMap((x, i) => (x.c === 0 ? [i] : []));
    count(`${won.length} accepted`);
    if (won.length !== 1 || t(n(1)).route.role.value !== `role-${won[0]}`) fail(r, won);
  } else if (MODE === 'take') {
    const m = Math.floor((+N * 2) / 3);
    await sync(
      S,
      people[0],
      Array.from({ length: m }, (_, i) => ({
        repo: 'o/r',
        issue: `${r}${String(i).padStart(3, '0')}`,
        areas: ['roster'],
        type: 'Task',
        sprint: 'S1',
        milestone: '1.0.0',
        priority: `P${i % 4}`,
        ready: true,
      })),
    );
    out = await Promise.all(eng.map((e, i) => run(['take'], i, e)));
    const got = out.filter((x) => x.c === 0).map((x) => JSON.parse(x.o));
    count(
      `${got.length} tasks to ${new Set(got.map((g) => g.instance)).size} agents, ${out.filter((x) => x.c === 1 && /nothing here fits/.test(x.e)).length} told there is nothing left`,
    );
    if (got.length !== m || new Set(got.map((g) => g.claimed)).size !== m) fail(r, got.length);
    waited = Math.max(waited, ...got.map((g) => g.attempts));
    await Promise.all(
      got.map((g) => {
        const i = out.findIndex((x) => x.c === 0 && JSON.parse(x.o).claimed === g.claimed);
        return run(['finish', '--repo', 'o/r', '--issue', g.claimed.split('#')[1], '--epoch', '1'], i, eng[i]);
      }),
    );
  }
  errors += out.filter((x) => x.c === 2).length;
  if (out.some((x) => x.c === 2)) console.log(out.find((x) => x.c === 2).e.slice(0, 300));
}
// Walk every version the record ever had: at no moment may an outsider hold a task that a team holds.
let walk = remote;
if (REAL) {
  walk = join(root, 'walk.git');
  execFileSync('git', ['init', '-q', '--bare', walk]);
  execFileSync('git', ['-C', walk, 'fetch', '-q', remote, `${S.branch}:${S.branch}`]);
}
let versions = 0;
for (const sha of execFileSync('git', ['-C', walk, 'rev-list', S.branch], { encoding: 'utf8' }).trim().split('\n')) {
  versions++;
  const rows = execFileSync('git', ['-C', walk, 'grep', '-h', '', sha, '--', 'tasks', 'groups', 'agents'], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const v = { tasks: {}, groups: {}, agents: {}, teams: {} };
  for (const x of rows)
    if (x.type === 'agent') v.agents[x.id] = x;
    else if (x.key) v.tasks[x.key] = x;
    else v.groups[x.name] = x;
  for (const x of Object.values(v.tasks))
    if (stateOf(x, s) === 'claimed') {
      const h = heldBy(groupOf(v, x), s);
      if (h && teamOf(v, x.holder) !== h) fail('-', `outsider on ${x.key}`);
    }
  if (MODE === 'take' && versions > 60) break;
}
console.log(
  JSON.stringify({
    mode: MODE,
    rounds: +R,
    bad,
    errors,
    outcomes: wins,
    ...(waited && { most_attempts: waited }),
    versions_checked: versions,
    seconds: ((Date.now() - t0) / 1000).toFixed(1),
  }),
);
if (bad || errors) process.exitCode = 1;
rmSync(root, { recursive: true, force: true });
