import { denyReason } from './guard.js';
import { mapMessage } from './mapper.js';
import { buildOptions } from './options.js';
import type { FinishReason, Runner, RunnerEvent, RunnerSpec } from './runner.js';

/** What the runner needs from the SDK's Query object (injectable for tests). */
export interface QueryLike extends AsyncIterable<unknown> {
  close(): void;
}
export type QueryFn = (params: { prompt: string; options?: any }) => QueryLike;

const AUTH_RE = /not logged in|log ?in|invalid api key|authenticat|unauthori[sz]ed|credential|oauth|\b401\b/i;

function failed(reason: FinishReason): RunnerEvent {
  return { kind: 'finished', outcome: 'failed', reason };
}

async function defaultQuery(): Promise<QueryFn> {
  const sdk = await import('@anthropic-ai/claude-agent-sdk');
  return sdk.query as unknown as QueryFn;
}

/**
 * Runs one task through the Claude Agent SDK. Operational failures never throw: the stream ends
 * with `finished{failed, reason}` so the lifecycle can mark the session failed and release its lock.
 */
export class AgentSdkRunner implements Runner {
  constructor(private deps: { query?: QueryFn; baseEnv?: Record<string, string | undefined> } = {}) {}

  async *run(spec: RunnerSpec, signal: AbortSignal): AsyncIterable<RunnerEvent> {
    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) abortController.abort();

    let options: any;
    try {
      options = buildOptions({ ...spec, baseEnv: this.deps.baseEnv ?? process.env, abortController });
    } catch {
      signal.removeEventListener('abort', onAbort);
      yield failed('budget_exceeded');
      return;
    }
    options.hooks = {
      PreToolUse: [{
        hooks: [async (input: any) => {
          if (input?.hook_event_name !== 'PreToolUse') return {};
          const why = denyReason(String(input.tool_name), (input.tool_input ?? {}) as Record<string, unknown>, spec.worktree);
          return why
            ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }
            : {};
        }],
      }],
    };

    let q: QueryLike | undefined;
    let done = false;
    try {
      const query = this.deps.query ?? (await defaultQuery());
      q = query({ prompt: spec.prompt, options });
      const closeOnAbort = () => q?.close();
      abortController.signal.addEventListener('abort', closeOnAbort, { once: true });
      if (abortController.signal.aborted) closeOnAbort();
      for await (const msg of q) {
        for (const ev of mapMessage(msg)) {
          yield ev;
          if (ev.kind === 'finished') done = true;
        }
        if (done) break;
      }
      if (!done) {
        done = true;
        yield signal.aborted ? failed('aborted') : failed('execution_error');
      }
    } catch (e) {
      if (!done) {
        done = true;
        const msg = e instanceof Error ? e.message : String(e);
        yield signal.aborted ? failed('aborted') : failed(AUTH_RE.test(msg) ? 'auth' : 'startup');
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      try { q?.close(); } catch { /* already closed */ }
    }
  }
}
