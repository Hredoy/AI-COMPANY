import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { EmployeeState } from '@aico/events';
import type { Engine } from './engine';
import type { TokenVerifier } from './auth';

export interface ServerOptions {
  engine: Engine;
  verifyToken: TokenVerifier;
  authTimeoutMs?: number;
  maxPayload?: number;
  pingMs?: number;
  host?: string;
}

export interface OfficeServer {
  listen(port: number): Promise<number>;
  close(): Promise<void>;
}

const AUTH_FAILED = 4401;

export function createOfficeServer(o: ServerOptions): OfficeServer {
  const authTimeoutMs = o.authTimeoutMs ?? 5000;
  const host = o.host ?? '127.0.0.1';
  const clients = new Set<WebSocket>();
  const alive = new WeakMap<WebSocket, boolean>();

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  async function handleHttp(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && path === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && path === '/snapshot') {
      const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      if (!m || !(await o.verifyToken(m[1]!))) return json(res, 401, { error: { code: 'unauthenticated', message: 'Authentication required.' } });
      return json(res, 200, await o.engine.snapshot());
    }
    return json(res, 404, { error: { code: 'not_found', message: 'Not found.' } });
  }

  const http = createServer((req, res) => { handleHttp(req, res).catch(() => json(res, 500, { error: { code: 'server_error', message: 'Error.' } })); });
  const wss = new WebSocketServer({ server: http, maxPayload: o.maxPayload ?? 4096 });

  const unsubscribe = o.engine.subscribe((state: EmployeeState, seq: number) => {
    const msg = JSON.stringify({ type: 'delta', seq, employee: state });
    for (const c of clients) if (c.readyState === c.OPEN) c.send(msg);
  });

  wss.on('connection', (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => clients.delete(ws));

    let authed = false;
    const timer = setTimeout(() => { if (!authed) ws.close(AUTH_FAILED, 'auth timeout'); }, authTimeoutMs);
    ws.on('close', () => clearTimeout(timer));

    ws.on('message', async (data) => {
      if (authed) return; // clients only ever send the auth message
      let msg: { type?: unknown; token?: unknown } | null = null;
      try { msg = JSON.parse(String(data)); } catch { msg = null; }
      if (!msg || msg.type !== 'auth' || typeof msg.token !== 'string' || !(await o.verifyToken(msg.token))) {
        ws.close(AUTH_FAILED, 'unauthenticated');
        return;
      }
      authed = true;
      clearTimeout(timer);
      clients.add(ws);
      ws.send(JSON.stringify({ type: 'snapshot', ...(await o.engine.snapshot()) }));
    });
  });

  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) { ws.terminate(); continue; }
      alive.set(ws, false);
      ws.ping();
    }
  }, o.pingMs ?? 30_000);

  return {
    listen: (port) => new Promise((resolve, reject) => {
      http.once('error', reject);
      http.listen(port, host, () => resolve((http.address() as { port: number }).port));
    }),
    close: () => new Promise((resolve) => {
      clearInterval(pinger);
      unsubscribe();
      for (const c of wss.clients) c.terminate();
      wss.close(() => http.close(() => resolve()));
    }),
  };
}
