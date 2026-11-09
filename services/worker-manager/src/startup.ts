import type { WorktreeInfo } from '@aico/execution-engine';
import type { ApiClient } from './api.js';
import type { Job } from './lifecycle.js';
import type { JobQueue } from './queue.js';
import { decideRecovery } from './recovery.js';

export interface RecoverDeps {
  api: Pick<ApiClient, 'expireLeases' | 'listSessions' | 'recovery' | 'transition'>;
  queue: JobQueue;
  git: { inspect(path: string): Promise<WorktreeInfo> };
  worktreeExists: (path: string) => boolean;
  maxAttempts: number;
  /** Sessions this process is running right now: never touched. */
  activeSessionIds: Set<string>;
}

export interface RecoverSummary {
  expired: number;
  resumed: number;
  restarted: number;
  reassigned: number;
  failed: number;
  skipped: number;
}

const CONTINUE = 'Continue the task from where you stopped. Start with `git status` and `git log` to see what is already done, then finish the work.';
const PRESERVED = '\n\nNOTE: an earlier attempt was interrupted and left uncommitted changes in this worktree. Review them with `git status` and `git diff`, keep the useful work, and continue. Do not discard or reset them.';

/**
 * Called at boot and on a timer. Interrupts overdue sessions (lease expiry), then decides for each
 * interrupted session whether to resume, restart, reassign or fail it. Never cleans a worktree.
 */
export async function recoverInterrupted(d: RecoverDeps): Promise<RecoverSummary> {
  const sum: RecoverSummary = { expired: 0, resumed: 0, restarted: 0, reassigned: 0, failed: 0, skipped: 0 };
  sum.expired = (await d.api.expireLeases()).expired.length;

  for (const row of await d.api.listSessions(['interrupted'])) {
    const id = row.id;
    if (d.activeSessionIds.has(id) || (await d.queue.hasPendingRecovery(id))) { sum.skipped++; continue; }

    const key = String(row.idempotency_key ?? '');
    const original = await d.queue.getJobData(key);
    const attempts = Number(row.recovery_count ?? 0);
    const path = String(row.worktree_path ?? '');
    let wt: WorktreeInfo | null = null;
    if (path && d.worktreeExists(path)) {
      try { wt = await d.git.inspect(path); } catch { wt = null; }
    }
    let decision = decideRecovery({ id, sdk_session_id: (row.sdk_session_id as string | null) ?? null, attempts }, wt, { maxAttempts: d.maxAttempts });
    if (!original && decision.action !== 'fail') {
      decision = { action: 'fail', reason: 'The original job data is gone, so the work cannot be re-queued safely.', preserveChanges: !!wt?.dirty };
    }

    const n = attempts + 1;
    const newId = `${key}-r${n}`;
    const base = original ? { ...original, id: newId, idempotencyKey: newId, recoveryOf: id } : undefined;

    if (decision.action === 'fail' || !base) {
      await d.api.recovery(id, 'fail', decision.reason);
      await d.api.transition(id, 'failed', { reason: 'recovery_failed' });
      sum.failed++;
      continue;
    }
    if (decision.action === 'resume') {
      const { duplicate } = await d.queue.add({ ...base, prompt: CONTINUE, resume: { sessionId: id, sdkSessionId: (row.sdk_session_id as string | null) ?? null } });
      if (!duplicate) await d.api.recovery(id, 'resume', decision.reason);
      sum.resumed++;
    } else if (decision.action === 'restart') {
      await d.api.recovery(id, 'restart', decision.reason);
      await d.api.transition(id, 'failed', { reason: 'recovery_restart' });
      const job: Job = { ...base, reuseWorktree: true, prompt: decision.preserveChanges ? original!.prompt + PRESERVED : original!.prompt };
      delete job.resume;
      await d.queue.add(job);
      sum.restarted++;
    } else {
      await d.api.recovery(id, 'reassign', decision.reason);
      await d.api.transition(id, 'failed', { reason: 'recovery_reassign' });
      const job: Job = { ...base, worktreePath: `${original!.worktreePath}-r${n}`, branch: `${original!.branch}-r${n}` };
      delete job.resume;
      await d.queue.add(job);
      sum.reassigned++;
    }
  }
  return sum;
}
