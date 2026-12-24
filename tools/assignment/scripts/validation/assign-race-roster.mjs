// Separate processes racing on one record, for registering and for teams. A real remote works as in assign-race.mjs.
//   node scripts/validation/assign-race-roster.mjs MODE ROUNDS [AGENTS]
// start: machines that have never run start at once, two sessions on each. both: an agent starts while its manager lists it.
// takeover: agents take over one team whose manager is gone. poach: two managers register the same free agent.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { githubHelper, loadSettings, Store } from '../assign.mjs';
const [MODE = 'start', R = 5, N = 16] = process.argv.slice(2);
const CLI = fileURLToPath(new URL('../assign.mjs', import.meta.url));
const s = loadSettings();
const root = mkdtempSync(join(tmpdir(), 'rr-'));
const REAL = process.env.ASSIGN_REMOTE;
const remote = REAL || join(root, 'r.git');
if (REAL && s.record.branch === 'assignments')
  throw new Error('refusing to race on the live record: set a trial branch in ASSIGN_SETTINGS');
if (!REAL) execFileSync('git', ['init', '-q', '--bare', remote]);
const tag = Date.now().toString().slice(-6);
const helper = REAL && JSON.stringify({ github_helper: githubHelper(s) }); // each made-up machine uses this machine's helper
const run = (who, args, env = {}) =>
  new Promise((res) => {
    mkdirSync(join(root, `home-${who.machine}`), { recursive: true });
    if (helper) writeFileSync(join(root, `home-${who.machine}`, 'machine.json'), helper);
    const p = spawn(process.execPath, [CLI, ...args], {
      cwd: root,
      env: {
        ...process.env,
        ASSIGN_REMOTE: remote,
        ASSIGN_HOME: join(root, `home-${who.machine}`),
        ASSIGN_CACHE: join(root, `cache-${who.name}`),
        ASSIGN_IDENTITY: join(root, `${who.name}.json`),
        ...env,
      },
    });
    let o = '',
      e = '';
    p.stdout.on('data', (d) => (o += d));
    p.stderr.on('data', (d) => (e += d));
    p.on('close', (c) => res({ c, o, e }));
  });
const agent = (name, machine = name) => ({ name, machine });
const begin = (a, env) =>
  run(a, ['start', '--profile', a.name, '--session', a.name, '--out', join(root, `${a.name}.json`)], env);
const idOf = (a) => JSON.parse(readFileSync(join(root, `${a.name}.json`), 'utf8'));
const S = new Store({ remote, cache: join(root, 'reader'), settings: s });
let bad = 0,
  errors = 0,
  most = 0;
const wins = {};
const t0 = Date.now();
const count = (x) => (wins[x] = (wins[x] || 0) + 1);
const must = (out) => {
  for (const x of out)
    if (x.c !== 0) {
      errors++;
      console.log(x.e.slice(0, 300));
    }
  return out;
};
// The very first start also fills in the first roster. Do that before the races, except in the race about starting.
if (MODE !== 'start') must([await begin(agent(`first-${tag}`))]);
for (let i = 0; i < +R; i++) {
  const r = `${tag}-${i}`;
  let out = [];
  let ok;
  if (MODE === 'start') {
    const all = Array.from({ length: +N }, (_, k) => agent(`p${r}-${k}`, `${r}-${k >> 1}`));
    const before = S.read();
    out = must(await Promise.all(all.map((a) => begin(a))));
    const got = all.filter((a) => existsSync(join(root, `${a.name}.json`))).map(idOf);
    const w = S.read();
    const aliases = Object.values(w.machines)
      .filter((m) => !before.machines[m.machine])
      .flatMap((m) => [m.machine, ...Object.keys(m.accounts)]);
    ok =
      new Set(got.map((g) => g.machine)).size === Math.ceil(+N / 2) &&
      got.every((g, k) => g.machine === got[k - (k % 2)].machine && w.agents[g.agent]?.self.machine === g.machine) &&
      new Set(aliases).size === aliases.length &&
      Object.keys(w.teams).length === (Object.keys(before.teams).length || 3); // an empty record gets the three listed teams, once
    count(`${got.length} sessions, ${new Set(got.map((g) => g.machine)).size} machines`);
  } else if (MODE === 'both') {
    const [lead, x] = [agent(`lead-${r}`), agent(`worker-${r}`)];
    must([await begin(lead), await run(lead, ['team', '--team', `t-${r}`])]);
    out = must(await Promise.all([begin(x), run(lead, ['register', '--team', `t-${r}`, '--profile', x.name])]));
    const mine = Object.values(S.read().agents).filter((a) => a.profile === x.name || a.self?.profile === x.name);
    ok = mine.length === 1 && mine[0].team === `t-${r}` && !!mine[0].self;
    count(`${mine.length} entry`);
  } else if (MODE === 'takeover') {
    const old = agent(`old-${r}`);
    const past = { ASSIGN_NOW: String(Date.now() - 48 * 3600e3) };
    must([await begin(old, past), await run(old, ['team', '--team', `t-${r}`], past)]);
    const all = Array.from({ length: +N }, (_, k) => agent(`n${r}-${k}`));
    must(await Promise.all(all.map((a) => begin(a))));
    out = await Promise.all(all.map((a) => run(a, ['take-over', '--team', `t-${r}`])));
    const won = all.filter((_, k) => out[k].c === 0);
    const t = S.read().teams[`t-${r}`];
    ok = won.length === 1 && t.epoch === 2 && t.managers.length === 1 && t.managers[0] === idOf(won[0]).agent;
    count(`${won.length} winner`);
  } else if (MODE === 'poach') {
    const [a, b, x] = ['a', 'b', 'x'].map((n) => agent(`${n}-${r}`));
    must(await Promise.all([a, b, x].map((y) => begin(y))));
    must([await run(a, ['team', '--team', `ta-${r}`]), await run(b, ['team', '--team', `tb-${r}`])]);
    const id = idOf(x).agent;
    out = await Promise.all([a, b].map((m, k) => run(m, ['register', '--team', `t${'ab'[k]}-${r}`, '--agent', id])));
    const won = out.flatMap((y, k) => (y.c === 0 ? [`t${'ab'[k]}-${r}`] : []));
    ok = won.length === 1 && S.read().agents[id].team === won[0];
    count(`${won.length} team`);
  }
  errors += out.filter((x) => x.c === 2).length;
  for (const x of out) if (x.c === 0) most = Math.max(most, JSON.parse(x.o).attempts || 0);
  if (!ok) {
    bad++;
    console.log('round', r);
  }
}
const seconds = ((Date.now() - t0) / 1000).toFixed(1);
console.log(JSON.stringify({ mode: MODE, rounds: +R, bad, errors, outcomes: wins, most_attempts: most, seconds }));
if (bad || errors) process.exitCode = 1;
rmSync(root, { recursive: true, force: true });
