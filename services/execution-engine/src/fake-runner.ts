import type { Runner, RunnerEvent, RunnerSpec } from './runner.js';

export type FakeStep = RunnerEvent | { delayMs: number } | { throwError: string };

/** Deterministic runner for tests and the offline live scenario. Never touches a model. */
export class FakeRunner implements Runner {
  readonly specs: RunnerSpec[] = [];

  constructor(private script: FakeStep[]) {}

  async *run(spec: RunnerSpec, signal: AbortSignal): AsyncIterable<RunnerEvent> {
    this.specs.push(spec);
    const aborted = (): RunnerEvent => ({ kind: 'finished', outcome: 'failed', reason: 'aborted' });
    for (const step of this.script) {
      if (signal.aborted) return yield aborted();
      if ('delayMs' in step) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, step.delayMs);
          signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
        });
        if (signal.aborted) return yield aborted();
        continue;
      }
      if ('throwError' in step) return yield { kind: 'finished', outcome: 'failed', reason: 'startup' };
      yield step;
    }
  }
}
