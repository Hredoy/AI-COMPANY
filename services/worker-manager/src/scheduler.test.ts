import { describe, expect, it, vi } from 'vitest';
import { loadProfiles, type PreflightResult, type Profile } from '@aico/execution-engine';
import { Scheduler, type SchedJob } from './scheduler.js';

const mk = (over: Record<string, unknown> = {}) => ({ id: 'p', name: 'p', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\\x', allowedTaskClasses: ['coding', 'qa'], priority: 1, enabled: true, ...over });
const profiles = (...p: Record<string, unknown>[]): Profile[] => loadProfiles({ profiles: p.map((x, i) => mk({ id: `p${i + 1}`, configDir: `E:\\x${i}`, ...x })) });
const job = (id: string, over: Partial<SchedJob> = {}): SchedJob => ({ id, class: 'coding', projectPriority: 3, deadline: null, enqueuedAt: 0, ...over });
const okPre = async (): Promise<PreflightResult> => ({ ok: true });

async function drain(s: Scheduler<SchedJob>) {
  const started: Array<{ job: SchedJob; profile: Profile }> = [];
  for (let a = await s.tryStart(); a; a = await s.tryStart()) started.push(a);
  return started;
}

describe('Scheduler', () => {
  it('scheduler_never_exceeds_global_class_or_profile_limits', async () => {
    const s = new Scheduler<SchedJob>({
      profiles: profiles({ maxConcurrent: 3 }, { maxConcurrent: 3 }), limits: { global: 4, coding: 3, qa: 2 }, preflight: okPre,
    });
    for (let i = 0; i < 6; i++) s.enqueue(job(`c${i}`, { enqueuedAt: i }));
    for (let i = 0; i < 4; i++) s.enqueue(job(`q${i}`, { class: 'qa', enqueuedAt: 10 + i }));
    const first = await drain(s);
    expect(first).toHaveLength(4); // global limit
    expect(first.filter((x) => x.job.class === 'coding')).toHaveLength(3); // coding limit; one qa fits
    expect(s.activeCount()).toBe(4);
    const perProfile = (id: string) => first.filter((x) => x.profile.id === id).length;
    expect(perProfile('p1')).toBeLessThanOrEqual(3);
    s.release(first[0]!.job.id);
    expect(await drain(s)).toHaveLength(1);
    expect(s.activeCount()).toBe(4);
  });

  it('profile_max_concurrent_applies_before_global', async () => {
    const s = new Scheduler<SchedJob>({ profiles: profiles({ maxConcurrent: 1 }), limits: { global: 4, coding: 3, qa: 2 }, preflight: okPre });
    for (let i = 0; i < 3; i++) s.enqueue(job(`c${i}`));
    expect(await drain(s)).toHaveLength(1);
  });

  it('scheduler_skips_profiles_that_are_disabled_cooling_down_or_fail_preflight', async () => {
    let t = 1000;
    const pre = vi.fn(async (p: Profile): Promise<PreflightResult> => (p.id === 'p3' ? { ok: false, reason: 'Not logged in' } : { ok: true }));
    const s = new Scheduler<SchedJob>({
      profiles: profiles({ enabled: false, priority: 1 }, { priority: 2 }, { priority: 3 }, { priority: 4, allowedTaskClasses: ['qa'] }),
      limits: { global: 4, coding: 3, qa: 2 }, preflight: pre, now: () => t,
    });
    s.cooldown('p2', 5000);
    s.enqueue(job('a'));
    expect(await s.tryStart()).toBeNull(); // p1 disabled, p2 cooling, p3 not logged in, p4 does not allow coding
    expect(s.profileStatus().find((p) => p.id === 'p3')).toMatchObject({ ok: false, reason: 'Not logged in' });
    t = 6000; // cooldown over
    const a = await s.tryStart();
    expect(a?.profile.id).toBe('p2');
  });

  it('rate_limited_profile_enters_cooldown_job_waits_and_is_not_moved_to_another_claude_account', async () => {
    let t = 0;
    const s = new Scheduler<SchedJob>({ profiles: profiles({ maxConcurrent: 1 }), limits: { global: 4, coding: 3, qa: 2 }, preflight: okPre, now: () => t });
    s.enqueue(job('a'));
    const first = (await s.tryStart())!;
    s.release('a');
    s.cooldown(first.profile.id, 60_000);
    s.enqueue(job('b'));
    expect(await s.tryStart()).toBeNull();
    expect(s.waiting().map((j) => j.id)).toEqual(['b']); // waits; no other profile exists to take it
    t = 61_000;
    expect((await s.tryStart())?.job.id).toBe('b');
  });

  it('scheduler_orders_by_priority_then_deadline_then_age', async () => {
    const s = new Scheduler<SchedJob>({ profiles: profiles({ maxConcurrent: 10 }), limits: { global: 10, coding: 10, qa: 10 }, preflight: okPre });
    s.enqueue(job('old-low', { projectPriority: 4, enqueuedAt: 1 }));
    s.enqueue(job('new-high', { projectPriority: 1, enqueuedAt: 9 }));
    s.enqueue(job('late-deadline', { projectPriority: 2, deadline: '2026-12-31', enqueuedAt: 2 }));
    s.enqueue(job('early-deadline', { projectPriority: 2, deadline: '2026-11-15', enqueuedAt: 3 }));
    s.enqueue(job('no-deadline', { projectPriority: 2, deadline: null, enqueuedAt: 0 }));
    const order = (await drain(s)).map((x) => x.job.id);
    expect(order).toEqual(['new-high', 'early-deadline', 'late-deadline', 'no-deadline', 'old-low']);
  });

  it('preflight_results_are_cached_for_a_short_ttl', async () => {
    let t = 0;
    const pre = vi.fn(okPre);
    const s = new Scheduler<SchedJob>({ profiles: profiles({ maxConcurrent: 5 }), limits: { global: 5, coding: 5, qa: 5 }, preflight: pre, now: () => t, preflightTtlMs: 30_000 });
    for (let i = 0; i < 3; i++) s.enqueue(job(`c${i}`));
    await drain(s);
    expect(pre).toHaveBeenCalledTimes(1);
    t = 31_000;
    s.release('c0');
    s.enqueue(job('d'));
    await s.tryStart();
    expect(pre).toHaveBeenCalledTimes(2);
  });

  it('paused_scheduler_starts_nothing_but_keeps_running_jobs', async () => {
    const s = new Scheduler<SchedJob>({ profiles: profiles({ maxConcurrent: 5 }), limits: { global: 5, coding: 5, qa: 5 }, preflight: okPre });
    s.enqueue(job('a'));
    await s.tryStart();
    s.enqueue(job('b'));
    s.pause();
    expect(await s.tryStart()).toBeNull();
    expect(s.activeCount()).toBe(1);
    s.resume();
    expect((await s.tryStart())?.job.id).toBe('b');
  });
});

describe('Scheduler fallback profiles', () => {
  const two = () => profiles({ priority: 1 }, { priority: 2, fallbackOnly: true, maxConcurrent: 3 });
  const mk2 = (t = { now: 0 }) => new Scheduler<SchedJob>({ profiles: two(), limits: { global: 4, coding: 3, qa: 2 }, preflight: okPre, now: () => t.now });

  it('fallback_profile_is_used_only_for_retry_safe_jobs_when_no_primary_can_start', async () => {
    const s = mk2();
    s.cooldown('p1', 60_000); // the first profile (id p1 from the helper) is rate limited
    s.enqueue(job('unsafe', { retrySafe: false }));
    expect(await s.tryStart()).toBeNull(); // waits; never moved to the fallback
    s.enqueue(job('safe', { retrySafe: true, enqueuedAt: 5 }));
    const a = await s.tryStart();
    expect(a?.job.id).toBe('safe');
    expect(a?.profile.id).toBe('p2');
    expect(s.waiting().map((j) => j.id)).toEqual(['unsafe']);
  });

  it('primary_wins_when_available_and_fallback_is_never_chosen_for_unsafe_work', async () => {
    const s = mk2();
    s.enqueue(job('a', { retrySafe: true }));
    expect((await s.tryStart())?.profile.id).toBe('p1');
    s.enqueue(job('b', { retrySafe: false }));
    expect(await s.tryStart()).toBeNull(); // p1 is full (maxConcurrent 1); b is not retry-safe
    s.enqueue(job('c', { retrySafe: true }));
    expect((await s.tryStart())?.profile.id).toBe('p2'); // primary full -> fallback allowed for c
  });
});

describe('Scheduler chat class', () => {
  it('chat_has_its_own_limit_and_a_waiting_job_can_be_withdrawn', async () => {
    const s = new Scheduler<SchedJob>({ profiles: profiles({ maxConcurrent: 10, allowedTaskClasses: ['coding', 'chat'] }), limits: { global: 10, coding: 3, qa: 2, chat: 2 }, preflight: okPre });
    for (let i = 0; i < 4; i++) s.enqueue(job(`c${i}`, { class: 'chat' }));
    expect(await drain(s)).toHaveLength(2);
    expect(s.waiting().map((j) => j.id)).toEqual(['c2', 'c3']);
    expect(s.dequeue('c2')).toBe(true);
    expect(s.dequeue('c2')).toBe(false);
    expect(s.waiting().map((j) => j.id)).toEqual(['c3']);
  });

  it('a_profile_that_does_not_allow_chat_never_gets_chat_jobs', async () => {
    const s = new Scheduler<SchedJob>({ profiles: profiles({ allowedTaskClasses: ['coding'] }), limits: { global: 4, coding: 3, qa: 2 }, preflight: okPre });
    s.enqueue(job('x', { class: 'chat' }));
    expect(await s.tryStart()).toBeNull();
  });
});
