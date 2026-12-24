// assign-wake-loop.mjs: a bounded poll loop over the wake reader. Each new matching item is written once to the session's
// wake file, one JSON line per item. It never sends a message into a session: delivery is the orchestrator's separate step.
// Ruling (operator, 2026-12-23): agent instances hold no GitHub accounts; the shared account's notification stream is read
// through the machine's helper and filtered by the session label. Interval and cycle bound come from config/assignment.json.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { filterWake, helperOf, readWake, sessionLabel, wakeEndpoint } from './assign-wake.mjs';

// The state folder of one session: a wake file, a cursor and a stop file. The session identifier is validated first.
export const wakePaths = (stateRoot, session) => {
  sessionLabel(session);
  const dir = join(stateRoot, 'wake', session);
  return { dir, cursor: join(dir, 'cursor.json'), wake: join(dir, 'wake.jsonl'), stop: join(dir, 'STOP') };
};

// One delivery key per notification: its thread id and its updated_at. A new assignment on the same thread has a new
// updated_at, so it is delivered again; the same item on the next cycle is not.
const keyOf = (item, at) => {
  if (typeof item.id !== 'string' || item.id === '') throw new Error(`notification ${at} has no id`);
  if (typeof item.updated_at !== 'string' || item.updated_at === '') throw new Error(`notification ${at} has no updated_at`);
  return `${item.id}@${item.updated_at}`;
};

// A missing cursor is empty. A cursor that is not the expected shape is refused, never reset: a reset would deliver again.
export const loadCursor = (path) => {
  if (!existsSync(path)) return new Set();
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.delivered) || !doc.delivered.every((k) => typeof k === 'string'))
    throw new Error('the cursor file is not valid');
  return new Set(doc.delivered);
};

// Written through a temporary file and renamed, so a crash never leaves a half-written cursor.
const saveCursor = (path, seen) => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ delivered: [...seen] }, null, 2)}\n`);
  renameSync(tmp, path);
};

// One cycle: read through the reader, filter again (the loop does not trust the reader alone), keep items not yet
// delivered, append them to the wake file, then save the cursor. A crash between the two steps can repeat an item on
// the next cycle; it cannot lose one.
export const runCycle = async ({ read, session, paths, cycle, now = new Date().toISOString(), emit = null }) => {
  const seen = loadCursor(paths.cursor);
  const matches = filterWake(await read(), session);
  const batch = [];
  matches.forEach((item, at) => {
    const key = keyOf(item, at);
    if (seen.has(key) || batch.some((b) => b.key === key)) return;
    batch.push({ key, item });
  });
  if (batch.length > 0) {
    mkdirSync(paths.dir, { recursive: true });
    const rows = batch.map(({ key, item }) =>
      JSON.stringify({
        cycle,
        at: now,
        key,
        id: item.id,
        reason: item.reason,
        updated_at: item.updated_at,
        subject: { title: item.subject.title ?? null, type: item.subject.type ?? null, url: item.subject.url ?? null },
      }),
    );
    appendFileSync(paths.wake, `${rows.join('\n')}\n`);
    // Emitted after the file holds the line and before the cursor moves, so a crash can repeat a line, never lose one.
    if (emit) rows.forEach((row) => emit(row));
    batch.forEach((b) => seen.add(b.key));
    saveCursor(paths.cursor, seen);
  }
  return { cycle, matched: matches.length, delivered: batch.length };
};

// The loop runs until maxCycles (0 means no bound) or until the session's stop file exists. It is checked before each
// cycle and again before each sleep, so a stop request is honoured without another read.
export const runLoop = async ({ read, session, paths, intervalSeconds, maxCycles, sleep, now = () => new Date().toISOString(), emit = null }) => {
  const log = [];
  for (let cycle = 1; ; cycle += 1) {
    if (existsSync(paths.stop)) break;
    log.push(await runCycle({ read, session, paths, cycle, now: now(), emit }));
    if (maxCycles > 0 && cycle >= maxCycles) break;
    if (existsSync(paths.stop)) break;
    await sleep(intervalSeconds * 1000);
  }
  return log;
};

// The interval and the cycle bound are settings. A missing or out-of-range value is refused, never defaulted.
export const loopSettings = (settings) => {
  const wake = settings?.wake ?? {};
  const interval = wake.interval_seconds;
  const max = wake.max_cycles;
  if (!Number.isInteger(interval) || interval < 1 || interval > 86400)
    throw new Error('the settings name no valid wake.interval_seconds (1 to 86400)');
  if (!Number.isInteger(max) || max < 0) throw new Error('the settings name no valid wake.max_cycles (0 means until stopped)');
  return { intervalSeconds: interval, maxCycles: max };
};

const toolRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

// Command line: --session <wake key> [--cycles <n>] [--echo]. --cycles overrides the configured bound for one run.
// --echo prints each new wake line to stdout as it is written, for a watch that streams the loop (docs/wake-protocol.md).
export const parseArgs = (argv) => {
  const out = { session: null, cycles: null, echo: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--echo') {
      out.echo = true;
      continue;
    }
    const value = argv[i + 1];
    i += 1;
    if (flag === '--session') out.session = value ?? null;
    else if (flag === '--cycles') {
      if (!/^\d+$/.test(value ?? '')) throw new Error('--cycles takes a whole number');
      out.cycles = Number(value);
    } else throw new Error(`unknown argument: ${flag}`);
  }
  if (!out.session) throw new Error('--session is required');
  return out;
};

export const main = async (argv) => {
  const args = parseArgs(argv);
  const settings = readJson(join(toolRoot, 'config', 'assignment.json'));
  const { intervalSeconds, maxCycles } = loopSettings(settings);
  const stateRoot = resolve(toolRoot, settings.local.state_dir);
  if (!stateRoot.startsWith(`${toolRoot}${sep}`)) throw new Error('the state folder is outside the tool folder');
  const helper = helperOf(readJson(join(toolRoot, settings.local.machine_config)));
  const endpoint = wakeEndpoint(settings);
  const paths = wakePaths(stateRoot, args.session);
  const read = () => readWake({ helper, endpoint, session: args.session, cwd: toolRoot });
  const log = await runLoop({
    read,
    session: args.session,
    paths,
    intervalSeconds,
    maxCycles: args.cycles ?? maxCycles,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    emit: args.echo ? (row) => console.log(row) : null,
  });
  const delivered = log.reduce((n, c) => n + c.delivered, 0);
  console.log(`cycles=${log.length} delivered=${delivered}`);
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    // Only the message is printed: the helper's stderr can name an account, so it is never echoed.
    console.error(e.message);
    process.exitCode = 1;
  });
}
