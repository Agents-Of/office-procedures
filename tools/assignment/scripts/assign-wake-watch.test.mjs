// The session's watch over the wake file: delivers each line after the saved read offset, once, and resumes from that
// offset after a restart, so a line written while no watch ran is still delivered. Every fixture is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, wakePaths } from './assign-wake-loop.mjs';
import { deliverNew, parseWatchArgs, pendingCount, runWatch, watchPaths, watchSettings } from './assign-wake-watch.mjs';

const KEY = 'EXAMPLE_INSTANCE_2';
const fresh = () => watchPaths(wakePaths(mkdtempSync(join(tmpdir(), 'wake-watch-')), KEY));
const write = (p, ...rows) => {
  mkdirSync(p.dir, { recursive: true });
  appendFileSync(p.wake, rows.map((r) => `${r}\n`).join(''));
};

test('with no wake file, nothing is delivered and no offset is written', () => {
  const p = fresh();
  const got = [];
  assert.equal(deliverNew({ paths: p, emit: (l) => got.push(l) }), 0);
  assert.deepEqual(got, []);
  assert.ok(!existsSync(p.offset));
});

test('each line is delivered once, and the offset moves past it', () => {
  const p = fresh();
  write(p, '{"n":1}', '{"n":2}');
  const got = [];
  assert.equal(deliverNew({ paths: p, emit: (l) => got.push(l) }), 2);
  assert.equal(deliverNew({ paths: p, emit: (l) => got.push(l) }), 0);
  assert.deepEqual(got, ['{"n":1}', '{"n":2}']);
});

test('a line written while no watch ran is delivered when the next watch starts', () => {
  const p = fresh();
  write(p, '{"n":1}');
  deliverNew({ paths: p, emit: () => {} });
  write(p, '{"n":2}'); // no watch running
  const got = [];
  deliverNew({ paths: p, emit: (l) => got.push(l) }); // a new watch, same offset file
  assert.deepEqual(got, ['{"n":2}']);
});

test('a partly written last line waits until its newline arrives', () => {
  const p = fresh();
  write(p, '{"n":1}');
  appendFileSync(p.wake, '{"n":');
  const got = [];
  deliverNew({ paths: p, emit: (l) => got.push(l) });
  appendFileSync(p.wake, '2}\n');
  deliverNew({ paths: p, emit: (l) => got.push(l) });
  assert.deepEqual(got, ['{"n":1}', '{"n":2}']);
});

test('the offset is saved after each line, so a failed emit repeats that line and loses none', () => {
  const p = fresh();
  write(p, 'a', 'b');
  assert.throws(() => deliverNew({ paths: p, emit: (l) => { if (l === 'b') throw new Error('watch died'); } }), /watch died/);
  const got = [];
  deliverNew({ paths: p, emit: (l) => got.push(l) });
  assert.deepEqual(got, ['b']);
});

test('a wake file shorter than the offset is refused, never re-read from the start', () => {
  const p = fresh();
  write(p, 'a', 'b');
  deliverNew({ paths: p, emit: () => {} });
  writeFileSync(p.wake, 'a\n');
  assert.throws(() => deliverNew({ paths: p, emit: () => {} }), /shorter than the read offset/);
});

test('an offset file that is not the expected shape is refused', () => {
  const p = fresh();
  write(p, 'a');
  writeFileSync(p.offset, 'not json');
  assert.throws(() => deliverNew({ paths: p, emit: () => {} }), /offset file is not valid/);
});

test('pending counts the complete lines not yet delivered', () => {
  const p = fresh();
  assert.equal(pendingCount(p), 0);
  write(p, 'a', 'b', 'c');
  deliverNew({ paths: p, emit: () => {} });
  write(p, 'd', 'e');
  appendFileSync(p.wake, 'partial');
  assert.equal(pendingCount(p), 2);
});

test('the watch runs its cycles, delivers new lines, and stops at the stop file', async () => {
  const p = fresh();
  write(p, 'a');
  const got = [];
  let sleeps = 0;
  await runWatch({ paths: p, intervalSeconds: 2, maxCycles: 3, emit: (l) => got.push(l), sleep: async (ms) => { assert.equal(ms, 2000); sleeps += 1; if (sleeps === 1) write(p, 'b'); } });
  assert.deepEqual(got, ['a', 'b']);
  writeFileSync(p.stop, '');
  const before = got.length;
  write(p, 'c');
  await runWatch({ paths: p, intervalSeconds: 2, maxCycles: 3, emit: (l) => got.push(l), sleep: async () => {} });
  assert.equal(got.length, before);
});

test('the watch interval is a setting and is refused when missing or invalid', () => {
  assert.equal(watchSettings({ wake: { watch_interval_seconds: 2 } }).intervalSeconds, 2);
  assert.throws(() => watchSettings({ wake: {} }), /watch_interval_seconds/);
  assert.throws(() => watchSettings({ wake: { watch_interval_seconds: 0 } }), /watch_interval_seconds/);
});

test('the command line takes --session, --pending and --cycles', () => {
  assert.deepEqual(parseWatchArgs(['--session', KEY]), { session: KEY, pending: false, cycles: null });
  assert.deepEqual(parseWatchArgs(['--pending', '--session', KEY]), { session: KEY, pending: true, cycles: null });
  assert.deepEqual(parseWatchArgs(['--session', KEY, '--cycles', '1']), { session: KEY, pending: false, cycles: 1 });
  assert.throws(() => parseWatchArgs(['--pending']), /--session is required/);
  assert.throws(() => parseWatchArgs(['--session', KEY, '--bogus']), /unknown argument/);
});

test('the watch has its own lock and offset beside the loop state', () => {
  const p = fresh();
  assert.equal(p.offset, join(p.dir, 'read.offset'));
  assert.equal(p.lock, join(p.dir, 'watch.lock'));
  assert.equal(p.wake, join(p.dir, 'wake.jsonl'));
  void readFileSync;
});

test('a second watch for the same key is refused while the first lives, and says it is a watch', () => {
  const p = fresh();
  acquireLock({ paths: p, pid: 101, isAlive: () => false, what: 'wake watch' });
  assert.throws(() => acquireLock({ paths: p, pid: 202, isAlive: () => true, what: 'wake watch' }), /a wake watch for this key is already running/);
});
