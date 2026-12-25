// The poll loop around the wake reader: one delivery per item, a bounded run, and a checked cursor. Every fixture is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { acquireLock, deliveredTotal, loopSettings, processAlive, parseArgs, releaseLock, runCycle, runLoop, wakePaths } from './assign-wake-loop.mjs';

const ME = 'sess-0001-invented';
const OTHER = 'sess-0002-invented';
const item = (over = {}) => ({
  id: 'n-1',
  reason: 'assign',
  updated_at: '2026-12-23T10:00:00Z',
  subject: { title: 'Invented task', type: 'Issue', url: 'https://api.github.com/repos/o/r/issues/1', labels: [{ name: `agent:${ME}` }] },
  ...over,
});
const fresh = () => mkdtempSync(join(tmpdir(), 'wake-loop-'));
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const stateOf = (dir) => wakePaths(dir, ME);

test('one cycle writes the one matching item to the wake file', async () => {
  const dir = fresh();
  const read = async () => [item({ id: 'n-match' })];
  const out = await runCycle({ read, session: ME, paths: stateOf(dir), cycle: 1, now: '2026-12-23T10:01:00Z' });
  assert.equal(out.delivered, 1);
  const rows = lines(stateOf(dir).wake).map((l) => JSON.parse(l));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'n-match');
  assert.equal(rows[0].cycle, 1);
});

test('a second cycle with the same item adds nothing (delivered once)', async () => {
  const dir = fresh();
  const read = async () => [item({ id: 'n-match' })];
  await runCycle({ read, session: ME, paths: stateOf(dir), cycle: 1, now: 't1' });
  const second = await runCycle({ read, session: ME, paths: stateOf(dir), cycle: 2, now: 't2' });
  assert.equal(second.delivered, 0);
  assert.equal(lines(stateOf(dir).wake).length, 1);
});

test('the same thread with a new updated_at is delivered again (a new assignment)', async () => {
  const dir = fresh();
  await runCycle({ read: async () => [item({ id: 'n-same' })], session: ME, paths: stateOf(dir), cycle: 1, now: 't1' });
  const again = item({ id: 'n-same', updated_at: '2026-12-23T11:00:00Z' });
  const out = await runCycle({ read: async () => [again], session: ME, paths: stateOf(dir), cycle: 2, now: 't2' });
  assert.equal(out.delivered, 1);
  assert.equal(lines(stateOf(dir).wake).length, 2);
});

test('an item for another session or a non-assign reason is never written', async () => {
  const dir = fresh();
  const other = item({ id: 'n-other', subject: { title: 'x', type: 'Issue', url: 'https://api.github.com/repos/o/r/issues/2', labels: [{ name: `agent:${OTHER}` }] } });
  const mention = item({ id: 'n-mention', reason: 'mention' });
  const out = await runCycle({ read: async () => [other, mention], session: ME, paths: stateOf(dir), cycle: 1, now: 't1' });
  assert.equal(out.delivered, 0);
  assert.equal(lines(stateOf(dir).wake).length, 0);
});

test('an item without an id or updated_at is refused and nothing is written', async () => {
  const dir = fresh();
  const bad = item({ id: undefined });
  await assert.rejects(runCycle({ read: async () => [bad], session: ME, paths: stateOf(dir), cycle: 1, now: 't1' }));
  assert.equal(lines(stateOf(dir).wake).length, 0);
});

test('a corrupt cursor is refused before anything is written', async () => {
  const dir = fresh();
  mkdirSync(stateOf(dir).dir, { recursive: true });
  writeFileSync(stateOf(dir).cursor, '{"delivered": "not-a-list"}');
  await assert.rejects(runCycle({ read: async () => [item()], session: ME, paths: stateOf(dir), cycle: 1, now: 't1' }));
  assert.equal(lines(stateOf(dir).wake).length, 0);
});

test('the loop runs the configured number of cycles and sleeps between them', async () => {
  const dir = fresh();
  let sleeps = 0;
  const log = await runLoop({
    read: async () => [item({ id: 'n-loop' })],
    session: ME,
    paths: stateOf(dir),
    intervalSeconds: 60,
    maxCycles: 3,
    sleep: async (ms) => { assert.equal(ms, 60000); sleeps += 1; },
    now: () => 'tick',
  });
  assert.equal(log.length, 3);
  assert.equal(sleeps, 2);
  assert.equal(lines(stateOf(dir).wake).length, 1);
});

