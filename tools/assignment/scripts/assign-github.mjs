// assign-github.mjs: the record on GitHub, for a machine whose authorised helper runs gh (the helper is named in the machine's own file).
// A change is one commit made with GitHub's API on top of the tip that was read. The branch is then moved without force,
// so GitHub refuses the move if anyone else moved it first. That refusal is what makes one claim win.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PACK = 'pack.jsonl';
const blobId = (text) =>
  createHash('sha1')
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest('hex');
export const repoOn = (remote) => /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(remote)?.[1];

export class HubRecord {
  constructor({ repo, branch, through, cache, cwd, seconds = 30 }) {
    Object.assign(this, { repo, branch, through, cache, cwd, seconds });
    mkdirSync(join(cache, 'blobs'), { recursive: true });
  }
  api(path, body) {
    const args = ['api', `repos/${this.repo}/${path}`];
    const file = body && join(this.cache, `body-${randomBytes(6).toString('hex')}.json`);
    if (body) {
      writeFileSync(file, JSON.stringify(body.data));
      args.push('--method', body.method, '--input', file);
    }
    const [cmd, ...first] = this.through;
    try {
      const out = execFileSync(cmd, [...first, ...args], {
        cwd: this.cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: this.seconds * 1000,
        maxBuffer: 1 << 28,
      });
      return JSON.parse(out);
    } catch (e) {
      // The wrapper prints what gh said on either stream. Keep only that, never the command's environment.
      throw Object.assign(new Error(`GitHub call failed: ${path}`), {
        stderr: `${e.stderr || ''}${e.stdout || ''}${e.code || ''}`.trim() || e.message,
      });
    } finally {
      if (file) rmSync(file, { force: true });
    }
  }
  blobPath = (sha) => join(this.cache, 'blobs', sha);
  keep(text) {
    const sha = blobId(text);
    const f = this.blobPath(sha);
    if (!existsSync(f)) {
      const tmp = `${f}.${randomBytes(4).toString('hex')}`;
      writeFileSync(tmp, text);
      renameSync(tmp, f); // a reader never sees half a file
    }
    return sha;
  }
  blob(sha) {
    if (!existsSync(this.blobPath(sha)))
      this.keep(Buffer.from(this.api(`git/blobs/${sha}`).content, 'base64').toString('utf8'));
    return readFileSync(this.blobPath(sha), 'utf8');
  }
  // The tip and the text of every record file. A file seen before costs no call, because its name is a hash of its content.
  read(folders) {
    const tip = this.api(`git/matching-refs/heads/${this.branch}`).find((r) => r.ref === `refs/heads/${this.branch}`)
      ?.object.sha;
    if (!tip) return { tip: null, files: [] };
    const { tree, truncated } = this.api(`git/trees/${tip}?recursive=1`);
    if (truncated) throw new Error('the record is too large to read in one call');
    const files = tree.filter((x) => x.type === 'blob' && folders.includes(x.path.split('/')[0]));
    const missing = files.filter((x) => !existsSync(this.blobPath(x.sha)));
    const pack = tree.find((x) => x.path === PACK);
    if (pack && missing.length > 5)
      for (const line of this.blob(pack.sha).split('\n').filter(Boolean)) this.keep(`${line}\n`);
    return { tip, files: files.map((x) => this.blob(x.sha)) };
  }
  // One file that holds every record, so a new machine needs a few calls and not one per task. It is only a help for
  // reading: each line is checked against the hash of its own file. Renewed about once in eight changes, or after a big one.
  static packDue = (tip, changed) => !tip || changed > 10 || '01'.includes(tip[0]);
  write(tip, { files, gone, all, msg }) {
    if (HubRecord.packDue(tip, files.length)) files = [...files, [PACK, all.join('')]];
    const tree = this.api('git/trees', {
      method: 'POST',
      data: {
        ...(tip && { base_tree: this.api(`git/commits/${tip}`).tree.sha }),
        tree: [
          ...files.map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
          ...gone.map((path) => ({ path, mode: '100644', type: 'blob', sha: null })),
        ],
      },
    });
    const who = { name: 'assign', email: 'assign@localhost' };
    const { sha } = this.api('git/commits', {
      method: 'POST',
      data: { message: msg, tree: tree.sha, parents: tip ? [tip] : [], author: who, committer: who },
    });
    for (const [, text] of files) this.keep(text);
    if (tip) this.api(`git/refs/heads/${this.branch}`, { method: 'PATCH', data: { sha, force: false } });
    else this.api('git/refs', { method: 'POST', data: { ref: `refs/heads/${this.branch}`, sha } });
  }
}
