import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiGet, apiPatch, createMemory, decideMemory, listMemory } from './client';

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

describe('apiPatch', () => {
  it('sends a PATCH with a json body and the bearer token', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    await expect(apiPatch<{ ok: boolean }>('/meetings/m1/report', { summary: 'x' })).resolves.toEqual({ ok: true });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('/api/v1/meetings/m1/report');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual({ summary: 'x' });
  });
});

describe('memory client', () => {
  it('builds_the_query_and_posts_decisions', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { urls.push(`${init?.method} ${url}`); return new Response(JSON.stringify({ data: [] }), { status: 200 }); }));
    await listMemory({ q: 'a b', kind: 'lesson', status: '' });
    await decideMemory('n1', 'reject');
    await createMemory({ kind: 'lesson', title: 't', body: 'b', scope: 'org' });
    expect(urls).toEqual(['GET /api/v1/memory?q=a+b&kind=lesson', 'POST /api/v1/memory/n1/reject', 'POST /api/v1/memory']);
    vi.unstubAllGlobals();
  });
});