test('a failed read ends one cycle, not the loop: the next cycle still delivers', async () => {
  const dir = fresh();
  let reads = 0;
  let sleeps = 0;
  const read = async () => {
    reads += 1;
    if (reads === 1) throw new Error('the notification read failed');
    return [item({ id: 'n-after-failure' })];
  };
  const log = await runLoop({
    read,
    session: ME,
    paths: stateOf(dir),
    intervalSeconds: 60,
    maxCycles: 2,
    sleep: async () => { sleeps += 1; },
    now: () => 'tick',
  });
  assert.equal(log.length, 2);
  assert.match(log[0].failed, /notification read failed/);
  assert.equal(log[1].delivered, 1);
  assert.equal(sleeps, 1);
  const rows = lines(stateOf(dir).wake).map((l) => JSON.parse(l));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'n-after-failure');
});

test('a throwing emitter ends the loop: the wake line is written once, never repeated', async () => {
  const dir = fresh();
  let sleeps = 0;
  await assert.rejects(
    runLoop({
      read: async () => [item({ id: 'n-emit-fails' })],
      session: ME,
      paths: stateOf(dir),
      intervalSeconds: 60,
      maxCycles: 3,
      sleep: async () => { sleeps += 1; },
      now: () => 'tick',
      emit: () => { throw new Error('emit failed'); },
    }),
    /emit failed/,
  );
  assert.equal(lines(stateOf(dir).wake).length, 1);
  assert.equal(sleeps, 0);
});

test('the summary total counts delivered items and treats a failed-read entry as zero, never NaN', () => {
  assert.equal(deliveredTotal([{ cycle: 1, delivered: 2 }, { cycle: 2, failed: 'read failed', at: 't' }, { cycle: 3, delivered: 1 }]), 3);
  assert.equal(deliveredTotal([{ cycle: 1, failed: 'read failed', at: 't' }]), 0);
  assert.equal(deliveredTotal([]), 0);
});

test('a stop file stops the loop before the next cycle reads', async () => {
  const dir = fresh();
  mkdirSync(stateOf(dir).dir, { recursive: true });
  writeFileSync(stateOf(dir).stop, '');
  let reads = 0;
  const log = await runLoop({ read: async () => { reads += 1; return []; }, session: ME, paths: stateOf(dir), intervalSeconds: 60, maxCycles: 5, sleep: async () => {}, now: () => 't' });
  assert.equal(reads, 0);
  assert.equal(log.length, 0);
});

test('the interval and the cycle bound come from settings and are refused when missing or invalid', () => {
  assert.deepEqual(loopSettings({ wake: { interval_seconds: 60, max_cycles: 0 } }), { intervalSeconds: 60, maxCycles: 0 });
  assert.throws(() => loopSettings({ wake: { max_cycles: 0 } }));
  assert.throws(() => loopSettings({ wake: { interval_seconds: 0, max_cycles: 0 } }));
  assert.throws(() => loopSettings({ wake: { interval_seconds: 60, max_cycles: -1 } }));
  assert.throws(() => loopSettings({}));
});

test('a session identifier that is not a plain identifier is refused', () => {
  assert.throws(() => wakePaths(fresh(), 'bad id with spaces'));
});

// --echo: the loop prints each new wake line to stdout, so a watch can stream the loop itself instead of tailing the
// wake file. Nothing written before the watch starts can be skipped, and the loop lives exactly as long as its watch.
test('with an emitter, each line written to the wake file is emitted once, across cycles', async () => {
  const dir = fresh();
  const emitted = [];
  const emit = (row) => emitted.push(row);
  const read = async () => [item({ id: 'n-echo' })];
  await runLoop({ read, session: ME, paths: stateOf(dir), intervalSeconds: 60, maxCycles: 3, sleep: async () => {}, now: () => 't', emit });
  assert.deepEqual(emitted, lines(stateOf(dir).wake));
  assert.equal(emitted.length, 1);
  assert.equal(JSON.parse(emitted[0]).id, 'n-echo');
});

