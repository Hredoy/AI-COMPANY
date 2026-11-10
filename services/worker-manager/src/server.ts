import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ValidationError } from './enqueue.js';
import { TurnError } from './turns.js';
import { LoginError } from './profile-login.js';
import { NotFoundError, type Controller } from './controller.js';

const digest = (s: string) => createHash('sha256').update(s).digest();

function authorised(req: IncomingMessage, key: string): boolean {
  if (key === '') return false;
  const given = String(req.headers['x-internal-key'] ?? '');
  return timingSafeEqual(digest(given), digest(key));
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 1_000_000) { reject(new SyntaxError('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

/** Local control API. Bind it to 127.0.0.1 only; every route needs X-Internal-Key. */
export function createControlServer(o: { controller: Controller; key: string }): Server {
  return createServer(async (req, res) => {
    try {
      if (!authorised(req, o.key)) return send(res, 401, { error: 'unauthenticated' });
      const route = `${req.method} ${(req.url ?? '/').split('?')[0]}`;
      const testRoute = /^POST \/profiles\/([A-Za-z0-9._-]{1,64})\/test$/.exec(route);
      if (testRoute) return send(res, 200, await o.controller.testProfile(testRoute[1]!));
      const loginRoute = /^(POST|GET) \/profiles\/([A-Za-z0-9._-]{1,64})\/login$/.exec(route);
      if (loginRoute) return send(res, 200, loginRoute[1] === 'POST' ? o.controller.startLogin(loginRoute[2]!) : o.controller.loginStatus(loginRoute[2]!));
      switch (route) {
        case 'POST /jobs': {
          const out = await o.controller.submit(await readJson(req));
          return send(res, 202, out);
        }
        case 'POST /turns':
          return send(res, 200, await o.controller.turn(await readJson(req)));
        case 'GET /profiles':
          return send(res, 200, { profiles: await o.controller.profiles(new URL(req.url ?? '/', 'http://x').searchParams.get('refresh') !== '0') });
        case 'GET /status':
          return send(res, 200, await o.controller.status());
        case 'POST /pause':
          o.controller.pause();
          return send(res, 200, { paused: true });
        case 'POST /resume':
          o.controller.resume();
          return send(res, 200, { paused: false });
        default:
          return send(res, 404, { error: 'not_found' });
      }
    } catch (e) {
      if (e instanceof TurnError) return send(res, e.httpStatus, { error: 'turn_failed', reason: e.reason, message: e.message });
      if (e instanceof LoginError) return send(res, e.httpStatus, { error: 'login_failed', reason: e.reason, message: e.message });
      if (e instanceof NotFoundError) return send(res, 404, { error: 'not_found', message: e.message });
      if (e instanceof ValidationError) return send(res, 422, { error: 'validation_failed', message: e.message });
      if (e instanceof SyntaxError) return send(res, 400, { error: 'bad_json' });
      return send(res, 502, { error: 'upstream_failure', message: (e as Error).message });
    }
  });
}
