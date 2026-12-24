import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, keyOf, loadSettings } from './assign.mjs';

// A key must name one task however the caller spells the repository and the issue number.
test('the repository and the issue number are normalised in the key', () => {
  assert.equal(keyOf({ repo: 'OWNER/Name', issue: '#7' }), keyOf({ repo: 'owner/name', issue: '7' }));
});

test('a repository that is not OWNER/NAME is refused, not keyed', () => {
  assert.throws(() => keyOf({ repo: 'just-a-name', issue: '1' }), /OWNER\/NAME/);
});

const emptyRecord = { tip: null, tasks: {}, groups: {} };

// A typed record is kept in the folder named by its type, and is named by its id, never a task.
test('a typed record is written under its type folder and named by its id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assign-norm-'));
  const store = new Store({ remote: dir, cache: join(dir, 'cache'), settings: loadSettings() });
  const { files } = store.filesOf([{ type: 'note', id: 'alpha', txn: 't' }], emptyRecord);
  const paths = files.map(([p]) => p);
  assert.ok(paths.includes('notes/alpha.json'), `paths were ${paths.join(', ')}`);
});

test('a typed record that carries a key is still not a task', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assign-norm-'));
  const store = new Store({ remote: dir, cache: join(dir, 'cache'), settings: loadSettings() });
  const { files } = store.filesOf([{ type: 'note', id: 'alpha', key: 'x', txn: 't' }], emptyRecord);
  const paths = files.map(([p]) => p);
  assert.ok(!paths.includes('tasks/x.json'), `paths were ${paths.join(', ')}`);
  assert.ok(paths.includes('notes/alpha.json'));
});
