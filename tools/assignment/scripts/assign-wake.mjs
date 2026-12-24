// assign-wake.mjs: which notifications of a shared GitHub account wake one agent session.
// Ruling (operator, 2026-12-23): agent instances do not hold GitHub accounts. Identity is the session identifier, carried
// as the label agent:<session id>. An agent may read the notification stream of an account it can log in as, and keep only
// the items that assign it. It never claims an account of its own. This module is the filter; it does not assign anything.

const LABEL_PREFIX = 'agent:';
const SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/;

// The label that names one session. A value that is not a plain identifier is refused, so a colon or a space can never
// make one session's label match another's.
export const sessionLabel = (session) => {
  if (typeof session !== 'string' || !SESSION.test(session)) throw new Error('the session identifier is not valid');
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

// Every item is checked before any is matched. A list with one malformed item yields no match at all.
const checkItem = (item, at) => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`notification ${at} is not an object`);
  if (typeof item.reason !== 'string') throw new Error(`notification ${at} has no reason`);
  if (!item.subject || typeof item.subject !== 'object') throw new Error(`notification ${at} has no subject`);
  labelNames(item.subject, at);
};

// Returns the items that assign this session: reason exactly "assign", and the session's label exactly, in the subject.
export const filterWake = (items, session) => {
  const want = sessionLabel(session);
  if (!Array.isArray(items)) throw new Error('the notification list is not an array');
  items.forEach(checkItem);
  return items.filter(
    (item) => item.reason === 'assign' && labelNames(item.subject, '').includes(want),
  );
};
