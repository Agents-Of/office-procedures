// The record on GitHub: every call goes through the configured wrapper, and the branch still accepts one winner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  Store,
  claim,
  finish,
  loadSettings,
  machineKey,
  modeOf,
  start,
  stateDir,
  sync,
  table,
  untilBlock,
} from './assign.mjs';
import { repoOn } from './assign-github.mjs';

const FAKE = fileURLToPath(new URL('./validation/assign-fake-gh.mjs', import.meta.url));
const CLI = fileURLToPath(new URL('./assign.mjs', import.meta.url));
const real = loadSettings();
const R = 'playfieldmultiplier/leagueos'; // keys are normalised: OWNER/Name and owner/name are one repository
const helper = (d, x) => writeFileSync(join(d, 'machine.json'), JSON.stringify({ github_helper: x }));
const fresh = () => {
  const d = mkdtempSync(join(tmpdir(), 'hub-'));
  const bare = join(d, 'r.git');
  execFileSync('git', ['init', '-q', '--bare', bare]);
  const s = {
    ...real,
    claim_needs: { needs: [] },
  };
  helper(d, [process.execPath, FAKE, bare]);
  const store = (n = 'c') => {
    Object.assign(process.env, { ASSIGN_CACHE: join(d, n), ASSIGN_HOME: d });
    const S = new Store({ settings: s });
    delete process.env.ASSIGN_CACHE;
    delete process.env.ASSIGN_HOME;
    return S;
  };
  const log = join(d, 'calls');
  process.env.FAKE_GH_LOG = log;
  const calls = () => {
    const out = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
    writeFileSync(log, '');
    return out;
  };
  return { d, bare, s, store, calls };
};
let n = 0;
const begin = async (S, o = {}) =>
  (await start(S, { key: 'k', login: 'l', office: null, profile: `p${++n}`, session: `s${n}`, ...o }, null)).me;
const T = (i, branch = 'b') => ({ repo: R, issue: String(i), branch });

