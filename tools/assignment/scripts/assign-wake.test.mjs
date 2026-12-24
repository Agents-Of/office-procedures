// The wake filter: which notifications of a shared account wake one agent session. Every fixture is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterWake, helperOf, issuePathOf, readWake, sessionLabel, wakeEndpoint, wakeReasons } from './assign-wake.mjs';

const ME = 'sess-0001-invented';
const OTHER = 'sess-0002-invented';
const item = (over = {}) => ({
  id: 'n-1',
  reason: 'assign',
  subject: { title: 'Invented task', type: 'Issue', labels: [{ name: `agent:${ME}` }] },
  ...over,
});

test('a matching assign item wakes the session', () => {
  const hit = item({ id: 'n-match' });
  const out = filterWake([hit], ME);
  assert.deepEqual(out, [hit]);
});

test('a non-assign item with the same label does not wake the session', () => {
  const mention = item({ id: 'n-mention', reason: 'mention' });
  assert.deepEqual(filterWake([mention], ME), []);
});

test('an assign item for another session does not wake this session', () => {
  const other = item({ id: 'n-other', subject: { title: 'Invented task', type: 'Issue', labels: [`agent:${OTHER}`] } });
  assert.deepEqual(filterWake([other], ME), []);
});

test('a label that only starts with the session identifier does not match', () => {
  const longer = item({ id: 'n-prefix', subject: { title: 'x', type: 'Issue', labels: [`agent:${ME}-extra`] } });
  assert.deepEqual(filterWake([longer], ME), []);
});

test('an empty notification list returns nothing', () => {
  assert.deepEqual(filterWake([], ME), []);
});

test('a malformed item refuses the whole list and matches nothing', () => {
  const good = item({ id: 'n-good' });
  const noReason = { id: 'n-bad-1', subject: { labels: [`agent:${ME}`] } };
  const badLabels = { id: 'n-bad-2', reason: 'assign', subject: { labels: 'agent:' + ME } };
  const noSubject = { id: 'n-bad-3', reason: 'assign' };
  assert.throws(() => filterWake([good, noReason], ME), /notification 1 has no reason/);
  assert.throws(() => filterWake([badLabels], ME), /notification 0 has no label list/);
  assert.throws(() => filterWake([noSubject], ME), /notification 0 has no subject/);
  assert.throws(() => filterWake([null], ME), /notification 0 is not an object/);
});

test('a notification list that is not an array is refused', () => {
  assert.throws(() => filterWake({ items: [] }, ME), /not an array/);
});

test('a session identifier that is not a plain identifier is refused', () => {
  assert.throws(() => sessionLabel(''), /not valid/);
  assert.throws(() => sessionLabel('a:b'), /not valid/);
  assert.throws(() => sessionLabel('a b'), /not valid/);
  assert.equal(sessionLabel(ME), `agent:${ME}`);
});

// The wake key is the durable instance name, which survives a restart or an account switch, and instance names use
// underscores. Path separators, dots and colons stay refused.
test('an instance name with underscores is a valid wake key, and separators stay refused', () => {
  assert.equal(sessionLabel('EXAMPLE_INSTANCE_2'), 'agent:EXAMPLE_INSTANCE_2');
  assert.throws(() => sessionLabel('_leading'), /not valid/);
  assert.throws(() => sessionLabel('A_B/C'), /not valid/);
  assert.throws(() => sessionLabel('A_B..C'), /not valid/);
  assert.throws(() => sessionLabel('A_B:C'), /not valid/);
});

// A stub helper stands in for the wrapper. It answers only the exact arguments `api notifications`.
const stubHelper = (fixtures, want = 'api notifications') => {
  const dir = mkdtempSync(join(tmpdir(), 'wake-'));
  const stub = join(dir, 'stub.mjs');
  writeFileSync(
    stub,
    `if (process.argv.slice(2).join(' ') !== ${JSON.stringify(want)}) { console.error('unexpected arguments'); process.exit(3); }\n` +
      `console.log(${JSON.stringify(JSON.stringify(fixtures))});\n`,
  );
  return [process.execPath, stub];
};

test('the reader calls the helper with api and the endpoint, then keeps only the matching item', () => {
  const other = live('n-other', 'assign', 'https://api.github.com/repos/invented-org/invented-repo/issues/8');
  const hit = live('n-match', 'assign');
  const mention = live('n-mention', 'mention');
  const helper = stubMap({
    'api notifications': { body: [hit, mention, other] },
    [`api ${ISSUE_PATH}`]: { body: { labels: [{ name: `agent:${ME}` }] } },
    'api repos/invented-org/invented-repo/issues/8': { body: { labels: [{ name: `agent:${OTHER}` }] } },
  });
  const got = readWake({ helper, endpoint: 'notifications', session: ME, cwd: tmpdir() });
  assert.deepEqual(got.map((x) => x.id), ['n-match']);
});

test('a read the helper refuses throws and wakes nothing', () => {
  assert.throws(
    () => readWake({ helper: stubHelper([item()]), endpoint: 'other-endpoint', session: ME, cwd: tmpdir() }),
    /notification read failed/,
  );
});

test('the endpoint comes from settings, and a value that is not a plain API path is refused', () => {
  assert.equal(wakeEndpoint({ wake: { endpoint: 'notifications' } }), 'notifications');
  assert.throws(() => wakeEndpoint({}), /no wake endpoint/);
  assert.throws(() => wakeEndpoint({ wake: { endpoint: 'notifications; rm -rf x' } }), /no wake endpoint/);
});

