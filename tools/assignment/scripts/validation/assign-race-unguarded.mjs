// For contrast with assign-race.mjs: look for an owner, then write your own name, which is how a label or an assignee
// works. The last writer wins, and more than one agent can believe it has the task.
//   node scripts/validation/assign-race-unguarded.mjs AGENTS ROUNDS
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const N = Number(process.argv[2] || 24),
  ROUNDS = Number(process.argv[3] || 8);
if (process.argv[4]) {
  // one agent: check, then write
  const [remote, cache, me, issue] = process.argv.slice(5);
  const g = (a, input) =>
    execFileSync('git', a, { cwd: cache, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '--bare', cache]);
  if (g(['ls-remote', remote, `refs/labels/${issue}`])) process.exit(1); // somebody has it
  const sha = g(['hash-object', '-w', '--stdin'], me);
  g(['push', '-q', '-f', remote, `${sha}:refs/labels/${issue}`]);
  process.exit(0); // I have it
}
const root = mkdtempSync(join(tmpdir(), 'naive-'));
const remote = join(root, 'r.git');
execFileSync('git', ['init', '-q', '--bare', remote]);
const won = [];
for (let r = 0; r < ROUNDS; r++)
  won.push(
    (
      await Promise.all(
        Array.from(
          { length: N },
          (_, i) =>
            new Promise((res) =>
              spawn(process.execPath, [
                fileURLToPath(import.meta.url),
                '0',
                '0',
                'x',
                remote,
                join(root, `c${r}-${i}`),
                `agent-${i}`,
                String(r),
              ]).on('close', (c) => res(c === 0 ? 1 : 0, process.env.DEBUG && console.log(c))),
            ),
        ),
      )
    ).reduce((a, b) => a + b),
  );
console.log(
  JSON.stringify({ mode: 'check then write', racers: N, agents_who_believe_they_own_the_task_per_round: won }),
);
rmSync(root, { recursive: true, force: true });
