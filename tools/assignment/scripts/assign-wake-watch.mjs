// assign-wake-watch.mjs: the session's watch over the wake file. It prints each complete line after the saved read
// offset, then moves the offset past it, so a line written while no watch ran (the session idle past a watch's expiry,
// restarting, or switching accounts) is delivered when the next watch starts. The loop that polls GitHub and writes the
// wake file runs separately, as a machine service (docs/wake-protocol.md, "Staying awake with no human").
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acquireLock, releaseLock, wakePaths } from './assign-wake-loop.mjs';

// The watch keeps its own offset and its own lock beside the loop's state, so a watch and the loop never block each other.
export const watchPaths = (paths) => ({
  ...paths,
  offset: join(paths.dir, 'read.offset'),
  lock: join(paths.dir, 'watch.lock'),
});

// A missing offset is 0. An offset that is not the expected shape is refused, never reset: a reset would deliver again.
const loadOffset = (path) => {
  if (!existsSync(path)) return 0;
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`the read offset file is not valid: ${path}`);
  }
  if (!doc || !Number.isInteger(doc.offset) || doc.offset < 0) throw new Error(`the read offset file is not valid: ${path}`);
  return doc.offset;
};

// Written through a temporary file and renamed, so a crash never leaves a half-written offset.
const saveOffset = (path, offset) => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ offset })}\n`);
  renameSync(tmp, path);
};

// The complete lines after the offset, each with the byte offset just past it. A partly written last line is left for
// the next read. A wake file shorter than the offset is refused: it was truncated or replaced, and reading it again
// from the start would deliver old wakes as new.
const unread = (paths) => {
  const offset = loadOffset(paths.offset);
  if (!existsSync(paths.wake)) return { offset, rows: [] };
  const size = statSync(paths.wake).size;
  if (size < offset) throw new Error('the wake file is shorter than the read offset; it was truncated or replaced');
  const buf = Buffer.alloc(size - offset);
  const fd = openSync(paths.wake, 'r');
  try {
    readSync(fd, buf, 0, buf.length, offset);
  } finally {
    closeSync(fd);
  }
  const rows = [];
  let start = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] !== 0x0a) continue;
    const line = buf.subarray(start, i).toString('utf8');
    start = i + 1;
    if (line.length > 0) rows.push({ line, end: offset + start });
  }
  return { offset, rows };
};

// Emits each unread line, then saves the offset past it. A failed emit leaves that line unread, so it is repeated by the
// next watch and never lost.
export const deliverNew = ({ paths, emit }) => {
  const { rows } = unread(paths);
  rows.forEach(({ line, end }) => {
    emit(line);
    saveOffset(paths.offset, end);
  });
  return rows.length;
};

export const pendingCount = (paths) => unread(paths).rows.length;

// Delivers, then sleeps, until maxCycles (0 means no bound) or until the key's STOP file exists.
export const runWatch = async ({ paths, intervalSeconds, maxCycles, emit, sleep }) => {
  for (let cycle = 1; ; cycle += 1) {
    if (existsSync(paths.stop)) break;
    deliverNew({ paths, emit });
    if (maxCycles > 0 && cycle >= maxCycles) break;
    if (existsSync(paths.stop)) break;
    await sleep(intervalSeconds * 1000);
  }
};

// The interval is a setting, refused when missing or out of range, never defaulted.
export const watchSettings = (settings) => {
  const interval = settings?.wake?.watch_interval_seconds;
  if (!Number.isInteger(interval) || interval < 1 || interval > 3600)
    throw new Error('the settings name no valid wake.watch_interval_seconds (1 to 3600)');
  return { intervalSeconds: interval };
};

// Command line: --session <wake key> [--pending] [--cycles <n>]. --pending prints the unread count and the arming
// command and exits, for a session start-up hook.
export const parseWatchArgs = (argv) => {
  const out = { session: null, pending: false, cycles: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--pending') {
      out.pending = true;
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

const toolRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const main = async (argv) => {
  const args = parseWatchArgs(argv);
  const settings = JSON.parse(readFileSync(join(toolRoot, 'config', 'assignment.json'), 'utf8'));
  const stateRoot = resolve(toolRoot, settings.local.state_dir);
  if (!stateRoot.startsWith(`${toolRoot}${sep}`)) throw new Error('the state folder is outside the tool folder');
  const paths = watchPaths(wakePaths(stateRoot, args.session));
  if (args.pending) {
    console.log(`wake key ${args.session}: ${pendingCount(paths)} unread wake line(s). Arm the watch with:`);
    console.log(`node scripts/assign-wake-watch.mjs --session ${args.session}`);
    return;
  }
  const { intervalSeconds } = watchSettings(settings);
  acquireLock({ paths, pid: process.pid, what: 'wake watch' });
  const release = () => releaseLock({ paths, pid: process.pid });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { release(); process.exit(130); });
  try {
    await runWatch({
      paths,
      intervalSeconds,
      maxCycles: args.cycles ?? 0,
      emit: (line) => console.log(line),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    });
  } finally {
    release();
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
