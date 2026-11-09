import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiGet } from './client';

afterEach(() => vi.unstubAllGlobals());

describe('apiGet', () => {
  it('throws ApiError with code on 401', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'unauthenticated', message: 'Authentication required.' } }), { status: 401 })));
    await expect(apiGet('/auth/me')).rejects.toMatchObject({ name: 'ApiError', code: 'unauthenticated', status: 401 });
    await expect(apiGet('/auth/me')).rejects.toBeInstanceOf(ApiError);
  });

  it('throws ApiError network_error when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('failed'); }));
    await expect(apiGet('/health')).rejects.toMatchObject({ code: 'network_error' });
  });

  it('returns parsed json on success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'ok' }), { status: 200 })));
    await expect(apiGet<{ status: string }>('/health')).resolves.toEqual({ status: 'ok' });
  });
});
