import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { loadProfiles } from '@aico/execution-engine';
import { ApiClient } from './api.js';
import { Controller } from './controller.js';
import { TurnError } from './turns.js';
import { LoginError } from './profile-login.js';
import { Dispatcher } from './dispatch.js';
import { JobQueue } from './queue.js';
import { Scheduler, type SchedJob } from './scheduler.js';
import { createControlServer } from './server.js';
import { startFakeApi, testRedis, type FakeApi, type TestRedis } from './testutil.js';

let api: FakeApi;
let t: TestRedis;
let q: JobQueue;
let server: Server;
let base: string;
const KEY = 'ctl-key';

const profiles = loadProfiles({ profiles: [{ id: 'p1', name: 'p', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\\x', allowedTaskClasses: ['coding', 'qa'] }] });

beforeEach(async () => {
  api = await startFakeApi('api-key');
  api.respond.set('GET /internal/repositories/:id', () => ({
    status: 200,
    body: { data: { id: 'r', local_path: 'E:/repos/erp', default_branch: 'main', project_key: 'ERP', project_priority: 2, project_deadline: null, project_status: 'active' } },
  }));
  t = await testRedis();
  q = new JobQueue({ connection: t.connection, prefix: t.prefix });
  const dispatcher = new Dispatcher(new Scheduler<SchedJob>({ profiles, limits: { global: 4, coding: 3, qa: 2 }, preflight: async () => ({ ok: true }) }));
  const controller = new Controller({ api: new ApiClient({ baseUrl: api.url, key: 'api-key', retryDelayMs: 1 }), queue: q, dispatcher, turn: async (r) => { if (r.system === 'FAIL') throw new TurnError('nope', 'auth', 502); return { text: `echo: ${r.messages.at(-1)!.content}`, cents: 2, simulated: false, profile: 'p1' }; }, config: { worktreesRoot: 'E:\\wt', limits: { global: 4, coding: 3, qa: 2 } } });
  server = createControlServer({ controller, key: KEY });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); });
  await q.close();
  await t.cleanup();
  await api.close();
});

const req = (path: string, init: RequestInit & { key?: string | null } = {}) => {
  const { key = KEY, ...rest } = init;
  return fetch(base + path, { ...rest, headers: { 'content-type': 'application/json', ...(key ? { 'X-Internal-Key': key } : {}) } });
};
const body = { employee_id: 'BE-001', repository_id: '00000000-0000-0000-0000-000000000001', task_ref: 'ERP-1', prompt: 'do it', class: 'coding', idempotency_key: 'job-1' };

describe('control server', () => {
  it('jobs_endpoint_requires_internal_key', async () => {
    expect((await req('/jobs', { method: 'POST', body: JSON.stringify(body), key: null })).status).toBe(401);
    expect((await req('/jobs', { method: 'POST', body: JSON.stringify(body), key: 'wrong' })).status).toBe(401);
    expect((await req('/status', { key: null })).status).toBe(401);
    expect((await req('/pause', { method: 'POST', key: 'wrong' })).status).toBe(401);
    expect((await q.counts()).waiting).toBe(0);
    const ok = await req('/jobs', { method: 'POST', body: JSON.stringify(body) });
    expect(ok.status).toBe(202);
    expect(await ok.json()).toEqual({ job_id: 'job-1', duplicate: false });
  });

  it('same_idempotency_key_enqueues_once', async () => {
    const a = await req('/jobs', { method: 'POST', body: JSON.stringify(body) });
    const b = await req('/jobs', { method: 'POST', body: JSON.stringify(body) });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(await b.json()).toEqual({ job_id: 'job-1', duplicate: true });
    expect((await q.counts()).waiting).toBe(1);
    const stored = await q.getJobData('job-1');
    expect(stored).toMatchObject({ employeeId: 'BE-001', repoPath: 'E:/repos/erp', class: 'coding' });
  });

  it('invalid_body_is_422_and_unknown_route_404_and_bad_json_400', async () => {
    expect((await req('/jobs', { method: 'POST', body: JSON.stringify({ ...body, class: 'x' }) })).status).toBe(422);
    expect((await req('/jobs', { method: 'POST', body: '{nope' })).status).toBe(400);
    expect((await req('/nothing')).status).toBe(404);
    api.respond.set('GET /internal/repositories/:id', () => ({ status: 404, body: { error: { code: 'not_found', message: 'x' } } }));
    expect((await req('/jobs', { method: 'POST', body: JSON.stringify({ ...body, idempotency_key: 'job-2' }) })).status).toBe(422);
    expect((await q.counts()).waiting).toBe(0);
  });

  it('status_reports_limits_and_depth', async () => {
    await req('/jobs', { method: 'POST', body: JSON.stringify(body) });
    await req('/jobs', { method: 'POST', body: JSON.stringify({ ...body, idempotency_key: 'job-2' }) });
    const s: any = await (await req('/status')).json();
    expect(s).toMatchObject({ paused: false, queue: { waiting: 2, active: 0 }, active_sessions: 0, limits: { global: 4, coding: 3, qa: 2 } });
    expect(s.profiles[0]).toMatchObject({ id: 'p1', enabled: true });
    expect(JSON.stringify(s)).not.toMatch(/configDir|E:\\\\x/);
  });

  it('pause_and_resume_toggle_state', async () => {
    expect((await req('/pause', { method: 'POST' })).status).toBe(200);
    expect(((await (await req('/status')).json()) as any).paused).toBe(true);
    await req('/resume', { method: 'POST' });
    expect(((await (await req('/status')).json()) as any).paused).toBe(false);
  });
});

describe('inline repository facts', () => {
  const inline = {
    local_path: 'E:/repos/inline', default_branch: 'develop', project_key: 'INL', project_priority: 1, project_deadline: '2026-12-31', project_status: 'active',
  };

  it('a_job_with_repo_facts_does_not_call_the_api_back', async () => {
    const before = api.calls.length;
    const res = await req('/jobs', { method: 'POST', body: JSON.stringify({ ...body, idempotency_key: 'inline-1', repo: inline }) });
    expect(res.status).toBe(202);
    expect(api.calls.length).toBe(before); // no GET /internal/repositories/...
    const stored = await q.getJobData('inline-1');
    expect(stored).toMatchObject({ repoPath: 'E:/repos/inline', base: 'develop', projectPriority: 1, deadline: '2026-12-31' });
    expect(stored?.worktreePath.split('\\').join('/')).toContain('/INL/');
  });

  it('malformed_repo_facts_are_rejected_with_422', async () => {
    for (const bad of [{ ...inline, local_path: '' }, { ...inline, project_priority: 9 }, { ...inline, project_status: 5 }, 'nope']) {
      const res = await req('/jobs', { method: 'POST', body: JSON.stringify({ ...body, idempotency_key: 'inline-bad', repo: bad }) });
      expect(res.status, JSON.stringify(bad)).toBe(422);
    }
    expect((await q.counts()).waiting).toBe(0);
  });
});

describe('turns endpoint', () => {
  const turn = { employee_id: 'BE-001', system: 'You are Dana.', kind: 'chat', messages: [{ role: 'user', content: 'Status?' }] };

  it('turns_endpoint_requires_the_key_and_validates_the_body', async () => {
    expect((await req('/turns', { method: 'POST', body: JSON.stringify(turn), key: null })).status).toBe(401);
    expect((await req('/turns', { method: 'POST', body: JSON.stringify(turn), key: 'wrong' })).status).toBe(401);
    for (const bad of [{}, { ...turn, employee_id: 'bob' }, { ...turn, kind: 'gossip' }, { ...turn, messages: [] }, { ...turn, messages: [{ role: 'assistant', content: 'x' }] },
      { ...turn, messages: [{ role: 'user', content: '' }] }, { ...turn, system: '' }, { ...turn, timeout_ms: 5 }]) {
      expect((await req('/turns', { method: 'POST', body: JSON.stringify(bad) })).status, JSON.stringify(bad)).toBe(422);
    }
  });

  it('a_valid_turn_returns_the_runner_text_and_cost', async () => {
    const res = await req('/turns', { method: 'POST', body: JSON.stringify({ ...turn, timeout_ms: 5000 }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'echo: Status?', cents: 2, simulated: false, profile: 'p1' });
  });

  it('a_failed_turn_is_reported_with_its_status_and_reason_not_a_hang', async () => {
    const res = await req('/turns', { method: 'POST', body: JSON.stringify({ ...turn, system: 'FAIL' }) });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'turn_failed', reason: 'auth' });
  });
});

