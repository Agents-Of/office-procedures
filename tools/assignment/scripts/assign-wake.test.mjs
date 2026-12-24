// The wake filter: which notifications of a shared account wake one agent session. Every fixture is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterWake, helperOf, readWake, sessionLabel, wakeEndpoint } from './assign-wake.mjs';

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
  const other = item({ id: 'n-other', subject: { title: 'x', type: 'Issue', labels: [`agent:${OTHER}`] } });
  const mention = item({ id: 'n-mention', reason: 'mention' });
  const hit = item({ id: 'n-match' });
  const got = readWake({
    helper: stubHelper([hit, mention, other]),
    endpoint: 'notifications',
    session: ME,
    cwd: tmpdir(),
  });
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

test('the helper comes from the machine file, and a helper that starts with git is refused', () => {
  const h = ['powershell.exe', '-File', 'wrapper.ps1'];
  assert.deepEqual(helperOf({ github_helper: h }), h);
  assert.throws(() => helperOf({}), /no GitHub helper/);
  assert.throws(() => helperOf({ github_helper: ['git', 'status'] }), /starts with git/);
  assert.throws(() => helperOf({ github_helper: ['git.exe', 'api'] }), /starts with git/);
});
