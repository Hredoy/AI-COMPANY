import type { FinishReason, RunnerEvent } from './runner.js';

const FAIL_REASON: Record<string, FinishReason> = {
  error_max_turns: 'max_turns',
  error_max_budget_usd: 'budget_exceeded',
  error_during_execution: 'execution_error',
  error_max_structured_output_retries: 'structured_output',
};

const AUTH_ERRORS = ['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold', 'verification_required', 'cloud_credential_error'];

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
  if (m.type === 'rate_limit_event') {
    const info = m.rate_limit_info ?? {};
    if (info.status !== 'rejected') return [];
    const ev: RunnerEvent = { kind: 'rate_limited' };
    if (typeof info.resetsAt === 'number') {
      const resetMs = info.resetsAt > 1e12 ? info.resetsAt : info.resetsAt * 1000;
      ev.retryAfterSec = Math.max(1, Math.ceil((resetMs - Date.now()) / 1000));
    }
    return [ev];
  }
  if (m.type === 'system' && m.subtype === 'api_retry') {
    if (m.error !== 'rate_limit') return [];
    return [{ kind: 'rate_limited', ...(typeof m.retry_delay_ms === 'number' ? { retryAfterSec: Math.ceil(m.retry_delay_ms / 1000) } : {}) }];
  }
  if (m.type === 'assistant' && typeof m.error === 'string') {
    if (m.error === 'rate_limit') return [{ kind: 'rate_limited' }];
    if (AUTH_ERRORS.includes(m.error)) return [{ kind: 'finished', outcome: 'failed', reason: 'auth' }];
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
