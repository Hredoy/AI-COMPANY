import { describe, expect, it } from 'vitest';
import { validateBranch } from '@aico/execution-engine';
import { buildJob, parseJobRequest, ValidationError } from './enqueue.js';

const repo = { id: 'r1', local_path: 'E:/repos/erp', default_branch: 'main', project_key: 'ERP', project_priority: 2, project_deadline: '2026-12-01', project_status: 'active' };
const body = { employee_id: 'BE-001', repository_id: '00000000-0000-0000-0000-000000000001', task_ref: 'ERP-12 Fix login!', prompt: 'fix it', class: 'coding', idempotency_key: 'job-42' };

describe('enqueue', () => {
  it('builds_a_valid_branch_and_stable_unique_worktree_per_idempotency_key', () => {
    const a = buildJob(parseJobRequest(body), repo, { worktreesRoot: 'E:\\wt' }, 1000);
    expect(() => validateBranch(a.branch)).not.toThrow();
    expect(a.worktreePath.replace(/\\/g, '/')).toMatch(/^E:\/wt\/ERP\/erp-12-fix-login-[0-9a-f]{8}$/);
    expect(a).toMatchObject({ id: 'job-42', repoPath: 'E:/repos/erp', base: 'main', projectPriority: 2, deadline: '2026-12-01', enqueuedAt: 1000, class: 'coding' });
    const again = buildJob(parseJobRequest(body), repo, { worktreesRoot: 'E:\\wt' }, 2000);
    expect(again.worktreePath).toBe(a.worktreePath);
    const other = buildJob(parseJobRequest({ ...body, idempotency_key: 'job-43' }), repo, { worktreesRoot: 'E:\\wt' });
    expect(other.worktreePath).not.toBe(a.worktreePath);
    expect(other.branch).not.toBe(a.branch);
  });

  it('rejects_bad_requests_and_repositories_without_a_local_path', () => {
    for (const bad of [{}, { ...body, class: 'deploy' }, { ...body, idempotency_key: 'a:b' }, { ...body, employee_id: 'bob' }, { ...body, prompt: '' }, { ...body, task_cap_cents: -1 }]) {
      expect(() => parseJobRequest(bad), JSON.stringify(bad)).toThrow(ValidationError);
    }
    expect(() => buildJob(parseJobRequest(body), { ...repo, local_path: null }, { worktreesRoot: 'E:\\wt' })).toThrow(/local_path/);
    expect(() => buildJob(parseJobRequest(body), { ...repo, project_status: 'paused' }, { worktreesRoot: 'E:\\wt' })).toThrow(/active/);
  });
});

describe('retry_safe', () => {
  const repo2 = { id: 'r1', local_path: 'E:/repos/erp', default_branch: 'main', project_key: 'ERP', project_priority: 2, project_deadline: null, project_status: 'active' };
  const b2 = { employee_id: 'BE-001', repository_id: '00000000-0000-0000-0000-000000000001', task_ref: 'ERP-1', prompt: 'p', idempotency_key: 'k1' };

  it('defaults_to_safe_for_read_only_qa_and_unsafe_for_coding_unless_the_ceo_says_otherwise', () => {
    const j = (o: Record<string, unknown>) => buildJob(parseJobRequest({ ...b2, ...o }), repo2, { worktreesRoot: 'E:\\wt' });
    expect(j({ class: 'qa' }).retrySafe).toBe(true);
    expect(j({ class: 'coding' }).retrySafe).toBe(false);
    expect(j({ class: 'coding', retry_safe: true }).retrySafe).toBe(true);
    expect(j({ class: 'qa', retry_safe: false }).retrySafe).toBe(false);
    expect(() => parseJobRequest({ ...b2, class: 'qa', retry_safe: 'yes' })).toThrow(ValidationError);
  });
});

describe('task_id', () => {
  const repo3 = { id: 'r1', local_path: 'E:/repos/erp', default_branch: 'main', project_key: 'ERP', project_priority: 2, project_deadline: null, project_status: 'active' };
  const b3 = { employee_id: 'BE-001', repository_id: '00000000-0000-0000-0000-000000000001', task_ref: 'ERP Fix login', prompt: 'p', class: 'coding', idempotency_key: 'k9' };
  const TASK = '01a1c07f-c19d-7178-880c-3c6435e8530b';

  it('job_request_accepts_task_id_and_builds_it_into_the_job', () => {
    const job = buildJob(parseJobRequest({ ...b3, task_id: TASK }), repo3, { worktreesRoot: 'E:/wt' });
    expect(job.taskId).toBe(TASK);
    expect(buildJob(parseJobRequest(b3), repo3, { worktreesRoot: 'E:/wt' }).taskId).toBeUndefined();
    expect(() => parseJobRequest({ ...b3, task_id: 'not-a-uuid' })).toThrow(ValidationError);
  });
});

describe('parseJobRequest attachments', () => {
  const base = { employee_id: 'BE-001', repository_id: '00000000-0000-0000-0000-000000000001', task_ref: 'ERP-1', prompt: 'do it', class: 'coding', idempotency_key: 'job-att' };
  const file = (over: Record<string, unknown> = {}) => ({ name: 'Spec.txt', path: 'E:/attachments/task/t1/a.txt', bytes: 12, ...over });

  it('has no attachments unless the caller sends some', () => {
    expect(parseJobRequest(base).attachments).toBeUndefined();
  });
  it('accepts a list of name, path and size', () => {
    expect(parseJobRequest({ ...base, attachments: [file(), file({ name: 'b.png' })] }).attachments).toEqual([
      { name: 'Spec.txt', path: 'E:/attachments/task/t1/a.txt', bytes: 12 }, { name: 'b.png', path: 'E:/attachments/task/t1/a.txt', bytes: 12 },
    ]);
  });
  it('rejects a list that is not an array, is too long, or holds a bad entry', () => {
    expect(() => parseJobRequest({ ...base, attachments: 'x' })).toThrow(ValidationError);
    expect(() => parseJobRequest({ ...base, attachments: Array.from({ length: 11 }, () => file()) })).toThrow(ValidationError);
    for (const bad of [file({ name: 'NUL.txt' }), file({ name: 'com1.md' }), file({ name: '../x' }), file({ name: 'a/b' }), file({ name: '' }), file({ path: '' }), file({ path: 5 }), file({ bytes: -1 }), file({ bytes: 1.5 }), file({ bytes: 26 * 1024 * 1024 }), null, 'str']) {
      expect(() => parseJobRequest({ ...base, attachments: [bad] }), JSON.stringify(bad)).toThrow(ValidationError);
    }
  });
});