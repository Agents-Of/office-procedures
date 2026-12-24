import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, claim, submit, loadSettings, keyOf } from './assign.mjs';
import { NO_POLICY, policy, setPolicy } from './assign-policy-interface.mjs';

// The engine with no policy: every hook has a no-op default.
test('with no policy, every hook is a no-op: nothing refused, nothing gated, nothing extra written', () => {
  setPolicy({});
  assert.equal(policy().claimRefusal({}, {}, {}, {}, 'b'), undefined);
  assert.equal(policy().reviewRecords({}, {}, {}, 'submit'), undefined);
  assert.equal(policy().seating({}, {}, {}), undefined);
  assert.equal(policy().gateMode({}, 'o/r', 'merge', {}), 'off');
  assert.deepEqual(policy().unmetNeeds({}, {}, {}), []);
  assert.deepEqual(policy().render({}, {}), []);
  assert.deepEqual(policy().commands, {});
  assert.equal(NO_POLICY.gateMode(), 'off');
});

// A policy supplies some hooks; the rest keep their defaults.
test('a policy that names one hook keeps the defaults for the others', () => {
  const p = setPolicy({ gateMode: () => 'block', commands: { hello: () => 'hi' } });
  assert.equal(p.gateMode({}, 'o/r', 'merge'), 'block');
  assert.equal(p.claimRefusal(), undefined);
  assert.equal(p.commands.hello(), 'hi');
  setPolicy({});
});

function emptyRecord() {
  const remote = mkdtempSync(join(tmpdir(), 'assign-iface-'));
  execFileSync('git', ['init', '-q', '--bare', remote]);
  return new Store({ remote, cache: join(remote, '..', `c-${Math.random().toString(16).slice(2)}`), settings: loadSettings() });
}
const who = { instance: 'i-1', agentName: 'agent-a', agent: 'agent-a', session: 's1', born: 1 };
const task = { repo: 'Owner/Repo', issue: '5', branch: 'b1' };

// The policy's claim refusal is the reason a claim is refused, and the record is not changed.
test('a claim the policy refuses is refused with the policy reason, and nothing is written', async () => {
  const S = emptyRecord();
  setPolicy({ claimRefusal: () => ({ kind: 'policy', text: 'refused by the policy' }) });
  try {
    await assert.rejects(claim(S, who, task), /refused by the policy/);
    assert.deepEqual(S.read().tasks, {});
  } finally {
    setPolicy({});
  }
});

// A submit asks the policy for the review records, and writes them with the work.
test('a submit writes the review records the policy returns', async () => {
  const S = emptyRecord();
  setPolicy({
    reviewRecords: (w, s, r, event) =>
      event === 'submit'
        ? [{ key: `${keyOf(r)}+review`, repo: r.repo, issue: r.issue, kind: 'review', status: 'open', epoch: 0, ready: true }]
        : undefined,
  });
  try {
    const got = await claim(S, who, task);
    await submit(S, who, keyOf(task), got.rec.epoch, { head: 'a'.repeat(40), pr: 9 });
    const tasks = S.read().tasks;
    assert.ok(tasks[`${keyOf(task)}+review`], `tasks were ${Object.keys(tasks).join(', ')}`);
  } finally {
    setPolicy({});
  }
});
