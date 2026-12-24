// assign-roster.mjs: who the agents are, which team each is on and who manages it. Same record as the claims, same write step.
// Agents keep this themselves. An agent registers itself by starting, a manager registers the agents under it, and both
// describe one record. Nobody types a machine, account or office alias: the record hands them out. Design: docs/workforce/agent-assignment.md.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const now = () => (process.env.ASSIGN_NOW ? Number(process.env.ASSIGN_NOW) : Date.now());
export const iso = (ms) => new Date(ms).toISOString();
export const short = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 10);
export class Refused extends Error {}
export const refuse = (m) => {
  throw new Refused(m);
};
export const okName = (n, what = 'group') =>
  /^[a-z0-9][a-z0-9-]{0,60}$/.test(n || '') ? n : refuse(`a ${what} name uses a to z, 0 to 9 and hyphens`);
export const who = (h) => `${h.agentName} (${h.instance})`;
const slug = (x) =>
  String(x || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

// ---------- identity ----------
// Made when a session starts, never typed by an agent. A new process gets a new instance, even in a resumed session.
export function mintIdentity({ machine, account, office, agent, agentName, profile, session }) {
  for (const [k, v] of Object.entries({ machine, account, agent, profile, session }))
    if (!v) refuse(`identity has no ${k}`);
  return {
    machine,
    account,
    office,
    agent,
    agentName: agentName || agent,
    profile,
    session: short(session),
    born: now(),
    instance: `${machine}-${account}-${randomBytes(4).toString('hex')}`,
  };
}
// A helper agent started inside a session gets its own instance under its parent, so ten agents in one session stay ten.
export const childIdentity = (parent, { agent, agentName, profile, runId }) => ({
  ...parent,
  parent: parent.agent,
  born: now(),
  agent: agent || `ag-${short(`${parent.agent}|${profile}`)}`,
  agentName: agentName || profile,
  profile,
  instance: `${parent.instance}.${short(runId).slice(0, 6)}`,
});
export const roleOf = (me) => me.profile.split('@')[0];

// ---------- one record per agent ----------
// An agent has one fixed id. Other ids it has gone by, for example the one it made up before its manager listed it, are in aka.
export const agentById = (w, id) => id && (w.agents[id] || Object.values(w.agents).find((a) => a.aka?.includes(id)));
export const idOf = (w, me) => agentById(w, me.agent)?.id || me.agent;
export function teamOf(w, me) {
  // A helper is on the team of the agent that started it, so a manager never has to list helpers.
  return agentById(w, me.agent)?.team || (me.parent && agentById(w, me.parent)?.team);
}
const listsManager = (w, t, id) => t.managers.some((m) => (agentById(w, m)?.id || m) === id); // an old id still counts
export const manages = (w, me, team) => !me.parent && !!w.teams[team] && listsManager(w, w.teams[team], idOf(w, me));
export const teamRule = (s, team) => ({ ...s.teams.default, ...s.teams.per_team?.[team] });
const PLACE = ['machine', 'account', 'office'];
// Do two descriptions fit one agent? The profile decides where both give one, otherwise the name. No known place may differ.
const alike = (a, b) =>
  PLACE.every((f) => !a[f] || !b[f] || a[f] === b[f]) &&
  (a.profile && b.profile ? a.profile === b.profile : !!slug(a.name) && slug(a.name) === slug(b.name));
const describe = (a) => ({ name: a.name, profile: a.profile, ...a.expected, ...(a.self || {}) });
const seenAt = (a) => Date.parse(a?.seen || a?.listed?.at || 0);

// Put the asking agent in the record: find its entry, join the one its manager made, or make a new one. Returns the entry
// when it has to be written. An agent nobody has listed gets an entry with no team, and can still ask for open work.
export function seat(w, s, me) {
  if (!me?.agent) return;
  const self = { profile: roleOf(me), machine: me.machine, account: me.account, office: me.office };
  let a = agentById(w, me.agent);
  let fresh = !a;
  if (!a || !a.self) {
    const waiting = Object.values(w.agents).filter((x) => !x.self);
    const team = me.parent && teamOf(w, me);
    // A registry id that is this very session, or the id itself, settles it. Otherwise exactly one waiting entry has to fit.
    const exact = waiting.filter((x) => x.id === me.agent || (!me.parent && short(x.id) === me.session));
    const like = exact.length
      ? exact
      : waiting.filter((x) => alike(describe(x), { name: me.agentName, ...self }) && (!me.parent || x.team === team));
    if (like.length === 1) {
      a = { ...like[0] };
      if (a.id !== me.agent) a.aka = [...new Set([...(a.aka || []), me.agent])];
      fresh = true;
    } else if (!a) {
      a = { type: 'agent', id: me.agent, name: me.agentName, ...(like.length && { maybe: like.map((x) => x.id) }) };
    }
  }
  const stale = now() - Date.parse(a.seen || 0) >= s.roster.seen_every_minutes * 60e3;
  const moved = JSON.stringify(a.self) !== JSON.stringify(JSON.parse(JSON.stringify(self)));
  if (!fresh && !stale && !moved) return;
  // Where it runs comes from the agent. Which team it is on comes from the manager. Neither overwrites the other.
  a = { ...a, ...(me.parent && { parent: me.parent }), self, seen: iso(now()), instance: me.instance };
  w.agents[a.id] = a;
  return a;
}

// ---------- where a session runs ----------
// Everything the tool keeps on a machine is in the office state folder (setting local.state_dir). Nothing goes in the user's home.
export const stateDir = (s) => process.env.ASSIGN_HOME || resolve(root, s.local.state_dir);
// The authorised GitHub helper of this machine, from its own config: a command that takes gh's arguments, such as the office
// wrapper. A raw git credential is never used: a helper that starts with git is refused.
export function githubHelper(s) {
  const f = process.env.ASSIGN_HOME
    ? join(process.env.ASSIGN_HOME, 'machine.json')
    : resolve(root, s.local.machine_config);
  const own = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).github_helper : null;
  if (Array.isArray(own) && own.length && own.every((x) => typeof x === 'string' && x)) {
    if (own[0] === 'git') return refuse(`a raw git credential is not used: set github_helper in ${s.local.machine_config} to a command that takes gh's arguments`);
    return own;
  }
  return refuse(`no GitHub helper is named for this machine: set github_helper in ${s.local.machine_config}`);
}
// A value this machine names in its own file (the machine_config file in the state folder). Nothing is defaulted from the user's home folder.
export function machineValue(s, key) {
  const f = process.env.ASSIGN_HOME ? join(process.env.ASSIGN_HOME, 'machine.json') : resolve(root, s.local.machine_config);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8'))[key] : undefined;
}
// The id the operating system gave this machine, so every checkout on it is one machine. Only a hash of it is used.
function osId() {
  const run = (...a) => execFileSync(a[0], a.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    if (process.platform === 'win32')
      return /MachineGuid\s+REG_SZ\s+(\S+)/.exec(
        run('reg.exe', 'query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'),
      )[1];
    if (process.platform === 'darwin')
      return /IOPlatformUUID" = "([^"]+)/.exec(run('ioreg', '-rd1', '-c', 'IOPlatformExpertDevice'))[1];
    return readFileSync('/etc/machine-id', 'utf8').trim();
  } catch {
    return '';
  }
}
export function machineKey(dir) {
  const id = process.env.ASSIGN_HOME ? '' : osId(); // a state folder of its own stands for a machine of its own, in tests
  return id ? createHash('sha256').update(`${id}|${hostname()}`).digest('hex') : localKey(dir);
}
// Where the system has no id: one random key, made on first use and kept in the state folder.
export function localKey(home) {
  mkdirSync(home, { recursive: true });
  const f = join(home, 'key');
  try {
    writeFileSync(f, randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 }); // two first sessions: one file wins
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  for (let i = 0; i < 50; i++) {
    const k = readFileSync(f, 'utf8').trim();
    if (k.length === 32) return k;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); // the other session is still writing it
  }
  throw new Error(`${f} is not a key`);
}
export const flat = (p) => {
  const x = String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/$/, '');
  return /^[a-z]:/i.test(x) ? x.toLowerCase() : x; // one spelling for Windows and other paths
};
// The office is the nearest checkout around this folder that belongs to an office organization. Its worktrees are the same office.
export function officeAt(cwd, s) {
  for (let d = resolve(cwd || '.'); ; d = dirname(d)) {
    if (existsSync(join(d, '.git')))
      try {
        const git = (...a) =>
          execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const repo = git('config', '--get', 'remote.origin.url')
          .replace(/\.git$/, '')
          .split(/[/:]/)
          .slice(-2)
          .join('/');
        if (s.identity.office_owners.includes(repo.split('/')[0]))
          return { root: d, folder: flat(realpathSync(resolve(d, git('rev-parse', '--git-common-dir')))), repo };
      } catch {
        // a checkout with no origin is not an office
      }
    if (dirname(d) === d) return null;
  }
}
// The profile's version is a hash of its file, so a changed profile shows without anyone counting.
export function versionOf(profile, dirs) {
  for (const d of dirs) {
    const f = join(d, 'agents', `${profile}.md`);
    if (/^[\w.-]+$/.test(profile || '') && existsSync(f)) return short(readFileSync(f)).slice(0, 6);
  }
  return '0';
}
const nextAlias = (used, letter) => {
  const taken = new Set(used);
  for (let i = 1; ; i++) if (!taken.has(letter + i)) return letter + i;
};