describe('GET /profiles', () => {
  it('requires the internal key', async () => {
    expect((await req('/profiles', { key: null })).status).toBe(401);
    expect((await req('/profiles', { key: 'wrong' })).status).toBe(401);
  });
  it('answers with a profiles array (empty when none are configured)', async () => {
    const res = await req('/profiles');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ profiles: [] });
  });
});

describe('POST /profiles/:id/test', () => {
  const profile = loadProfiles({ profiles: [{ id: 'p1', name: 'one', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\one', allowedTaskClasses: ['chat'] }] })[0]!;
  let srv: Server;
  let url: string;
  const start = async (run: (p: typeof profile) => Promise<unknown>) => {
    const dispatcher = new Dispatcher(new Scheduler<SchedJob>({ profiles: [profile], limits: { global: 1, coding: 1, qa: 1 }, preflight: async () => ({ ok: true }) }));
    const controller = new Controller({ profiles: [profile], tester: { run }, dispatcher, config: { worktreesRoot: 'E:\wt', limits: { global: 1, coding: 1, qa: 1 } } } as never);
    srv = createControlServer({ controller, key: KEY });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  };
  const post = (path: string, key: string | null = KEY) => fetch(url + path, { method: 'POST', headers: key ? { 'X-Internal-Key': key } : {} });
  afterEach(async () => { await new Promise<void>((r) => { srv.closeAllConnections(); srv.close(() => r()); }); });

  it('requires the internal key', async () => {
    await start(async () => ({ ok: true }));
    expect((await post('/profiles/p1/test', null)).status).toBe(401);
  });
  it('an unknown profile is a 404 and never reaches the tester', async () => {
    let called = false;
    await start(async () => { called = true; return {}; });
    expect((await post('/profiles/nope/test')).status).toBe(404);
    expect(called).toBe(false);
  });
  it('a known profile returns the test result', async () => {
    await start(async (p) => ({ ok: true, text: 'ready', ms: 5, cents: 1, simulated: false, model: null, profile: p.id }));
    const res = await post('/profiles/p1/test');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, text: 'ready', profile: 'p1' });
  });
  it('busy and cooling are 409 with a stable reason', async () => {
    await start(async () => { throw new TurnError('Another test is running', 'busy', 409); });
    const res = await post('/profiles/p1/test');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'turn_failed', reason: 'busy' });
  });
});

