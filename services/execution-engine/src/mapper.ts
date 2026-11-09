import type { FinishReason, RunnerEvent } from './runner.js';

const FAIL_REASON: Record<string, FinishReason> = {
  error_max_turns: 'max_turns',
  error_max_budget_usd: 'budget_exceeded',
  error_during_execution: 'execution_error',
  error_max_structured_output_retries: 'structured_output',
};

export function usdToCents(usd: number): number {
  return Math.ceil(Number((usd * 100).toFixed(6)));
}

type Msg = Record<string, any>;

/**
 * Maps one SDK message to zero or more runner events. A `result` yields `cost` then `finished`.
 * Unknown message types map to nothing; they never become claims about the employee.
 */
export function mapMessage(msg: unknown): RunnerEvent[] {
  const m = msg as Msg;
  if (!m || typeof m !== 'object') return [];
  if (m.type === 'system' && m.subtype === 'init' && typeof m.session_id === 'string') {
    return [{ kind: 'started', sdkSessionId: m.session_id }];
  }
  if (m.type === 'assistant') {
    const blocks: Msg[] = Array.isArray(m.message?.content) ? m.message.content : [];
    const text = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim();
    if (text) return [{ kind: 'progress', text }];
    const tool = blocks.find((b) => b.type === 'tool_use');
    return tool ? [{ kind: 'progress', text: `Using ${String(tool.name)}` }] : [];
  }
  if (m.type === 'result') {
    const out: RunnerEvent[] = [];
    if (typeof m.total_cost_usd === 'number') out.push({ kind: 'cost', cents: usdToCents(m.total_cost_usd) });
    if (m.subtype === 'success' && !m.is_error) out.push({ kind: 'finished', outcome: 'success' });
    else out.push({ kind: 'finished', outcome: 'failed', reason: FAIL_REASON[String(m.subtype)] ?? 'error' });
    return out;
  }
  return [];
}
