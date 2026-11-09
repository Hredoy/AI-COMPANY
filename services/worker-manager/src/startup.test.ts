import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorktreeInfo } from '@aico/execution-engine';
import { ApiClient } from './api.js';
import type { Job } from './lifecycle.js';
import { JobQueue } from './queue.js';
import { recoverInterrupted } from './startup.js';
import { startFakeApi, testRedis, type FakeApi, type TestRedis } from './testutil.js';

let api: FakeApi;
let t: TestRedis;
let q: JobQueue;
beforeEach(async () => {
  api = await startFakeApi();
  t = await testRedis();
  q = new JobQueue({ connection: t.connection, prefix: t.prefix });
});
afterEach(async () => { await q.close(); await t.cleanup(); await api.close(); });

const orig = (key: string): Job => ({
  id: key, idempotencyKey: key, employeeId: 'BE-001', repositoryId: 'r', repoPath: 'E:/r', base: 'main', worktreePath: `E:/w/${key}`,
  branch: `feature/${key}`, taskRef: 'T-1', prompt: 'original prompt', class: 'coding', projectPriority: 2, deadline: null, enqueuedAt: 5,
});
const row = (id: string, key: string, over: Record<string, unknown> = {}) => ({
  id, status: 'interrupted', idempotency_key: key, employee_code: 'BE-001', sdk_session_id: 'sdk-' + id, worktree_path: `E:/w/${key}`, recovery_count: 0, ...over,
});
const info = (dirty: boolean): WorktreeInfo => ({ branch: 'feature/x', head: 'abc', dirty, changedFiles: dirty ? ['a.ts'] : [] });
const deps = (over: Record<string, unknown> = {}) => ({
  api: new ApiClient({ baseUrl: api.url, key: 'test-key', retryDelayMs: 1 }), queue: q, maxAttempts: 2, activeSessionIds: new Set<string>(),
  git: { inspect: vi.fn(async () => info(true)) }, worktreeExists: () => true, ...over,
});
const recoveryCalls = () => api.calls.filter((c) => c.path.endsWith('/recovery')).map((c) => c.body);

describe('recoverInterrupted', () => {
  it('startup_recovery_marks_overdue_interrupted_and_enqueues_resume_for_resumable', async () => {
    await q.add(orig('k1'));
    api.respond.set('GET /internal/sessions', () => ({ status: 200, body: { data: [row('sess-1', 'k1')] } }));
    api.respond.set('POST /internal/sessions/expire-leases', () => ({ status: 200, body: { data: { expired: ['sess-1'] } } }));
    const r = await recoverInterrupted(deps());
    expect(api.calls.some((c) => c.path.endsWith('/expire-leases'))).toBe(true); // overdue sessions are interrupted first
    expect(r).toEqual({ expired: 1, resumed: 1, restarted: 0, reassigned: 0, failed: 0, skipped: 0 });
    expect(recoveryCalls()).toEqual([expect.objectContaining({ action: 'resume' })]);
    const resumed = await q.getJobData('k1-r1');
    expect(resumed).toMatchObject({ resume: { sessionId: 'sess-1', sdkSessionId: 'sdk-sess-1' }, worktreePath: 'E:/w/k1', branch: 'feature/k1', employeeId: 'BE-001' });
    expect(resumed?.prompt).toMatch(/continue/i);
    expect(api.transitions()).toEqual([]); // the session stays interrupted until the resumed run reports started
  });

  it('restart_without_sdk_session_fails_the_old_session_and_reuses_the_worktree_noting_preserved_changes', async () => {
    await q.add(orig('k2'));
    api.respond.set('GET /internal/sessions', () => ({ status: 200, body: { data: [row('sess-2', 'k2', { sdk_session_id: null })] } }));
    const r = await recoverInterrupted(deps());
    expect(r.restarted).toBe(1);
    expect(api.transitions()).toEqual(['failed']);
    const job = await q.getJobData('k2-r1');
    expect(job).toMatchObject({ worktreePath: 'E:/w/k2', branch: 'feature/k2', reuseWorktree: true });
    expect(job?.resume).toBeUndefined();
    expect(job?.prompt).toContain('original prompt');
    expect(job?.prompt).toMatch(/uncommitted changes/i);
  });

  it('missing_worktree_reassigns_to_a_fresh_worktree_and_branch', async () => {
    await q.add(orig('k3'));
    api.respond.set('GET /internal/sessions', () => ({ status: 200, body: { data: [row('sess-3', 'k3')] } }));
    const r = await recoverInterrupted(deps({ worktreeExists: () => false }));
    expect(r.reassigned).toBe(1);
    expect(api.transitions()).toEqual(['failed']);
    const job = await q.getJobData('k3-r1');
    expect(job?.worktreePath).not.toBe('E:/w/k3');
    expect(job?.branch).toBe('feature/k3-r1');
    expect(job?.reuseWorktree).toBeFalsy();
  });

  it('exhausted_attempts_or_lost_job_data_fail_the_session_and_enqueue_nothing', async () => {
    await q.add(orig('k4'));
    api.respond.set('GET /internal/sessions', () => ({
      status: 200,
      body: { data: [row('sess-4', 'k4', { recovery_count: 3 }), row('sess-5', 'never-queued')] },
    }));
    const r = await recoverInterrupted(deps());
    expect(r.failed).toBe(2);
    expect(api.transitions()).toEqual(['failed', 'failed']);
    expect((await q.counts()).waiting).toBe(1); // only the original k4
  });

  it('sessions_this_worker_is_running_are_skipped', async () => {
    await q.add(orig('k6'));
    api.respond.set('GET /internal/sessions', () => ({ status: 200, body: { data: [row('sess-6', 'k6')] } }));
    const r = await recoverInterrupted(deps({ activeSessionIds: new Set(['sess-6']) }));
    expect(r.skipped).toBe(1);
    expect(recoveryCalls()).toEqual([]);
  });

  it('running_it_twice_does_not_enqueue_the_same_recovery_twice', async () => {
    await q.add(orig('k7'));
    api.respond.set('GET /internal/sessions', () => ({ status: 200, body: { data: [row('sess-7', 'k7')] } }));
    await recoverInterrupted(deps());
    await recoverInterrupted(deps());
    expect((await q.counts()).waiting).toBe(2); // original + k7-r1, once
  });
});