describe('/profiles/:id/login', () => {
  const sub = loadProfiles({ profiles: [{ id: 'p1', name: 'one', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\one', allowedTaskClasses: ['chat'] }, { id: 'g1', name: 'gw', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'GW_KEY', baseUrl: 'http://localhost:20128', allowedTaskClasses: ['chat'] }] });
  let srv: Server;
  let url: string;
  let started: string[];
  const start = async () => {
    started = [];
    const login = { start: (p: { id: string; authMode: string }) => { if (p.authMode !== 'subscription') throw new LoginError('no', 'not_subscription', 422); started.push(p.id); return { started: true }; }, status: () => ({ running: true, startedAt: 1, url: 'https://x.example/login', exitCode: null }) };
    const dispatcher = new Dispatcher(new Scheduler<SchedJob>({ profiles: sub, limits: { global: 1, coding: 1, qa: 1 }, preflight: async () => ({ ok: true }) }));
    const controller = new Controller({ profiles: sub, login, dispatcher, env: {}, config: { worktreesRoot: 'E:\wt', limits: { global: 1, coding: 1, qa: 1 } } } as never);
    srv = createControlServer({ controller, key: KEY });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  };
  const call = (method: string, path: string, key: string | null = KEY) => fetch(url + path, { method, headers: key ? { 'X-Internal-Key': key } : {} });
  afterEach(async () => { await new Promise<void>((r) => { srv.closeAllConnections(); srv.close(() => r()); }); });

  it('requires the internal key for both routes', async () => {
    await start();
    expect((await call('POST', '/profiles/p1/login', null)).status).toBe(401);
    expect((await call('GET', '/profiles/p1/login', null)).status).toBe(401);
    expect(started).toEqual([]);
  });
  it('starts a sign-in for a subscription profile', async () => {
    await start();
    const res = await call('POST', '/profiles/p1/login');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ started: true });
    expect(started).toEqual(['p1']);
  });
  it('refuses an api_key profile with 422 and an unknown one with 404', async () => {
    await start();
    const refused = await call('POST', '/profiles/g1/login');
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: 'login_failed', reason: 'not_subscription' });
    expect((await call('POST', '/profiles/nope/login')).status).toBe(404);
    expect((await call('GET', '/profiles/nope/login')).status).toBe(404);
  });
  it('reports the sign-in status without raw output', async () => {
    await start();
    const res = await call('GET', '/profiles/p1/login');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ running: true, startedAt: 1, url: 'https://x.example/login', exitCode: null });
  });
});
