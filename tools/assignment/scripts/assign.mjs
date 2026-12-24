#!/usr/bin/env node
// assign.mjs: the engine of the assignment record. A record of which holder has each task, with leases, the write path and
// the checks a merge needs. It has no staffing rule: every such rule comes from a policy module through assign-policy-interface.mjs.
// Settings: config/assignment.json. The policy module is named by settings.policy.module.
// The record is one git branch. A change is a commit whose parent is the tip that was read, pushed without force.
// Git accepts one such push per tip, so two instances can never both win. The loser reads again and decides again.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { HubRecord, repoOn } from './assign-github.mjs';
import { policy, setPolicy } from './assign-policy-interface.mjs';

export { NO_POLICY, policy, setPolicy } from './assign-policy-interface.mjs';

export class Refused extends Error {}
export const refuse = (m) => {
  throw new Refused(m);
};
export const now = () => (process.env.ASSIGN_NOW ? Number(process.env.ASSIGN_NOW) : Date.now());
export const iso = (ms) => new Date(ms).toISOString();
// How a holder is shown in a message: its name and its instance.
export const who = (h) => `${h.agentName} (${h.instance})`;

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
export const loadSettings = (p = process.env.ASSIGN_SETTINGS || join(here, '..', 'config', 'assignment.json')) =>
  JSON.parse(readFileSync(p, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Everything the tool keeps on a machine is in the state folder (setting local.state_dir). Nothing goes in the user's home.
export const stateDir = (s) => process.env.ASSIGN_HOME || resolve(root, s.local.state_dir);
const machineFile = (s) =>
  process.env.ASSIGN_HOME ? join(process.env.ASSIGN_HOME, 'machine.json') : resolve(root, s.local.machine_config);
// The authorised GitHub helper of this machine, from its own config: a command that takes gh's arguments. A raw git
// credential is never used: a helper that starts with git is refused.
export function githubHelper(s) {
  const f = machineFile(s);
  const own = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).github_helper : null;
  if (Array.isArray(own) && own.length && own.every((x) => typeof x === 'string' && x)) {
    if (own[0] === 'git')
      return refuse(
        `a raw git credential is not used: set github_helper in ${s.local.machine_config} to a command that takes gh's arguments`,
      );
    return own;
  }
  return refuse(`no GitHub helper is named for this machine: set github_helper in ${s.local.machine_config}`);
}

// ---------- the record ----------
// Record kinds are settings (record.kinds): tasks and groups by default, and whatever else a policy keeps. A typed record is
// stored in the folder named by its type and is named by its id. A record with no type is a task when it has a key.
const DEFAULT_KINDS = ['tasks', 'groups'];
const blankRecord = (tip, kinds) => ({ tip, ...Object.fromEntries(kinds.map((k) => [k, {}])) });
const kindOf = (r) => (r.type ? (r.type === 'task' ? 'tasks' : `${r.type}s`) : r.key ? 'tasks' : 'groups');
const nameOf = (r) => r.id ?? r.key ?? r.name;
const pathOf = (r) => `${kindOf(r)}/${nameOf(r).replace(/\//g, '__')}.json`;
const put = (w, r) => {
  if (r.drop) delete w[kindOf(r)]?.[nameOf(r)];
  else (w[kindOf(r)] ||= {})[nameOf(r)] = r;
};
export class Store {
  constructor({ remote, cache, settings = loadSettings() }) {
    this.remote = remote || settings.record.remote || refuse('no record is named: set record.remote or pass one');
    this.kinds = settings.record.kinds || DEFAULT_KINDS;
    this.cache = cache || join(stateDir(settings), 'cache');
    cache = this.cache;
    this.s = settings;
    this.branch = `refs/heads/${settings.record.branch}`;
    // A record that isn't a folder on this machine is reached only with the helper this machine names. None named: stop.
    const away = /^[\w+.-]+:\/\/|^[^/\\]+@[^/\\]+:/.test(this.remote);
    const helper = away ? githubHelper(settings) : null;
    this.auth = [];
    if (helper) {
      const repo = repoOn(this.remote) || refuse('a helper that runs gh needs a record on https://github.com');
      // One cache for every session on the machine: a file is named by its content, so sessions can't disturb each other.
      const shared = process.env.ASSIGN_CACHE || join(stateDir(settings), 'github');
      const seconds = settings.limits.git_timeout_seconds || 30;
      this.hub = new HubRecord({
        repo,
        branch: settings.record.branch,
        through: helper,
        cache: shared,
        cwd: join(here, '..'),
        seconds,
      });
      return;
    }
    if (!existsSync(join(cache, 'HEAD'))) {
      mkdirSync(cache, { recursive: true });
      execFileSync('git', ['init', '-q', '--bare', cache]);
    }
  }
  git(args, { input, env } = {}) {
    return execFileSync(
      'git',
      ['-c', 'gc.auto=0', '-c', 'user.name=assign', '-c', 'user.email=assign@localhost', ...this.auth, ...args],
      {
        cwd: this.cache,
        input,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: (this.s.limits.git_timeout_seconds || 30) * 1000,
        maxBuffer: 1 << 28,
      },
    ).trim();
  }
  read() {
    if (this.hub) {
      const { tip, files } = this.hub.read(this.kinds);
      const w = blankRecord(tip, this.kinds);
      files.forEach((j) => put(w, JSON.parse(j)));
      return w;
    }
    const line = this.git(['ls-remote', this.remote, this.branch]);
    if (!line) return blankRecord(null, this.kinds);
    const tmp = `refs/tmp/${randomBytes(6).toString('hex')}`;
    this.git(['fetch', '-q', '--no-tags', '--depth=1', this.remote, `+${this.branch}:${tmp}`]);
    const tip = this.git(['rev-parse', tmp]);
    this.git(['update-ref', '-d', tmp]);
    const rows = this.git(['ls-tree', '-r', tip, ...this.kinds.map((k) => `${k}/`)])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(/\s+/));
    const w = blankRecord(tip, this.kinds);
    if (rows.length) {
      const found = this.git(['cat-file', '--batch=%(objectsize)'], { input: rows.map((r) => r[2]).join('\n') + '\n' })
        .split('\n')
        .filter((j) => j.startsWith('{'));
      found.forEach((j) => put(w, JSON.parse(j)));
    }
    return w;
  }
  // The files one change writes. The views the policy renders are made again from the record as it will be.
  filesOf(recs, w) {
    const after = Object.fromEntries(this.kinds.map((k) => [k, { ...w[k] }]));
    for (const r of recs) put(after, r);
    const text = (r) => JSON.stringify(r) + '\n';
    const files = recs.filter((r) => !r.drop).map((r) => [pathOf(r), text(r)]);
    files.push(...policy().render(after, this.s));
    const gone = recs.filter((r) => r.drop && w.tip).map(pathOf);
    return { files, gone, all: Object.values(after).flatMap((kind) => Object.values(kind).map(text)) };
  }
  commit(tip, recs, w, msg) {
    const ref = `refs/tmp/${randomBytes(6).toString('hex')}`;
    const data = (x) => `data ${Buffer.byteLength(x)}\n${x}\n`;
    const { files, gone } = this.filesOf(recs, w);
    this.git(['fast-import', '--quiet', '--force'], {
      input: `commit ${ref}\ncommitter assign <assign@localhost> ${Math.floor(Date.now() / 1000)} +0000\n${data(msg)}${tip ? `from ${tip}\n` : ''}${gone.map((p) => `D "${p}"\n`).join('')}${files.map(([p, x]) => `M 100644 inline "${p}"\n${data(x)}`).join('')}\n`,
    });
    const sha = this.git(['rev-parse', ref]);
    this.git(['update-ref', '-d', ref]);
    return sha;
  }
  // Runs decide(record) against the newest record and writes every file it changed in one commit, or throws what it refused with.
  // The seating hook of the policy decides which typed record is brought up to date in the same commit, and may refuse the change.
  async change(decide, me) {
    const txn = randomBytes(8).toString('hex');
    let last;
    for (let n = 1; n <= this.s.limits.max_push_attempts; n++) {
      const w = this.read();
      if (Object.values(w).some((kind) => kind && typeof kind === 'object' && Object.values(kind).some((x) => x.txn === txn)))
        return { ...last, attempts: n }; // an earlier push landed but its answer was lost
      let answer, seated, first;
      try {
        const seat = policy().seating(w, this.s, me);
        seated = seat?.rec;
        first = seat?.first;
        answer = decide(w);
      } catch (e) {
        e.attempts = n;
        throw e;
      }
      const recs = answer.same ? [] : [...(answer.recs || [answer.rec])];
      if (seated && (first || !answer.same) && !recs.some((r) => r.type === 'agent' && r.id === seated.id))
        recs.push(seated);
      if (!recs.length) return { ...answer, same: true, attempts: n };
      last = answer;
      for (const x of recs) {
        x.txn = txn;
        x.updated = iso(now());
      }
      const msg = answer.msg || `register ${seated.id}`;
      const sha = this.hub ? null : this.commit(w.tip, recs, w, msg);
      try {
        if (this.hub) this.hub.write(w.tip, { ...this.filesOf(recs, w), msg });
        else
          this.git([
            'push',
            '-q',
            `--force-with-lease=${this.branch}:${w.tip || ''}`,
            this.remote,
            `${sha}:${this.branch}`,
          ]);
        return { ...answer, attempts: n };
      } catch (e) {
        const err = String(e.stderr || e);
        if (/declined|denied|permission|protected branch|not permitted|HTTP 40[134]/i.test(err))
          throw new Error(`record not writable, stop: ${err}`);
        if (
          !/not a fast forward|reference already exists|HTTP 409|HTTP 5\d\d|ETIMEDOUT|connection|stale info|non-fast-forward|fetch first|rejected|cannot lock ref|failed to update ref|shallow/i.test(
            err,
          )
        )
          throw new Error(`record not written, stop: ${err}`);
        await sleep(20 + Math.random() * 60 * Math.min(n, 10));
      }
    }
    throw new Error('record busy: nothing was changed, stop and try later');
  }
}

