import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRunner, loadProfiles, type FakeStep, type WorktreeInfo } from '@aico/execution-engine';
import { ApiClient } from './api.js';
import { runSession, type Job, type LifecycleDeps } from './lifecycle.js';
import { startFakeApi, type FakeApi } from './testutil.js';

let api: FakeApi;
beforeEach(async () => { api = await startFakeApi(); });
afterEach(() => api.close());

const profile = loadProfiles({ profiles: [{ id: 'claude-aico', name: 'c', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\\x', allowedTaskClasses: ['coding', 'qa'] }] })[0]!;
const job = (over: Partial<Job> = {}): Job => ({
  id: 'job-1', idempotencyKey: 'job-1', employeeId: 'BE-001', repositoryId: 'repo-1', repoPath: 'E:\\repos\\erp', base: 'main',
  worktreePath: 'E:\\work\\erp\\wt1', branch: 'feature/erp-1', taskRef: 'ERP-1', prompt: 'do it', class: 'coding', ...over,
});

function git(info: Partial<WorktreeInfo> = {}) {
  const calls: string[] = [];
  return {
    calls,
    create: vi.fn(async () => { calls.push('create'); }),
    inspect: vi.fn(async (): Promise<WorktreeInfo> => ({ branch: 'feature/erp-1', head: 'abc', dirty: false, changedFiles: [], ...info })),
    remove: vi.fn(async () => { calls.push('remove'); }),
  };
}

const happy: FakeStep[] = [
  { kind: 'started', sdkSessionId: 'sdk-1' }, { kind: 'progress', text: 'working' }, { kind: 'cost', cents: 7 }, { kind: 'finished', outcome: 'success' },
];

function deps(script: FakeStep[], over: Partial<LifecycleDeps> = {}) {
  const g = git();
  const runner = new FakeRunner(script);
  const d: LifecycleDeps = { api: new ApiClient({ baseUrl: api.url, key: 'test-key', retryDelayMs: 1 }), git: g, runner, profile, heartbeatMs: 20, logFlushMs: 10, ...over };
  return { d, g, runner };
}

describe('runSession', () => {
  it('happy_path_reports_started_running_cost_completed_and_removes_clean_worktree', async () => {
    const seen: string[] = [];
    const { d, g, runner } = deps(happy, { onSessionId: (id) => seen.push(id) });
    const out = await runSession(job(), d);
    expect(seen).toEqual(['sess-1']);
    expect(out).toMatchObject({ status: 'completed', worktreeRemoved: true });
    expect(api.transitions()).toEqual(['running', 'completed']);
    expect(api.calls.find((c) => c.path.endsWith('/transition'))!.body.sdk_session_id).toBe('sdk-1');
    const cost = api.calls.find((c) => c.path.endsWith('/cost'))!;
    expect(cost.body.cents).toBe(7);
    expect(api.calls.some((c) => c.path.endsWith('/logs') && c.body.lines.some((l: any) => l.message === 'working'))).toBe(true);
    expect(g.calls).toEqual(['create', 'remove']);
    expect(runner.specs[0]).toMatchObject({ worktree: 'E:\\work\\erp\\wt1', prompt: 'do it', taskClass: 'coding', extraEnv: { CLAUDE_CONFIG_DIR: 'E:\\x' } });
  });

  it('dirty_worktree_is_kept_after_completion_for_review', async () => {
    const g = git({ dirty: true, changedFiles: ['a.ts'] });
    const { d } = deps(happy, { git: g });
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'completed', worktreeRemoved: false });
    expect(g.remove).not.toHaveBeenCalled();
  });

  it('refused_start_never_creates_worktree', async () => {
    api.respond.set('POST /internal/sessions', () => ({ status: 409, body: { error: { code: 'budget_exceeded', message: 'Project budget is exhausted.' } } }));
    const { d, g, runner } = deps(happy);
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'refused', code: 'budget_exceeded' });
    expect(g.create).not.toHaveBeenCalled();
    expect(runner.specs).toHaveLength(0);
    expect(api.transitions()).toEqual([]);
  });

  it('runner_failure_marks_failed_with_reason_and_releases', async () => {
    const { d, g } = deps([{ kind: 'started', sdkSessionId: 's' }, { kind: 'finished', outcome: 'failed', reason: 'auth' }]);
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'auth' });
    expect(api.transitions()).toEqual(['running', 'failed']);
    expect(api.calls.filter((c) => c.path.endsWith('/transition')).at(-1)!.body.reason).toBe('auth');
    expect(g.remove).not.toHaveBeenCalled(); // failed work is kept for inspection
  });

  it('failure_before_the_sdk_starts_goes_starting_to_failed', async () => {
    const { d } = deps([{ kind: 'finished', outcome: 'failed', reason: 'startup' }]);
    await runSession(job(), d);
    expect(api.transitions()).toEqual(['failed']);
  });

  it('worktree_creation_failure_fails_the_session_and_never_runs', async () => {
    const g = git();
    g.create.mockRejectedValueOnce(new Error('path exists'));
    const { d, runner } = deps(happy, { git: g });
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'worktree' });
    expect(api.transitions()).toEqual(['failed']);
    expect(runner.specs).toHaveLength(0);
  });

  it('blocked_event_transitions_to_blocked_and_back', async () => {
    const { d } = deps([
      { kind: 'started', sdkSessionId: 's' }, { kind: 'blocked', reason: 'need DB password' }, { kind: 'progress', text: 'got it' }, { kind: 'finished', outcome: 'success' },
    ]);
    await runSession(job(), d);
    expect(api.transitions()).toEqual(['running', 'blocked', 'running', 'completed']);
    expect(api.calls.filter((c) => c.path.endsWith('/transition'))[1]!.body.reason).toBe('need DB password');
  });

  it('rate_limited_session_waits_on_the_same_profile_and_is_never_moved', async () => {
    const onRateLimited = vi.fn();
    const { d, runner } = deps([
      { kind: 'started', sdkSessionId: 's' }, { kind: 'rate_limited', retryAfterSec: 600 }, { kind: 'progress', text: 'resumed' }, { kind: 'finished', outcome: 'success' },
    ], { onRateLimited });
    await runSession(job(), d);
    expect(api.transitions()).toEqual(['running', 'waiting', 'running', 'completed']);
    expect(api.calls.filter((c) => c.path.endsWith('/transition'))[1]!.body.reason).toBe('rate_limited');
    expect(onRateLimited).toHaveBeenCalledWith('claude-aico', 600);
    expect(runner.specs).toHaveLength(1);
    expect(api.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/internal/sessions')).toHaveLength(1);
  });

  it('heartbeats_sent_while_running_and_stop_after_finish', async () => {
    const { d } = deps([{ kind: 'started', sdkSessionId: 's' }, { delayMs: 130 }, { kind: 'finished', outcome: 'success' }]);
    await runSession(job(), d);
    const count = () => api.calls.filter((c) => c.path.endsWith('/heartbeat')).length;
    const n = count();
    expect(n).toBeGreaterThanOrEqual(3);
    await new Promise((r) => setTimeout(r, 80));
    expect(count()).toBe(n);
  });

  it('no_heartbeat_before_the_session_is_running', async () => {
    const { d } = deps([{ delayMs: 80 }, { kind: 'finished', outcome: 'failed', reason: 'startup' }]);
    await runSession(job(), d);
    expect(api.calls.filter((c) => c.path.endsWith('/heartbeat'))).toHaveLength(0);
  });

  it('budget_cannot_continue_aborts_runner_and_fails_budget_exceeded', async () => {
    api.respond.set('POST /internal/sessions/:id/cost', () => ({ status: 200, body: { data: { can_continue: false } } }));
    const { d } = deps([{ kind: 'started', sdkSessionId: 's' }, { kind: 'cost', cents: 99 }, { delayMs: 500 }, { kind: 'progress', text: 'never' }, { kind: 'finished', outcome: 'success' }]);
    const t0 = Date.now();
    const out = await runSession(job(), d);
    expect(Date.now() - t0).toBeLessThan(400);
    expect(out).toMatchObject({ status: 'failed', reason: 'budget_exceeded' });
    expect(api.transitions()).toEqual(['running', 'failed']);
    expect(api.calls.filter((c) => c.path.endsWith('/cost'))).toHaveLength(1);
  });

  it('heartbeat_conflict_means_the_api_gave_up_on_us_so_the_runner_is_stopped', async () => {
    api.respond.set('POST /internal/sessions/:id/heartbeat', () => ({ status: 409, body: { error: { code: 'invalid_transition', message: 'interrupted' } } }));
    const { d } = deps([{ kind: 'started', sdkSessionId: 's' }, { delayMs: 500 }, { kind: 'finished', outcome: 'success' }]);
    const t0 = Date.now();
    const out = await runSession(job(), d);
    expect(Date.now() - t0).toBeLessThan(400);
    expect(out.status).toBe('interrupted');
    expect(api.transitions()).toEqual(['running']); // no completed/failed claim after losing the lease
  });

  it('shutdown_signal_interrupts_the_session_keeping_the_worktree', async () => {
    const ac = new AbortController();
    const { d, g } = deps([{ kind: 'started', sdkSessionId: 's' }, { delayMs: 500 }, { kind: 'finished', outcome: 'success' }], { signal: ac.signal });
    setTimeout(() => ac.abort(), 60);
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'interrupted' });
    expect(api.transitions()).toEqual(['running', 'interrupted']);
    expect(g.remove).not.toHaveBeenCalled();
  });

  it('redelivered_job_for_a_session_stuck_in_starting_reuses_the_worktree_the_crashed_attempt_created', async () => {
    api.respond.set('POST /internal/sessions', () => ({ status: 200, body: { data: { id: 'sess-7', status: 'starting', idempotent_replay: true } } }));
    const { d, g } = deps(happy, { worktreeExists: () => true });
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'completed', sessionId: 'sess-7' });
    expect(g.create).not.toHaveBeenCalled();

    const again = deps(happy, { worktreeExists: () => false }); // crashed before the worktree existed: create it now
    await runSession(job(), again.d);
    expect(again.g.create).toHaveBeenCalledTimes(1);
  });

  it('replay_of_an_already_running_session_is_refused_not_run_twice', async () => {
    api.respond.set('POST /internal/sessions', () => ({ status: 200, body: { data: { id: 'sess-7', status: 'running', idempotent_replay: true } } }));
    const { d, g, runner } = deps(happy);
    expect(await runSession(job(), d)).toMatchObject({ status: 'refused', code: 'already_active' });
    expect(g.create).not.toHaveBeenCalled();
    expect(runner.specs).toHaveLength(0);
  });

  it('resume_with_a_missing_worktree_fails_instead_of_running_somewhere_else', async () => {
    const { d, runner } = deps(happy, { worktreeExists: () => false });
    const out = await runSession(job({ resume: { sessionId: 'sess-9' } }), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'worktree' });
    expect(runner.specs).toHaveLength(0);
  });

  it('resume_continues_an_interrupted_session_with_the_sdk_resume_id_and_skips_worktree_creation', async () => {
    const { d, g, runner } = deps(happy, { worktreeExists: () => true });
    const out = await runSession(job({ resume: { sessionId: 'sess-9', sdkSessionId: 'sdk-old' } }), d);
    expect(out).toMatchObject({ status: 'completed', sessionId: 'sess-9' });
    expect(g.create).not.toHaveBeenCalled();
    expect(runner.specs[0]!.resume).toBe('sdk-old');
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/v1/internal/sessions')).toBe(false);
    expect(api.transitions()).toEqual(['running', 'completed']);
  });
});

