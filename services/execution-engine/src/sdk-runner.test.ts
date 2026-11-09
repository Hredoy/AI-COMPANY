import { describe, expect, it, vi } from 'vitest';
import { AgentSdkRunner, type QueryLike } from './sdk-runner.js';
import type { RunnerEvent, RunnerSpec } from './runner.js';

const WT = process.platform === 'win32' ? 'E:\\work\\erp\\wt1' : '/work/erp/wt1';
const OUTSIDE = process.platform === 'win32' ? 'C:\\Users\\x\\.ssh\\id_rsa' : '/home/x/.ssh/id_rsa';
const spec: RunnerSpec = { prompt: 'do the thing', worktree: WT, taskClass: 'coding', model: 'sonnet', extraEnv: { CLAUDE_CONFIG_DIR: 'E:\\profiles\\aico' } };

const collect = async (it: AsyncIterable<RunnerEvent>) => {
  const out: RunnerEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

function fakeQuery(messages: unknown[], opts: { throwAt?: Error } = {}) {
  const seen: { prompt?: string; options?: any }[] = [];
  const close = vi.fn();
  const fn = (p: { prompt: string; options?: any }): QueryLike => {
    seen.push(p);
    return {
      close,
      async *[Symbol.asyncIterator]() {
        if (opts.throwAt) throw opts.throwAt;
        for (const m of messages) yield m;
      },
    };
  };
  return { fn, seen, close };
}

const ok = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.02, session_id: 's' };

describe('AgentSdkRunner', () => {
  it('forwards_options_and_prompt', async () => {
    const q = fakeQuery([{ type: 'system', subtype: 'init', session_id: 'sdk-1' }, ok]);
    const events = await collect(new AgentSdkRunner({ query: q.fn }).run(spec, new AbortController().signal));
    expect(q.seen[0]!.prompt).toBe('do the thing');
    const o = q.seen[0]!.options;
    expect(o.cwd).toBe(WT);
    expect(o.permissionMode).toBe('dontAsk');
    expect(o.settingSources).toEqual([]);
    expect(o.model).toBe('sonnet');
    expect(o.env.CLAUDE_CONFIG_DIR).toBe('E:\\profiles\\aico');
    expect(o.hooks.PreToolUse).toHaveLength(1);
    expect(events.map((e) => e.kind)).toEqual(['started', 'cost', 'finished']);
  });

  it('pretooluse_hook_denies_out_of_tree_write', async () => {
    const q = fakeQuery([ok]);
    await collect(new AgentSdkRunner({ query: q.fn }).run(spec, new AbortController().signal));
    const hook = q.seen[0]!.options.hooks.PreToolUse[0].hooks[0];
    const call = (tool_name: string, tool_input: unknown) => hook({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't' }, 't', { signal: new AbortController().signal });
    const denied = await call('Write', { file_path: OUTSIDE, content: 'x' });
    expect(denied.hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    expect(denied.hookSpecificOutput.permissionDecisionReason).toMatch(/outside/i);
    expect((await call('Bash', { command: 'git push origin HEAD' })).hookSpecificOutput.permissionDecision).toBe('deny');
    expect(await call('Edit', { file_path: 'src/a.ts' })).toEqual({});
    expect(await call('Bash', { command: 'git status' })).toEqual({});
  });

  it('abort_closes_query', async () => {
    const close = vi.fn();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fn = (): QueryLike => ({
      close: () => { close(); release(); },
      async *[Symbol.asyncIterator]() { yield { type: 'system', subtype: 'init', session_id: 's' }; await gate; },
    });
    const ac = new AbortController();
    const pending = collect(new AgentSdkRunner({ query: fn }).run(spec, ac.signal));
    setTimeout(() => ac.abort(), 20);
    const events = await pending;
    expect(close).toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'aborted' });
  });

  it('thrown_error_becomes_failed_finished_event_with_reason', async () => {
    const run = async (err: Error) => collect(new AgentSdkRunner({ query: fakeQuery([], { throwAt: err }).fn }).run(spec, new AbortController().signal));
    expect((await run(new Error('Invalid API key - please run /login'))).at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'auth' });
    expect((await run(new Error('Not logged in'))).at(-1)).toMatchObject({ reason: 'auth' });
    expect((await run(new Error('spawn claude ENOENT'))).at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'startup' });
  });

  it('budget_subtype_maps_to_budget_exceeded_reason', async () => {
    const q = fakeQuery([{ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.4, session_id: 's' }]);
    const events = await collect(new AgentSdkRunner({ query: q.fn }).run(spec, new AbortController().signal));
    expect(events).toEqual([{ kind: 'cost', cents: 40 }, { kind: 'finished', outcome: 'failed', reason: 'budget_exceeded' }]);
  });

  it('stream_ending_without_a_result_is_a_failure_not_success', async () => {
    const events = await collect(new AgentSdkRunner({ query: fakeQuery([{ type: 'system', subtype: 'init', session_id: 's' }]).fn }).run(spec, new AbortController().signal));
    expect(events.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'execution_error' });
  });

  it('rate_limit_messages_map_to_rate_limited_and_auth_errors_finish_as_auth', async () => {
    const rl = fakeQuery([
      { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 600 } },
      { type: 'system', subtype: 'api_retry', error: 'rate_limit', retry_delay_ms: 5000 },
      { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
      ok,
    ]);
    const ev = await collect(new AgentSdkRunner({ query: rl.fn }).run(spec, new AbortController().signal));
    const limited = ev.filter((e) => e.kind === 'rate_limited');
    expect(limited).toHaveLength(2);
    expect((limited[0] as any).retryAfterSec).toBeGreaterThan(500);
    expect((limited[1] as any).retryAfterSec).toBe(5);

    const auth = fakeQuery([{ type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Please run /login' }] } }, ok]);
    const ev2 = await collect(new AgentSdkRunner({ query: auth.fn }).run(spec, new AbortController().signal));
    expect(ev2.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'auth' });
    expect(ev2.filter((e) => e.kind === 'finished')).toHaveLength(1);
  });

  it('no_budget_fails_before_any_query', async () => {
    const q = fakeQuery([ok]);
    const ev = await collect(new AgentSdkRunner({ query: q.fn }).run({ ...spec, projectRemainingCents: 0 }, new AbortController().signal));
    expect(q.seen).toHaveLength(0);
    expect(ev).toEqual([{ kind: 'finished', outcome: 'failed', reason: 'budget_exceeded' }]);
  });
});

describe('chat turns through the SDK runner', () => {
  it('passes_the_system_prompt_and_a_tool_less_single_turn_option_set', async () => {
    const q = fakeQuery([ok]);
    await collect(new AgentSdkRunner({ query: q.fn }).run({ ...spec, taskClass: 'chat', systemPrompt: 'You are Dana.' }, new AbortController().signal));
    const o = q.seen[0]!.options;
    expect(o.systemPrompt).toBe('You are Dana.');
    expect(o.allowedTools).toEqual([]);
    expect(o.maxTurns).toBe(1);
  });
});
