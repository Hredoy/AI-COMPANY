import type { WorktreeInfo } from '@aico/execution-engine';

export interface RecoverableSession {
  id: string;
  sdk_session_id: string | null;
  /** How many times this task was already recovered. */
  attempts: number;
}

export interface RecoveryDecision {
  action: 'resume' | 'restart' | 'reassign' | 'fail';
  reason: string;
  /** Uncommitted changes exist and must be kept (never reset or cleaned). */
  preserveChanges: boolean;
}

/**
 * Pure decision about what to do with an interrupted session, given what the worktree looks like now
 * (`null` = the worktree is gone). Never chooses an action that discards uncommitted work.
 */
export function decideRecovery(s: RecoverableSession, wt: WorktreeInfo | null, o: { maxAttempts?: number } = {}): RecoveryDecision {
  const max = o.maxAttempts ?? 2;
  if (s.attempts > max) {
    return { action: 'fail', reason: `Recovered ${s.attempts} times already; giving up so a person can look.`, preserveChanges: !!wt?.dirty };
  }
  if (!wt) {
    if (s.attempts >= max) return { action: 'fail', reason: 'Worktree is missing and the retry budget is spent.', preserveChanges: false };
    return { action: 'reassign', reason: 'Worktree is missing; the task restarts from scratch in a new worktree.', preserveChanges: false };
  }
  const preserve = wt.dirty;
  if (s.sdk_session_id) {
    return { action: 'resume', reason: preserve ? 'Resuming the SDK session; uncommitted changes are preserved.' : 'Resuming the SDK session on a clean worktree.', preserveChanges: preserve };
  }
  return {
    action: 'restart',
    reason: preserve ? 'No SDK session to resume; restarting with the existing uncommitted changes preserved and noted in the prompt.' : 'No SDK session to resume; restarting on a clean worktree.',
    preserveChanges: preserve,
  };
}