// A live notification carries no labels: only a reason, an id and a subject with its API URL. Invented org and repo.
const ISSUE_URL = 'https://api.github.com/repos/invented-org/invented-repo/issues/7';
const ISSUE_PATH = 'repos/invented-org/invented-repo/issues/7';
const live = (id, reason, url = ISSUE_URL) => ({ id, reason, subject: { title: 'Invented task', type: 'Issue', url } });

// A stub helper that answers each exact argument line from a map. An unknown line exits 3; a failing line exits 1.
const stubMap = (map) => {
  const dir = mkdtempSync(join(tmpdir(), 'wake-'));
  const stub = join(dir, 'stub.mjs');
  writeFileSync(
    stub,
    `const map = ${JSON.stringify(map)};\n` +
      `const key = process.argv.slice(2).join(' ');\n` +
      `if (!(key in map)) { console.error('unexpected arguments'); process.exit(3); }\n` +
      `if (map[key].fail) { console.error('denied'); process.exit(1); }\n` +
      `console.log(JSON.stringify(map[key].body));\n`,
  );
  return [process.execPath, stub];
};

test('a live assign item with no labels key is matched after the reader resolves its labels', () => {
  const helper = stubMap({
    'api notifications': { body: [live('n-live', 'assign')] },
    [`api ${ISSUE_PATH}`]: { body: { labels: [{ name: `agent:${ME}` }] } },
  });
  const got = readWake({ helper, endpoint: 'notifications', session: ME, cwd: tmpdir() });
  assert.deepEqual(got.map((x) => x.id), ['n-live']);
});

test('the reader resolves labels only for assign items, and a resolved label for another session does not match', () => {
  // Only the issue path is in the map: a read for any other item would exit 3 and fail the whole call.
  const helper = stubMap({
    'api notifications': { body: [live('n-mention', 'mention'), live('n-other', 'assign')] },
    [`api ${ISSUE_PATH}`]: { body: { labels: [{ name: `agent:${OTHER}` }] } },
  });
  assert.deepEqual(readWake({ helper, endpoint: 'notifications', session: ME, cwd: tmpdir() }), []);
});

test('an assign item whose label read fails refuses the whole wake and matches nothing', () => {
  const helper = stubMap({
    'api notifications': { body: [live('n-denied', 'assign')] },
    [`api ${ISSUE_PATH}`]: { fail: true },
  });
  assert.throws(() => readWake({ helper, endpoint: 'notifications', session: ME, cwd: tmpdir() }), /label read failed/);
});

test('the pure filter refuses an assign item that has no labels yet, so unresolved labels never match', () => {
  assert.throws(() => filterWake([live('n-raw', 'assign')], ME), /has no label list/);
  assert.deepEqual(filterWake([live('n-raw', 'mention')], ME), []);
});

test('a subject that is not an issue or pull request URL on api.github.com is refused', () => {
  assert.equal(issuePathOf(ISSUE_URL), ISSUE_PATH);
  assert.equal(issuePathOf('https://api.github.com/repos/invented-org/invented-repo/pulls/9'), 'repos/invented-org/invented-repo/issues/9');
  assert.throws(() => issuePathOf('https://example.invalid/repos/a/b/issues/1'), /no issue or pull request URL/);
  assert.throws(() => issuePathOf('https://api.github.com/repos/a/b/commits/1'), /no issue or pull request URL/);
  assert.throws(() => issuePathOf(undefined), /no issue or pull request URL/);
});

test('the helper comes from the machine file, and a helper that starts with git is refused', () => {
  const h = ['powershell.exe', '-File', 'wrapper.ps1'];
  assert.deepEqual(helperOf({ github_helper: h }), h);
  assert.throws(() => helperOf({}), /no GitHub helper/);
  assert.throws(() => helperOf({ github_helper: ['git', 'status'] }), /starts with git/);
  assert.throws(() => helperOf({ github_helper: ['git.exe', 'api'] }), /starts with git/);
});

// Wake reasons are a setting. On 2026-12-24 a review request on a labelled pull request did not wake its reviewer,
// because only "assign" woke anyone. With review_requested listed, it does.
test('a review request on a labelled item wakes the instance only when its reason is listed', () => {
  const asked = item({ id: 'n-review', reason: 'review_requested' });
  assert.deepEqual(filterWake([asked], ME), []);
  assert.deepEqual(filterWake([asked], ME, ['assign', 'review_requested']).map((x) => x.id), ['n-review']);
  assert.deepEqual(filterWake([item({ id: 'n-mention', reason: 'mention' })], ME, ['assign', 'review_requested']), []);
});

test('the reader resolves labels for every listed reason, and only for those', () => {
  const helper = stubMap({
    'api notifications': { body: [live('n-review', 'review_requested'), live('n-mention', 'mention')] },
    [`api ${ISSUE_PATH}`]: { body: { labels: [{ name: `agent:${ME}` }] } },
  });
  const got = readWake({ helper, endpoint: 'notifications', session: ME, cwd: tmpdir(), reasons: ['assign', 'review_requested'] });
  assert.deepEqual(got.map((x) => x.id), ['n-review']);
});

test('the wake reasons come from settings, and a missing or malformed list is refused', () => {
  assert.deepEqual(wakeReasons({ wake: { reasons: ['assign', 'review_requested'] } }), ['assign', 'review_requested']);
  assert.throws(() => wakeReasons({ wake: {} }), /wake.reasons/);
  assert.throws(() => wakeReasons({ wake: { reasons: [] } }), /wake.reasons/);
  assert.throws(() => wakeReasons({ wake: { reasons: ['assign', 3] } }), /wake.reasons/);
  assert.throws(() => wakeReasons({ wake: { reasons: ['assign; rm'] } }), /wake.reasons/);
});