test('the shared settings name no GitHub helper, and nothing is kept in the user home', () => {
  assert.ok(!/gh-as|powershell/i.test(readFileSync(new URL('../config/assignment.json', import.meta.url), 'utf8')));
  assert.match(real.local.machine_config, /^state\/assign\//);
  assert.equal(repoOn(real.record.remote), 'PlayFieldMultiplier/pfm-project-management');
  assert.match(stateDir(real).replace(/\\/g, '/'), /\/state\/assign$/);
  for (const f of ['assign.mjs', 'assign-roster.mjs', 'assign-github.mjs', 'assign-hook.mjs'])
    assert.ok(!/homedir|process\.env\.(HOME|USERPROFILE)|\bUSERPROFILE\b/.test(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')), f);
  // A hashed OS id gives 64 hex characters; a machine with no OS id gives a random 32-character key. Either is kept in the given folder.
  assert.ok([32, 64].includes(machineKey(mkdtempSync(join(tmpdir(), 'mk-'))).length));
});

test('a claim on GitHub: no git command touches the remote, and two agents get one winner', async () => {
  const f = fresh();
  const [A, B] = [f.store('a'), f.store('b')];
  A.git = B.git = () => assert.fail('git was used on a GitHub record');
  const [a, b] = [await begin(A), await begin(B, { key: 'k2' })];
  const out = await Promise.allSettled([claim(A, a, T(1)), claim(B, b, T(1, 'c'))]);
  assert.equal(out.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(String(out.find((x) => x.status === 'rejected').reason), /is held by|has it|claimed/);
  assert.ok(f.calls().every((c) => /^(GET|POST|PATCH) git\//.test(c)));
});

test('a beaten move is refused by GitHub and decided again on the new tip', async () => {
  const f = fresh();
  const A = f.store('a');
  const [a, b] = [await begin(A), await begin(A)];
  const B = f.store('b');
  const write = A.hub.write.bind(A.hub);
  let once = 0;
  A.hub.write = (...x) => {
    // the other agent gets in between this agent's read and its write
    if (!once++)
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import { Store, claim } from ${JSON.stringify(new URL('./assign.mjs', import.meta.url).href)};
      await claim(new Store({ settings: ${JSON.stringify(B.s)} }), ${JSON.stringify(b)}, ${JSON.stringify(T(1, 'c'))});`,
        ],
        { env: { ...process.env, ASSIGN_CACHE: join(f.d, 'x'), ASSIGN_HOME: f.d } },
      );
    return write(...x);
  };
  await assert.rejects(claim(A, a, T(1)), (e) => e.attempts === 2);
  assert.equal(A.read().tasks[`${R}#1`].holder.instance, b.instance);
});

test('a refusal stops at once, and an answer lost after the branch moved is not claimed twice', async () => {
  const f = fresh();
  const S = f.store();
  const a = await begin(S);
  const api = S.hub.api.bind(S.hub);
  let lost = 0;
  S.hub.api = (p, body) => {
    const r = api(p, body);
    if (body?.method === 'PATCH' && !lost++) throw Object.assign(new Error('x'), { stderr: 'connection reset' });
    return r;
  };
  const r = await claim(S, a, T(1));
  assert.deepEqual([r.rec.epoch, r.attempts], [1, 2]);
  S.hub.api = (p, body) => {
    if (body) throw Object.assign(new Error('x'), { stderr: 'gh: Not allowed (HTTP 403)' });
    return api(p);
  };
  await assert.rejects(claim(S, await begin(f.store()), T(2, 'z')), /record not writable, stop/);
  process.env.FAKE_GH_DENY = '404';
  assert.throws(() => f.store('z').read(), /GitHub call failed/); // no access is not an empty record
  delete process.env.FAKE_GH_DENY;
});

test('a new machine reads a large record in a few calls, and later reads fetch only what changed', async () => {
  const f = fresh();
  const S = f.store();
  const a = await begin(S);
  await sync(
    S,
    a,
    Array.from({ length: 300 }, (_, i) => ({ repo: R, issue: String(i + 1), title: `tâche ${i}`, areas: [] })),
  );
  f.calls();
  const N = f.store('new-machine');
  assert.equal(Object.keys(N.read().tasks).length, 300);
  const first = f.calls().length;
  assert.ok(first <= 9, `${first} calls`);
  await claim(S, a, T(7));
  f.calls();
  assert.equal(N.read().tasks[`${R}#7`].status, 'claimed');
  assert.ok(f.calls().length <= 4);
  assert.equal(N.read().tasks[`${R}#9`].facts.title, 'tâche 8');
  assert.ok(!readdirSync(join(f.d, 'c')).some((x) => x.startsWith('body-'))); // nothing left behind
});

test('a machine that names the office wrapper: it is called the way the other office tools call it', () => {
  const d = mkdtempSync(join(tmpdir(), 'ps-'));
  mkdirSync(join(d, 'bin'));
  writeFileSync(join(d, 'bin', 'powershell.exe'), `#!/bin/sh\necho "$@" >> "${d}/args"\necho '[]'\n`);
  chmodSync(join(d, 'bin', 'powershell.exe'), 0o755);
  helper(d, ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/gh-as.ps1']);
  const env = { ...process.env, PATH: `${join(d, 'bin')}:${process.env.PATH}`, ASSIGN_HOME: d };
  delete env.ASSIGN_REMOTE;
  const r = spawnSync(process.execPath, [CLI, 'table'], { encoding: 'utf8', env, cwd: d });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(join(d, 'args'), 'utf8').trim(),
    '-NoProfile -ExecutionPolicy Bypass -File scripts/gh-as.ps1 api repos/PlayFieldMultiplier/pfm-project-management/git/matching-refs/heads/assignments',
  );
});

test('watch becomes block by itself on its date, once the record shows it has worked, and not before', async () => {
  const f = fresh();
  const S = f.store();
  S.s.gates = { ...real.gates, then_block: { from: '2027-01-15', finished_tasks: 2, on_machines: 2 } };
  const mode = () => modeOf(S.s, R, 'edit', S.read());
  process.env.ASSIGN_NOW = String(Date.parse('2027-01-10T00:00:00Z'));
  for (const [i, key] of ['k1', 'k2'].entries()) {
    const me = await begin(S, { key });
    process.env.ASSIGN_NOW = String(Date.parse('2027-01-16T00:00:00Z'));
    assert.equal(mode(), 'watch');
    await claim(S, me, T(i + 1));
    await finish(S, me, `${R}#${i + 1}`, 1, {});
  }
  assert.equal(mode(), 'block');
  assert.match(table(S.read(), S.s), /The checks refuse/);
  process.env.ASSIGN_NOW = String(Date.parse('2027-01-14T00:00:00Z'));
  assert.equal(mode(), 'watch');
  assert.match(table(S.read(), S.s), /do not refuse yet: it is not 2027-01-15 yet/);
  assert.equal(modeOf(S.s, R, 'edit'), 'watch'); // nothing known about the record: the setting as written
  process.env.ASSIGN_NOW = String(Date.parse('2027-01-16T00:00:00Z'));
  S.s.gates.repos = { [R]: { edit: 'warn' } }; // a repository with its own value keeps it
  assert.equal(mode(), 'warn');
  assert.deepEqual(untilBlock({ gates: {} }, S.read()), ['no date is set']);
  delete process.env.ASSIGN_NOW;
});

test('no helper named for the machine: nothing runs, in the commands or the hook, and the agent is told which file to fill', () => {
  const d = mkdtempSync(join(tmpdir(), 'none-'));
  mkdirSync(join(d, 'bin'));
  for (const x of ['git', 'gh', 'powershell.exe']) {
    writeFileSync(join(d, 'bin', x), `#!/bin/sh\necho ${x} "$@" >> "${d}/ran"\n`);
    chmodSync(join(d, 'bin', x), 0o755);
  }
  const env = { ...process.env, PATH: `${join(d, 'bin')}:${process.env.PATH}`, ASSIGN_HOME: d, ASSIGN_PPID: '1' };
  delete env.ASSIGN_REMOTE;
  for (const own of [undefined, [], 'gh', ['git', '']]) {
    if (own !== undefined) helper(d, own);
    const r = spawnSync(process.execPath, [CLI, 'table'], { encoding: 'utf8', env, cwd: d });
    assert.notEqual(r.status, 0);
    assert.match(
      r.stderr,
      /no GitHub helper is named for this machine: set github_helper in state\/assign\/machine\.json/,
    );
  }
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's', cwd: d });
  const h = spawnSync(process.execPath, [CLI.replace('assign.mjs', 'assign-hook.mjs')], {
    encoding: 'utf8',
    env,
    cwd: d,
    input,
  });
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /not registered.*no GitHub helper is named/);
  const ran = existsSync(join(d, 'ran')) ? readFileSync(join(d, 'ran'), 'utf8') : '';
  assert.ok(!/fetch|ls-remote|push|api /.test(ran), ran);
});

test('a machine that names git: refused, because a raw git credential is never used for the record', () => {
  const d = mkdtempSync(join(tmpdir(), 'g-'));
  helper(d, ['git', '!gh auth git-credential']);
  const env = { ...process.env, ASSIGN_HOME: d };
  delete env.ASSIGN_REMOTE;
  const r = spawnSync(process.execPath, [CLI, 'table'], { encoding: 'utf8', env, cwd: d });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /a raw git credential is not used/);
});