// A session starts: the record gives this machine, login folder and office their aliases, or finds the ones they have,
// and the agent gets its entry. The first start of all reads the first roster from the office registry this machine
// names (office_registry). Nothing is seeded from the tool itself; with no registry named, that first start refuses.
// seedFrom: an office folder, or null to skip the roster (tests only).
export function start(store, { key, login, office, profile, name, version, session }, seedFrom) {
  const s = store.s;
  let me;
  return store.change((w) => {
    const recs = [];
    if (!Object.keys(w.teams).length && !Object.keys(w.agents).length && seedFrom !== null) {
      if (!seedFrom)
        refuse(`no office registry is configured, so the first roster cannot be read: set office_registry in ${s.local.machine_config}`);
      for (const r of seed(seedFrom)) {
        w[r.type === 'team' ? 'teams' : 'agents'][r.type === 'team' ? r.name : r.id] = r;
        recs.push(r);
      }
    }
    const all = Object.values(w.machines);
    const h = (x) => short(`${key}|${x}`);
    const old = all.find((m) => m.key === h('machine'));
    const m = structuredClone(
      old || {
        type: 'machine',
        machine: nextAlias(Object.keys(w.machines), 'm'),
        key: h('machine'),
        accounts: {},
        offices: {},
        at: iso(now()),
      },
    );
    let grew = !old;
    const find = (list, hash, letter, more) => {
      const got = Object.entries(m[list]).find(([, v]) => v.key === hash);
      if (got) return got[0];
      const alias = nextAlias(
        [...all, m].flatMap((x) => Object.keys(x[list])),
        letter,
      );
      m[list][alias] = { key: hash, ...more };
      grew = true;
      return alias;
    };
    const account = find('accounts', h(`login|${login}`), 'a');
    const place = office && find('offices', h(`office|${office.folder}`), 'o', { repo: office.repo });
    me = mintIdentity({
      machine: m.machine,
      account,
      office: place || undefined,
      agent: `ag-${short(`${key}|${place || ''}|${profile || 'none'}`)}`,
      agentName: name || profile || 'unnamed',
      profile: `${profile || 'none'}@${version || '0'}`,
      session,
    });
    if (grew) recs.push((w.machines[m.machine] = m));
    const a = seat(w, s, me);
    if (a) recs.push(a);
    return { recs, rec: a, me, same: !recs.length, msg: `start ${me.instance}` };
  });
}

