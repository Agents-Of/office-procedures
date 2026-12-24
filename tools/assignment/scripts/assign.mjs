#!/usr/bin/env node
// assign.mjs: one record of who holds each task. Settings: config/assignment.json. Design: docs/workforce/agent-assignment.md.
// The record is one git branch. A change is a commit whose parent is the tip that was read, pushed without force.
// Git accepts one such push per tip, so two instances can never both win. The loser reads again and decides again.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  Refused,
  refuse,
  now,
  iso,
  okName,
  who,
  roleOf,
  agentById,
  idOf,
  teamOf,
  manages,
  teamRule,
  managerState,
  forManager,
  seat,
  start,
  githubHelper,
  machineKey,
  machineValue,
  officeAt,
  stateDir,
  versionOf,
  team,
  takeOver,
  enroll,
  register,
  sameAgent,
  leave,
  beat,
  mintIdentity,
  rosterTable,
} from './assign-roster.mjs';
import { HubRecord, repoOn } from './assign-github.mjs';
export * from './assign-roster.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const loadSettings = (p = process.env.ASSIGN_SETTINGS || join(here, '..', 'config', 'assignment.json')) =>
  JSON.parse(readFileSync(p, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the record ----------
const KINDS = ['tasks', 'groups', 'agents', 'teams', 'machines', 'accounts'];
const blankRecord = (tip) => ({ tip, ...Object.fromEntries(KINDS.map((k) => [k, {}])) });
const PLACES = ['machine', 'account']; // records with a name of their own that are no task, even when they carry a key
const kindOf = (r) => (r.key && !PLACES.includes(r.type) ? 'tasks' : r.type ? `${r.type}s` : 'groups');
const nameOf = (r) => (r.type === 'agent' ? r.id : PLACES.includes(r.type) ? r[r.type] : r.key || r.name);
const pathOf = (r) => `${kindOf(r)}/${nameOf(r).replace(/\//g, '__')}.json`;
const put = (w, r) => {
  if (r.drop) delete w[kindOf(r)][nameOf(r)];
  else w[kindOf(r)][nameOf(r)] = r;
};
export class Store {
  constructor({ remote, cache, settings = loadSettings() }) {
    this.remote = remote || settings.record.remote;
    this.cache = cache || join(stateDir(settings), 'cache');
    cache = this.cache;
    this.s = settings;
    this.branch = `refs/heads/${settings.record.branch}`;
    // A record that isn't a folder on this machine is reached only through the helper this machine names. None named: stop.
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
      const { tip, files } = this.hub.read(KINDS);
      const w = blankRecord(tip);
      files.forEach((j) => put(w, JSON.parse(j)));
      return w;
    }
    const line = this.git(['ls-remote', this.remote, this.branch]);
    if (!line) return blankRecord(null);
    const tmp = `refs/tmp/${randomBytes(6).toString('hex')}`;
    this.git(['fetch', '-q', '--no-tags', '--depth=1', this.remote, `+${this.branch}:${tmp}`]);
    const tip = this.git(['rev-parse', tmp]);
    this.git(['update-ref', '-d', tmp]);
    const rows = this.git(['ls-tree', '-r', tip, ...KINDS.map((k) => `${k}/`)])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(/\s+/));
    const w = blankRecord(tip);
    if (rows.length) {
      const found = this.git(['cat-file', '--batch=%(objectsize)'], { input: rows.map((r) => r[2]).join('\n') + '\n' })
        .split('\n')
        .filter((j) => j.startsWith('{'));
      found.forEach((j) => put(w, JSON.parse(j)));
    }
    return w;
  }
  // The files one change writes. The two tables are made again from the record as it will be.
  filesOf(recs, w) {
    const after = Object.fromEntries(KINDS.map((k) => [k, { ...w[k] }]));
    for (const r of recs) put(after, r);
    const text = (r) => JSON.stringify(r) + '\n';
    const files = recs.filter((r) => !r.drop).map((r) => [pathOf(r), text(r)]);
    files.push(['ASSIGNMENTS.md', table(after, this.s)], ['ROSTER.md', rosterTable(after, this.s)]);
    const gone = recs.filter((r) => r.drop && w.tip).map(pathOf);
    return { files, gone, all: KINDS.flatMap((k) => Object.values(after[k]).map(text)) };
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
  // With an identity, the asking agent's own entry is brought up to date in the same commit, so any first act registers it.
  async change(decide, me) {
    const txn = randomBytes(8).toString('hex');
    let last;
    for (let n = 1; n <= this.s.limits.max_push_attempts; n++) {
      const w = this.read();
      if (KINDS.some((k) => Object.values(w[k]).some((x) => x.txn === txn))) return { ...last, attempts: n }; // an earlier push landed but its answer was lost
      let answer, seated, first;
      try {
        if (me && !this.s.identity.allow_unlisted) {
          const m =
            w.machines[me.machine] ||
            refuse(`machine ${me.machine} is not in the record. Start the session with the hook`);
          if (!m.accounts[me.account]) refuse(`account ${me.account} is not in the record for ${me.machine}`);
          if (me.office && !m.offices[me.office]) refuse(`office ${me.office} is not in the record for ${me.machine}`);
        }
        first = me && !agentById(w, me.agent);
        seated = seat(w, this.s, me);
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

// ---------- routing: what is known about who should do it ----------
// Each fact is set by someone, or open. "any" is a deliberate open: somebody decided it does not matter.
export const FIELDS = ['role', 'team', 'office', 'machine', 'account', 'agent', 'instance'];
const meets = (w, me, f, v) =>
  v === 'any' ||
  (f === 'team'
    ? teamOf(w, me) === v
    : f === 'role'
      ? roleOf(me) === v
      : f === 'agent'
        ? idOf(w, me) === (agentById(w, v)?.id || v)
        : f === 'instance'
          ? me.instance === v || me.instance.startsWith(`${v}.`)
          : me[f] === v);
// A route that names one agent or instance runs out, so a dead agent cannot block a task for ever.
const live = (c, f, s) =>
  c && !(['agent', 'instance'].includes(f) && now() > Date.parse(c.at) + s.lease.named_route_hours * 3600e3);
export const heldBy = (g, s) =>
  g?.hold && now() <= Date.parse(g.hold.until) + s.lease.clock_skew_seconds * 1000 ? g.hold.team : undefined;
// Named membership comes first. After that an issue belongs to the group of its nearest parent, so work added to a feature later is covered.
export const groupOf = (w, t) =>
  t.kind === 'review'
    ? undefined
    : t.group
      ? w.groups[t.group]
      : (t.facts?.parents || t.parents || [])
          .map((p) => Object.values(w.groups).find((g) => g.epic && String(g.epic) === String(p) && g.repo === t.repo))
          .find(Boolean);
export function routeOf(w, s, t) {
  const g = groupOf(w, t);
  const out = {};
  const area = t.facts?.areas?.length === 1 ? t.facts.areas[0] : null;
  for (const f of FIELDS) {
    const own = live(t.route?.[f], f, s) && t.route[f];
    const grp = live(g?.route?.[f], f, s) && g.route[f];
    if (own && (own.except || !grp)) out[f] = { ...own, via: own.except ? 'exception' : 'task' };
    else if (grp) out[f] = { ...grp, via: `group ${g.name}` };
    else if (f === 'role' && area && s.roles.from_area_label && t.kind !== 'review')
      out[f] = { value: s.roles.engineer.replace('{area}', area), via: 'area label' };
  }
  return out;
}
export function levelOf(w, s, t) {
  const st = stateOf(t, s);
  if (['claimed', 'submitted', 'done'].includes(st)) return st;
  if (heldBy(groupOf(w, t), s)) return 'reserved';
  return Object.values(routeOf(w, s, t)).some((c) => c.value !== 'any') ? 'routed' : 'open';
}
const blank = (task) => ({
  key: keyOf(task),
  repo: repoName(task.repo),
  issue: issueNo(task.issue),
  line: task.line,
  kind: task.kind || 'work',
  status: 'open',
  epoch: 0,
  ...(task.parents && { facts: { parents: task.parents } }),
});
const membersOf = (w, g) => Object.values(w.tasks).filter((t) => t.kind === 'work' && groupOf(w, t)?.name === g.name);
const checkValue = (w, s, f, v) => {
  if (!FIELDS.includes(f)) refuse(`there is no field ${f}`);
  if (v === 'any' || s.identity.allow_unlisted) return;
  const all = Object.values(w.machines);
  if (f === 'agent' && !agentById(w, v)) {
    const ids = Object.values(w.agents).filter((a) => a.name?.toLowerCase() === String(v).toLowerCase());
    refuse(`agent ${v} is not registered${ids.length ? `. By that name: ${ids.map((a) => a.id).join(', ')}` : ''}`);
  }
  const known = {
    machine: Object.keys(w.machines),
    account: all.flatMap((m) => Object.keys(m.accounts)),
    office: all.flatMap((m) => Object.keys(m.offices)),
    team: Object.keys(w.teams),
  }[f];
  if (known && !known.includes(v)) refuse(`${f} ${v} is not in the record`);
};
// Add what you know to tasks or to a group. Different facts from different people add up. A different answer to the same
// fact is refused, unless the writer names the value being replaced. All targets change, or none.
export async function route(store, by, { tasks = [], group }, set, { replace = {}, except = false, ready } = {}) {
  const s = store.s;
  return store.change((w) => {
    for (const [f, v] of Object.entries(set)) checkValue(w, s, f, v);
    const g = group && structuredClone(w.groups[group] || refuse(`there is no group ${group}`));
    const targets = g ? [g] : tasks.map((x) => structuredClone(w.tasks[keyOf(x)] || blank(x)));
    let changed = false;
    for (const t of targets) {
      t.route ||= {};
      const name = t.key || `group ${t.name}`;
      for (const [f, v] of Object.entries(set)) {
        const old = live(t.route[f], f, s) && t.route[f];
        if (old && old.value === v && !!old.except === except) continue;
        if (old && old.value !== v && replace[f] !== old.value)
          refuse(`${name}: ${f} is already ${old.value}, set by ${old.by} at ${old.at}`);
        const above = t.key && groupOf(w, t);
        const top = live(above?.route?.[f], f, s) && above.route[f];
        if (top && top.value !== v && !except)
          refuse(
            `${name}: group ${above.name} says ${f} is ${top.value}, set by ${top.by}. Change the group or mark an exception`,
          );
        const holder = heldBy(t.key ? above : t, s);
        if (f === 'team' && holder && v !== holder) refuse(`${name} is reserved by team ${holder}`);
        if (g)
          for (const m of membersOf(w, g)) {
            const o = live(m.route?.[f], f, s) && m.route[f];
            if (o && !o.except && o.value !== v) refuse(`${m.key} already says ${f} is ${o.value}, set by ${o.by}`);
          }
        const early =
          v === 'any' || !namesOne(s, f)
            ? []
            : g
              ? membersOf(w, g).filter((m) => tooSoon(s, m))
              : tooSoon(s, t)
                ? [t]
                : [];
        if (early.length && modeOf(s, t.repo, 'claim', w) === 'block')
          refuse(`${early[0].key} is not in a sprint, so it cannot name one ${f} yet. Set a role or a team instead`);
        const soon = early.length > 0 && modeOf(s, t.repo, 'claim', w) !== 'off';
        t.route[f] = {
          value: v,
          by: who(by),
          at: iso(now()),
          ...(except && { except: true }),
          ...(soon && { early: true }),
        };
        changed = true;
      }
      if (ready !== undefined && t.key && !!t.ready !== ready) {
        t.ready = ready;
        t.readyAt = iso(now());
        changed = true;
      }
    }
    const next = {
      tasks: { ...w.tasks, ...Object.fromEntries(targets.filter((t) => t.key).map((t) => [t.key, t])) },
      groups: g ? { ...w.groups, [g.name]: g } : w.groups,
    };
    for (const t of g ? membersOf(next, g) : targets)
      if (['claimed', 'submitted'].includes(stateOf(t, s)))
        for (const [f, c] of Object.entries(routeOf(next, s, t)))
          if (set[f] && !meets(w, t.holder, f, c.value))
            refuse(`${t.key} is held by ${who(t.holder)}, who does not fit ${f} ${c.value}`);
    return {
      recs: targets,
      rec: targets[0],
      same: !changed,
      msg: `route ${g ? `group ${g.name}` : targets.map((t) => t.key).join(', ')} by ${by.instance}`,
    };
  }, by);
}
// Copy facts from GitHub: area labels, priority, milestone, parent chain, type, sprint, rank, ready. It never touches a holder or a route.
export const sync = (store, by, list) =>
  store.change((w) => {
    const recs = [];
    for (const x of list) {
      const old = w.tasks[keyOf(x)];
      if (x.closed && !old) continue;
      const facts = {
        title: x.title,
        areas: x.areas || [],
        priority: x.priority,
        milestone: x.milestone,
        parents: x.parents || [],
        type: x.type,
        sprint: x.sprint,
        rank: x.rank,
      };
      if (
        old &&
        JSON.stringify(old.facts) === JSON.stringify(JSON.parse(JSON.stringify(facts))) &&
        !!old.ready === !!x.ready
      )
        continue;
      recs.push({
        ...(old || blank(x)),
        facts,
        ready: !!x.ready,
        readyAt: x.ready ? (old?.ready && old.readyAt) || iso(now()) : undefined,
      });
    }
    return { recs, rec: recs[0], same: !recs.length, msg: `sync ${recs.length} tasks by ${by.instance}` };
  }, by);

// ---------- groups and team holds ----------
function join_(w, s, g, tasks, team) {
  // puts tasks in the group, or says why one cannot go in
  return tasks.map((x) => {
    const t = structuredClone(w.tasks[keyOf(x)] || blank(x));
    const now_ = groupOf(w, t);
    if (now_ && now_.name !== g.name) {
      const h = heldBy(now_, s);
      refuse(`${t.key} is in group ${now_.name}${h ? `, reserved by team ${h}` : ''}`);
    }
    for (const [f, c] of Object.entries(g.route || {})) {
      const o = live(t.route?.[f], f, s) && t.route[f];
      if (live(c, f, s) && o && !o.except && o.value !== c.value)
        refuse(`${t.key} says ${f} is ${o.value}, the group says ${c.value}`);
    }
    t.group = g.name;
    return t;
  });
}
export const group = (store, by, { name, repo, epic, tasks = [] }) =>
  store.change((w) => {
    const s = store.s;
    const g = structuredClone(w.groups[okName(name)] || { name, repo, epic, route: {}, by: who(by), at: iso(now()) });
    const h = heldBy(g, s);
    if (h && !manages(w, by, h)) refuse(`group ${name} is reserved by team ${h}`);
    return { rec: g, recs: [g, ...join_(w, s, g, tasks)], msg: `group ${name} by ${by.instance}` };
  }, by);
// A team takes a whole set or none of it. No agent has to be named.
export const reserve = (store, by, team, { name, repo, epic, tasks = [] }) =>
  store.change((w) => {
    const s = store.s;
    if (!w.teams[team]) refuse(`there is no team ${team}`);
    const rule = teamRule(s, team);
    if (!manages(w, by, team)) refuse(`${who(by)} does not manage team ${team}`);
    const old = w.groups[okName(name)];
    const h = heldBy(old, s);
    if (h && h !== team) refuse(`group ${name} is reserved by team ${h}`);
    if (epic && old?.epic && String(old.epic) !== String(epic)) refuse(`group ${name} belongs to #${old.epic}`);
    const g = structuredClone(old || { name, repo, route: {}, by: who(by), at: iso(now()) });
    if (epic) g.epic = epic;
    // Any other team's hold on a part, a parent or a child of this feature refuses the whole request.
    if (g.epic)
      for (const t of [
        ...Object.values(w.tasks).filter(
          (x) => x.repo === g.repo && (x.facts?.parents || []).map(String).includes(String(g.epic)),
        ),
        w.tasks[keyOf({ repo: g.repo, issue: g.epic })] || blank({ repo: g.repo, issue: g.epic }),
      ]) {
        const o = [
          t.group && w.groups[t.group],
          ...(t.facts?.parents || []).map((p) =>
            Object.values(w.groups).find((x) => x.repo === g.repo && x.epic && String(x.epic) === String(p)),
          ),
        ].find((x) => x && x.name !== g.name && heldBy(x, s) && heldBy(x, s) !== team);
        if (o) refuse(`${t.key} is in group ${o.name}, reserved by team ${heldBy(o, s)}`);
      }
    const added = join_(w, s, g, tasks);
    const next = {
      tasks: { ...w.tasks, ...Object.fromEntries(added.map((t) => [t.key, t])) },
      groups: { ...w.groups, [g.name]: g },
    };
    const all = membersOf(next, g);
    for (const t of all) {
      if (['claimed', 'submitted'].includes(stateOf(t, s)) && teamOf(w, t.holder) !== team)
        refuse(`${t.key} is held by ${who(t.holder)}, outside team ${team}`);
      const c = routeOf(next, s, t).team;
      if (c && ![team, 'any'].includes(c.value)) refuse(`${t.key} is routed to team ${c.value}`);
    }
    const held = heldCount(w, s, team, g.name) + all.filter((t) => t.status !== 'done').length;
    if (held > rule.max_held_tasks)
      refuse(`team ${team} would hold ${held} tasks, its limit is ${rule.max_held_tasks}`);
    if (h === team && !added.some((t) => w.tasks[t.key]?.group !== g.name)) return { rec: g, same: true };
    if (h !== team)
      g.hold = {
        team,
        by: who(by),
        since: iso(now()),
        checked: iso(now()),
        until: iso(now() + rule.hold_hours * 3600e3),
        epoch: (old?.hold?.epoch || 0) + 1,
      };
    return { rec: g, recs: [g, ...added], msg: `reserve group ${name} for team ${team} by ${by.instance}` };
  }, by);
const heldCount = (w, s, team, except) =>
  Object.values(w.groups)
    .filter((g) => g.name !== except && heldBy(g, s) === team)
    .flatMap((g) => membersOf(w, g))
    .filter((t) => t.status !== 'done').length;
const hold = (fn) => (store, by, name, arg) =>
  store.change((w) => {
    const s = store.s;
    const g = structuredClone(w.groups[name] || refuse(`there is no group ${name}`));
    const team = heldBy(g, s);
    if (!team) refuse(`group ${name} is not reserved now`);
    if (!manages(w, by, team)) refuse(`${who(by)} does not manage team ${team}, which holds ${name}`);
    return { rec: g, msg: `${fn(g, s, team, arg, w, by)} group ${name} by ${by.instance}` };
  }, by);
// A hold goes on only while the team is working on it. The first extension after a handover is the new team's acceptance.
export const extendHold = hold((g, s, team, _, w) => {
  const moved = membersOf(w, g).some(
    (t) =>
      t.holder &&
      teamOf(w, t.holder) === team &&
      Date.parse(t.updated) > Date.parse(g.hold.checked) &&
      ['claimed', 'submitted', 'done'].includes(stateOf(t, s)),
  );
  if (!g.hold.offered && s.holds.extend_needs_progress && !moved)
    refuse(`team ${team} has done nothing in ${g.name} since ${g.hold.checked}`);
  delete g.hold.offered;
  g.hold.checked = iso(now());
  g.hold.until = iso(now() + teamRule(s, team).hold_hours * 3600e3);
  return 'extend';
});
export const dropHold = hold((g) => {
  g.hold.until = iso(0);
  return 'drop hold on';
});
export const handOver = hold((g, s, team, to, w, by) => {
  if (!w.teams[to]) refuse(`there is no team ${to}`);
  const rule = teamRule(s, to);
  const n = heldCount(w, s, to) + membersOf(w, g).filter((t) => t.status !== 'done').length;
  if (n > rule.max_held_tasks) refuse(`team ${to} would hold ${n} tasks, its limit is ${rule.max_held_tasks}`);
  g.hold = {
    team: to,
    by: who(by),
    from: team,
    offered: true,
    since: iso(now()),
    checked: iso(now()),
    until: iso(now() + s.holds.accept_handover_hours * 3600e3),
    epoch: g.hold.epoch + 1,
  };
  return `hand to team ${to}`;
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
// What a task must be before anyone works on it (settings: claim_needs). An answer nobody has copied in counts as missing.
const NEEDS = {
  is_a_task: (t) => t.facts?.type === 'Task' || 'is not a Task',
  ready: (t) => !!t.ready || 'is not marked ready',
  in_a_sprint: (t) => !!t.facts?.sprint || 'is not in a sprint',
  has_a_release: (t) => !!t.facts?.milestone || 'has no release',
};
export const unmet = (s, t) =>
  t.kind === 'review'
    ? []
    : (s.claim_needs?.needs || [])
        .map((n) => (NEEDS[n] || refuse(`the settings name an unknown need: ${n}`))(t))
        .filter((x) => x !== true);
// Before a sprint a task can be routed or held for a team. One agent is named only inside a sprint.
const namesOne = (s, f) => !(s.claim_needs?.may_be_set_before_a_sprint || FIELDS).includes(f);
const tooSoon = (s, t) => (s.claim_needs?.needs || []).includes('in_a_sprint') && NEEDS.in_a_sprint(t) !== true;
// Every reason a claim can be refused, in one place. Claiming by number and asking for work both use it.
function whyNot(w, s, me, t, branch) {
  const st = stateOf(t, s);
  const no = (kind, text) => ({ kind, text });
  if (st === 'done') return no('done', `${t.key} is done`);
  if ((st === 'claimed' && !isRestart(t, st, me, s)) || st === 'submitted')
    return no('held', `${t.key} is held by ${who(t.holder)} until ${t.until}`);
  const g = groupOf(w, t);
  const team = t.kind === 'work' && heldBy(g, s);
  if (team && teamOf(w, me) !== team)
    return no(
      `reserved by team ${team}`,
      `${t.key} is reserved by team ${team} (group ${g.name}) until ${g.hold.until}`,
    );
  const miss = Object.entries(routeOf(w, s, t)).filter(([f, c]) => !meets(w, me, f, c.value));
  if (miss.length)
    return {
      ...no(
        `needs ${miss.map(([f, c]) => `${f} ${c.value}`).join(', ')}`,
        `${t.key} needs ${miss.map(([f, c]) => `${f} ${c.value} (${c.via})`).join(', ')}`,
      ),
      miss: miss.map(([f, c]) => [f, c.value]),
    };
  const early = modeOf(s, t.repo, 'claim', w) === 'block' ? unmet(s, t) : [];
  if (early.length) return no(early[0], `${t.key} ${early.join(', ')}`);
  const clash =
    branch &&
    t.kind !== 'review' &&
    Object.values(w.tasks).find(
      (x) =>
        x.key !== t.key && x.repo === t.repo && x.branch === branch && ['claimed', 'submitted'].includes(stateOf(x, s)),
    );
  if (clash) return no('branch in use', `branch ${branch} belongs to ${clash.key}`);
  if (t.kind === 'review') {
    const work = w.tasks[keyOf({ ...t, kind: 'work' })];
    if (!work?.holder) return no('nothing to review', 'there is no work record to review');
    if (s.review.different_agent && idOf(w, work.holder) === idOf(w, me))
      return no('own work', 'the reviewer is the author (same agent)');
    if (s.review.different_session && work.holder.session === me.session)
      return no('own work', 'the reviewer is the author (same session)');
  }
}
const full = (w, s, me, key) => {
  const held = Object.values(w.tasks).filter(
    (t) => t.key !== key && t.holder?.instance === me.instance && stateOf(t, s) === 'claimed',
  );
  if (held.length >= s.limits.tasks_per_instance)
    refuse(`${me.instance} already holds ${held.map((t) => t.key).join(', ')}`);
};
function grant(w, s, me, old, branch) {
  const st = stateOf(old, s);
  const restart = isRestart(old, st, me, s);
  const from =
    (old.holder && ['lapsed', 'released'].includes(st)) || restart
      ? { holder: old.holder, head: old.head, branch: old.branch, why: restart ? 'restarted' : st, note: old.note }
      : undefined;
  const { head, pr, note, takenFrom, early, ...keep } = old;
  const missing = ['off', 'block'].includes(modeOf(s, old.repo, 'claim', w)) ? [] : unmet(s, old);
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
    const no = whyNot(w, s, me, t, task.branch);
    if (no) refuse(no.text);
    full(w, s, me, key);
    return grant(w, s, me, t, task.branch);
  }, me);
}
// "What can I take?" Work whose set facts this instance meets, best first, and what is missing for the rest.
export function workFor(w, s, me) {
  const mine = teamOf(w, me);
  const can = [],
    other = {},
    startRole = [];
  for (const t of Object.values(w.tasks)) {
    const st = stateOf(t, s);
    if (!['free', 'lapsed', 'released'].includes(st)) continue;
    const unsaid = (s.take.needs_set || []).filter((f) => !routeOf(w, s, t)[f]); // unset means nobody has said; "any" is an answer
    // The tool never hands out work that breaks the work rule, in any mode. In watch a claim by number still goes through.
    const early = modeOf(s, t.repo, 'claim', w) === 'off' ? [] : unmet(s, t);
    const no = !t.ready
      ? { kind: 'not ready' }
      : early.length
        ? { kind: early[0] }
        : whyNot(w, s, me, t) || (unsaid.length && { kind: `nobody has said the ${unsaid.join(' or ')}` });
    if (!no) {
      can.push(t);
      continue;
    }
    other[no.kind] = (other[no.kind] || 0) + 1;
    if (no.miss?.length === 1 && no.miss[0][0] === 'role') startRole.push({ key: t.key, role: no.miss[0][1] });
  }
  const set = (t) => Object.entries(routeOf(w, s, t)).filter(([, c]) => c.value !== 'any');
  const score = {
    named_for_me: (t) => (set(t).some(([f]) => f === 'agent' || f === 'instance') ? 0 : 1),
    held_by_my_team: (t) => (mine && heldBy(groupOf(w, t), s) === mine ? 0 : 1),
    urgent: (t) => (t.facts?.priority === 'P0' ? 0 : 1),
    rank: (t) => t.facts?.rank ?? Infinity,
    priority: (t) => t.facts?.priority || 'P9',
    milestone: (t) => t.facts?.milestone || '~',
    closest_fit: (t) => -set(t).length,
    newest: (t) => -Number(t.issue),
    oldest: (t) => t.readyAt || '~',
  };
  const cmp = (a, b) => (typeof a === 'number' ? (a === b ? 0 : a - b) : a.localeCompare(b, 'en', { numeric: true }));
  can.sort((a, b) => {
    for (const k of s.take.order) {
      const d = cmp(score[k](a), score[k](b));
      if (d) return d;
    }
    return a.key.localeCompare(b.key, 'en', { numeric: true });
  });
  return { can, other, startRole };
}
// Choosing and claiming are one step: a beaten push chooses again from the newest record.
export const take = (store, me) =>
  store.change((w) => {
    const s = store.s;
    full(w, s, me);
    const { can, other } = workFor(w, s, me);
    if (!can.length)
      refuse(
        `nothing here fits ${me.instance}. ${
          Object.entries(other)
            .map(([k, n]) => `${n} ${k}`)
            .join('; ') || 'No task is ready'
        }`,
      );
    const t = can[0];
    const branch =
      t.kind === 'review'
        ? t.branch
        : s.take.branch
            .replace('{role}', roleOf(me))
            .replace('{issue}', `${t.issue}${t.line ? `-${t.line.replace(/\//g, '-')}` : ''}`);
    return grant(w, s, me, t, branch);
  }, me);
// Submitting work opens its review as a task of its own, routed to the area's reviewer, so nobody has to remember to ask for one.
function openReview(w, s, r) {
  if (!s.review.open_on_submit || r.kind === 'review') return;
  const key = keyOf({ ...r, kind: 'review' });
  const old = w.tasks[key];
  if (old && ['claimed'].includes(stateOf(old, s))) return;
  const [pre, post] = s.roles.engineer.split('{area}');
  const role = roleOf(r.holder);
  const area =
    role.startsWith(pre) && role.endsWith(post)
      ? role.slice(pre.length, role.length - post.length)
      : r.facts?.areas?.length === 1 && r.facts.areas[0]; // the reviewer paired with whoever did the work
  const rec = {
    ...blank({ ...r, kind: 'review' }),
    epoch: old?.epoch || 0,
    branch: r.branch,
    reviewHead: r.head,
    facts: r.facts,
    ready: true,
    readyAt: iso(now()),
    route: area ? { role: { value: s.roles.reviewer.replace('{area}', area), by: 'pair rule', at: iso(now()) } } : {},
  };
  Object.defineProperty(r, 'also', { value: [rec], enumerable: false });
}
function withdrawReview(w, s, r) {
  // the head is about to change, so nobody should start reviewing the old one
  const old = w.tasks[keyOf({ ...r, kind: 'review' })];
  if (r.kind !== 'review' && old?.ready && stateOf(old, s) !== 'claimed')
    Object.defineProperty(r, 'also', { value: [{ ...old, ready: false }], enumerable: false });
}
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
  r.until = iso(now() + s.lease.review_hold_hours * 3600e3);
  openReview(w, s, r);
  return 'submit';
});
export const reopen = step((r, s, _, w) => {
  r.status = 'claimed';
  r.until = untilLease(s);
  withdrawReview(w, s, r);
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
// What still keeps the checks from refusing: the date, and what the record itself has to show by then. Empty means they refuse.
export function untilBlock(s, w) {
  const b = s.gates.then_block;
  if (!b) return ['no date is set'];
  const done = Object.values(w.tasks).filter((t) => t.status === 'done' && t.holder);
  const machines = new Set(done.map((t) => t.holder.machine)).size;
  return [
    now() < Date.parse(b.from) && `it is not ${b.from} yet`,
    done.length < b.finished_tasks && `${done.length} of ${b.finished_tasks} tasks finished under a claim`,
    machines < b.on_machines && `finished on ${machines} of ${b.on_machines} machines`,
  ].filter(Boolean);
}
// A repository with its own value keeps it. Otherwise watch and warn turn into block by themselves once untilBlock is empty.
export function modeOf(s, repo, gate, w) {
  const own = s.gates.repos[repo]?.[gate];
  if (own) return own;
  const mode = s.gates.default[gate];
  return ['watch', 'warn'].includes(mode) && w && !untilBlock(s, w).length ? 'block' : mode;
}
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

export function table(w, s) {
  const cell = (v) => String(v ?? '').replace(/[|\n\r]/g, ' ');
  const order = ['claimed', 'submitted', 'reserved', 'routed'];
  let open = 0;
  const rows = Object.values(w.tasks)
    .map((t) => ({ t, level: levelOf(w, s, t) }))
    .filter(({ level }) => (level === 'open' ? (open++, false) : level !== 'done'))
    .sort(
      (a, b) =>
        order.indexOf(a.level) - order.indexOf(b.level) || a.t.key.localeCompare(b.t.key, 'en', { numeric: true }),
    )
    .map(({ t, level }) => {
      const h = ['claimed', 'submitted'].includes(level) ? t.holder : null;
      const g = groupOf(w, t);
      const c = routeOf(w, s, t);
      const team = heldBy(g, s);
      const at = (f, actual) => (h ? actual : c[f] ? c[f].value : 'open');
      return `| ${[t.key, level, at('role', h && roleOf(h)), h ? team || teamOf(w, h) || 'none' : team || at('team'), at('office', h?.office), at('machine', h?.machine), at('account', h?.account), h ? h.agentName : c.agent?.value || 'open', h ? h.instance : c.instance?.value || 'open', g?.name || '', h ? t.branch : '', h ? t.until : team ? g.hold.until : ''].map(cell).join(' | ')} |`;
    });
  const wait = untilBlock(s, w);
  const blockLine = wait.length
    ? `The checks do not refuse yet: ${wait.join('; ')}.`
    : 'The checks refuse, except where a repository has its own setting.';
  return `# Who has what\n\nMade from the record by assign.mjs. Do not edit. Only claimed tasks may be worked on. "open" means nobody has said. A claim or hold whose time has passed is free.\n\n${open} more tasks are fully open. ${blockLine}\n\n| Task | Level | Role | Team | Office | Machine | Account | Agent | Instance | Group | Branch | Good until (UTC) |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n${rows.join('\n')}\n`;
}

// ---------- command line ----------
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = {};
  for (let i = 0; i < rest.length; i += 2) a[rest[i].replace(/^--/, '')] = rest[i + 1];
  const s = loadSettings();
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
  const pairs = (x) =>
    Object.fromEntries(
      (x || '')
        .split(',')
        .filter(Boolean)
        .map((p) => p.split('=')),
    );
  const list = (a.issues || a.issue || '')
    .split(',')
    .filter(Boolean)
    .map((issue) => ({ repo: a.repo, issue }));
  const bundle = { name: a.group, repo: a.repo, epic: a.epic, tasks: list };
  const brief = (r) => ({
    attempts: r.attempts,
    unchanged: r.same || undefined,
    group: r.rec.name,
    team: r.rec.hold?.team,
    until: r.rec.hold?.until,
    tasks: (r.recs || [r.rec]).filter((x) => x.key).map((x) => x.key),
  });
  try {
    let out;
    if (cmd === 'mint') {
      out = mintIdentity(a);
      if (a.out) writeFileSync(a.out, JSON.stringify(out));
    } else if (cmd === 'claim') {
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
    } else if (cmd === 'take') {
      const r = await take(store(), me());
      out = {
        claimed: r.rec.key,
        epoch: r.rec.epoch,
        branch: r.rec.branch,
        instance: r.rec.holder.instance,
        until: r.rec.until,
        attempts: r.attempts,
        early: r.rec.early,
      };
    } else if (cmd === 'next') {
      const w = store().read();
      seat(w, s, me());
      const f = workFor(w, s, me());
      out = {
        team: teamOf(w, me()) || 'none yet',
        you_can_take: f.can.slice(0, 5).map((t) => ({ task: t.key, title: t.facts?.title, level: levelOf(w, s, t) })),
        of: f.can.length,
        if_started_as: f.startRole.slice(0, 5),
        not_for_you: f.other,
      };
    } else if (cmd === 'start') {
      // For a harness with no start hook, such as Codex. The hook does the same thing for Claude Code.
      const dir = stateDir(s);
      const login = `${a.harness || 'other'}:${a.login || process.env.CODEX_HOME || 'default'}`;
      const office = officeAt(process.cwd(), s);
      const r = await start(store(), {
        key: machineKey(dir),
        login,
        office,
        profile: a.profile,
        name: a.name,
        version: versionOf(a.profile, office ? [join(office.root, '.claude')] : []),
        session: a.session || refuse('start needs the session id: --session'),
      }, machineValue(s, 'office_registry'));
      writeFileSync(a.out || refuse('start needs a file for the identity: --out'), JSON.stringify(r.me));
      out = { ...r.me, attempts: r.attempts };
    } else if (cmd === 'roster') {
      console.log(rosterTable(store().read(), s));
      process.exit(0);
    } else if (['register', 'team', 'take-over', 'same-agent', 'leave'].includes(cmd)) {
      const S = store();
      const ids = (a.agent || '').split(',').filter(Boolean);
      const { name, profile, machine, account, office } = a;
      const r = await {
        register: () =>
          ids.length || name || profile
            ? enroll(S, me(), a.team || refuse('say which team: --team'), {
                ids,
                name,
                profile,
                machine,
                account,
                office,
              })
            : register(S, me(), { team: a.team }),
        team: () => team(S, me(), a.team, { addManager: a['add-manager'] }),
        'take-over': () => takeOver(S, me(), a.team),
        'same-agent': () => sameAgent(S, me(), a.agent, a['same-as']),
        leave: () => leave(S, me(), a.agent),
      }[cmd]();
      out = {
        attempts: r.attempts,
        unchanged: r.same || undefined,
        ...(r.rec?.type === 'team'
          ? { team: r.rec.name, managers: r.rec.managers, epoch: r.rec.epoch }
          : {
              agents: (r.recs?.length ? r.recs : [r.rec])
                .filter((x) => x?.type === 'agent' && !x.drop)
                .map((x) => x.id),
              team: r.rec?.team,
              asks: r.rec?.asks,
            }),
      };
    } else if (cmd === 'route')
      out = brief(
        await route(store(), me(), a.group ? { group: a.group } : { tasks: list }, pairs(a.set), {
          replace: pairs(a.replace),
          except: a.except === 'yes',
          ready: a.ready && a.ready === 'yes',
        }),
      );
    else if (cmd === 'sync') out = brief(await sync(store(), me(), JSON.parse(readFileSync(a.file, 'utf8'))));
    else if (cmd === 'group') out = brief(await group(store(), me(), bundle));
    else if (cmd === 'reserve') out = brief(await reserve(store(), me(), a.team, bundle));
    else if (['extend', 'drop-hold', 'hand-over'].includes(cmd))
      out = brief(
        await { extend: extendHold, 'drop-hold': dropHold, 'hand-over': handOver }[cmd](store(), me(), a.group, a.to),
      );
    else if (['renew', 'submit', 'release', 'finish', 'reopen'].includes(cmd))
      out = (await { renew, submit, release, finish, reopen }[cmd](store(), me(), keyOf(task), Number(a.epoch), a)).rec;
    else if (cmd === 'table') {
      console.log(table(store().read(), s));
      process.exit(0);
    } else if (cmd === 'check-merge') {
      const w = modeOf(s, a.repo, 'merge') === 'off' ? null : store().read();
      const mode = modeOf(s, a.repo, 'merge', w);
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
    } else
      refuse(
        'commands: start register team take-over same-agent leave roster mint next take claim renew submit reopen release finish route sync group reserve extend drop-hold hand-over table check-merge',
      );
    console.log(JSON.stringify(out));
  } catch (e) {
    console.error(
      `${e instanceof Refused ? 'REFUSED' : 'ERROR'}: ${e.message}${e.attempts ? ` [try ${e.attempts}]` : ''}`,
    );
    process.exitCode = e instanceof Refused ? 1 : 2;
  }
}
