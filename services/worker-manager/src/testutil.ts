import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedCall {
  method: string;
  path: string;
  body: any;
  key: string | undefined;
}

export interface FakeApi {
  url: string;
  calls: RecordedCall[];
  /** Override the response for a route, e.g. `respond.set('POST /internal/sessions', () => ({status: 409, body: {...}}))`. */
  respond: Map<string, (call: RecordedCall, n: number) => { status: number; body: unknown } | undefined>;
  close(): Promise<void>;
  transitions(): string[];
}

const readBody = (req: IncomingMessage) =>
  new Promise<any>((resolve) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => resolve(s ? JSON.parse(s) : {}));
  });

/** In-process stand-in for the Laravel internal API: records calls and answers with sensible defaults. */
export async function startFakeApi(key = 'test-key'): Promise<FakeApi> {
  const calls: RecordedCall[] = [];
  const respond: FakeApi['respond'] = new Map();
  const counts = new Map<string, number>();
  let seq = 0;
  const statuses = new Map<string, string>();

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const call: RecordedCall = { method: req.method ?? 'GET', path: url.pathname, body: await readBody(req), key: req.headers['x-internal-key'] as string | undefined };
    calls.push(call);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (call.key !== key) return send(401, { error: { code: 'unauthenticated', message: 'no' } });

    const route = `${call.method} ${call.path.replace(/^\/api\/v1/, '').replace(/[0-9a-f-]{36}|sess-\d+/g, ':id')}`;
    const n = (counts.get(route) ?? 0) + 1;
    counts.set(route, n);
    const override = respond.get(route)?.(call, n);
    if (override) return send(override.status, override.body);

    if (route === 'POST /internal/sessions') {
      const id = `sess-${++seq}`;
      statuses.set(id, 'starting');
      return send(201, { data: { id, status: 'starting', idempotent_replay: false, sdk_session_id: null, ...call.body } });
    }
    if (route.endsWith('/transition')) {
      const id = call.path.split('/')[5]!;
      statuses.set(id, call.body.to);
      return send(200, { data: { id, status: call.body.to } });
    }
    if (route.endsWith('/cost')) return send(200, { data: { can_continue: true } });
    if (route.endsWith('/heartbeat')) return send(200, { data: { lease_expires_at: new Date(Date.now() + 90000).toISOString() } });
    if (route.endsWith('/logs')) return send(201, { data: { accepted: call.body.lines?.length ?? 0 } });
    if (route.endsWith('/recovery')) return send(201, { data: { id: 'rec-1' } });
    if (route === 'POST /internal/sessions/expire-leases') return send(200, { data: { expired: [] } });
    if (route === 'GET /internal/sessions') return send(200, { data: [] });
    return send(404, { error: { code: 'not_found', message: route } });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/api/v1`,
    calls,
    respond,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
    transitions: () => calls.filter((c) => c.path.endsWith('/transition')).map((c) => c.body.to),
  };
}

// ---- real Redis with a unique prefix per test run ----
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { loadRootEnv } from './config.js';

export interface TestRedis {
  connection: { host: string; port: number; password: string | undefined };
  prefix: string;
  cleanup: () => Promise<void>;
}

export async function testRedis(): Promise<TestRedis> {
  loadRootEnv();
  const connection = { host: process.env.REDIS_HOST ?? '127.0.0.1', port: Number(process.env.REDIS_PORT ?? 15379), password: process.env.REDIS_PASSWORD || undefined };
  const prefix = `test-${randomUUID().slice(0, 8)}`;
  return {
    connection, prefix,
    cleanup: async () => {
      const r = new Redis({ ...connection, maxRetriesPerRequest: 2 });
      const keys = await r.keys(`${prefix}*`);
      if (keys.length) await r.del(...keys);
      r.disconnect();
    },
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(cond: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(20);
  }
  throw new Error('waitFor timed out');
}
