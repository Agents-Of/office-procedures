import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  Store,
  mintIdentity,
  childIdentity,
  claim,
  route,
  renew,
  submit,
  release,
  yieldTask,
  checkMerge,
  checkMergeAll,
  checkWrite,
  keyOf,
  stateOf,
  loadSettings,
  table,
} from './assign.mjs';
import { withPeople, writePeople, configureOffice } from './validation/assign-testkit.mjs';
const HOOK = fileURLToPath(new URL('./assign-hook.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const s = loadSettings();
const R = 'playfieldmultiplier/leagueos'; // keys are normalised: OWNER/Name and owner/name are one repository
const MIN = 60e3;
let clock = Date.parse('2026-12-23T12:00:00Z');
const at = (ms) => {
  clock = ms;
  process.env.ASSIGN_NOW = String(ms);
};
const later = (m) => at(clock + m * MIN);
at(clock);
const people = [];
const fresh = () => {
  const d = mkdtempSync(join(tmpdir(), 'as-'));
  const remote = join(d, 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  return { d, remote, store: (n = 'c') => withPeople(new Store({ remote, cache: join(d, n), settings: s }), people) };
};
const who = (o = {}) => {
  const me = mintIdentity({
    machine: 'm1',
    account: 'a1',
    agent: 'w-1',
    agentName: 'Vorlund',
    profile: 'engineer',
    session: Math.random(),
    ...o,
  });
  people.push(me);
  return me;
};
const T = (issue, branch, more) => ({ repo: R, issue, branch, ...more });
const no = (p, re) => assert.rejects(async () => p, re);
const H = 'a'.repeat(40),
  H2 = 'b'.repeat(40);

test('case 1: two agents pick the same issue; the second is refused and told who has it', async () => {
  const f = fresh(),
    a = who(),
    b = who({ machine: 'm2', account: 'a2', agent: 'w-2', agentName: 'Tessaly' });
  await claim(f.store('a'), a, T(940, 'x/940'));
  await no(claim(f.store('b'), b, T(940, 'y/940')), /held by Vorlund \(m1-a1-/);
});
test('case 1b: one dispatcher cannot offer a task to two agents, and only the named agent can take it', async () => {
  const f = fresh(),
    S = f.store(),
    pm = who({ agent: 'pm' });
  await route(S, pm, { tasks: [T(673)] }, { agent: 'w-1' });
  await no(route(S, pm, { tasks: [T(673)] }, { agent: 'w-2' }), /agent is already w-1/);
  await no(claim(S, who({ agent: 'w-2' }), T(673, 'b')), /needs agent w-1/);
  assert.equal((await claim(S, who(), T(673, 'b'))).rec.status, 'claimed');
});
test('case 2: a throwaway copy with the same name is a different instance', async () => {
  const f = fresh(),
    standing = who(),
    copy = who();
  assert.notEqual(standing.instance, copy.instance);
  await claim(f.store(), standing, T(1, 'b1'));
  await no(claim(f.store(), copy, T(1, 'b2')), /held by/);
  await route(f.store(), standing, { tasks: [T(2)] }, { agent: 'w-1', instance: standing.instance });
  await no(claim(f.store(), copy, T(2, 'b2')), /needs instance/);
});
test('case 3 and 4: a restart keeps the task; the old twin of the same session is shut out and cannot take it back', async () => {
  const f = fresh(),
    S = f.store(),
    old = who({ session: 'S' });
  const c = (await claim(S, old, T(5, 'b'))).rec;
  later(1);
  const twin = who({ session: 'S' });
  const t = (await claim(S, twin, T(5, 'b'))).rec;
  assert.equal(t.epoch, 2);
  assert.equal(t.takenFrom.why, 'restarted');
  await no(renew(S, old, c.key, 1), /no longer yours/);
  await no(claim(S, old, T(5, 'b')), /held by/);
});
test('case 7: same agent name on a second machine and account shows as a different holder', async () => {
  const f = fresh(),
    a = who(),
    b = who({ machine: 'm3', account: 'a4' });
  await claim(f.store(), a, T(7, 'b7'));
  await no(claim(f.store(), b, T(7, 'c7')), /m1-a1-/);
});
test('case 8: a frozen agent loses the task after the lease, and is stopped when it wakes', async () => {
  const f = fresh(),
    S = f.store(),
    a = who(),
    b = who({ machine: 'm2', agent: 'w-2', agentName: 'Tessaly' });
  const c = (await claim(S, a, T(8, 'a/8'))).rec;
  later(29);
  await no(claim(S, b, T(8, 'b/8')), /held by/);
  later(3);
  const n = (await claim(S, b, T(8, 'b/8'))).rec;
  assert.equal(n.epoch, 2);
  assert.equal(n.takenFrom.holder.instance, a.instance);
  await no(renew(S, a, c.key, 1), /no longer yours/);
  await no(submit(S, a, c.key, 1, { head: H }), /no longer yours/);
  assert.equal(checkWrite(S.read().tasks, s, a, { repo: R, branch: 'a/8' }).ok, false);
});
test('case 8b: a usage limit frees the task at once', async () => {
  const f = fresh(),
    S = f.store(),
    a = who(),
    b = who({ agent: 'w-2' });
  const c = (await claim(S, a, T(9, 'a'))).rec;
  await yieldTask(S, a, c.key, 1, { why: 'usage limit', head: H });
  const n = (await claim(S, b, T(9, 'b'))).rec;
  assert.equal(n.takenFrom.note, 'usage limit');
  assert.equal(n.takenFrom.head, H);
});
test('a holder that keeps working keeps the task past the first lease', async () => {
  const f = fresh(),
    S = f.store(),
    a = who();
  const c = (await claim(S, a, T(10, 'a'))).rec;
  for (let i = 0; i < 5; i++) {
    later(20);
    await renew(S, a, c.key, 1);
  }
  await no(claim(S, who(), T(10, 'b')), /held by/);
});
test('one task per instance, one branch per task', async () => {
  const f = fresh(),
    S = f.store(),
    a = who();
  await claim(S, a, T(11, 'a'));
  await no(claim(S, a, T(12, 'b')), /already holds/);
  await no(claim(S, who(), T(12, 'a')), /belongs to/);
});
test('ten helpers inside one session are ten holders', async () => {
  const f = fresh(),
    S = f.store(),
    p = who();
  const kids = Array.from({ length: 10 }, (_, i) =>
    childIdentity(p, { agent: `h${i}`, profile: `h${i}@1`, runId: `r${i}` }),
  );
  for (const [i, k] of kids.entries()) await claim(S, k, T(100 + i, `k/${i}`));
  assert.equal(new Set(Object.values(S.read().tasks).map((t) => t.holder.instance)).size, 10);
});
test('merge check: refuses unclaimed, losing branch, stale holder, changed head; passes the holder', async () => {
  const f = fresh(),
    S = f.store(),
    a = who();
  const m = (o) => checkMerge(S.read().tasks, s, { repo: R, issue: 20, branch: 'a', head: H, ...o });
  await claim(S, who(), T(19, 'z'));
  assert.match(m().why, /nobody claimed/);
  const c = (await claim(S, a, T(20, 'a'))).rec;
  assert.match(m().why, /not submitted/);
  await submit(S, a, c.key, 1, { head: H });
  assert.equal(m().ok, true);
  assert.match(m({ branch: 'other' }).why, /belongs to branch a/);
  assert.match(m({ head: H2 }).why, /head changed/);
  await no(claim(S, who(), T(20, 'b')), /held by/);
  later(49 * 60);
  assert.equal(stateOf(S.read().tasks[c.key], s), 'lapsed');
});
test('a pull request that closes two issues passes only if nobody else holds the other', async () => {
  const f = fresh(),
    S = f.store(),
    a = who();
  const c = (await claim(S, a, T(21, 'a'))).rec;
  await submit(S, a, c.key, 1, { head: H });
  const m = () => checkMergeAll(S.read().tasks, s, { repo: R, issues: ['21', '22'], branch: 'a', head: H });
  assert.equal(m().ok, true);
  await claim(S, who(), T(22, 'b'));
  assert.match(m().why, /belongs to branch b/);
});
test('an old turn at the same task gives no right to the new one', async () => {
  const f = fresh(),
    S = f.store(),
    a = who(),
    b = who();
  const c = (await claim(S, a, T(23, 'a'))).rec;
  await release(S, a, c.key, 1);
  await claim(S, b, T(23, 'b'));
  await release(S, b, c.key, 2);
  assert.equal((await claim(S, a, T(23, 'a2'))).rec.epoch, 3);
  await no(submit(S, a, c.key, 1, { head: H }), /no longer yours/);
});
test('a fix and its backport are two tasks, not a clash', async () => {
  const f = fresh(),
    S = f.store();
  await claim(S, who(), T(30, 'main/30'));
  await claim(S, who({ agent: 'w-2' }), T(30, 'bp/30', { line: 'support/1-0-6' }));
  assert.ok(S.read().tasks[`${R}#30@support-1-0-6`]);
});
test('the author cannot take the review, under the same agent or the same session', async () => {
  const f = fresh(),
    S = f.store(),
    a = who({ session: 'Z' });
  await claim(S, a, T(40, 'a'));
  const r = (o) => claim(S, who(o), T(40, 'a', { kind: 'review' }));
  await no(r({}), /same agent/);
  await no(r({ agent: 'w-2', session: 'Z' }), /same session/);
  assert.equal((await r({ agent: 'w-3', session: 'Q' })).rec.kind, 'review');
});
test('unknown machine is refused; the board row names all the facts and no real machine name', async () => {
  const f = fresh(),
    S = f.store();
  await no(claim(S, who({ machine: 'somebodys-laptop' }), T(50, 'b')), /machine somebodys-laptop is not in the record/);
  await no(claim(S, who({ account: 'a9' }), T(50, 'b')), /account a9 is not in the record for m1/);
  await claim(S, who(), T(50, 'b'));
  const t = table(S.read(), s);
  for (const w of ['Vorlund', 'engineer', '| m1 |', '| a1 |', 'm1-a1-']) assert.ok(t.includes(w), w);
});
test('if the record cannot be reached, nothing is claimed', async () => {
  const f = fresh();
  const S = new Store({ remote: join(f.d, 'gone.git'), cache: join(f.d, 'x'), settings: s });
  await no(claim(S, who(), T(1, 'b')), /gone|not appear|does not exist|Command failed/);
});

test('a push that landed but whose answer was lost is recognised, not claimed twice', async () => {
  const f = fresh();
  let lost = 0;
  class Flaky extends Store {
    git(a, o) {
      const r = super.git(a, o);
      if (a[0] === 'push' && !lost++) throw Object.assign(new Error('x'), { stderr: 'rejected: connection lost' });
      return r;
    }
  }
  const S = withPeople(new Flaky({ remote: f.remote, cache: join(f.d, 'c'), settings: s }), people);
  const r = await claim(S, who(), T(60, 'b'));
  assert.equal(r.rec.epoch, 1);
  assert.equal(r.attempts, 2);
});

// The Claude Code login folder has no home-folder default. With none named, the hook refuses and registers nothing.
test('no Claude login folder named: the hook refuses to register, and no home folder is used', () => {
  const f = fresh();
  const home = join(f.d, 'home');
  execFileSync('mkdir', ['-p', home]);
  configureOffice(home);
  const { CLAUDE_CONFIG_DIR: _named, ...env } = process.env; // the runner's own login folder must not leak in
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      session_id: 'nolog',
      cwd: f.d,
      hook_event_name: 'SessionStart',
      source: 'startup',
      agent_type: 'engineer',
    }),
    encoding: 'utf8',
    env: { ...env, ASSIGN_HOME: home, ASSIGN_REMOTE: f.remote, ASSIGN_PPID: '3' },
  });
  assert.equal(r.status, 0);
  assert.match(readFileSync(join(home, 'watch.log'), 'utf8'), /no Claude login folder is named/);
  const file = join(home, 'process-3.json');
  assert.ok(!existsSync(file) || !JSON.parse(readFileSync(file, 'utf8')).me, 'an identity was made without a login folder');
});

