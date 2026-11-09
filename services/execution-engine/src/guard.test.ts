import { describe, expect, it } from 'vitest';
import { denyReason, isInsideWorktree } from './guard.js';

const WIN = 'E:\\work\\erp\\wt1';
const POSIX = '/work/erp/wt1';

describe('guard', () => {
  it('guard_denies_paths_outside_worktree_including_dotdot_and_sibling_prefix', () => {
    for (const p of ['E:\\work\\erp\\wt1\\..\\other\\f.ts', 'E:\\work\\erp\\wt10\\f.ts', 'E:\\work\\erp', 'C:\\Windows\\win.ini', '..\\x', 'E:/work/erp/wt1/../../secret']) {
      expect(isInsideWorktree(p, WIN, 'win32'), p).toBe(false);
    }
    for (const p of ['/work/erp/wt1/../x', '/work/erp/wt10/f', '/etc/passwd', '../x', '/work/erp/wt1/..']) {
      expect(isInsideWorktree(p, POSIX, 'linux'), p).toBe(false);
    }
    expect(denyReason('Write', { file_path: 'C:\\Users\\x\\.ssh\\id_rsa', content: 'x' }, WIN, 'win32')).toMatch(/outside/i);
    expect(denyReason('Read', { file_path: '/etc/passwd' }, POSIX, 'linux')).toMatch(/outside/i);
    expect(denyReason('NotebookEdit', { notebook_path: 'E:\\other\\n.ipynb' }, WIN, 'win32')).toMatch(/outside/i);
    expect(denyReason('Grep', { pattern: 'x', path: 'E:\\other' }, WIN, 'win32')).toMatch(/outside/i);
  });

  it('guard_allows_inside_and_case_variants_on_windows', () => {
    for (const p of ['E:\\work\\erp\\wt1\\src\\a.ts', 'e:/WORK/erp/WT1/src/a.ts', 'src/a.ts', '.\\src\\a.ts', 'E:\\work\\erp\\wt1']) {
      expect(isInsideWorktree(p, WIN, 'win32'), p).toBe(true);
    }
    expect(isInsideWorktree('/work/erp/wt1/src/a.ts', POSIX, 'linux')).toBe(true);
    expect(isInsideWorktree('/WORK/erp/wt1/a', POSIX, 'linux')).toBe(false); // posix is case-sensitive
    expect(denyReason('Edit', { file_path: 'src/a.ts' }, WIN, 'win32')).toBeNull();
    expect(denyReason('Glob', { pattern: '**/*.ts' }, WIN, 'win32')).toBeNull();
  });

  it('guard_denies_git_push_force_branch_delete_but_allows_git_status_commit', () => {
    const bad = [
      'git push', 'git push origin feature/x', 'git -C ../other push', 'git push --force', 'git push -f origin main',
      'git branch -D feature/x', 'git branch -d feature/x', 'git branch --delete x', 'git reset --hard origin/main',
      'git merge main', 'git status && git push', 'git commit -m x --force', 'rm -rf /', 'rm -rf ~', 'rm -fr C:\\',
    ];
    for (const c of bad) expect(denyReason('Bash', { command: c }, WIN, 'win32'), c).not.toBeNull();
    const good = ['git status', 'git diff --stat', 'git add -A', 'git commit -m "add feature"', 'npm test', 'rm -rf node_modules', 'git log --oneline -5'];
    for (const c of good) expect(denyReason('Bash', { command: c }, WIN, 'win32'), c).toBeNull();
  });
});