// ---------- the first roster ----------
// The office folder holds config/assignment-roster.json (the teams and where each fact was read) and the worker registry
// it names. The people come from that registry itself.
export function seed(from) {
  const plan = JSON.parse(readFileSync(join(from, 'config', 'assignment-roster.json'), 'utf8'));
  const reg = JSON.parse(readFileSync(join(from, plan.registry), 'utf8'));
  const at = iso(now());
  const listed = (source) => ({ by: 'first roster', at, source });
  const ids = { owner: reg.ownerCanonicalId };
  const agents = [
    { type: 'agent', id: reg.ownerCanonicalId, name: reg.owner, listed: listed(plan.registry) },
    ...reg.workers.map((x) => {
      ids[x.key] = x.canonicalId || x.key.replace(':', '-');
      return { type: 'agent', id: ids[x.key], name: x.displayName, harness: x.harness, listed: listed(plan.registry) };
    }),
  ];
  const teams = plan.teams.map((t) => ({
    type: 'team',
    name: okName(t.name, 'team'),
    managers: t.managers.map((k) => ids[k] || refuse(`the first roster names ${k}, which is not in ${plan.registry}`)),
    epoch: 1,
    listed: listed(t.source),
  }));
  for (const t of plan.teams)
    for (const a of agents)
      if (
        !a.team &&
        (t.managers.some((k) => ids[k] === a.id) || (t.members === 'rest-of-registry' && !managesAny(teams, a.id)))
      )
        a.team = t.name;
  return [...teams, ...agents];
}
const managesAny = (teams, id) => teams.some((t) => t.managers.includes(id));