// A mutant that restores the home-folder default must make that test fail. The copy is in a scratch folder.
test('a home-folder default for the login folder is caught by the no-login-folder test', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mut-'));
  const copy = join(dir, 'assignment');
  cpSync(ROOT, copy, { recursive: true });
  const hook = join(copy, 'scripts', 'assign-hook.mjs');
  const src = readFileSync(hook, 'utf8');
  const anchor = '  refuse(`no Claude login folder';
  assert.equal(src.split(anchor).length, 2, 'the anchor is unique');
  // The import goes after the shebang line, which must stay first.
  const mutant = src
    .replace(/^(#![^\n]*\n)/, "$1import { homedir as __home } from 'node:os';\n")
    .replace(anchor, '  `${__home()}/.claude` ||\n' + anchor);
  assert.notEqual(mutant, src, 'the mutant changed nothing');
  writeFileSync(hook, mutant);
  // The runner's own context is removed, or the child refuses to run its files as a recursive run.
  const { NODE_TEST_CONTEXT: _ctx, ...inherited } = process.env;
  // The TAP reporter is named explicitly: the default reporter differs by Node version and prints no "not ok" line.
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=no Claude login folder named', 'assign.test.mjs'], {
    cwd: join(copy, 'scripts'),
    encoding: 'utf8',
    env: { ...inherited, CLAUDE_CONFIG_DIR: '' },
  });
  rmSync(dir, { recursive: true, force: true });
  // The login-folder test itself must fail on the mutant (TAP line), not merely the child process.
  assert.match(r.stdout, /^not ok \d+ - no Claude login folder named/m, `the mutant was not caught: ${r.stdout.slice(0, 300)}`);
});