// GitHub reads OWNER/Name and owner/name as one repository, and #7 as 7. So does the record, or one task could be claimed twice.
export const repoName = (r) => {
  const x = String(r || '')
    .replace(/\.git$/i, '')
    .toLowerCase();
  return /^[\w.-]+\/[\w.-]+$/.test(x) ? x : refuse(`a repository is OWNER/NAME, not "${r ?? ''}"`);
};
export const issueNo = (i) =>
  /^#?0*([1-9]\d*)$/.exec(String(i ?? '').trim())?.[1] || refuse(`an issue is a number, not "${i ?? ''}"`);
export const keyOf = ({ repo, issue, line, kind }) =>
  `${repoName(repo)}#${issueNo(issue)}${line ? `@${line.replace(/\//g, '-')}` : ''}${kind === 'review' ? '+review' : ''}`;
export function stateOf(r, s, t = now()) {
  if (!r || r.status === 'open') return 'free';
  if (r.status === 'released' || r.status === 'done') return r.status;
  return t > Date.parse(r.until) + s.lease.clock_skew_seconds * 1000 ? 'lapsed' : r.status; // claimed or submitted
}
const untilLease = (s) => iso(now() + s.lease.minutes * 60e3);

const blank = (task) => ({
  key: keyOf(task),
  repo: repoName(task.repo),
  issue: issueNo(task.issue),
  line: task.line,
  kind: task.kind || 'work',
  status: 'open',
  epoch: 0,
  ...(task.parents && { facts: { parents: task.parents.map(issueNo) } }),
});

// ---------- claiming ----------
const isRestart = (old, st, me, s) =>
  st === 'claimed' &&
  s.takeover.same_session_restart === 'at-once' &&
  old.holder.session === me.session &&
  old.holder.agent === me.agent &&
  me.born > old.holder.born && // only the newer process may take over, so twins cannot take the task back and forth
  !old.holder.instance.includes('.') &&
  !me.instance.includes('.');
// Every reason a claim is refused that the engine itself knows: done, held, and a branch already in use. The rest is the policy's
// claimRefusal (reservation, routing, claim needs and review rules), asked between the two.
export function claimBlock(w, s, me, t, branch) {
  const st = stateOf(t, s);
  const no = (kind, text) => ({ kind, text });
  if (st === 'done') return no('done', `${t.key} is done`);
  if ((st === 'claimed' && !isRestart(t, st, me, s)) || st === 'submitted')
    return no('held', `${t.key} is held by ${who(t.holder)} until ${t.until}`);
  const policied = policy().claimRefusal(w, s, me, t, branch);
  if (policied) return policied;
  const clash =
    branch &&
    t.kind !== 'review' &&
    Object.values(w.tasks).find(
      (x) =>
        x.key !== t.key && x.repo === t.repo && x.branch === branch && ['claimed', 'submitted'].includes(stateOf(x, s)),
    );
  if (clash) return no('branch in use', `branch ${branch} belongs to ${clash.key}`);
}
export const full = (w, s, me, key) => {
  const held = Object.values(w.tasks).filter(
    (t) => t.key !== key && t.holder?.instance === me.instance && stateOf(t, s) === 'claimed',
  );
  if (held.length >= s.limits.tasks_per_instance)
    refuse(`${me.instance} already holds ${held.map((t) => t.key).join(', ')}`);
};
export function grant(w, s, me, old, branch) {
  const st = stateOf(old, s);
  const restart = isRestart(old, st, me, s);
  const from =
    (old.holder && ['lapsed', 'released'].includes(st)) || restart
      ? { holder: old.holder, head: old.head, branch: old.branch, why: restart ? 'restarted' : st, note: old.note }
      : undefined;
  const { head, pr, note, takenFrom, early, ...keep } = old;
  const missing = policy().unmetNeeds(w, s, old);
  const rec = {
    ...keep,
    status: 'claimed',
    epoch: (old.epoch || 0) + 1,
    holder: me,
    branch,
    since: iso(now()),
    until: untilLease(s),
    ...(from && { takenFrom: from }),
    ...(missing.length && { early: missing }),
  };
  return { rec, msg: `${from ? 'take over' : 'claim'} ${rec.key} by ${me.instance} epoch ${rec.epoch}` };
}
export async function claim(store, me, task) {
  const s = store.s;
  const key = keyOf(task);
  if (!task.branch) refuse('a claim needs a branch');
  return store.change((w) => {
    let t = w.tasks[key] || blank(task);
    if (stateOf(t, s) === 'claimed' && t.holder.instance === me.instance) return { rec: t, same: true };
    if (task.parents) t = { ...t, facts: { ...t.facts, parents: task.parents } }; // read from GitHub at claim time, so an issue added to a feature a minute ago is covered
    const no = claimBlock(w, s, me, t, task.branch);
    if (no) refuse(no.text);
    full(w, s, me, key);
    return grant(w, s, me, t, task.branch);
  }, me);
}

// ---------- the lease steps ----------
function own(tasks, key, me, epoch) {
  const r = tasks[key];
  if (!r || r.holder?.instance !== me.instance || r.epoch !== epoch)
    refuse(
      `${key} is no longer yours${r?.holder ? `: ${who(r.holder)} holds it, epoch ${r.epoch}` : ''}. Stop work on it.`,
    );
  if (['released', 'done'].includes(r.status)) refuse(`${key} is ${r.status}`);
  return { ...r };
}
const step = (fn) => (store, me, key, epoch, arg) =>
  store.change((w) => {
    const r = own(w.tasks, key, me, epoch);
    const msg = fn(r, store.s, arg || {}, w);
    return {
      rec: r,
      ...(r.also && { recs: [r, ...r.also.splice(0)] }),
      msg: `${msg} ${key} by ${me.instance} epoch ${epoch}`,
    };
  }, me);
export const renew = step((r, s, { head }) => {
  if (r.status !== 'claimed') refuse(`${r.key} is ${r.status}`);
  r.until = untilLease(s);
  if (head) r.head = head;
  return 'renew';
});
export const submit = step((r, s, { head, pr }, w) => {
  if (!/^[a-f0-9]{40}$/.test(head || '')) refuse('submit needs the full head');
  r.status = 'submitted';
  r.head = head;
  r.pr = pr;
  r.until = iso(now() + s.lease.submitted_hold_hours * 3600e3);
  const recs = policy().reviewRecords(w, s, r, 'submit');
  if (recs) Object.defineProperty(r, 'also', { value: recs, enumerable: false });
  return 'submit';
});
export const reopen = step((r, s, _, w) => {
  r.status = 'claimed';
  r.until = untilLease(s);
  const recs = policy().reviewRecords(w, s, r, 'reopen');
  if (recs) Object.defineProperty(r, 'also', { value: recs, enumerable: false });
  return 'reopen';
});
// The holder cannot go on (usage limit, end of session): the task is free to take now, with its last pushed head.
export const yieldTask = step((r, s, { why, head }) => {
  r.until = iso(now() - (s.lease.clock_skew_seconds + 1) * 1000);
  r.note = why;
  if (head) r.head = head;
  return 'yield';
});
export const release = step((r, s, { note }) => {
  r.status = 'released';
  r.note = note;
  r.until = iso(now());
  return 'release';
});
export const finish = step((r) => {
  r.status = 'done';
  return 'finish';
});

// ---------- the two checks that stop work ----------
export function checkWrite(tasks, s, me, { repo, branch }) {
  repo = repoName(repo);
  const t = Object.values(tasks).find(
    (x) => x.repo === repo && x.branch === branch && x.kind === 'work' && x.holder?.instance === me?.instance,
  );
  if (!t) {
    const o = Object.values(tasks).find(
      (x) => x.repo === repo && x.branch === branch && x.holder && stateOf(x, s) === 'claimed',
    );
    return { ok: false, why: o ? `${branch} is held by ${who(o.holder)}` : `no claim covers ${branch}` };
  }
  const st = stateOf(t, s);
  return st === 'claimed' ? { ok: true, key: t.key } : { ok: false, why: `your claim on ${t.key} is ${st}` };
}
export function checkMerge(tasks, s, { repo, issue, line, branch, head }) {
  const t = tasks[keyOf({ repo, issue, line })];
  if (!t?.holder) return { ok: false, why: `nobody claimed ${keyOf({ repo, issue, line })}` };
  if (t.branch !== branch)
    return { ok: false, why: `${t.key} belongs to branch ${t.branch}, epoch ${t.epoch}; this is ${branch}` };
  if (stateOf(t, s) !== 'submitted') return { ok: false, why: `${t.key} is ${stateOf(t, s)}, not submitted` };
  if (t.head !== head) return { ok: false, why: 'the head changed after the holder submitted it' };
  return { ok: true, key: t.key, by: t.holder.instance };
}

// A pull request may close several issues: this branch must hold one of them, and nobody else may hold any other.
export function checkMergeAll(tasks, s, pr) {
  const all = pr.issues.map((issue) => ({
    issue,
    r: checkMerge(tasks, s, { ...pr, issue }),
    t: tasks[keyOf({ ...pr, issue })],
  }));
  const other = all.find(
    (x) => !x.r.ok && x.t?.holder && x.t.branch !== pr.branch && ['claimed', 'submitted'].includes(stateOf(x.t, s)),
  );
  if (other) return other.r;
  return all.find((x) => x.r.ok)?.r || all[0]?.r || { ok: false, why: 'the pull request closes no issue' };
}

// What a policy module receives from the engine. It uses these and nothing else from this file.
export const engineApi = Object.freeze({
  Refused,
  refuse,
  now,
  iso,
  who,
  keyOf,
  repoName,
  issueNo,
  stateOf,
  blank,
  claimBlock,
  full,
  grant,
  checkWrite,
  checkMerge,
  checkMergeAll,
  Store,
  loadSettings,
  stateDir,
  githubHelper,
});

// ---------- command line ----------
// The engine's commands. A policy module adds its own under settings.policy.module; the engine calls them with the same arguments.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = {};
  for (let i = 0; i < rest.length; i += 2) a[rest[i].replace(/^--/, '')] = rest[i + 1];
  const s = loadSettings();
  if (s.policy?.module) {
    const mod = await import(pathToFileURL(resolve(root, s.policy.module)).href);
    setPolicy(mod.install(engineApi));
  }
  const store = () => new Store({ remote: process.env.ASSIGN_REMOTE, cache: process.env.ASSIGN_CACHE, settings: s });
  const me = () => JSON.parse(readFileSync(a.as || process.env.ASSIGN_IDENTITY, 'utf8'));
  const task = {
    repo: a.repo,
    issue: a.issue,
    line: a.line,
    branch: a.branch,
    kind: a.kind,
    ...(a.parents && { parents: a.parents.split(',') }),
  };
  try {
    let out;
    if (cmd === 'claim') {
      const r = await claim(store(), me(), task);
      out = {
        claimed: r.rec.key,
        epoch: r.rec.epoch,
        instance: r.rec.holder.instance,
        until: r.rec.until,
        attempts: r.attempts,
        early: r.rec.early,
        takenFrom: r.rec.takenFrom?.holder.instance,
      };
    } else if (['renew', 'submit', 'release', 'finish', 'reopen'].includes(cmd)) {
      const fn = { renew, submit, release, finish, reopen }[cmd];
      out = (await fn(store(), me(), keyOf(task), Number(a.epoch), a)).rec;
    } else if (cmd === 'check-merge') {
      const w = policy().gateMode(s, a.repo, 'merge') === 'off' ? null : store().read();
      const mode = policy().gateMode(s, a.repo, 'merge', w);
      const c =
        mode === 'off'
          ? { ok: true }
          : checkMergeAll(w.tasks, s, {
              ...task,
              issues: String(a.issue || '')
                .split(',')
                .filter(Boolean),
              head: a.head,
            });
      out = { ...c, mode };
      if (!c.ok && mode === 'block') process.exitCode = 1;
    } else if (policy().commands[cmd]) {
      out = await policy().commands[cmd]({ a, s, store, me, task });
    } else
      refuse(
        `commands: claim renew submit reopen release finish check-merge${Object.keys(policy().commands).length ? ` ${Object.keys(policy().commands).join(' ')}` : ''}`,
      );
    if (out !== undefined) console.log(JSON.stringify(out));
  } catch (e) {
    console.error(
      `${e instanceof Refused ? 'REFUSED' : 'ERROR'}: ${e.message}${e.attempts ? ` [try ${e.attempts}]` : ''}`,
    );
    process.exitCode = e instanceof Refused ? 1 : 2;
  }
}