test('the line is in the wake file before it is emitted', async () => {
  const dir = fresh();
  let seenInFile = null;
  const emit = () => { seenInFile = lines(stateOf(dir).wake).length; };
  await runCycle({ read: async () => [item({ id: 'n-order' })], session: ME, paths: stateOf(dir), cycle: 1, now: 't', emit });
  assert.equal(seenInFile, 1);
});

test('the command line takes --echo as a flag beside --session and --cycles', () => {
  assert.deepEqual(parseArgs(['--session', 'EXAMPLE_INSTANCE_2', '--echo']), { session: 'EXAMPLE_INSTANCE_2', cycles: null, echo: true });
  assert.deepEqual(parseArgs(['--echo', '--cycles', '2', '--session', 'k']), { session: 'k', cycles: 2, echo: true });
  assert.deepEqual(parseArgs(['--session', 'k']), { session: 'k', cycles: null, echo: false });
  assert.throws(() => parseArgs(['--session', 'k', '--bogus']), /unknown argument/);
  assert.throws(() => parseArgs(['--echo']), /--session is required/);
});

// One loop per wake key: a lock in the key's state folder names the running loop's process id. A second start refuses
// while that process lives; a lock left by a process that died (a watch killed on expiry) is replaced.
test('a first start takes the lock and records its process id', () => {
  const paths = stateOf(fresh());
  acquireLock({ paths, pid: 101, isAlive: () => false, now: 't0' });
  assert.equal(JSON.parse(readFileSync(paths.lock, 'utf8')).pid, 101);
});

test('a second start for the same key refuses while the first loop lives', () => {
  const paths = stateOf(fresh());
  acquireLock({ paths, pid: 101, isAlive: () => false, now: 't0' });
  assert.throws(() => acquireLock({ paths, pid: 202, isAlive: (pid) => pid === 101, now: 't1' }), /already running/);
  assert.equal(JSON.parse(readFileSync(paths.lock, 'utf8')).pid, 101);
});

test('a lock left by a loop that died is replaced', () => {
  const paths = stateOf(fresh());
  acquireLock({ paths, pid: 101, isAlive: () => false, now: 't0' });
  acquireLock({ paths, pid: 202, isAlive: () => false, now: 't1' });
  assert.equal(JSON.parse(readFileSync(paths.lock, 'utf8')).pid, 202);
});

test('a lock that is not the expected shape is refused, never replaced', () => {
  const paths = stateOf(fresh());
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.lock, 'not json');
  assert.throws(() => acquireLock({ paths, pid: 202, isAlive: () => false, now: 't1' }), /lock file is not valid/);
  assert.equal(readFileSync(paths.lock, 'utf8'), 'not json');
});

test('a loop releases only its own lock', () => {
  const paths = stateOf(fresh());
  acquireLock({ paths, pid: 101, isAlive: () => false, now: 't0' });
  releaseLock({ paths, pid: 202 });
  assert.ok(existsSync(paths.lock));
  releaseLock({ paths, pid: 101 });
  assert.ok(!existsSync(paths.lock));
});

test('a lock for one key does not block another key', () => {
  const dir = fresh();
  acquireLock({ paths: wakePaths(dir, ME), pid: 101, isAlive: () => true, now: 't0' });
  acquireLock({ paths: wakePaths(dir, OTHER), pid: 202, isAlive: () => true, now: 't0' });
  assert.equal(JSON.parse(readFileSync(wakePaths(dir, OTHER).lock, 'utf8')).pid, 202);
});

test('the liveness check sees this process alive and a finished child dead', () => {
  assert.equal(processAlive(process.pid), true);
  const child = spawnSync(process.execPath, ['-e', '0']);
  assert.equal(processAlive(child.pid), false);
});

test('a cycle given wake reasons delivers a labelled review request', async () => {
  const dir = fresh();
  const asked = item({ id: 'n-review', reason: 'review_requested' });
  const none = await runCycle({ read: async () => [asked], session: ME, paths: stateOf(dir), cycle: 1, now: 't1' });
  assert.equal(none.delivered, 0);
  const out = await runCycle({ read: async () => [asked], session: ME, paths: stateOf(dir), cycle: 2, now: 't2', reasons: ['assign', 'review_requested'] });
  assert.equal(out.delivered, 1);
  assert.equal(JSON.parse(lines(stateOf(dir).wake)[0]).reason, 'review_requested');
});