// ---------- teams, kept by their managers ----------
// live: a manager was seen lately. gone: none was. none: the team never had one. Gone and none can be taken over by an agent.
export function managerState(w, s, team) {
  const t = w.teams[team];
  if (!t.managers.length) return { state: 'none', since: t.listed?.at || t.at };
  const last = Math.max(...t.managers.map((id) => seenAt(agentById(w, id))), Date.parse(t.since || 0));
  const gone = now() - last > s.teams.manager_gone_after_hours * 3600e3;
  return { state: gone ? 'gone' : 'live', since: iso(last) };
}
const names = (w, ids) => ids.map((id) => `${agentById(w, id)?.name || 'unknown'} (${id})`).join(', ') || 'nobody';
const mayManage = (s, me) => {
  if (me.parent) refuse(`${who(me)} is a helper. The agent that started it manages the team`);
  if (s.teams.manager_profiles.length && !s.teams.manager_profiles.includes(roleOf(me)))
    refuse(`profile ${roleOf(me)} may not manage a team (settings: teams.manager_profiles)`);
};
const mine = (w, me, team) => {
  const t = w.teams[team] || refuse(`there is no team ${team}. An agent starts one with: team --team ${team}`);
  if (!manages(w, me, team)) refuse(`${who(me)} does not manage team ${team}. ${names(w, t.managers)} does`);
  return structuredClone(t);
};
// Start a team and manage it, or add a second manager to one of your own.
export const team = (store, me, name, { addManager } = {}) =>
  store.change((w) => {
    if (w.teams[name]) {
      const t = mine(w, me, name);
      if (!addManager) return { rec: t, same: true };
      const a = agentById(w, addManager) || refuse(`agent ${addManager} is not registered`);
      if (a.parent) refuse(`${a.id} is a helper and cannot manage a team`);
      if (listsManager(w, t, a.id)) return { rec: t, same: true };
      t.managers.push(a.id);
      return { rec: t, msg: `team ${name} also managed by ${a.id}, by ${me.instance}` };
    }
    mayManage(store.s, me);
    okName(name, 'team');
    const a = { ...agentById(w, me.agent) };
    const t = { type: 'team', name, managers: [a.id], epoch: 1, by: who(me), at: iso(now()), since: iso(now()) };
    const joins = !a.team;
    if (joins) Object.assign(a, { team: name, teamBy: who(me), teamAt: iso(now()) });
    return { rec: t, recs: joins ? [t, a] : [t], msg: `team ${name} by ${me.instance}` };
  }, me);
// The manager has gone silent, or there never was one: another agent takes the team as it stands, holds included.
export const takeOver = (store, me, name) =>
  store.change((w) => {
    const s = store.s;
    const t = structuredClone(w.teams[name] || refuse(`there is no team ${name}`));
    if (manages(w, me, name)) return { rec: t, same: true };
    mayManage(s, me);
    const m = managerState(w, s, name);
    if (m.state === 'live') refuse(`team ${name} is managed by ${names(w, t.managers)}, last seen ${m.since}`);
    const a = { ...agentById(w, me.agent) };
    t.was = [{ managers: t.managers, lastSeen: m.since, state: m.state }, ...(t.was || [])].slice(0, 5);
    Object.assign(t, { managers: [a.id], epoch: t.epoch + 1, since: iso(now()), by: who(me) });
    const joins = !a.team;
    if (joins) Object.assign(a, { team: name, teamBy: who(me), teamAt: iso(now()) });
    return { rec: t, recs: joins ? [t, a] : [t], msg: `team ${name} taken over by ${me.instance} epoch ${t.epoch}` };
  }, me);
