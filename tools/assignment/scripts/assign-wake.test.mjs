// The wake filter: which notifications of a shared account wake one agent session. Every fixture is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterWake, sessionLabel } from './assign-wake.mjs';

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
