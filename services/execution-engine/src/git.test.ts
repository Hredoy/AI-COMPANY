import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitWorktrees, validateBranch } from './git.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

let root: string;
let repo: string;
const wt = new GitWorktrees();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'aico-git-'));
  repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'user.name', 'T');
  writeFileSync(join(repo, 'a.txt'), 'a');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('GitWorktrees', () => {
  it('creates_worktree_on_new_branch_from_base', async () => {
    const p = join(root, 'wt1');
    await wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/one', base: 'main' });
    expect(existsSync(join(p, 'a.txt'))).toBe(true);
    const info = await wt.inspect(p);
    expect(info.branch).toBe('feature/one');
    expect(info.dirty).toBe(false);
    expect(info.head).toBe(git(repo, 'rev-parse', 'main'));
  });

  it('second_create_same_path_fails_without_touching_first', async () => {
    const p = join(root, 'wt1');
    await wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/one', base: 'main' });
    writeFileSync(join(p, 'work.txt'), 'wip');
    await expect(wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/two', base: 'main' })).rejects.toThrow();
    expect(existsSync(join(p, 'work.txt'))).toBe(true);
    expect((await wt.inspect(p)).branch).toBe('feature/one');
  });

  it('inspect_reports_dirty_and_changed_files', async () => {
    const p = join(root, 'wt1');
    await wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/one', base: 'main' });
    writeFileSync(join(p, 'a.txt'), 'changed');
    writeFileSync(join(p, 'new.txt'), 'new');
    const info = await wt.inspect(p);
    expect(info.dirty).toBe(true);
    expect(info.changedFiles.sort()).toEqual(['a.txt', 'new.txt']);
  });

  it('remove_refuses_dirty_worktree_and_keeps_files', async () => {
    const p = join(root, 'wt1');
    await wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/one', base: 'main' });
    writeFileSync(join(p, 'work.txt'), 'wip');
    await expect(wt.remove(p, { force: false })).rejects.toThrow(/dirty|uncommitted/i);
    expect(existsSync(join(p, 'work.txt'))).toBe(true);
  });

  it('remove_clean_succeeds', async () => {
    const p = join(root, 'wt1');
    await wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/one', base: 'main' });
    await wt.remove(p, { force: false });
    expect(existsSync(p)).toBe(false);
  });

  it('rejects_protected_or_malformed_branch_names', async () => {
    for (const bad of ['main', 'master', 'develop', 'production', 'release/1', 'feature/', 'feature/a b', 'feature/../x', 'x/y', '-D', 'feature/a;rm']) {
      expect(() => validateBranch(bad), bad).toThrow();
    }
    for (const ok of ['feature/erp-1', 'bugfix/x.y_z', 'security/fix-1', 'task/ERP-12']) expect(() => validateBranch(ok), ok).not.toThrow();
    await expect(wt.create({ repoPath: repo, worktreePath: join(root, 'w'), branch: 'main', base: 'main' })).rejects.toThrow();
    expect(existsSync(join(root, 'w'))).toBe(false);
  });

  it('paths_with_spaces_work', async () => {
    const p = join(root, 'my work tree');
    await wt.create({ repoPath: repo, worktreePath: p, branch: 'feature/spaced', base: 'main' });
    writeFileSync(join(p, 'x y.txt'), 'x');
    const info = await wt.inspect(p);
    expect(info.changedFiles).toEqual(['x y.txt']);
    await wt.remove(p, { force: true });
    expect(existsSync(p)).toBe(false);
  });
});