// A manager registers an agent under it: by id when it has one, otherwise by name or profile, with the place if it matters.
export const enroll = (store, me, name, { ids = [], ...d }) =>
  store.change((w) => {
    const s = store.s;
    mine(w, me, name);
    for (const [f, list] of [
      ['machine', Object.keys(w.machines)],
      ['account', Object.values(w.machines).flatMap((m) => Object.keys(m.accounts))],
      ['office', Object.values(w.machines).flatMap((m) => Object.keys(m.offices))],
    ])
      if (d[f] && !s.identity.allow_unlisted && !list.includes(d[f])) refuse(`${f} ${d[f]} is not in the record`);
    const blank = (id, n) => ({ type: 'agent', id, name: n });
    const recs = [];
    let found;
    if (ids.length)
      found = ids.map((id) => {
        const known = agentById(w, id);
        if (known) return known;
        if (!d.name && !d.profile) refuse(`agent ${id} is not registered. Give its name or profile to list it`);
        // The agent may have started already, under an id it made up. Then this is that agent, and the manager's id stays.
        const own = Object.values(w.agents).filter(
          (a) => a.self && !a.listed && !a.parent && (!a.team || a.team === name) && alike(describe(a), d),
        );
        if (own.length !== 1) return blank(id, d.name || d.profile);
        recs.push({ ...own[0], drop: true });
        return { ...own[0], id, name: d.name || own[0].name, aka: [...(own[0].aka || []), own[0].id] };
      });
    else {
      if (!d.name && !d.profile) refuse('say which agent: an id, a name or a profile');
      const like = Object.values(w.agents).filter(
        (a) => !a.parent && (!a.team || a.team === name) && alike(describe(a), d),
      );
      if (like.length > 1)
        refuse(`${like.length} agents fit that: ${like.map((a) => a.id).join(', ')}. Name the one you mean by its id`);
      found = [like[0] || blank(`ag-${randomBytes(5).toString('hex')}`, d.name || d.profile)];
    }
    for (const a of found) {
      if (a.team && a.team !== name && managerState(w, s, a.team).state === 'live')
        refuse(`${a.id} is on team ${a.team}, managed by ${names(w, w.teams[a.team].managers)}, who has to let it go`);
      const expected = Object.fromEntries(PLACE.filter((f) => d[f]).map((f) => [f, d[f]]));
      const next = {
        ...a,
        ...(!a.profile && d.profile && { profile: d.profile }),
        ...(Object.keys(expected).length && { expected }),
        listed: a.listed || { by: who(me), at: iso(now()) },
        ...(a.team !== name && { team: name, teamBy: who(me), teamAt: iso(now()) }),
      };
      delete next.asks;
      if (JSON.stringify(next) !== JSON.stringify(a)) recs.push(next);
    }
    return {
      recs,
      rec: recs.find((r) => !r.drop) || found[0],
      same: !recs.length,
      msg: `register ${found.map((a) => a.id).join(', ')} on team ${name} by ${me.instance}`,
    };
  }, me);
// An agent registers itself by starting. With a team it also asks that team's manager to take it on. It cannot join by itself.
export const register = (store, me, { team: name } = {}) =>
  store.change((w) => {
    const a = agentById(w, me.agent);
    if (!name || a.team === name) return { rec: a, same: true };
    if (!w.teams[name]) refuse(`there is no team ${name}`);
    if (a.asks === name) return { rec: a, same: true };
    return { rec: { ...a, asks: name }, msg: `${a.id} asks to join team ${name}, by ${me.instance}` };
  }, me);
// A sign of life, so a manager that only reads and directs is not taken for gone.
export const beat = (store, me) => store.change(() => ({ recs: [], msg: `seen ${me.instance}` }), me);
// Two entries turn out to be one agent. The work it holds stays its own, because both ids now lead to one entry.
export const sameAgent = (store, me, id, as) =>
  store.change((w) => {
    const [a, b] = [id, as].map((x) => agentById(w, x) || refuse(`agent ${x} is not registered`));
    if (a.id === b.id) return { rec: b, same: true };
    if (![a, b].some((x) => x.team && manages(w, me, x.team))) refuse(`${who(me)} manages neither ${a.id} nor ${b.id}`);
    for (const x of [a, b])
      if (x.team && !manages(w, me, x.team) && managerState(w, store.s, x.team).state === 'live')
        refuse(`${x.id} is on team ${x.team}, which ${who(me)} does not manage`);
    const newer = seenAt(a) > seenAt(b) ? a : b;
    const rec = {
      ...a,
      ...b,
      ...(newer.self && { self: newer.self, seen: newer.seen, instance: newer.instance }),
      team: b.team || a.team,
      aka: [...new Set([...(b.aka || []), ...(a.aka || []), a.id])],
    };
    delete rec.maybe;
    const recs = [rec, { ...a, drop: true }];
    for (const t of Object.values(w.teams))
      if (t.managers.includes(a.id))
        recs.push({ ...t, managers: [...new Set(t.managers.map((m) => (m === a.id ? b.id : m)))] });
    return { rec, recs, msg: `${a.id} is ${b.id}, by ${me.instance}` };
  }, me);
