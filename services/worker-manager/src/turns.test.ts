import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { FakeRunner, loadProfiles, type FakeStep, type RunnerSpec } from '@aico/execution-engine';
import { Dispatcher } from './dispatch.js';
import { Scheduler, type SchedJob } from './scheduler.js';
import { runTurn, TurnError, type TurnRequest } from './turns.js';

const profile = (over: Record<string, unknown> = {}) => loadProfiles({
  profiles: [{ id: 'p1', name: 'p', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\\x', allowedTaskClasses: ['coding', 'chat'], models: { chat: 'sonnet' }, maxConcurrent: 1, ...over }],
});
const rig = (script: FakeStep[], over: Record<string, unknown> = {}) => {
  const scheduler = new Scheduler<SchedJob>({ profiles: profile(over), limits: { global: 4, coding: 3, qa: 2, chat: 2 }, preflight: async () => ({ ok: true }) });
  const dispatcher = new Dispatcher(scheduler);
  const runner = new FakeRunner(script);
  const rl = vi.fn();
  return { scheduler, dispatcher, runner, rl, deps: { dispatcher, runnerFor: () => runner, baseEnv: { Path: 'C:\bin' }, onRateLimited: rl, deadlineMs: 2000 } };
};
const req = (over: Partial<TurnRequest> = {}): TurnRequest => ({
  employeeId: 'BE-001', system: 'You are Dana.', messages: [{ role: 'user', content: 'Status?' }], kind: 'chat', ...over,
});
const happy: FakeStep[] = [{ kind: 'started', sdkSessionId: 's' }, { kind: 'progress', text: 'Hello' }, { kind: 'progress', text: 'there' }, { kind: 'cost', cents: 3 }, { kind: 'finished', outcome: 'success' }];

describe('runTurn', () => {
  it('turn_returns_text_and_cost_from_the_runner', async () => {
    const r = rig(happy);
    const out = await runTurn(req(), r.deps);
    expect(out).toEqual({ text: 'Hello\nthere', cents: 3, simulated: false, profile: 'p1' });
    const spec = r.runner.specs[0] as RunnerSpec;
    expect(spec).toMatchObject({ taskClass: 'chat', systemPrompt: 'You are Dana.', prompt: 'Status?', model: 'sonnet', extraEnv: { CLAUDE_CONFIG_DIR: 'E:\\x' } });
    expect(r.scheduler.activeCount()).toBe(0);
  });

  it('a_conversation_is_flattened_into_one_prompt_ending_with_an_instruction_to_answer', async () => {
    const r = rig(happy);
    await runTurn(req({ messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }, { role: 'user', content: 'Status?' }] }), r.deps);
    const p = (r.runner.specs[0] as RunnerSpec).prompt;
    expect(p).toContain('User: Hi');
    expect(p).toContain('You: Hello');
    expect(p).toContain('User: Status?');
    expect(p.trimEnd().endsWith('Reply as yourself to the last user message.')).toBe(true);
  });

  it('turn_runner_failure_is_a_502_with_the_reason_not_a_hang', async () => {
    const r = rig([{ kind: 'started', sdkSessionId: 's' }, { kind: 'finished', outcome: 'failed', reason: 'auth' }]);
    const err = await runTurn(req(), r.deps).catch((e) => e);
    expect(err).toBeInstanceOf(TurnError);
    expect(err).toMatchObject({ reason: 'auth', httpStatus: 502 });
    expect(r.scheduler.activeCount()).toBe(0);
  });

  it('a_successful_run_with_no_text_is_an_error_not_an_empty_answer', async () => {
    const r = rig([{ kind: 'started', sdkSessionId: 's' }, { kind: 'finished', outcome: 'success' }]);
    expect(await runTurn(req(), r.deps).catch((e) => e)).toMatchObject({ reason: 'empty_reply', httpStatus: 502 });
  });

  it('turn_waits_for_a_free_profile_but_gives_up_after_the_deadline', async () => {
    const r = rig(happy);
    await r.dispatcher.acquire({ id: 'busy', class: 'chat' }); // occupies the only slot of the only profile
    const t0 = Date.now();
    const err = await runTurn(req(), { ...r.deps, deadlineMs: 80 }).catch((e) => e);
    expect(err).toMatchObject({ reason: 'no_profile', httpStatus: 503 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.scheduler.waiting()).toHaveLength(0); // the abandoned request does not linger and steal a later slot
    expect(r.runner.specs).toHaveLength(0);
    r.dispatcher.release('busy');
    expect(await runTurn(req(), r.deps)).toMatchObject({ text: 'Hello\nthere' }); // and the slot works again
  });

  it('chat_does_not_touch_any_worktree', async () => {
    const r = rig(happy);
    await runTurn(req(), r.deps);
    const wt = (r.runner.specs[0] as RunnerSpec).worktree;
    expect(wt.startsWith(tmpdir())).toBe(true);
    expect(existsSync(wt)).toBe(false); // the scratch directory is removed afterwards
  });

  it('a_run_that_takes_too_long_is_aborted_with_reason_timeout', async () => {
    const r = rig([{ kind: 'started', sdkSessionId: 's' }, { delayMs: 2000 }, { kind: 'progress', text: 'late' }, { kind: 'finished', outcome: 'success' }]);
    const t0 = Date.now();
    const err = await runTurn(req({ timeoutMs: 80 }), r.deps).catch((e) => e);
    expect(err).toMatchObject({ reason: 'timeout', httpStatus: 504 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.scheduler.activeCount()).toBe(0);
  });

  it('rate_limits_cool_the_profile_down_and_the_turn_still_waits_for_its_answer', async () => {
    const r = rig([{ kind: 'started', sdkSessionId: 's' }, { kind: 'rate_limited', retryAfterSec: 30 }, { kind: 'progress', text: 'ok' }, { kind: 'finished', outcome: 'success' }]);
    expect(await runTurn(req(), r.deps)).toMatchObject({ text: 'ok' });
    expect(r.rl).toHaveBeenCalledWith('p1', 30);
  });

  it('the_scripted_demo_profile_marks_its_answers_simulated', async () => {
    const r = rig(happy, { id: 'fake' });
    const out = await runTurn(req(), { ...r.deps, isSimulated: (p) => p.id === 'fake' });
    expect(out.simulated).toBe(true);
  });
});
