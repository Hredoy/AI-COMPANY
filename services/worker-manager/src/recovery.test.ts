import { describe, expect, it } from 'vitest';
import { decideRecovery } from './recovery.js';

const session = (over: Record<string, unknown> = {}) => ({ id: 's1', sdk_session_id: 'sdk-1' as string | null, attempts: 0, ...over });
const dirty = { branch: 'feature/x', head: 'abc', dirty: true, changedFiles: ['a.ts'] };
const clean = { ...dirty, dirty: false, changedFiles: [] };

describe('decideRecovery', () => {
  it('decideRecovery_dirty_resumable_prefers_resume', () => {
    expect(decideRecovery(session(), dirty)).toMatchObject({ action: 'resume', preserveChanges: true });
    expect(decideRecovery(session(), clean)).toMatchObject({ action: 'resume', preserveChanges: false });
  });

  it('decideRecovery_dirty_without_sdk_session_restarts_with_changes_preserved_never_cleans', () => {
    const d = decideRecovery(session({ sdk_session_id: null }), dirty);
    expect(d).toMatchObject({ action: 'restart', preserveChanges: true });
    expect(d.reason).toMatch(/preserv/i);
    expect(decideRecovery(session({ sdk_session_id: null }), clean)).toMatchObject({ action: 'restart', preserveChanges: false });
    expect(JSON.stringify(d)).not.toMatch(/git clean|reset --hard|discard/i);
  });

  it('decideRecovery_missing_worktree_reassigns_or_fails', () => {
    expect(decideRecovery(session(), null)).toMatchObject({ action: 'reassign' });
    expect(decideRecovery(session({ attempts: 2 }), null, { maxAttempts: 2 })).toMatchObject({ action: 'fail' });
  });

  it('too_many_attempts_fail_even_with_a_healthy_worktree', () => {
    expect(decideRecovery(session({ attempts: 3 }), dirty, { maxAttempts: 2 })).toMatchObject({ action: 'fail' });
  });
});