// The hook, driven with the JSON Claude Code documents. Not run inside a real Claude Code session.
test('hook: identity, block without a claim, allow with one, stop after losing it', async () => {
  const f = fresh();
  const home = join(f.d, 'home');
  configureOffice(home);
  const set = join(f.d, 's.json');
  writeFileSync(
    set,
    JSON.stringify({ ...s, gates: { default: { edit: 'block', push: 'block', merge: 'block' }, repos: {} } }),
  );
  const wt = join(f.d, 'wt');
  execFileSync('git', ['init', '-q', '-b', 'x/77', wt]);
  execFileSync('git', ['-C', wt, 'remote', 'add', 'origin', `https://github.com/${R}.git`]);
  const hook = (pid, o) => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ session_id: 'same', cwd: wt, ...o }),
      encoding: 'utf8',
      env: {
        ...process.env,
        ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'),
        ASSIGN_REMOTE: f.remote,
        ASSIGN_SETTINGS: set,
        ASSIGN_PPID: String(pid),
      },
    });
    return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
  };
  const start = (pid, source = 'startup') =>
    hook(pid, { hook_event_name: 'SessionStart', source, agent_type: 'engineer' });
  const st = (pid) => JSON.parse(readFileSync(join(home, `process-${pid}.json`)));
  const edit = (pid, o) =>
    hook(pid, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(wt, 'a.txt') }, ...o });
  start(1);
  const a = st(1).me;
  start(1, 'compact');
  assert.equal(st(1).me.instance, a.instance); // same process, same instance
  start(2, 'resume');
  assert.notEqual(st(2).me.instance, a.instance); // same session id, second process, new instance
  const e1 = edit(1);
  assert.equal(e1.code, 2);
  assert.match(e1.err, /no claim covers/);
  const stamp = hook(1, {
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'node scripts/assign.mjs claim --issue 77' },
  });
  assert.match(stamp.out.hookSpecificOutput.updatedInput.command, new RegExp(`--as ".*${a.instance}`));
  assert.equal(
    hook(1, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'assign claim --as me' } }).code,
    2,
  );
  const S = f.store();
  await claim(S, a, T(77, 'x/77'));
  assert.equal(edit(1).code, 0);
  assert.match(edit(2).err, /held by engineer/);
  assert.match(edit(1, { agent_id: 'sub1', agent_type: 'helper' }).err, /held by/); // a helper does not inherit the task silently
  assert.equal(
    hook(1, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } }).code,
    0,
  );
  later(12);
  hook(1, { hook_event_name: 'PostToolUse', tool_name: 'Edit' });
  assert.ok(Date.parse(S.read().tasks[`${R}#77`].until) >= clock + 29 * MIN);
  later(40);
  await claim(S, who({ agent: 'w-2', agentName: 'Tessaly' }), T(77, 'y/77'));
  assert.equal(edit(1).code, 2); // lease ran out, someone else took it
});
test('hook: a usage limit frees the task', async () => {
  const f = fresh();
  const home = join(f.d, 'home');
  execFileSync('mkdir', ['-p', home]);
  configureOffice(home);
  const hook = (o) =>
    spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ session_id: 'q', cwd: f.d, ...o }),
      encoding: 'utf8',
      env: { ...process.env, ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'), ASSIGN_REMOTE: f.remote, ASSIGN_PPID: '5' },
    });
  hook({ hook_event_name: 'SessionStart', source: 'startup', agent_type: 'e' });
  const me = JSON.parse(readFileSync(join(home, 'process-5.json'))).me;
  const S = f.store();
  await claim(S, me, T(3, 'b'));
  hook({ hook_event_name: 'StopFailure', error: 'rate_limit' });
  assert.equal(stateOf(S.read().tasks[`${R}#3`], s), 'lapsed');
});
test('hook: two logins on one machine are told apart, a third gets its own alias, a missing profile shows as none', async () => {
  const f = fresh();
  const home = join(f.d, 'home');
  execFileSync('mkdir', ['-p', home]);
  configureOffice(home);
  const start = (pid, dir, agent_type) => {
    const env = {
      ...process.env,
      ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'),
      ASSIGN_REMOTE: f.remote,
      ASSIGN_PPID: String(pid),
      ASSIGN_IDENTITY: '/someone/else.json',
    };
    env.CLAUDE_CONFIG_DIR = dir || join(home, 'login');
    const r = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'startup',
        session_id: 'x',
        cwd: f.d,
        agent_type,
      }),
      encoding: 'utf8',
      env,
    });
    return {
      r,
      me:
        existsSync(join(home, `process-${pid}.json`)) && JSON.parse(readFileSync(join(home, `process-${pid}.json`))).me,
    };
  };
  assert.equal(start(1, null, 'engineer').me.account, 'a1');
  assert.equal(start(2, '/logins/two', 'engineer').me.account, 'a2');
  assert.equal(start(3, '/logins/three', 'engineer').me.account, 'a3');
  assert.equal(start(5, '/logins/two', 'engineer').me.account, 'a2');
  const none = start(4, null, undefined).me;
  assert.equal(none.profile, 'none@0');
  assert.notEqual(none.agent, start(6, null, 'engineer').me.agent);
});
test('hook: in block mode an unreachable record stops the edit; in watch mode it only logs', async () => {
  const f = fresh();
  const home = join(f.d, 'home');
  execFileSync('mkdir', ['-p', home]);
  configureOffice(home);
  const wt = join(f.d, 'wt');
  execFileSync('git', ['init', '-q', '-b', 'x/1', wt]);
  execFileSync('git', ['-C', wt, 'remote', 'add', 'origin', `https://github.com/${R}.git`]);
  const set = join(f.d, 's.json');
  const run = (mode, o) => {
    writeFileSync(
      set,
      JSON.stringify({ ...s, gates: { default: { edit: mode, push: mode, merge: mode }, repos: {} } }),
    );
    return spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ session_id: 'q', cwd: wt, ...o }),
      encoding: 'utf8',
      env: {
        ...process.env,
        ASSIGN_HOME: home, CLAUDE_CONFIG_DIR: join(home, 'login'),
        ASSIGN_REMOTE: join(f.d, 'gone.git'),
        ASSIGN_SETTINGS: set,
        ASSIGN_PPID: '5',
      },
    });
  };
  run('block', { hook_event_name: 'SessionStart', source: 'startup', agent_type: 'e' });
  const edit = { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(wt, 'new/a.txt') } };
  const b = run('block', edit);
  assert.equal(b.status, 2);
  assert.match(b.stderr, /cannot be reached/);
  assert.equal(run('watch', edit).status, 0);
  assert.match(readFileSync(join(home, 'watch.log'), 'utf8'), /watch edit unregistered/);
});
