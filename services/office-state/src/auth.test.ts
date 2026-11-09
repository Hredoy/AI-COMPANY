import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeVerifier } from './auth';

let api: Server;
let url: string;
let hits = 0;

beforeEach(async () => {
  hits = 0;
  api = createServer((req, res) => {
    hits++;
    const ok = req.url === '/api/v1/auth/me' && req.headers.authorization === 'Bearer good';
    res.statusCode = ok ? 200 : 401;
    res.end('{}');
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
});
afterEach(() => new Promise<void>((r) => api.close(() => r())));

describe('makeVerifier', () => {
  it('accepts a token the API accepts and rejects others', async () => {
    const v = makeVerifier(url);
    expect(await v('good')).toBe(true);
    expect(await v('bad')).toBe(false);
    expect(await v('')).toBe(false);
  });

  it('caches positive results briefly to avoid hammering the API', async () => {
    const v = makeVerifier(url, { cacheMs: 5000 });
    await v('good');
    await v('good');
    expect(hits).toBe(1);
  });

  it('never caches rejections', async () => {
    const v = makeVerifier(url, { cacheMs: 5000 });
    await v('bad');
    await v('bad');
    expect(hits).toBe(2);
  });

  it('treats an unreachable API as not authenticated', async () => {
    const v = makeVerifier('http://127.0.0.1:1', { timeoutMs: 500 });
    expect(await v('good')).toBe(false);
  });
});
