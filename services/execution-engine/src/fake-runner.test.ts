import { describe, expect, it } from 'vitest';
import { FakeRunner } from './fake-runner.js';
import type { RunnerEvent, RunnerSpec } from './runner.js';

const spec: RunnerSpec = { prompt: 'p', worktree: '/w', taskClass: 'coding' };
const collect = async (it: AsyncIterable<RunnerEvent>) => {
  const out: RunnerEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

describe('FakeRunner', () => {
  it('fake_runner_scripts_events_and_honours_abort', async () => {
    const script: RunnerEvent[] = [{ kind: 'started', sdkSessionId: 's' }, { kind: 'progress', text: 'x' }, { kind: 'finished', outcome: 'success' }];
    const r = new FakeRunner(script);
    expect(await collect(r.run(spec, new AbortController().signal))).toEqual(script);
    expect(r.specs).toEqual([spec]);

    const ac = new AbortController();
    const slow = new FakeRunner([{ kind: 'started', sdkSessionId: 's' }, { delayMs: 200 }, { kind: 'progress', text: 'never' }, { kind: 'finished', outcome: 'success' }]);
    const pending = collect(slow.run(spec, ac.signal));
    setTimeout(() => ac.abort(), 20);
    const got = await pending;
    expect(got.map((e) => e.kind)).toEqual(['started', 'finished']);
    expect(got.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'aborted' });
  });

  it('a_scripted_throw_surfaces_as_failed_finish_not_an_exception', async () => {
    const r = new FakeRunner([{ kind: 'started', sdkSessionId: 's' }, { throwError: 'boom' }]);
    const got = await collect(r.run(spec, new AbortController().signal));
    expect(got.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'startup' });
  });
});
