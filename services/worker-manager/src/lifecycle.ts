import { existsSync } from 'node:fs';
import { modelFor, profileEnv, type GitWorktrees, type Profile, type Runner, type RunnerSpec, type TaskClass } from '@aico/execution-engine';
import { ApiError, type ApiClient } from './api.js';
import type { SchedJob } from './scheduler.js';
import type { AttachmentFile } from './attachments.js';

export interface Job extends Partial<SchedJob> {
  id: string;
  idempotencyKey: string;
  employeeId: string;
  repositoryId: string;
  repoPath: string;
  base: string;
  worktreePath: string;
  branch: string;
  taskRef: string;
  prompt: string;
  class: TaskClass;
  taskCapCents?: number;
  /** The platform task this session works on; Laravel keeps the task status in step with the session. */
  taskId?: string;
  model?: string;
  /** Files copied into the worktree before the agent starts. */
  attachments?: AttachmentFile[];
  /** Continue an interrupted session (recovery). */
  resume?: { sessionId: string; sdkSessionId?: string | null };
  /** Recovery restart: the worktree (and its uncommitted changes) already exists and must be reused, not recreated. */
  reuseWorktree?: boolean;
  /** Set on recovery jobs: the interrupted session they continue or replace. */
  recoveryOf?: string;
}

export interface LifecycleDeps {
  api: Pick<ApiClient, 'startSession' | 'transition' | 'heartbeat' | 'cost' | 'logs'>;
  git: Pick<GitWorktrees, 'create' | 'inspect' | 'remove'>;
  runner: Runner;
  profile: Profile;
  heartbeatMs: number;
  logFlushMs?: number;
  /** Aborted on worker shutdown: the session becomes `interrupted` and its worktree is kept. */
  signal?: AbortSignal;
  onRateLimited?: (profileId: string, retryAfterSec?: number) => void;
  /** Called once the session id is known, so the process can tell the recovery sweep which sessions are its own. */
  onSessionId?: (sessionId: string) => void;
  baseEnv?: Record<string, string | undefined>;
  worktreeExists?: (path: string) => boolean;
  claudeExecutable?: string;
  /** Copies a job's attachments into its worktree. A job that has attachments cannot run without it. */
  copyAttachments?: (files: AttachmentFile[], worktree: string) => Promise<unknown>;
}

export type SessionOutcome =
  | { status: 'refused'; code: string; httpStatus: number; message: string }
  | { status: 'completed' | 'failed' | 'interrupted'; sessionId: string; reason?: string; worktreeRemoved: boolean };

type State = 'starting' | 'running' | 'waiting' | 'blocked';
type Stop = 'budget' | 'lease' | 'shutdown';

const TERMINAL = ['completed', 'failed', 'stopped'];

