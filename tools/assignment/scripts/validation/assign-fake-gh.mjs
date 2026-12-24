#!/usr/bin/env node
// A stand-in for "gh api" in the checks: the few GitHub calls assign-github.mjs makes, answered from a local git repository.
// It follows GitHub where it matters: a branch moves without force only to a commit made on top of it, one mover at a time.
//   node assign-fake-gh.mjs BARE_REPO api repos/O/R/PATH [--method M --input FILE]
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [dir, verb, full, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.flatMap((x, i) => (x.startsWith('--') ? [[x.slice(2), rest[i + 1]]] : [])));
const path = full.split('/').slice(3).join('/');
const git = (args, input, env) =>
  execFileSync('git', args, {
    cwd: dir,
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
const fail = (code, message) => {
  console.log(JSON.stringify({ message, status: String(code) }));
  console.error(`gh: ${message} (HTTP ${code})`);
  process.exit(1);
};
const say = (o) => console.log(JSON.stringify(o));
if (process.env.FAKE_GH_LOG) appendFileSync(process.env.FAKE_GH_LOG, `${opt.method || 'GET'} ${path}\n`);
if (process.env.FAKE_GH_DENY) fail(Number(process.env.FAKE_GH_DENY), 'Resource not accessible');
const body = opt.input && JSON.parse(readFileSync(opt.input, 'utf8'));
let m;
if (verb !== 'api') fail(400, `unknown command ${verb}`);
else if (!body && (m = /^git\/matching-refs\/heads\/(.+)$/.exec(path))) {
  const out = git(['for-each-ref', '--format=%(refname) %(objectname)', `refs/heads/${m[1]}*`]);
  say(
    out
      .split('\n')
      .filter(Boolean)
      .map((l) => ({ ref: l.split(' ')[0], object: { sha: l.split(' ')[1] } })),
  );
} else if (!body && (m = /^git\/trees\/(\w+)\?recursive=1$/.exec(path))) {
  const rows = git(['ls-tree', '-r', m[1]])
    .split('\n')
    .filter(Boolean)
    .map((l) => /^\d+ (\w+) (\w+)\t(.+)$/.exec(l));
  say({ sha: m[1], truncated: false, tree: rows.map(([, type, sha, p]) => ({ path: p, type, sha })) });
} else if (!body && (m = /^git\/blobs\/(\w+)$/.exec(path)))
  say({
    content: execFileSync('git', ['cat-file', 'blob', m[1]], { cwd: dir, maxBuffer: 1 << 28 }).toString('base64'),
  });
else if (!body && (m = /^git\/commits\/(\w+)$/.exec(path)))
  say({ sha: m[1], tree: { sha: git(['rev-parse', `${m[1]}^{tree}`]) } });
else if (path === 'git/trees' && opt.method === 'POST') {
  const env = { GIT_INDEX_FILE: `${dir}/index-${process.pid}` };
  if (body.base_tree) git(['read-tree', body.base_tree], undefined, env);
  const lines = body.tree.map((x) => {
    if (x.sha === null) return `0 ${'0'.repeat(40)}\t${x.path}`;
    return `100644 ${git(['hash-object', '-w', '--stdin'], x.content)}\t${x.path}`;
  });
  git(['update-index', '--add', '--index-info'], `${lines.join('\n')}\n`, env);
  say({ sha: git(['write-tree'], undefined, env) });
} else if (path === 'git/commits' && opt.method === 'POST') {
  const who = { GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@a', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@a' };
  say({ sha: git(['commit-tree', body.tree, ...body.parents.flatMap((p) => ['-p', p])], body.message, who) });
} else if (path === 'git/refs' && opt.method === 'POST') {
  try {
    git(['update-ref', body.ref, body.sha, '0'.repeat(40)]);
  } catch {
    fail(422, 'Reference already exists');
  }
  say({ ref: body.ref });
} else if (opt.method === 'PATCH' && (m = /^git\/refs\/(heads\/.+)$/.exec(path))) {
  const tip = git(['rev-parse', `refs/${m[1]}`]);
  try {
    if (!body.force) git(['merge-base', '--is-ancestor', tip, body.sha]);
    git(['update-ref', `refs/${m[1]}`, body.sha, tip]);
  } catch {
    fail(422, 'Update is not a fast forward');
  }
  say({ ref: `refs/${m[1]}` });
} else fail(404, 'Not Found');
