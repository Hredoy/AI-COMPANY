import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LlmProfile } from '@aico/shared-types';
import { LlmsView, canSeeLlms } from './Llms';

afterEach(() => vi.unstubAllGlobals());

const profile = (over: Partial<LlmProfile> = {}): LlmProfile => ({
  id: 'claude-aico', name: 'Claude Code', kind: 'claude-code', authMode: 'subscription', enabled: true, fallbackOnly: false, baseUrl: null, model: null, models: {},
  apiKeyEnv: null, apiKeyPresent: null, configDir: 'E:\\profiles\\claude-aico', maxConcurrent: 1, allowedTaskClasses: ['coding', 'chat'], active: 0, coolingUntil: null,
  status: 'connected', ok: true, reason: null, loginExpiresAt: null, plan: 'max', checkedAt: '2026-11-10T10:00:00.000Z', fix: [], canSignIn: false, ...over,
});
const gateway = (over: Partial<LlmProfile> = {}) => profile({
  id: 'omni', name: 'OmniRoute', authMode: 'api_key', enabled: false, fallbackOnly: true, baseUrl: 'http://localhost:20128', apiKeyEnv: 'OMNIROUTE_API_KEY', apiKeyPresent: false,
  configDir: null, status: 'problem', ok: false, reason: 'Environment variable OMNIROUTE_API_KEY is not set for profile omni', plan: null,
  fix: ['Set the environment variable OMNIROUTE_API_KEY to your API key.', 'Click Re-check.'], models: { coding: 'auto/coding' }, ...over,
});

interface Call { method: string; path: string }
type Res = { status?: number; body: unknown };
function stubApi(routes: Record<string, (c: Call, n: number) => Res | Promise<Res>>) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/v1', '');
    const call: Call = { method: init?.method ?? 'GET', path };
    calls.push(call);
    const key = `${call.method} ${path}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no route ${key}` } }), { status: 404 });
    const r = await h(call, counts[key]!);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}
const list = (...d: LlmProfile[]) => ({ body: { data: d } });

describe('canSeeLlms', () => {
  it('is only for ceo and admin', () => {
    expect(canSeeLlms('ceo')).toBe(true);
    expect(canSeeLlms('admin')).toBe(true);
    expect(canSeeLlms('manager')).toBe(false);
    expect(canSeeLlms('viewer')).toBe(false);
  });
});

