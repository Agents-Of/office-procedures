// Separate processes racing on one record. Each racer has its own cache, as a separate machine would.
//   node scripts/validation/assign-race.mjs AGENTS ROUNDS one|lapse|many
// By default the record is a local git repository made for the run. To race on a real remote, set ASSIGN_REMOTE and
// point ASSIGN_SETTINGS at a settings file whose record.branch is a trial branch of your own. It refuses the live branch.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mintIdentity, loadSettings, Store } from '../assign.mjs';
import { writePeople } from './assign-testkit.mjs';
const N = Number(process.argv[2] || 24),
  ROUNDS = Number(process.argv[3] || 5),
  MODE = process.argv[4] || 'one';
const CLI = fileURLToPath(new URL('../assign.mjs', import.meta.url));
const s = loadSettings();
const root = mkdtempSync(join(tmpdir(), 'race-'));
const REAL = process.env.ASSIGN_REMOTE;
const remote = REAL || join(root, 'record.git');
if (REAL && s.record.branch === 'assignments')
  throw new Error('refusing to race on the live record: set a trial branch in ASSIGN_SETTINGS');
if (!REAL) execFileSync('git', ['init', '-q', '--bare', remote]);
const tag = REAL ? Date.now().toString().slice(-6) : ''; // so a second run on the same trial branch starts with new tasks
const run = (args, env) =>
  new Promise((res) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ASSIGN_REMOTE: remote, ...env } });
    let o = '',
      e = '';
    p.stdout.on('data', (d) => (o += d));
    p.stderr.on('data', (d) => (e += d));
    p.on('close', (c) => res({ c, o, e }));
  });
const people = [];
const ids = Array.from({ length: N }, (_, i) => {
  const id = mintIdentity({
    machine: `m${1 + (i % 4)}`,
    account: `a${1 + ((i >> 2) % 4)}`,
    agent: `agent-${i}`,
    profile: 'engineer@1',
    session: `session-${i}`,
  });
  people.push(id);
  const f = join(root, `id${i}.json`);
  writeFileSync(f, JSON.stringify(id));
  return f;
});
await writePeople(new Store({ remote, cache: join(root, 'setup') }), people);
let bad = 0;
const took = [];
const t0 = Date.now();
let most = 0,
  errors = 0,
  beaten = 0;
for (let n = 0; n < ROUNDS; n++) {
  const r = `${tag}${n}`;
  const env = (i) => ({ ASSIGN_IDENTITY: ids[i], ASSIGN_CACHE: join(root, `c${i}`) });
  // one: all race for a free task. lapse: a claim made 2 hours ago has lapsed and all race to take it over. many: each wants its own task.
  const late = Date.now() - 2 * 3600e3;
  if (MODE === 'lapse')
    await run(['claim', '--repo', 'o/r', '--issue', String(r), '--branch', `old/${r}`], {
      ...env(0),
      ASSIGN_NOW: String(late),
    });
  const from = MODE === 'lapse' ? 1 : 0;
  const t1 = Date.now();
  const out = await Promise.all(
    ids
      .slice(from)
      .map((_, k) =>
        run(
          [
            'claim',
            '--repo',
            'o/r',
            '--issue',
            MODE === 'many' ? `${r}${String(k).padStart(3, '0')}` : String(r),
            '--branch',
            `b/${r}/${k}`,
          ],
          env(k + from),
        ),
      ),
  );
  took.push((Date.now() - t1) / 1000);
  const won = out.filter((x) => x.c === 0);
  errors += out.filter((x) => x.c === 2).length;
  beaten += out.filter((x) => x.c === 1 && !/\[try 1\]/.test(x.e)).length;
  most = Math.max(most, ...won.map((x) => JSON.parse(x.o).attempts));
  const want = MODE === 'many' ? N : 1;
  if (won.length !== want) {
    bad++;
    console.log(
      'round',
      r,
      'winners',
      won.length,
      out
        .filter((x) => x.c === 2)
        .map((x) => x.e)
        .slice(0, 2),
    );
  }
  const st = new Store({ remote, cache: join(root, 'reader') }).read();
  if (MODE !== 'many') {
    const w = JSON.parse(won[0].o);
    const rec = st.tasks[`o/r#${r}`];
    if (rec.holder.instance !== w.instance || rec.epoch !== (MODE === 'lapse' ? 2 : 1)) {
      bad++;
      console.log('record does not match the winner');
    }
    await run(['release', '--repo', 'o/r', '--issue', String(r), '--epoch', String(rec.epoch)], {
      ...env(ids.findIndex((f) => execFileSync('cat', [f], { encoding: 'utf8' }).includes(w.instance))),
    });
  } else
    for (let k = 0; k < N; k++) {
      const w = JSON.parse(out[k].o);
      await run(['release', '--repo', 'o/r', '--issue', w.claimed.split('#')[1], '--epoch', '1'], env(k));
    }
}
console.log(
  JSON.stringify({
    mode: MODE,
    racers: MODE === 'lapse' ? N - 1 : N,
    rounds: ROUNDS,
    bad_rounds: bad,
    errors,
    pushes_beaten_by_the_winner: beaten,
    most_attempts: most,
    seconds_per_round: took.map((x) => Number(x.toFixed(1))),
    seconds: ((Date.now() - t0) / 1000).toFixed(1),
  }),
);
if (bad || errors) process.exitCode = 1;
rmSync(root, { recursive: true, force: true });