// A manager lets an agent go, or an agent leaves. Work it holds stays with it until the claim ends.
export const leave = (store, me, id) =>
  store.change((w) => {
    const a = { ...(agentById(w, id || me.agent) || refuse(`agent ${id} is not registered`)) };
    if (a.id !== idOf(w, me) && !(a.team && manages(w, me, a.team)))
      refuse(`${who(me)} does not manage the team of ${a.id}`);
    if (!a.team) return { rec: a, same: true };
    const t = w.teams[a.team];
    const recs = [a];
    if (t && listsManager(w, t, a.id))
      recs.push({ ...t, managers: t.managers.filter((m) => (agentById(w, m)?.id || m) !== a.id) });
    const from = a.team;
    delete a.team;
    return { rec: a, recs, msg: `${a.id} leaves team ${from}, by ${me.instance}` };
  }, me);
// What a manager should know when it starts: who asks to join, and teams nobody looks after.
export function forManager(w, s, me) {
  const agents = Object.values(w.agents);
  return {
    asking: agents
      .filter((a) => a.asks && manages(w, me, a.asks))
      .map((a) => ({ agent: a.id, name: a.name, team: a.asks })),
    unsure: agents
      .filter((a) => a.maybe?.some((id) => manages(w, me, agentById(w, id)?.team)))
      .map((a) => ({ agent: a.id, maybe: a.maybe })),
    unmanaged: Object.keys(w.teams)
      .map((n) => ({ team: n, ...managerState(w, s, n) }))
      .filter((x) => x.state !== 'live'),
  };
}
export function rosterTable(w, s) {
  const cell = (v) => String(v ?? '').replace(/[|\n\r]/g, ' ');
  const row = (x) => `| ${x.map(cell).join(' | ')} |`;
  const agents = Object.values(w.agents);
  const teams = Object.values(w.teams)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => {
      // The date a manager was last seen is shown, not "gone", because this file is only rebuilt when something changes.
      const m = managerState(w, s, t.name);
      return row([
        t.name,
        t.managers.map((id) => agentById(w, id)?.name || id).join(', ') || 'nobody: any manager agent can take it over',
        m.since,
        agents.filter((a) => a.team === t.name).length,
        agents
          .filter((a) => a.asks === t.name)
          .map((a) => a.id)
          .join(', '),
        t.by || t.listed?.source,
      ]);
    });
  const people = agents
    .sort(
      (a, b) =>
        (a.team || '~').localeCompare(b.team || '~') || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    )
    .map((a) => {
      const at = a.self || a.expected || {};
      const off = a.self && PLACE.filter((f) => a.expected?.[f] && a.expected[f] !== a.self[f]);
      return row([
        a.name,
        a.id,
        a.team || 'none',
        a.self?.profile || a.profile,
        at.machine,
        at.account,
        at.office,
        a.seen || 'never',
        off?.length
          ? `manager expected ${off.map((f) => `${f} ${a.expected[f]}`).join(', ')}`
          : a.maybe
            ? `may be ${a.maybe.join(' or ')}`
            : '',
      ]);
    });
  return `# Agents and teams\n\nMade from the record by assign.mjs. Do not edit. Agents register themselves by starting. Managers register the agents under them.\nA team whose manager was last seen more than ${s.teams.manager_gone_after_hours} hours ago can be taken over by another manager agent.\n\n| Team | Managed by | Manager last seen | Agents | Asking to join | From |\n|---|---|---|---|---|---|\n${teams.join('\n')}\n\n| Agent | Id | Team | Profile | Machine | Account | Office | Last seen | Note |\n|---|---|---|---|---|---|---|---|---|\n${people.join('\n')}\n`;
}
