import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from './api.js';
import { startFakeApi, type FakeApi } from './testutil.js';

let api: FakeApi;
afterEach(() => api?.close());
const client = (extra = {}) => new ApiClient({ baseUrl: api.url, key: 'test-key', retryDelayMs: 1, ...extra });

describe('ApiClient', () => {
  it('sends_internal_key_and_json_and_unwraps_data', async () => {
    api = await startFakeApi();
    const s = await client().startSession({ employee_id: 'BE-001', repository_id: 'r', task_ref: 'T-1', idempotency_key: 'k', worktree_path: 'w', branch: 'feature/x' });
    expect(s.status).toBe('starting');
    expect(api.calls[0]!.key).toBe('test-key');
    expect(api.calls[0]!.body.employee_id).toBe('BE-001');
  });

  it('retries_5xx_but_not_4xx', async () => {
    api = await startFakeApi();
    api.respond.set('POST /internal/sessions/:id/heartbeat', (_c, n) => (n < 3 ? { status: 503, body: {} } : undefined));
    await client().heartbeat('sess-1');
    expect(api.calls.filter((c) => c.path.endsWith('/heartbeat'))).toHaveLength(3);

    api.respond.set('POST /internal/sessions/:id/transition', () => ({ status: 409, body: { error: { code: 'invalid_transition', message: 'nope' } } }));
    const err = await client().transition('sess-1', 'completed').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'invalid_transition' });
    expect(api.calls.filter((c) => c.path.endsWith('/transition'))).toHaveLength(1);
  });

  it('gives_up_after_the_retry_budget_and_reports_the_status', async () => {
    api = await startFakeApi();
    api.respond.set('POST /internal/sessions/:id/heartbeat', () => ({ status: 500, body: {} }));
    const err = await client({ retries: 2 }).heartbeat('sess-1').catch((e) => e);
    expect(err).toMatchObject({ status: 500 });
    expect(api.calls.filter((c) => c.path.endsWith('/heartbeat'))).toHaveLength(3);
  });

  it('wrong_key_is_401_and_network_failure_is_status_0', async () => {
    api = await startFakeApi();
    expect(await new ApiClient({ baseUrl: api.url, key: 'bad' }).heartbeat('sess-1').catch((e) => e)).toMatchObject({ status: 401 });
    const dead = await new ApiClient({ baseUrl: 'http://127.0.0.1:1/api/v1', key: 'k' }).heartbeat('x').catch((e) => e);
    expect(dead).toMatchObject({ status: 0, code: 'network' });
  });
});

describe('ApiClient housekeeping', () => {
  it('expire_stale_meetings_posts_to_the_internal_endpoint_and_returns_the_ids', async () => {
    api = await startFakeApi();
    api.respond.set('POST /internal/meetings/expire-stale', () => ({ status: 200, body: { data: { expired: ['m1', 'm2'] } } }));
    expect(await client().expireStaleMeetings()).toEqual({ expired: ['m1', 'm2'] });
    expect(api.calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/v1/internal/meetings/expire-stale', key: 'test-key' });
  });
});
