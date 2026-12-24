#!/usr/bin/env node
// assign-hook.mjs: the one hook Claude Code runs for assignment. See docs/workforce/agent-assignment.md.
// Events: SessionStart, PreToolUse, PostToolUse, StopFailure, SessionEnd. Input is the JSON Claude Code gives on stdin.
// Identity belongs to the running process, not to the session id: two processes can hold one session id.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import {
  start,
  Refused,
  machineKey,
  stateDir,
  officeAt,
  versionOf,
  seat,
  teamOf,
  manages,
  forManager,
  beat,
  flat,
  childIdentity,
  loadSettings,
  Store,
  checkWrite,
  modeOf,
  renew,
  yieldTask,
  stateOf,
  now,
  short,
  workFor,
  machineValue,
  refuse,
} from './assign.mjs';

const s = loadSettings();
const inp = JSON.parse(readFileSync(0, 'utf8'));
const ev = inp.hook_event_name;
const home = stateDir(s);
mkdirSync(home, { recursive: true });
const pid = process.env.ASSIGN_PPID || process.ppid; // the Claude Code process, when the hook is set up without a shell
const file = join(home, `process-${pid}.json`);
const load = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const save = (st) => writeFileSync(file, JSON.stringify(st));
const store = () => new Store({ remote: process.env.ASSIGN_REMOTE, cache: join(home, `cache-${pid}`), settings: s });
// The Claude Code login folder: the environment, or the one this machine names in its own file. There is no home-folder default.
const loginFolder = () =>
  process.env.CLAUDE_CONFIG_DIR ||
  machineValue(s, 'claude_login_folder') ||
  refuse(`no Claude login folder is named for this machine: set claude_login_folder in ${s.local.machine_config}`);
const say = (o) => console.log(JSON.stringify(o));
const log = (line) =>
  writeFileSync(join(home, 'watch.log'), `${new Date(now()).toISOString()} ${line}\n`, { flag: 'a' });

// Machine, account and office come from where this process runs. The record gives each one its alias on first use, so nobody
// writes an alias file. Nothing is read from inherited variables except the login folder Claude Code itself uses.
const arrive = async (st) => {
  const at = st.arriving;
  const office = officeAt(at.cwd, s);
  const r = await start(store(), {
    key: machineKey(home),
    login: `claude-code:${flat(loginFolder())}`,
    office,
    profile: at.profile,
    version: versionOf(at.profile, [
      join(at.cwd || '.', '.claude'),
      ...(office ? [join(office.root, '.claude')] : []),
      loginFolder(),
    ]),
    session: at.session,
  }, machineValue(s, 'office_registry'));
  st.me = { ...r.me, born: at.born };
  delete st.arriving;
  // The real names behind the aliases, for an agent on this machine. This file is never sent anywhere.
  const here = join(home, 'here.json');
  writeFileSync(
    here,
    JSON.stringify({
      ...(existsSync(here) && JSON.parse(readFileSync(here, 'utf8'))),
      [st.me.machine]: 'this machine',
      [st.me.account]: loginFolder(),
      ...(office && { [st.me.office]: office.root }),
    }),
  );
};

