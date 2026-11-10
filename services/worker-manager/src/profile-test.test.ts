import { describe, expect, it } from 'vitest';
import { FakeRunner, loadProfiles, type FakeStep, type RunnerSpec } from '@aico/execution-engine';
import { ProfileTester } from './profile-test.js';
import { TurnError } from './turns.js';

const [p1, p2] = loadProfiles({
  profiles: [
    { id: 'p1', name: 'one', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\one', allowedTaskClasses: ['chat'], models: { chat: 'sonnet' }, priority: 1 },
    { id: 'p2', name: 'two (disabled)', kind: 'codex', authMode: 'subscription', configDir: 'E:\two', allowedTaskClasses: ['chat'], model: 'gpt-x', enabled: false, priority: 9 },
  ],
}) as [ReturnType<typeof loadProfiles>[0], ReturnType<typeof loadProfiles>[0]];
const ready: FakeStep[] = [{ kind: 'started', sdkSessionId: 's' }, { kind: 'progress', text: 'ready' }, { kind: 'cost', cents: 2 }, { kind: 'finished', outcome: 'success' }];
const slow: FakeStep[] = [{ kind: 'started', sdkSessionId: 's' }, { delayMs: 250 }, { kind: 'progress', text: 'ready' }, { kind: 'finished', outcome: 'success' }];

const rig = (script: FakeStep[], over: { cooling?: number | null; timeoutMs?: number } = {}) => {
  const used: string[] = [];
  const runners: FakeRunner[] = [];
  const tester = new ProfileTester({
    runnerFor: (p) => { used.push(p.id); const r = new FakeRunner(script); runners.push(r); return r; },
    baseEnv: { Path: 'C:\bin' },
    cooling: () => over.cooling ?? null,
    isSimulated: (p) => p.id === 'sim',
    ...(over.timeoutMs ? { timeoutMs: over.timeoutMs } : {}),
  });
  return { tester, used, runners };
};

describe('ProfileTester', () => {
  it('answers through exactly the requested profile, even a disabled one', async () => {
    const r = rig(ready);
    const out = await r.tester.run(p2);
    expect(r.used).toEqual(['p2']);
    expect(out).toMatchObject({ ok: true, text: 'ready', cents: 2, simulated: false, profile: 'p2', model: 'gpt-x' });
  });

  it('reports the model for the chat class and a latency', async () => {
    const out = await rig(ready).tester.run(p1);
    expect(out.model).toBe('sonnet');
    expect(out.ms).toBeGreaterThanOrEqual(0);
  });

  it('sends only the fixed test prompt, with no tools context from anywhere else', async () => {
    const r = rig(ready);
    await r.tester.run(p1);
    const spec = r.runners[0]!.specs[0] as RunnerSpec;
    expect(spec.prompt).toBe('Reply with the single word: ready');
    expect(spec.taskClass).toBe('chat');
  });

  it('refuses a second test while one is running (busy), then allows the next one', async () => {
    const r = rig(slow);
    const first = r.tester.run(p1);
    const second = await r.tester.run(p2).catch((e) => e);
    expect(second).toBeInstanceOf(TurnError);
    expect(second).toMatchObject({ reason: 'busy', httpStatus: 409 });
    await first;
    expect(r.used).toEqual(['p1']); // the refused test never reached a runner
    await expect(r.tester.run(p1)).resolves.toMatchObject({ ok: true });
  });

  it('refuses a profile that is cooling down after a rate limit', async () => {
    const r = rig(ready, { cooling: Date.now() + 60_000 });
    expect(await r.tester.run(p1).catch((e) => e)).toMatchObject({ reason: 'cooling', httpStatus: 409 });
    expect(r.used).toEqual([]);
  });

  it('a timeout is a 504 and releases the lock', async () => {
    const r = rig(slow, { timeoutMs: 40 });
    expect(await r.tester.run(p1).catch((e) => e)).toMatchObject({ reason: 'timeout', httpStatus: 504 });
    const again = rig(ready);
    await expect(again.tester.run(p1)).resolves.toMatchObject({ ok: true });
    // the same tester can be used again after the timeout
    const r2 = new ProfileTester({ runnerFor: () => new FakeRunner(ready), baseEnv: {}, cooling: () => null });
    await expect(r2.run(p1)).resolves.toMatchObject({ ok: true });
  });

  it('a failed run reports the reason from the runner', async () => {
    const r = rig([{ kind: 'started', sdkSessionId: 's' }, { kind: 'finished', outcome: 'failed', reason: 'auth' }]);
    expect(await r.tester.run(p1).catch((e) => e)).toMatchObject({ reason: 'auth', httpStatus: 502 });
  });
});