describe('model routing', () => {
  const gw = loadProfiles({ profiles: [{ id: 'omniroute', name: 'o', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'OMNIROUTE_API_KEY', baseUrl: 'http://localhost:20128', model: 'auto', models: { coding: 'auto/coding', qa: 'auto/fast' }, allowedTaskClasses: ['coding', 'qa'] }] })[0]!;
  const env = { Path: 'C:\bin', OMNIROUTE_API_KEY: 'sk-omni' };

  it('uses_the_profile_model_for_the_task_class_and_a_job_model_overrides_it', async () => {
    const a = deps(happy, { profile: gw, baseEnv: env });
    await runSession(job({ class: 'coding' }), a.d);
    expect(a.runner.specs[0]!.model).toBe('auto/coding');
    expect(a.runner.specs[0]!.extraEnv).toEqual({ ANTHROPIC_BASE_URL: 'http://localhost:20128', ANTHROPIC_AUTH_TOKEN: 'sk-omni' });

    const b = deps(happy, { profile: gw, baseEnv: env });
    await runSession(job({ id: 'j2', idempotencyKey: 'j2', class: 'qa' }), b.d);
    expect(b.runner.specs[0]!.model).toBe('auto/fast');

    const c = deps(happy, { profile: gw, baseEnv: env });
    await runSession(job({ id: 'j3', idempotencyKey: 'j3', model: 'openai/gpt-5.4' }), c.d);
    expect(c.runner.specs[0]!.model).toBe('openai/gpt-5.4');
  });

  it('a_missing_gateway_key_fails_the_session_as_auth_before_any_run', async () => {
    const { d, runner } = deps(happy, { profile: gw, baseEnv: { Path: 'x' } });
    const out = await runSession(job(), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'auth' });
    expect(runner.specs).toHaveLength(0);
  });
});