if (ev === 'SessionStart') {
  let st = load();
  if (st && ['clear', 'compact'].includes(inp.source)) {
    // same process, same instance
    if (st.me) st.me.session = short(inp.session_id);
    else st.arriving.session = inp.session_id;
  } else st = { kids: {}, arriving: { cwd: inp.cwd, profile: inp.agent_type, session: inp.session_id, born: now() } };
  if (!st.me)
    try {
      await arrive(st);
    } catch (e) {
      log(`not registered yet: ${e.message.split('\n')[0]}`);
      save(st);
      say({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: `You are not registered in the assignment record yet: ${e instanceof Refused ? e.message : 'it cannot be reached'}. Your next assign command tries again.`,
        },
      });
      process.exit(0);
    }
  let offer = '';
  if (s.take.suggest_at_start)
    try {
      const w = store().read();
      seat(w, s, st.me);
      st.manages = Object.keys(w.teams).some((n) => manages(w, st.me, n));
      const name = teamOf(w, st.me);
      offer = name ? ` You are on team ${name}.` : ' You are on no team yet; you can still take open work.';
      const m = forManager(w, s, st.me);
      if (st.manages && m.asking.length)
        offer += ` You manage a team, and these agents ask to join: ${m.asking.map((x) => `${x.agent} (${x.team})`).join(', ')}.`;
      if (st.manages && m.unsure.length)
        offer += ` These may be agents you already listed: ${m.unsure.map((x) => `${x.agent} may be ${x.maybe.join(' or ')}`).join('; ')}. Settle each with "same-agent".`;
      if (st.manages && m.unmanaged.length)
        offer += ` Teams with no live manager: ${m.unmanaged.map((x) => x.team).join(', ')}.`;
      const f = workFor(w, s, st.me);
      offer += f.can.length
        ? ` You can take ${f.can.length} tasks; the first is ${f.can[0].key}. Run "node scripts/assign.mjs take" to claim the best one.`
        : ' No task fits you now.';
    } catch {
      offer = ' The assignment record cannot be reached.';
    }
  st.beat = now();
  save(st);
  say({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `You are ${st.me.agentName}, instance ${st.me.instance}. Claim a task before you change files.${offer}`,
    },
  });
  process.exit(0);
}
const st = load();
const asking = /^\s*(assign|node\s+\S*assign\.mjs)\s/.test(String(inp.tool_input?.command || ''));
if (st?.arriving && ev === 'PreToolUse' && asking)
  try {
    await arrive(st);
    save(st);
  } catch (e) {
    console.error(`Not registered: ${e.message.split('\n')[0]}`);
    process.exit(2);
  }