/** Drives exactly one session from start to a terminal (or interrupted) state. Laravel decides every transition. */
export async function runSession(job: Job, d: LifecycleDeps): Promise<SessionOutcome> {
  let sessionId: string;
  let reuse = job.reuseWorktree === true;
  if (job.resume) {
    sessionId = job.resume.sessionId;
  } else {
    try {
      const s = await d.api.startSession({
        employee_id: job.employeeId, repository_id: job.repositoryId, task_ref: job.taskRef, idempotency_key: job.idempotencyKey,
        worktree_path: job.worktreePath, branch: job.branch, ...(job.taskCapCents !== undefined ? { budget_cap_cents: job.taskCapCents } : {}),
        ...(job.taskId ? { task_id: job.taskId } : {}),
      });
      if (s.idempotent_replay && s.status !== 'starting') {
        return TERMINAL.includes(s.status)
          ? { status: s.status as 'completed' | 'failed', sessionId: s.id, worktreeRemoved: false }
          : { status: 'refused', code: 'already_active', httpStatus: 200, message: `Session ${s.id} is already ${s.status}.` };
      }
      sessionId = s.id;
      // A redelivered job whose session is still "starting": the crashed attempt may already have created the worktree.
      if (s.idempotent_replay) reuse = true;
    } catch (e) {
      if (e instanceof ApiError) return { status: 'refused', code: e.code, httpStatus: e.status, message: e.message };
      throw e;
    }
  }

  d.onSessionId?.(sessionId);
  const exists = d.worktreeExists ?? existsSync;
  const ac = new AbortController();
  let stop: Stop | null = null;
  const stopWith = (r: Stop) => { if (!stop) { stop = r; ac.abort(); } };
  const onShutdown = () => stopWith('shutdown');
  if (d.signal?.aborted) stop = 'shutdown';
  d.signal?.addEventListener('abort', onShutdown, { once: true });

  let state: State = 'starting';
  const go = async (to: Parameters<ApiClient['transition']>[1], o: { reason?: string; sdkSessionId?: string } = {}): Promise<boolean> => {
    try {
      await d.api.transition(sessionId, to, o);
      return true;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) stopWith('lease');
      return false;
    }
  };
  const finish = async (status: 'completed' | 'failed' | 'interrupted', reason?: string, removed = false): Promise<SessionOutcome> => ({
    status, sessionId, ...(reason ? { reason } : {}), worktreeRemoved: removed,
  });

  // Worktree
  if (stop !== 'shutdown') {
    if (job.resume) {
      if (!exists(job.worktreePath)) {
        await go('failed', { reason: 'worktree' });
        return finish('failed', 'worktree');
      }
    } else if (!(reuse && exists(job.worktreePath))) {
      try {
        await d.git.create({ repoPath: job.repoPath, worktreePath: job.worktreePath, branch: job.branch, base: job.base });
      } catch {
        await go('failed', { reason: 'worktree' });
        d.signal?.removeEventListener('abort', onShutdown);
        return finish('failed', 'worktree');
      }
    }
  } else {
    await go('failed', { reason: 'shutdown' });
    return finish('failed', 'shutdown');
  }

  // Attachments: the agent must not run without the files it was promised.
  if (job.attachments?.length) {
    try {
      if (!d.copyAttachments) throw new Error('no attachment copier configured');
      await d.copyAttachments(job.attachments, job.worktreePath);
    } catch (e) {
      // The reason names the file and the cause so the person who sees the failed task can fix it.
      await go('failed', { reason: `attachments: ${(e as Error).message}`.slice(0, 200) });
      d.signal?.removeEventListener('abort', onShutdown);
      // A freshly created worktree is empty and not worth keeping; a reused or resumed one may hold committed work.
      if (!reuse && !job.resume) await d.git.remove(job.worktreePath, { force: false }).catch(() => {});
      return finish('failed', 'attachments');
    }
  }

  // Runner spec (credentials come only from the profile)
  let spec: RunnerSpec;
  try {
    spec = {
      prompt: job.prompt, worktree: job.worktreePath, taskClass: job.class,
      extraEnv: profileEnv(d.profile, d.baseEnv ?? process.env),
      ...(modelFor(d.profile, job.class, job.model) ? { model: modelFor(d.profile, job.class, job.model)! } : {}),
      ...(job.taskCapCents !== undefined ? { taskCapCents: job.taskCapCents } : {}),
      ...(job.resume?.sdkSessionId ? { resume: job.resume.sdkSessionId } : {}),
      ...(d.claudeExecutable ? { pathToClaudeCodeExecutable: d.claudeExecutable } : {}),
    };
  } catch {
    await go('failed', { reason: 'auth' });
    return finish('failed', 'auth');
  }

  // Heartbeat + log flushing
  let hb: NodeJS.Timeout | undefined;
  let hbBusy = false;
  const startHeartbeat = () => {
    hb = setInterval(async () => {
      if (hbBusy) return;
      hbBusy = true;
      try { await d.api.heartbeat(sessionId); } catch (e) {
        if (e instanceof ApiError && (e.status === 409 || e.status === 404)) stopWith('lease');
      } finally { hbBusy = false; }
    }, d.heartbeatMs);
  };
  const lines: Array<{ level: string; message: string }> = [];
  let flushing: Promise<void> = Promise.resolve();
  const flush = () => {
    flushing = flushing.then(async () => {
      while (lines.length) {
        const chunk = lines.splice(0, 100);
        try { await d.api.logs(sessionId, chunk); } catch { /* logs are best effort */ }
      }
    });
    return flushing;
  };
  const logTimer = setInterval(() => void flush(), d.logFlushMs ?? 1000);

  let finishedEvent: { outcome: 'success' | 'failed'; reason?: string } | null = null;
  let costN = 0;
  const ensureRunning = async () => {
    if (state === 'running') return;
    if (await go('running')) state = 'running';
  };

  try {
    if (stop === null) {
      for await (const ev of d.runner.run(spec, ac.signal)) {
        if (ev.kind === 'started') {
          if (state === 'starting') {
            if (await go('running', { sdkSessionId: ev.sdkSessionId })) { state = 'running'; startHeartbeat(); }
          }
        } else if (ev.kind === 'progress') {
          if (state === 'starting') { if (await go('running')) { state = 'running'; startHeartbeat(); } } else await ensureRunning();
          lines.push({ level: 'info', message: ev.text });
        } else if (ev.kind === 'blocked') {
          if (state === 'running' && (await go('blocked', { reason: ev.reason }))) state = 'blocked';
          lines.push({ level: 'warn', message: `Blocked: ${ev.reason}` });
        } else if (ev.kind === 'rate_limited') {
          if (state === 'running' && (await go('waiting', { reason: 'rate_limited' }))) state = 'waiting';
          d.onRateLimited?.(d.profile.id, ev.retryAfterSec);
          lines.push({ level: 'warn', message: 'Rate limited; waiting on the same profile.' });
        } else if (ev.kind === 'cost') {
          try {
            const r = await d.api.cost(sessionId, ev.cents, `cost-${++costN}`);
            if (!r.can_continue) stopWith('budget');
          } catch { /* the next cost report retries the check */ }
        } else if (ev.kind === 'finished') {
          finishedEvent = { outcome: ev.outcome, ...(ev.reason ? { reason: ev.reason } : {}) };
          break;
        }
        if (stop === 'lease') break;
      }
    }
  } finally {
    if (hb) clearInterval(hb);
    clearInterval(logTimer);
    d.signal?.removeEventListener('abort', onShutdown);
    await flush();
  }

  const why = stop as Stop | null;
  if (why === 'lease') return finish('interrupted', 'lease_lost');
  if (why === 'shutdown') {
    if (state === 'starting') { await go('failed', { reason: 'shutdown' }); return finish('failed', 'shutdown'); }
    await go('interrupted', { reason: 'worker_shutdown' });
    return finish('interrupted', 'worker_shutdown');
  }
  if (why === 'budget') {
    await go('failed', { reason: 'budget_exceeded' });
    return finish('failed', 'budget_exceeded');
  }
  const fin = finishedEvent as { outcome: 'success' | 'failed'; reason?: string } | null;
  if (fin?.outcome === 'success') {
    if (!(await go('completed'))) return finish('interrupted', 'lease_lost');
    let removed = false;
    try {
      const info = await d.git.inspect(job.worktreePath);
      if (!info.dirty) { await d.git.remove(job.worktreePath, { force: false }); removed = true; }
    } catch { /* keep the worktree if in doubt */ }
    return finish('completed', undefined, removed);
  }
  const reason = fin?.reason ?? 'execution_error';
  await go('failed', { reason });
  return finish('failed', reason);
}
