import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaybooksView } from './Playbooks';

afterEach(() => vi.unstubAllGlobals());

const pb = (over = {}) => ({ id: 'p1', name: 'Ship a feature', description: 'Standard path', steps: [
  { title: 'Write the code', description: null, task_class: 'coding', priority: 2 }, { title: 'Test it', description: null, task_class: 'qa', priority: 3 },
], created_at: '2026-01-01', ...over });

interface Call { method: string; path: string; body: any }
function stubApi(extra: Record<string, (c: Call) => { status?: number; body: unknown }> = {}) {
  const calls: Call[] = [];
  const routes: Record<string, (c: Call) => { status?: number; body: unknown }> = {
    'GET /playbooks': () => ({ body: { data: [pb()] } }),
    'GET /projects': () => ({ body: { data: [{ id: 'proj1', key: 'ERP', name: 'ERP', status: 'active' }] } }),
    ...extra,
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/v1', '');
    const call: Call = { method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const h = routes[`${call.method} ${path}`];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no route ${call.method} ${path}` } }), { status: 404 });
    const r = h(call);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}

describe('PlaybooksView', () => {
  it('lists playbooks with their steps in order', async () => {
    stubApi();
    render(<PlaybooksView canWrite />);
    const card = (await screen.findByText('Ship a feature')).closest('li')!;
    const steps = within(card).getAllByRole('listitem').map((l) => l.textContent);
    expect(steps[0]).toContain('Write the code');
    expect(steps[1]).toContain('Test it');
    expect(within(card).getByText(/qa/i)).toBeInTheDocument();
  });

  it('starts a playbook in a chosen project and reports how many tasks were made', async () => {
    const calls = stubApi({ 'POST /playbooks/p1/instantiate': () => ({ status: 201, body: { data: [{}, {}] } }) });
    render(<PlaybooksView canWrite />);
    await screen.findByText('Ship a feature');
    fireEvent.change(await screen.findByLabelText(/project for ship a feature/i), { target: { value: 'proj1' } });
    fireEvent.click(screen.getByRole('button', { name: /start ship a feature/i }));
    expect(await screen.findByText(/created 2 tasks/i)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ project_id: 'proj1' });
  });

  it('will not start without a project', async () => {
    const calls = stubApi();
    render(<PlaybooksView canWrite />);
    await screen.findByText('Ship a feature');
    expect(screen.getByRole('button', { name: /start ship a feature/i })).toBeDisabled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('creates a playbook from lines, one task per line, with an optional qa marker', async () => {
    const calls = stubApi({ 'POST /playbooks': () => ({ status: 201, body: { data: pb({ id: 'p2', name: 'New one' }) } }) });
    render(<PlaybooksView canWrite />);
    await screen.findByText('Ship a feature');
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText(/steps/i), { target: { value: 'Build it\nqa: Check it\n\n' } });
    fireEvent.click(screen.getByRole('button', { name: /save playbook/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/playbooks')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'New one', steps: [{ title: 'Build it', task_class: 'coding' }, { title: 'Check it', task_class: 'qa' }] });
  });

  it('hides writing controls from people who cannot write, and shows API errors', async () => {
    stubApi({ 'GET /playbooks': () => ({ status: 500, body: { error: { code: 'server', message: 'boom' } } }) });
    render(<PlaybooksView canWrite={false} />);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/could not load playbooks/i));
    expect(screen.queryByRole('button', { name: /save playbook/i })).toBeNull();
  });
});
