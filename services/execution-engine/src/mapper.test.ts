import { describe, expect, it } from 'vitest';
import { mapMessage } from './mapper.js';

const result = (subtype: string, extra: Record<string, unknown> = {}) => ({ type: 'result', subtype, is_error: subtype !== 'success', total_cost_usd: 0.0123, session_id: 's1', ...extra });

describe('mapper', () => {
  it('mapper_maps_init_assistant_and_each_result_subtype', () => {
    expect(mapMessage({ type: 'system', subtype: 'init', session_id: 'sdk-1', model: 'm', tools: [] })).toEqual([{ kind: 'started', sdkSessionId: 'sdk-1' }]);
    expect(mapMessage({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reading files' }, { type: 'tool_use', name: 'Read', input: {} }] } }))
      .toEqual([{ kind: 'progress', text: 'Reading files' }]);
    expect(mapMessage({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } })).toEqual([{ kind: 'progress', text: 'Using Bash' }]);
    expect(mapMessage({ type: 'user', message: {} })).toEqual([]);
    expect(mapMessage({ type: 'system', subtype: 'something_else' })).toEqual([]);

    const fin = (m: unknown) => (mapMessage(m) as Array<{ kind: string }>).find((e) => e.kind === 'finished');
    expect(fin(result('success'))).toEqual({ kind: 'finished', outcome: 'success' });
    expect(fin(result('error_max_turns'))).toEqual({ kind: 'finished', outcome: 'failed', reason: 'max_turns' });
    expect(fin(result('error_max_budget_usd'))).toEqual({ kind: 'finished', outcome: 'failed', reason: 'budget_exceeded' });
    expect(fin(result('error_during_execution'))).toEqual({ kind: 'finished', outcome: 'failed', reason: 'execution_error' });
    expect(fin(result('error_max_structured_output_retries'))).toEqual({ kind: 'finished', outcome: 'failed', reason: 'structured_output' });
    expect(fin(result('success', { is_error: true }))).toEqual({ kind: 'finished', outcome: 'failed', reason: 'error' });
  });

  it('mapper_cost_rounds_up_to_cents', () => {
    const cost = (usd: number) => (mapMessage(result('success', { total_cost_usd: usd })) as Array<{ kind: string; cents?: number }>).find((e) => e.kind === 'cost')?.cents;
    expect(cost(0.0123)).toBe(2);
    expect(cost(0.01)).toBe(1);
    expect(cost(0.1)).toBe(10); // 0.1*100 is 10.000000000000002 in floating point
    expect(cost(0)).toBe(0);
    const order = (mapMessage(result('success')) as Array<{ kind: string }>).map((e) => e.kind);
    expect(order).toEqual(['cost', 'finished']);
  });
});