let me = st?.me;
if (me && inp.agent_id) {
  // a helper agent inside this process
  me = st.kids[inp.agent_id] ||= childIdentity(st.me, {
    profile: `${inp.agent_type || 'none'}@${versionOf(inp.agent_type, [join(inp.cwd || '.', '.claude')])}`,
    runId: inp.agent_id,
  });
  save(st);
}
const place = (path) => {
  // repository and branch of the folder being changed
  let d = resolve(path);
  while (!existsSync(d)) d = dirname(d);
  try {
    readdirSync(d);
  } catch {
    d = dirname(d);
  }
  const g = (...a) =>
    execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return {
      repo: g('config', '--get', 'remote.origin.url')
        .replace(/\.git$/, '')
        .split(/[/:]/)
        .slice(-2)
        .join('/'),
      branch: g('symbolic-ref', '--short', 'HEAD'),
    };
  } catch {
    return null;
  }
};
if (ev === 'PreToolUse') {
  const cmd = String(inp.tool_input?.command || '');
  if (asking) {
    if (!me) {
      console.error('This session has no identity. Start it with the hook in place.');
      process.exit(2);
    }
    // the hook stamps who is asking; an agent never types it
    if (/[;&|\n<>`]|\$\(/.test(cmd.trim())) {
      console.error('Run the assign command on its own line.');
      process.exit(2);
    }
    if (/--as\b/.test(cmd)) {
      console.error('Do not type --as. The hook fills in who you are.');
      process.exit(2);
    }
    const f = join(home, `as-${me?.instance}.json`);
    writeFileSync(f, JSON.stringify(me));
    say({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        updatedInput: { ...inp.tool_input, command: `${cmd.trim()} --as "${flat(f)}"` },
      },
    });
    process.exit(0);
  }
  const gate =
    inp.tool_name === 'Bash' || inp.tool_name === 'PowerShell'
      ? /\bgit\b[^;&|]*\b(commit|push)\b/.test(cmd)
        ? 'push'
        : null
      : 'edit';
  if (!gate) process.exit(0);
  const at = place(inp.tool_input?.file_path || inp.cwd);
  if (!at) process.exit(0);
  let mode = modeOf(s, at.repo, gate);
  if (mode === 'off') process.exit(0);
  if (st?.refuses?.[`${at.repo} ${gate}`]) mode = 'block'; // the last answer from the record; it also holds while the record is out of reach
  // Inside a lease this process already checked, no network call is needed. After it, ask the record.
  const c = st?.lease?.[me?.instance];
  const fresh = c && c.repo === at.repo && c.branch === at.branch && now() < c.until;
  // Where nothing is refused, an answer from the last minute is good enough, so edits do not wait on the network.
  const seen = st?.seen;
  if (
    !fresh &&
    mode !== 'block' &&
    seen &&
    seen.repo === at.repo &&
    seen.branch === at.branch &&
    seen.me === me?.instance &&
    now() < seen.until
  )
    process.exit(0);
  let r = { ok: true };
  if (!fresh) {
    let tasks = {};
    try {
      const w = store().read();
      tasks = w.tasks;
      mode = modeOf(s, at.repo, gate, w);
      if (st) st.refuses = { ...st.refuses, [`${at.repo} ${gate}`]: mode === 'block' };
      r = checkWrite(tasks, s, me, at);
    } catch {
      r = { ok: false, why: 'the assignment record cannot be reached' };
    } // a crash would exit 1, which Claude Code lets through
    if (r.ok) {
      const t = tasks[r.key];
      st.lease = {
        ...st.lease,
        [me.instance]: { ...at, key: t.key, epoch: t.epoch, until: Date.parse(t.until), renewed: now() },
      };
      save(st);
    }
  }
  if (!r.ok) {
    if (st && mode !== 'block') {
      st.seen = { ...at, me: me?.instance, until: now() + (s.lease.recheck_seconds || 60) * 1e3 };
      save(st);
    }
    log(`${mode} ${gate} ${me?.instance || 'unregistered'} ${at.repo} ${at.branch}: ${r.why}`);
    if (mode === 'block') {
      console.error(`Stopped: ${r.why}. Claim the task first, or report idle.`);
      process.exit(2);
    }
    if (mode === 'warn') say({ systemMessage: `Assignment: ${r.why}` });
  }
} else if (ev === 'PostToolUse') {
  // A manager may only read and direct for hours. This keeps its team from looking abandoned.
  if (asking && /\s(team|take-over)\s/.test(inp.tool_input.command)) st.manages = true;
  if (st?.me && st.manages && now() - (st.beat || 0) > s.roster.seen_every_minutes * 60e3)
    try {
      await beat(store(), st.me);
      st.beat = now();
      save(st);
    } catch (e) {
      log(`not shown alive: ${e.message.split('\n')[0]}`);
    }
  let c = st?.lease?.[me?.instance];
  // A claim just made: remember it, so it is renewed from now on and not only from the first edit.
  if (me && !c && /^\s*(assign|node\s+\S*assign\.mjs)\s+(take|claim)\b/.test(String(inp.tool_input?.command || '')))
    try {
      const t = Object.values(store().read().tasks).find(
        (x) => x.holder?.instance === me.instance && stateOf(x, s) === 'claimed',
      );
      if (t) {
        c = { repo: t.repo, branch: t.branch, key: t.key, epoch: t.epoch, until: Date.parse(t.until), renewed: now() };
        st.lease = { ...st.lease, [me.instance]: c };
        delete st.seen;
        save(st);
      }
    } catch (e) {
      log(`claim not read back: ${e.message.split('\n')[0]}`);
    }
  if (c && now() - c.renewed > s.lease.renew_after_minutes * 60e3)
    try {
      const { rec } = await renew(store(), me, c.key, c.epoch, {});
      c.until = Date.parse(rec.until);
      c.renewed = now();
      save(st);
    } catch (e) {
      delete st.lease[me.instance];
      save(st);
      console.error(e.message);
      process.exit(2);
    } // tells the agent it lost the task
} else if (
  (ev === 'StopFailure' &&
    ['rate_limit', 'billing_error', 'authentication_failed', 'account_on_hold'].includes(inp.error)) ||
  (ev === 'SessionEnd' && inp.reason !== 'clear')
) {
  // /clear keeps the process, so it keeps the task
  const S = store();
  for (const t of Object.values(S.read().tasks))
    if (st?.me && t.holder?.instance.split('.')[0] === st.me.instance && stateOf(t, s) === 'claimed')
      await yieldTask(S, t.holder, t.key, t.epoch, {
        why: ev === 'SessionEnd' ? 'session ended' : 'usage limit',
      }).catch((e) => log(e.message));
  if (st) {
    delete st.lease;
    save(st);
  }
}
