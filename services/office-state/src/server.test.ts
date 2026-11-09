import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Engine } from './engine';
import { createOfficeServer, type OfficeServer } from './server';
import { MemoryStore } from './store';
import { mkEvent } from './testutil';

const T = (s: number) => new Date(Date.UTC(2026, 10, 9, 12, 0, s)).toISOString();
const ev = (...a: Parameters<typeof mkEvent>) => mkEvent(...a) as never;

let engine: Engine;
let server: OfficeServer;
let port: number;
let sockets: WebSocket[] = [];

beforeEach(async () => {
  engine = new Engine(new MemoryStore());
  server = createOfficeServer({ engine, verifyToken: async (t) => t === 'good', authTimeoutMs: 300, maxPayload: 1024, pingMs: 60_000 });
  port = await server.listen(0);
  sockets = [];
});
afterEach(async () => { sockets.forEach((s) => s.terminate()); await server.close(); });

function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.push(ws);
  const messages: any[] = [];
  const closed = new Promise<number>((res) => ws.on('close', (code) => res(code)));
  ws.on('message', (d) => messages.push(JSON.parse(String(d))));
  const opened = new Promise<void>((res) => ws.on('open', () => res()));
  const next = async (n: number, ms = 2000) => {
    const end = Date.now() + ms;
    while (messages.length < n && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    return messages;
  };
  return { ws, messages, closed, opened, next };
}

describe('websocket', () => {
  it('a socket that never authenticates gets nothing and is closed', async () => {
    const c = connect();
    await c.opened;
    expect(await c.closed).toBe(4401);
    expect(c.messages).toEqual([]);
  });

  it('a non-auth first message closes the socket', async () => {
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'subscribe' }));
    expect(await c.closed).toBe(4401);
    expect(c.messages).toEqual([]);
  });

  it('an invalid token is closed without a snapshot', async () => {
    await engine.apply(ev('employee.session.started', T(0)));
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'auth', token: 'bad' }));
    expect(await c.closed).toBe(4401);
    expect(c.messages).toEqual([]);
  });

  it('a valid token receives the snapshot, then deltas for new events', async () => {
    await engine.apply(ev('employee.session.started', T(0), 'BE-001', { task_ref: 'ERP-1' }));
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'auth', token: 'good' }));
    await c.next(1);
    expect(c.messages[0]).toMatchObject({ type: 'snapshot', seq: 1 });
    expect(c.messages[0].employees['BE-001'].task_ref).toBe('ERP-1');
    await engine.apply(ev('employee.task.blocked', T(5), 'BE-001', { reason: 'needs key' }));
    await c.next(2);
    expect(c.messages[1]).toMatchObject({ type: 'delta', seq: 2, employee: { employee_id: 'BE-001', status: 'blocked', blocker: 'needs key' } });
  });

  it('seq is monotonic across snapshot and deltas', async () => {
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'auth', token: 'good' }));
    await c.next(1);
    await engine.apply(ev('employee.session.started', T(0), 'BE-001'));
    await engine.apply(ev('employee.session.started', T(1), 'FE-001'));
    await c.next(3);
    const seqs = c.messages.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('a client connecting after events gets the current snapshot', async () => {
    await engine.apply(ev('employee.session.started', T(0), 'BE-001'));
    await engine.apply(ev('employee.session.completed', T(5), 'BE-001'));
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'auth', token: 'good' }));
    await c.next(1);
    expect(c.messages[0].employees['BE-001']).toMatchObject({ status: 'available', last_outcome: 'implementation_finished_awaiting_review' });
  });

  it('a lease sweep emits an offline delta', async () => {
    await engine.apply(ev('employee.session.started', T(0), 'BE-001'));
    const c = connect();
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'auth', token: 'good' }));
    await c.next(1);
    await engine.sweep(Date.UTC(2026, 10, 9, 12, 10, 0), 90_000);
    await c.next(2);
    expect(c.messages[1]).toMatchObject({ type: 'delta', employee: { status: 'offline', reason: 'lease_expired' } });
  });

  it('an oversized message closes the socket', async () => {
    const c = connect();
    await c.opened;
    c.ws.send('x'.repeat(5000));
    expect(await c.closed).toBe(1009);
  });

  it('malformed json from an unauthenticated client closes it', async () => {
    const c = connect();
    await c.opened;
    c.ws.send('{nope');
    expect(await c.closed).toBe(4401);
  });
});

describe('http', () => {
  const get = (path: string, token?: string) =>
    fetch(`http://127.0.0.1:${port}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  it('snapshot requires a valid bearer token', async () => {
    expect((await get('/snapshot')).status).toBe(401);
    expect((await get('/snapshot', 'bad')).status).toBe(401);
    await engine.apply(ev('employee.session.started', T(0), 'BE-001'));
    const r = await get('/snapshot', 'good');
    expect(r.status).toBe(200);
    const body = (await r.json()) as { employees: Record<string, { status: string }> };
    expect(body.employees['BE-001']?.status).toBe('working');
  });

  it('health is public and unknown routes are 404', async () => {
    expect((await get('/health')).status).toBe(200);
    expect((await get('/nope')).status).toBe(404);
  });
});
