import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryNote, MemoryNoteDetail } from '@aico/shared-types';
import { MemoryView } from './Memory';

afterEach(() => vi.unstubAllGlobals());

const note = (over: Partial<MemoryNote> = {}): MemoryNote => ({
  id: 'n1', kind: 'lesson', scope: 'project', scope_id: 'ERP', project_key: 'ERP', status: 'approved', title: 'Use sessions', body: 'Sessions beat tokens here.',
  confidence: 80, source_refs: ['task:T-1'], created_by: 'BE-001', path: 'projects/ERP/use-sessions.md', approval_request_id: null, broken: false, created_at: '2026-01-01', ...over,
});
const detail = (over: Partial<MemoryNoteDetail> = {}): MemoryNoteDetail => ({
  ...note(), usages: [{ subject_type: 'task', subject_id: 'T-9', employee_id: 'BE-002', created_at: '2026-01-02' }], ...over,
});

interface Call { method: string; path: string; body: unknown }
function stubApi(routes: Record<string, (c: Call) => { status?: number; body: unknown }>) {
  const calls: Call[] = [];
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

describe('MemoryView', () => {
  it('lists_notes_with_distinct_status_labels_and_waiting_count', async () => {
    stubApi({ 'GET /memory?status=proposed': () => ({ body: { data: [note({ id: 'c', status: 'proposed' })] } }), 'GET /memory': () => ({ body: { data: [
      note({ id: 'a', title: 'Alpha', status: 'approved' }), note({ id: 'b', title: 'Beta', status: 'unreviewed', kind: 'outcome' }),
      note({ id: 'c', title: 'Gamma', status: 'proposed' }), note({ id: 'd', title: 'Delta', broken: true }),
    ] } }) });
    render(<MemoryView isCeo />);
    const beta = (await screen.findByText('Beta')).closest('li')!;
    expect(within(beta).getByText('Unreviewed')).toBeInTheDocument();
    expect(within(screen.getByText('Alpha').closest('li')!).getByText('Approved')).toBeInTheDocument();
    expect(within(screen.getByText('Gamma').closest('li')!).getByText('Proposed')).toBeInTheDocument();
    expect(within(screen.getByText('Delta').closest('li')!).getByText(/file needs fixing/i)).toBeInTheDocument();
    expect(screen.getByText(/1 waiting for you/i)).toBeInTheDocument();
  });

  it('search_calls_the_api_with_q', async () => {
    const calls = stubApi({ 'GET /memory': () => ({ body: { data: [] } }), 'GET /memory?q=login': () => ({ body: { data: [note({ title: 'Login hit' })] } }) });
    render(<MemoryView isCeo />);
    await screen.findByText(/no notes/i);
    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: 'login' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(await screen.findByText('Login hit')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/memory?q=login')).toBe(true);
  });

  it('selecting_a_note_shows_body_sources_path_and_usages', async () => {
    stubApi({ 'GET /memory': () => ({ body: { data: [note()] } }), 'GET /memory/n1': () => ({ body: { data: detail() } }) });
    render(<MemoryView isCeo={false} />);
    fireEvent.click(await screen.findByRole('button', { name: /Use sessions/ }));
    const panel = await screen.findByLabelText('Note detail');
    await within(panel).findByText('Sessions beat tokens here.');
    expect(panel).toHaveTextContent('task:T-1');
    expect(panel).toHaveTextContent('projects/ERP/use-sessions.md');
    expect(panel).toHaveTextContent('BE-001');
    expect(within(panel).getByLabelText('Used in')).toHaveTextContent(/T-9/);
  });

  it('ceo_approves_a_proposed_note_then_the_list_refreshes', async () => {
    let status: MemoryNote['status'] = 'proposed';
    const calls = stubApi({
      'GET /memory': () => ({ body: { data: [note({ status })] } }),
      'GET /memory/n1': () => ({ body: { data: detail({ status }) } }),
      'POST /memory/n1/approve': () => { status = 'approved'; return { body: { data: note({ status }) } }; },
    });
    render(<MemoryView isCeo />);
    fireEvent.click(await screen.findByRole('button', { name: /Use sessions/ }));
    expect(await screen.findByRole('button', { name: /reject/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^approve/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/memory/n1/approve')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^approve/i })).toBeNull());
    expect(calls.filter((c) => c.method === 'GET' && c.path === '/memory').length).toBeGreaterThanOrEqual(2);
  });

  it('non_ceo_sees_no_decision_buttons', async () => {
    stubApi({ 'GET /memory': () => ({ body: { data: [note({ status: 'proposed' })] } }), 'GET /memory/n1': () => ({ body: { data: detail({ status: 'proposed' }) } }) });
    render(<MemoryView isCeo={false} />);
    fireEvent.click(await screen.findByRole('button', { name: /Use sessions/ }));
    await screen.findByLabelText('Note detail');
    expect(screen.queryByRole('button', { name: /^approve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^reject/i })).toBeNull();
  });

  it('api_errors_show_their_message', async () => {
    stubApi({
      'GET /memory': () => ({ body: { data: [note({ status: 'proposed' })] } }),
      'GET /memory/n1': () => ({ body: { data: detail({ status: 'proposed' }) } }),
      'POST /memory/n1/approve': () => ({ status: 409, body: { error: { code: 'not_pending', message: 'This note is not waiting for approval.' } } }),
    });
    render(<MemoryView isCeo />);
    fireEvent.click(await screen.findByRole('button', { name: /Use sessions/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^approve/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not waiting for approval/i));
  });

  it('script_in_a_body_renders_as_text', async () => {
    const body = '<script>alert(1)</script><b>x</b>';
    stubApi({ 'GET /memory': () => ({ body: { data: [note({ body })] } }), 'GET /memory/n1': () => ({ body: { data: detail({ body }) } }) });
    const { container } = render(<MemoryView isCeo />);
    fireEvent.click(await screen.findByRole('button', { name: /Use sessions/ }));
    expect(await screen.findByText(body)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });

  it('ceo_can_add_a_note', async () => {
    const calls = stubApi({ 'GET /memory': () => ({ body: { data: [] } }), 'POST /memory': () => ({ status: 201, body: { data: note({ title: 'New' }) } }) });
    render(<MemoryView isCeo />);
    await screen.findByText(/no notes/i);
    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: 'New' } });
    fireEvent.change(screen.getByLabelText(/^body/i), { target: { value: 'Text' } });
    fireEvent.click(screen.getByRole('button', { name: /add note/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/memory')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ kind: 'lesson', title: 'New', body: 'Text', scope: 'org' });
  });
});
