#!/usr/bin/env node
// assign-import.mjs: turns saved GitHub downloads into the facts that "assign.mjs sync" copies into the record.
// Read-only and offline. It reads the same two downloads as scripts/sprint-selection/ready.py in
// PlayFieldMultiplier/pfm-project-management, plus the list that script prints, so one download serves everyone
// and the rules for what is ready, and in which order, stay in that one place.
//
//   node scripts/assign-import.mjs --repo OWNER/NAME --issues issues.json --ready ready.json [--board board.json] > facts.json
//   node scripts/assign.mjs sync --file facts.json
//
// Without --ready nothing is marked ready. While that list says "sprints_on": false, nothing is either.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const named = (labels, prefix) => labels.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
const sprintOf = (item) => (item?.sprint?.title ?? item?.sprint) || undefined;

export function facts(repo, rawIssues, ready, board) {
  const issues = rawIssues.flat().filter((i) => !i.pull_request);
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const place = new Map((ready?.schedulable || []).map((x, n) => [x.number, { rank: n + 1, priority: x.priority }]));
  const items = new Map((board?.items || []).filter((x) => x.content?.number).map((x) => [x.content.number, x]));
  const parentsOf = (i) => {
    const out = [];
    for (let url = i.parent_issue_url; url; url = byNumber.get(Number(out.at(-1)))?.parent_issue_url) {
      const n = url.split('/').at(-1);
      if (out.includes(n) || n === String(i.number)) break; // a loop in the parents
      out.push(n);
    }
    return out;
  };
  return issues.map((i) => {
    const labels = i.labels.map((l) => l.name);
    const listed = place.get(i.number);
    const item = items.get(i.number);
    return {
      repo,
      issue: String(i.number),
      title: i.title,
      areas: named(labels, 'area:'),
      priority: listed?.priority || item?.priority || named(labels, 'priority:')[0],
      milestone: i.milestone?.title,
      parents: parentsOf(i),
      type: listed ? 'Task' : i.type?.name, // the list holds Tasks only
      sprint: sprintOf(item),
      rank: listed?.rank,
      ready: i.state !== 'closed' && !!listed && ready.sprints_on === true,
      closed: i.state === 'closed' || undefined,
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const a = {};
  for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  if (!a.repo || !a.issues) {
    console.error('usage: assign-import.mjs --repo OWNER/NAME --issues FILE [--ready FILE] [--board FILE]');
    process.exit(2);
  }
  const read = (p) => (p ? JSON.parse(readFileSync(p, 'utf8')) : undefined);
  console.log(JSON.stringify(facts(a.repo, read(a.issues), read(a.ready), read(a.board))));
}