describe('task link', () => {
  it('start_session_carries_the_task_id_and_resume_does_not_start_a_new_session', async () => {
    const { d } = deps(happy);
    await runSession(job({ taskId: '01a1c07f-c19d-7178-880c-3c6435e8530b' }), d);
    const start = api.calls.find((c) => c.method === 'POST' && c.path === '/api/v1/internal/sessions')!;
    expect(start.body.task_id).toBe('01a1c07f-c19d-7178-880c-3c6435e8530b');

    const plain = deps(happy);
    await runSession(job({ id: 'j9', idempotencyKey: 'j9' }), plain.d);
    const starts = api.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/internal/sessions');
    expect(starts[1]!.body.task_id).toBeUndefined();
  });
});

describe('runSession attachments', () => {
  const files = [{ name: 'Spec.txt', path: 'E:/attachments/task/t1/a.txt', bytes: 12 }];

  it('copies the attachments into the worktree after it exists and before the runner starts', async () => {
    const order: string[] = [];
    const { d, g, runner } = deps(happy, { copyAttachments: async (f, wt) => { order.push(`copy:${f.length}:${wt}`); expect(g.calls).toContain('create'); expect(runner.specs).toHaveLength(0); } });
    const out = await runSession(job({ attachments: files }), d);
    expect(order).toEqual(['copy:1:E:\\work\\erp\\wt1']);
    expect(out).toMatchObject({ status: 'completed' });
  });

  it('a failed copy fails the session with reason attachments and never runs the agent without its files', async () => {
    const { d, runner } = deps(happy, { copyAttachments: async () => { throw new Error('missing'); } });
    const out = await runSession(job({ attachments: files }), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'attachments' });
    expect(runner.specs).toHaveLength(0);
    expect(api.transitions()).toEqual(['failed']);
  });

  it('does not touch attachments for a job that has none', async () => {
    let called = false;
    const { d } = deps(happy, { copyAttachments: async () => { called = true; } });
    await runSession(job(), d);
    expect(called).toBe(false);
  });
});

describe('runSession attachment failures', () => {
  const files = [{ name: 'Spec.txt', path: 'E:/attachments/task/t1/a.txt', bytes: 12 }];

  it('the failure reason says which file and why, not just "attachments"', async () => {
    const { d } = deps(happy, { copyAttachments: async () => { throw new Error('Attachment "Spec.txt" is missing from storage.'); } });
    const out = await runSession(job({ attachments: files }), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'attachments' });
    const t = api.calls.find((c) => c.path.endsWith('/transition'))!;
    expect(t.body.reason).toContain('Spec.txt');
    expect(String(t.body.reason).startsWith('attachments')).toBe(true);
    expect(String(t.body.reason).length).toBeLessThanOrEqual(200);
  });

  it('keeps a reused worktree (it may hold committed work) when the copy fails', async () => {
    const g = git();
    const { d } = deps(happy, { git: g, worktreeExists: () => true, copyAttachments: async () => { throw new Error('x'); } });
    const out = await runSession(job({ attachments: files, reuseWorktree: true }), d);
    expect(out).toMatchObject({ status: 'failed', reason: 'attachments' });
    expect(g.remove).not.toHaveBeenCalled();
  });
});