describe('LlmsView', () => {
  it('renders connected and problem connections with reasons and fix steps', async () => {
    stubApi({ 'GET /llms?refresh=1': () => list(profile(), gateway()) });
    render(<LlmsView />);
    const claude = (await screen.findByRole('heading', { name: 'Claude Code' })).closest('article')!;
    expect(within(claude).getByText('Connected')).toBeInTheDocument();
    expect(within(claude).getByText('max')).toBeInTheDocument();
    const omni = screen.getByRole('heading', { name: 'OmniRoute' }).closest('article')!;
    expect(within(omni).getByText('Problem')).toBeInTheDocument();
    expect(within(omni).getByText(/is not set for profile omni/)).toBeInTheDocument();
    expect(within(omni).getByText(/Set the environment variable OMNIROUTE_API_KEY/)).toBeInTheDocument();
    expect(within(omni).getByText('Disabled')).toBeInTheDocument();
    expect(within(omni).getByText('API key variable')).toBeInTheDocument();
    expect(within(omni).getByText(/OMNIROUTE_API_KEY \(not set\)/)).toBeInTheDocument();
  });

  it('Re-check asks the API again and shows the new status', async () => {
    stubApi({ 'GET /llms?refresh=1': (_c, n) => list(n === 1 ? gateway() : gateway({ status: 'connected', ok: true, reason: null, fix: [], apiKeyPresent: true })) });
    render(<LlmsView />);
    await screen.findByText('Problem');
    fireEvent.click(screen.getByRole('button', { name: 'Re-check all' }));
    await screen.findByText('Connected');
  });

  it('Test shows a real reply with latency, model and cost', async () => {
    stubApi({
      'GET /llms?refresh=1': () => list(profile()),
      'POST /llms/claude-aico/test': () => ({ body: { data: { ok: true, text: 'ready', ms: 812, cents: 2, simulated: false, model: 'sonnet', profile: 'claude-aico' } } }),
    });
    render(<LlmsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Claude Code' }));
    const panel = await screen.findByTestId('test-result');
    expect(within(panel).getByText('ready')).toBeInTheDocument();
    expect(within(panel).getByText(/Real model reply/)).toBeInTheDocument();
    expect(within(panel).getByText(/812 ms/)).toBeInTheDocument();
    expect(within(panel).getByText(/sonnet/)).toBeInTheDocument();
    expect(within(panel).getByText(/\$0\.02/)).toBeInTheDocument();
  });

  it('a simulated reply is labelled Simulated and says no model was called', async () => {
    stubApi({
      'GET /llms?refresh=1': () => list(profile()),
      'POST /llms/claude-aico/test': () => ({ body: { data: { ok: true, text: '[Simulated] hi', ms: 5, cents: 0, simulated: true, model: null, profile: 'claude-aico' } } }),
    });
    render(<LlmsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Claude Code' }));
    await screen.findByText(/Simulated reply/);
    expect(screen.getByText(/no model was called/i)).toBeInTheDocument();
    expect(screen.queryByText(/Real model reply/)).toBeNull();
  });

  it('shows a refused or failed test verbatim and keeps the page usable', async () => {
    stubApi({
      'GET /llms?refresh=1': () => list(profile()),
      'POST /llms/claude-aico/test': () => ({ status: 409, body: { error: { code: 'busy', message: 'Another test is running. Wait for it to finish.' } } }),
    });
    render(<LlmsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Claude Code' }));
    await screen.findByText('Another test is running. Wait for it to finish.');
    expect(screen.getByRole('button', { name: 'Test Claude Code' })).toBeEnabled();
  });

  it('shows the Sign in button only for a connection that is not connected and can sign in', async () => {
    stubApi({
      'GET /llms?refresh=1': () => list(
        profile({ id: 'a', name: 'Needs login', status: 'problem', ok: false, reason: 'Not logged in', canSignIn: true, fix: ['Click Sign in.'] }),
        profile({ id: 'b', name: 'Fine', canSignIn: false }),
        gateway({ id: 'c', name: 'Gateway', canSignIn: false }),
      ),
    });
    render(<LlmsView />);
    await screen.findByRole('heading', { name: 'Needs login' });
    expect(screen.getByRole('button', { name: 'Sign in Needs login' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in Fine' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in Gateway' })).toBeNull();
  });

  it('Sign in starts the vendor login, shows the login link while waiting, then re-checks when it ends', async () => {
    let checks = 0;
    stubApi({
      'GET /llms?refresh=1': () => { checks++; return list(checks === 1 ? profile({ status: 'problem', ok: false, reason: 'Not logged in', canSignIn: true, fix: ['Click Sign in.'] }) : profile()); },
      'POST /llms/claude-aico/login': () => ({ body: { data: { started: true } } }),
      'GET /llms/claude-aico/login': (_c, n) => ({ body: { data: n === 1 ? { running: true, startedAt: 1, url: 'https://claude.ai/oauth/authorize?x=1', exitCode: null } : { running: false, startedAt: 1, url: null, exitCode: 0 } } }),
    });
    render(<LlmsView pollMs={10} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in Claude Code' }));
    const link = await screen.findByRole('link', { name: /login page/i });
    expect(link).toHaveAttribute('href', 'https://claude.ai/oauth/authorize?x=1');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    await screen.findByText('Connected');
    expect(checks).toBeGreaterThanOrEqual(2);
  });

  it('never renders a link whose address is not https', async () => {
    stubApi({
      'GET /llms?refresh=1': () => list(profile({ status: 'problem', ok: false, reason: 'x', canSignIn: true })),
      'POST /llms/claude-aico/login': () => ({ body: { data: { started: true } } }),
      'GET /llms/claude-aico/login': () => ({ body: { data: { running: true, startedAt: 1, url: 'javascript:alert(1)', exitCode: null } } }),
    });
    render(<LlmsView pollMs={10} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in Claude Code' }));
    await screen.findByText(/waiting for you to finish signing in/i);
    await new Promise((r) => setTimeout(r, 120)); // let at least one status poll come back before asserting
    expect(screen.queryByRole('link', { name: /login page/i })).toBeNull();
  });

  it('shows the API error text when the runtime is down', async () => {
    stubApi({ 'GET /llms?refresh=1': () => ({ status: 502, body: { error: { code: 'worker_unreachable', message: 'The worker-manager is not reachable. Start the stack and try again.' } } }) });
    render(<LlmsView />);
    await screen.findByText('The worker-manager is not reachable. Start the stack and try again.');
  });

  it('renders only the fields it knows: an unexpected field (even a secret-looking one) is never shown', async () => {
    const leaky = { ...profile(), apiKey: 'sk-fake-should-not-render', secret: 'hunter2' } as unknown as LlmProfile;
    stubApi({ 'GET /llms?refresh=1': () => list(leaky) });
    const { container } = render(<LlmsView />);
    await screen.findByRole('heading', { name: 'Claude Code' });
    expect(container.textContent).not.toContain('sk-fake-should-not-render');
    expect(container.textContent).not.toContain('hunter2');
  });

  it('shows when a connection is cooling down and how busy it is', async () => {
    stubApi({ 'GET /llms?refresh=1': () => list(profile({ active: 1, maxConcurrent: 2, coolingUntil: Date.parse('2026-11-10T12:00:00Z') })) });
    render(<LlmsView />);
    await screen.findByText(/In use: 1 of 2/);
    expect(screen.getByText(/Cooling down after a rate limit until/)).toBeInTheDocument();
  });
});

describe('LlmsView sign-in robustness', () => {
  it('stops polling if the page is left while the sign-in request is still in flight', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const calls = stubApi({
      'GET /llms?refresh=1': () => list(profile({ status: 'problem', ok: false, reason: 'x', canSignIn: true })),
      'POST /llms/claude-aico/login': async () => { await gate; return { body: { data: { started: true } } }; },
      'GET /llms/claude-aico/login': () => ({ body: { data: { running: true, startedAt: 1, url: null, exitCode: null } } }),
    });
    const { unmount } = render(<LlmsView pollMs={10} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in Claude Code' }));
    unmount();
    release();
    await new Promise((r) => setTimeout(r, 120));
    expect(calls.filter((c) => c.path === '/llms/claude-aico/login' && c.method === 'GET')).toHaveLength(0);
  });

  it('never renders a login link whose address contains control characters', async () => {
    stubApi({
      'GET /llms?refresh=1': () => list(profile({ status: 'problem', ok: false, reason: 'x', canSignIn: true })),
      'POST /llms/claude-aico/login': () => ({ body: { data: { started: true } } }),
      'GET /llms/claude-aico/login': () => ({ body: { data: { running: true, startedAt: 1, url: 'https://claude.ai/x\u001b[31m', exitCode: null } } }),
    });
    render(<LlmsView pollMs={10} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in Claude Code' }));
    await screen.findByText(/waiting for you to finish signing in/i);
    await new Promise((r) => setTimeout(r, 120)); // let at least one status poll come back before asserting
    expect(screen.queryByRole('link', { name: /login page/i })).toBeNull();
  });
});