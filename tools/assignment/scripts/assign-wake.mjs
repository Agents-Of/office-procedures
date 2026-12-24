// assign-wake.mjs: which notifications of a shared GitHub account wake one agent instance.
import { execFileSync } from 'node:child_process';
// Ruling (operator, 2026-12-23): agent instances do not hold GitHub accounts. Identity is the wake key, the instance's
// durable name, carried as the label agent:<wake key>. An agent may read the notification stream of an account it can log in as, and keep only
// the items that assign it. It never claims an account of its own. This module is the filter; it does not assign anything.

const LABEL_PREFIX = 'agent:';
const SESSION = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const API = 'https://api.github.com/';
const ISSUE_OR_PULL = /^repos\/[\w.-]+\/[\w.-]+\/(issues|pulls)\/\d+$/;

// The label that names one wake key. The key is the durable instance name (docs/wake-protocol.md), not a session
// id, which changes on restart or account switch. Letters, digits, hyphens and underscores only, so a colon, a space, a
// dot or a path separator can never make one key's label match another's or leave the state folder.
export const sessionLabel = (session) => {
  if (typeof session !== 'string' || !SESSION.test(session)) throw new Error('the wake key is not valid');
  return `${LABEL_PREFIX}${session}`;
};

// A label is a string or an object with a name. Anything else is malformed, not silently empty.
const labelNames = (subject, at) => {
  if (!Array.isArray(subject.labels)) throw new Error(`notification ${at} has no label list`);
  return subject.labels.map((label) => {
    const name = typeof label === 'string' ? label : label && typeof label.name === 'string' ? label.name : null;
    if (name === null) throw new Error(`notification ${at} has a label without a name`);
    return name;
  });
};

// Every item is checked before any is matched. A list with one malformed item yields no match at all. Only an assign
// item needs labels: a live notification carries none, and the reader resolves them before this filter runs.
const checkItem = (reasons) => (item, at) => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`notification ${at} is not an object`);
  if (typeof item.reason !== 'string') throw new Error(`notification ${at} has no reason`);
  if (!item.subject || typeof item.subject !== 'object') throw new Error(`notification ${at} has no subject`);
  if (reasons.includes(item.reason)) labelNames(item.subject, at);
};

// Pure: no I/O. Returns the items that assign this instance: reason exactly "assign", and the instance's label exactly.
// reasons is wake.reasons from the settings (wakeReasons); without it, only "assign" wakes, as before the setting.
export const filterWake = (items, session, reasons = ['assign']) => {
  const want = sessionLabel(session);
  if (!Array.isArray(items)) throw new Error('the notification list is not an array');
  items.forEach(checkItem(reasons));
  return items.filter(
    (item) => reasons.includes(item.reason) && labelNames(item.subject, '').includes(want),
  );
};

// Which notification reasons wake an instance: wake.reasons in config/assignment.json. A missing, empty or malformed
// list is refused, never defaulted. Each reason is a plain word, as GitHub names them (assign, review_requested).
export const wakeReasons = (settings) => {
  const reasons = settings?.wake?.reasons;
  if (!Array.isArray(reasons) || reasons.length === 0 || !reasons.every((r) => typeof r === 'string' && /^[a-z_]+$/.test(r)))
    throw new Error('the settings name no valid wake.reasons (a list of notification reasons)');
  return reasons;
};

// The endpoint is a setting: wake.endpoint in config/assignment.json. Refused when missing or not a plain API path.
export const wakeEndpoint = (settings) => {
  const endpoint = settings?.wake?.endpoint;
  if (typeof endpoint !== 'string' || !/^[A-Za-z0-9/_.?=&-]+$/.test(endpoint))
    throw new Error('the settings name no wake endpoint');
  return endpoint;
};

// The helper is the machine's own github_helper (state/assign/machine.json), never a value in this folder. A helper that
// starts with git is refused, as in assign-github.mjs: the record and the wake read go through the wrapper that runs gh.
export const helperOf = (machine) => {
  const helper = machine?.github_helper;
  if (!Array.isArray(helper) || helper.length === 0 || !helper.every((x) => typeof x === 'string' && x.length > 0))
    throw new Error('the machine file names no GitHub helper');
  if (/^git(\.exe)?$/i.test(helper[0])) throw new Error('a helper that starts with git is refused');
  return helper;
};

// The API path of a notification's issue or pull request, for its labels. A pull request's labels are read from its
// issue. A subject URL that is not an issue or pull request on api.github.com is refused.
export const issuePathOf = (url) => {
  const path = typeof url === 'string' && url.startsWith(API) ? url.slice(API.length) : null;
  if (path === null || !ISSUE_OR_PULL.test(path)) throw new Error('the subject has no issue or pull request URL');
  return path.replace(/\/pulls\//, '/issues/');
};

// One call through the helper, with no shell: the arguments are passed as an array and never interpreted.
const callHelper = (helper, args, cwd, seconds) => {
  const [cmd, ...first] = helper;
  try {
    return execFileSync(cmd, [...first, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: seconds * 1000,
      maxBuffer: 1 << 26,
    });
  } catch (e) {
    return Object.assign(new Error('the GitHub read failed'), {
      stderr: `${e.stderr || ''}${e.stdout || ''}`.trim() || e.message,
    });
  }
};

// Reads the notification stream through the helper, as `<helper> api <endpoint>`. Then, for each assign item, a second
// read of its subject through the same helper resolves the labels, and only then is the pure filter run. A failed label
// read refuses the whole wake; it never matches.
export const readWake = ({ helper, endpoint, session, cwd, seconds = 30, reasons = ['assign'] }) => {
  const first = callHelper(helper, ['api', endpoint], cwd, seconds);
  if (first instanceof Error) throw Object.assign(new Error('the notification read failed'), { stderr: first.stderr });
  const items = JSON.parse(first);
  if (!Array.isArray(items)) throw new Error('the notification list is not an array');
  const resolved = items.map((item, at) => {
    if (!item || typeof item !== 'object' || !reasons.includes(item.reason)) return item;
    const path = issuePathOf(item.subject?.url);
    const body = callHelper(helper, ['api', path], cwd, seconds);
    if (body instanceof Error) throw Object.assign(new Error(`label read failed for notification ${at}`), { stderr: body.stderr });
    const parsed = JSON.parse(body);
    if (!parsed || !Array.isArray(parsed.labels)) throw new Error(`label read for notification ${at} has no label list`);
    return { ...item, subject: { ...item.subject, labels: parsed.labels } };
  });
  return filterWake(resolved, session, reasons);
};
