import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const PROTECTED = new Set(['main', 'master', 'develop', 'dev', 'production', 'prod', 'staging', 'trunk']);
const BRANCH_RE = /^(feature|bugfix|security|task)\/[A-Za-z0-9._-]+$/;

/** Agents may only work on short-lived branches with a known prefix; never a protected branch. */
export function validateBranch(branch: string): void {
  if (PROTECTED.has(branch) || !BRANCH_RE.test(branch) || branch.includes('..') || branch.endsWith('.lock') || branch.endsWith('.')) {
    throw new Error(`Branch name not allowed: ${JSON.stringify(branch)}`);
  }
}

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new Error(`git ${args[0]} failed: ${(err.stderr || err.message).trim()}`);
  }
}

export interface WorktreeInfo {
  branch: string;
  head: string;
  dirty: boolean;
  changedFiles: string[];
}

/** Thin wrapper over the git CLI. Arguments are always passed as an array, never through a shell. */
export class GitWorktrees {
  async create(o: { repoPath: string; worktreePath: string; branch: string; base: string }): Promise<void> {
    validateBranch(o.branch);
    if (existsSync(resolve(o.worktreePath))) {
      throw new Error(`Worktree path already exists: ${o.worktreePath}`);
    }
    await git(o.repoPath, ['worktree', 'add', '-b', o.branch, '--', o.worktreePath, o.base]);
  }

  async inspect(worktreePath: string): Promise<WorktreeInfo> {
    const branch = (await git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    const head = (await git(worktreePath, ['rev-parse', 'HEAD'])).trim();
    const out = await git(worktreePath, ['status', '--porcelain', '-z', '-uall']);
    const parts = out.split('\0').filter(Boolean);
    const changedFiles: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const entry = parts[i]!;
      changedFiles.push(entry.slice(3));
      if (entry[0] === 'R' || entry[0] === 'C' || entry[1] === 'R' || entry[1] === 'C') i++; // skip the origin path of a rename/copy
    }
    return { branch, head, dirty: changedFiles.length > 0, changedFiles };
  }

  /** Never discards work: a dirty worktree is refused unless `force` is explicitly set by a human decision. */
  async remove(worktreePath: string, o: { force: boolean }): Promise<void> {
    const info = await this.inspect(worktreePath);
    if (info.dirty && !o.force) {
      throw new Error(`Worktree has uncommitted changes (dirty), refusing to remove: ${info.changedFiles.slice(0, 5).join(', ')}`);
    }
    const common = resolve(worktreePath, (await git(worktreePath, ['rev-parse', '--git-common-dir'])).trim());
    await git(common, ['--git-dir', common, 'worktree', 'remove', ...(o.force ? ['--force'] : []), '--', worktreePath]);
  }
}
