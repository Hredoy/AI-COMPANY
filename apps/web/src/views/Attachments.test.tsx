import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment, TaskSummary } from '@aico/shared-types';
import { setToken } from '../api/client';
import { AttachmentsPanel, FilePicker, formatSize } from './Attachments';
import { TasksView } from './Tasks';

afterEach(() => { vi.unstubAllGlobals(); setToken(null); });

const att = (over: Partial<Attachment> = {}): Attachment => ({
  id: 'a1', target_type: 'task', target_id: 't1', name: 'Spec.pdf', kind: 'pdf', mime: 'application/pdf', bytes: 2048, uploaded_by: 'u1', created_at: '2026-11-10T09:00:00Z', ...over,
});
const file = (name: string, content = 'hello', type = 'text/plain') => new File([content], name, { type });

interface Call { method: string; path: string; body: unknown; headers: Record<string, string> }
type Res = { status?: number; body: unknown; raw?: BodyInit };
function stubApi(routes: Record<string, (c: Call, n: number) => Res>) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/v1', '');
    const b = init?.body;
    const body = b instanceof FormData ? { file: (b.get('file') as File).name } : b ? JSON.parse(String(b)) : undefined;
    const call: Call = { method: init?.method ?? 'GET', path, body, headers: (init?.headers ?? {}) as Record<string, string> };
    calls.push(call);
    const key = `${call.method} ${path}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no route ${key}` } }), { status: 404 });
    const r = h(call, counts[key]!);
    return r.raw !== undefined ? new Response(r.raw, { status: r.status ?? 200 }) : new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}

describe('formatSize', () => {
  it('is human readable', () => {
    expect(formatSize(12)).toBe('12 B');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5 MB');
  });
});

function Harness({ max }: { max?: number }) {
  const [files, setFiles] = useState<File[]>([]);
  return <FilePicker files={files} onChange={setFiles} {...(max ? { max } : {})} />;
}

describe('FilePicker', () => {
  it('shows chosen files as chips with their size and lets you remove one', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [file('a.txt', 'x'.repeat(2048)), file('b.md')] } });
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    expect(screen.getByText('2 KB')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }));
    expect(screen.queryByText('a.txt')).toBeNull();
    expect(screen.getByText('b.md')).toBeInTheDocument();
  });

  it('accepts files dropped on the drop zone', () => {
    render(<Harness />);
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files: [file('dropped.log')] } });
    expect(screen.getByText('dropped.log')).toBeInTheDocument();
  });

  it('keeps at most the allowed number of files and says so', () => {
    render(<Harness max={2} />);
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [file('1.txt'), file('2.txt'), file('3.txt')] } });
    expect(screen.queryByText('3.txt')).toBeNull();
    expect(screen.getByText(/At most 2 files/)).toBeInTheDocument();
  });
});

describe('AttachmentsPanel', () => {
  beforeEach(() => { vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() })); });

  it('lists the files with size and kind', async () => {
    stubApi({ 'GET /tasks/t1/attachments': () => ({ body: { data: [att(), att({ id: 'a2', name: 'shot.png', kind: 'image', bytes: 12 })] } }) });
    render(<AttachmentsPanel kind="tasks" targetId="t1" canAdd canRemove />);
    expect(await screen.findByText('Spec.pdf')).toBeInTheDocument();
    expect(screen.getByText(/2 KB · pdf/)).toBeInTheDocument();
    expect(screen.getByText(/12 B · image/)).toBeInTheDocument();
  });

  it('downloads through the API with the sign-in token, never a bare link', async () => {
    setToken('tok-123');
    const calls = stubApi({
      'GET /tasks/t1/attachments': () => ({ body: { data: [att()] } }),
      'GET /attachments/a1/download': () => ({ body: null, raw: 'pdfbytes' }),
    });
    render(<AttachmentsPanel kind="tasks" targetId="t1" canAdd canRemove />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download Spec.pdf' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/attachments/a1/download')).toBe(true));
    expect(calls.find((c) => c.path === '/attachments/a1/download')!.headers.Authorization).toBe('Bearer tok-123');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('uploads each chosen file as its own request, refreshes the list, and shows a refused file verbatim while the rest still go up', async () => {
    let listed = 0;
    const calls = stubApi({
      'GET /tasks/t1/attachments': () => ({ body: { data: listed === 0 ? [] : [att({ name: 'ok.txt', kind: 'text' })] } }),
      'POST /tasks/t1/attachments': (c) => {
        if ((c.body as { file: string }).file === 'bad.exe') return { status: 422, body: { error: { code: 'type_not_allowed', message: 'That file type is not allowed.' } } };
        listed = 1;
        return { status: 201, body: { data: att({ name: 'ok.txt', kind: 'text' }) } };
      },
    });
    render(<AttachmentsPanel kind="tasks" targetId="t1" canAdd canRemove />);
    await screen.findByText(/No files attached/);
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [file('bad.exe'), file('ok.txt')] } });
    await screen.findByText(/bad\.exe: That file type is not allowed\./);
    await screen.findByText('ok.txt');
    expect(calls.filter((c) => c.method === 'POST').map((c) => (c.body as { file: string }).file)).toEqual(['bad.exe', 'ok.txt']);
  });

  it('removes a file and refreshes; viewers get no remove or add controls', async () => {
    let removed = false;
    const calls = stubApi({
      'GET /tasks/t1/attachments': () => ({ body: { data: removed ? [] : [att()] } }),
      'DELETE /attachments/a1': () => { removed = true; return { status: 204, body: null }; },
    });
    const { unmount } = render(<AttachmentsPanel kind="tasks" targetId="t1" canAdd canRemove />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Spec.pdf' }));
    await screen.findByText(/No files attached/);
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/attachments/a1')).toBe(true);
    unmount();

    removed = false;
    render(<AttachmentsPanel kind="tasks" targetId="t1" canAdd={false} canRemove={false} />);
    await screen.findByText('Spec.pdf');
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(screen.queryByLabelText('Attach files')).toBeNull();
  });

  it('shows the API error if the list cannot be loaded', async () => {
    stubApi({ 'GET /meetings/m1/attachments': () => ({ status: 500, body: { error: { code: 'x', message: 'Storage is unavailable.' } } }) });
    render(<AttachmentsPanel kind="meetings" targetId="m1" canAdd canRemove />);
    await screen.findByText('Storage is unavailable.');
  });
});

describe('creating a task with files', () => {
  const task = (): TaskSummary => ({
    id: 'tNew', project_id: 'p1', project_key: 'ERP', origin: 'api', plane_id: null, title: 'New one', description: null, task_class: 'coding', status: 'created', priority: 3,
    plan: null, assignee: null, assignment_source: null, assignment_reason: null, last_failure: null, created_at: '', updated_at: '',
  });
  const project = { id: 'p1', key: 'ERP', name: 'SaaS ERP', status: 'active', priority: 2, deadline: null, budget: null, depends_on: [] };
  const base = {
    'GET /projects': () => ({ body: { data: [project] } }),
    'GET /tasks': () => ({ body: { data: [] } }),
    'GET /office/roster': () => ({ body: { data: [] } }),
  };

  it('creates the task first, then attaches every chosen file to it', async () => {
    const calls = stubApi({
      ...base,
      'POST /projects/p1/tasks': () => ({ status: 201, body: { data: task() } }),
      'POST /tasks/tNew/attachments': () => ({ status: 201, body: { data: att({ target_id: 'tNew' }) } }),
    });
    render(<TasksView canWrite />);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [file('spec.md'), file('log.txt')] } });
    fireEvent.click(screen.getByRole('button', { name: /create task/i }));
    await waitFor(() => expect(calls.filter((c) => c.path === '/tasks/tNew/attachments')).toHaveLength(2));
    const order = calls.filter((c) => c.method === 'POST').map((c) => c.path);
    expect(order).toEqual(['/projects/p1/tasks', '/tasks/tNew/attachments', '/tasks/tNew/attachments']);
    expect(screen.queryByText('spec.md')).toBeNull(); // the form is cleared afterwards
  });

  it('says plainly when the task was created but a file could not be attached', async () => {
    stubApi({
      ...base,
      'POST /projects/p1/tasks': () => ({ status: 201, body: { data: task() } }),
      'POST /tasks/tNew/attachments': () => ({ status: 422, body: { error: { code: 'too_large', message: 'That file is larger than 10 MB.' } } }),
    });
    render(<TasksView canWrite />);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [file('huge.txt')] } });
    fireEvent.click(screen.getByRole('button', { name: /create task/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/Task created, but/)).toBeInTheDocument();
    expect(within(alert).getByText(/huge\.txt: That file is larger than 10 MB\./)).toBeInTheDocument();
  });
});

describe('review fixes', () => {
  const taskRow = (): TaskSummary => ({
    id: 'tNew', project_id: 'p1', project_key: 'ERP', origin: 'api', plane_id: null, title: 'New one', description: null, task_class: 'coding', status: 'created', priority: 3,
    plan: null, assignee: null, assignment_source: null, assignment_reason: null, last_failure: null, created_at: '', updated_at: '',
  });
  const project = { id: 'p1', key: 'ERP', name: 'SaaS ERP', status: 'active', priority: 2, deadline: null, budget: null, depends_on: [] };

  it('the task list is reloaded even when a file could not be attached, so the new task shows up', async () => {
    let created = false;
    const calls = stubApi({
      'GET /projects': () => ({ body: { data: [project] } }),
      'GET /tasks': () => ({ body: { data: created ? [taskRow()] : [] } }),
      'GET /office/roster': () => ({ body: { data: [] } }),
      'POST /projects/p1/tasks': () => { created = true; return { status: 201, body: { data: taskRow() } }; },
      'POST /tasks/tNew/attachments': () => ({ status: 422, body: { error: { code: 'too_large', message: 'That file is larger than 10 MB.' } } }),
    });
    render(<TasksView canWrite />);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText('Attach files'), { target: { files: [file('huge.txt')] } });
    fireEvent.click(screen.getByRole('button', { name: /create task/i }));
    await screen.findByText(/Task created, but/);
    await screen.findByRole('row', { name: /New one/ });
    expect(calls.filter((c) => c.method === 'GET' && c.path === '/tasks').length).toBeGreaterThanOrEqual(2);
  });

  it('switching to another target never shows the previous target files', async () => {
    stubApi({
      'GET /meetings/m1/attachments': () => ({ body: { data: [att({ id: 'a9', name: 'old-meeting-notes.txt', kind: 'text' })] } }),
      'GET /meetings/m2/attachments': () => ({ status: 500, body: { error: { code: 'x', message: 'Storage is unavailable.' } } }),
    });
    const { rerender } = render(<AttachmentsPanel kind="meetings" targetId="m1" canAdd canRemove />);
    await screen.findByText('old-meeting-notes.txt');
    rerender(<AttachmentsPanel kind="meetings" targetId="m2" canAdd canRemove />);
    await screen.findByText('Storage is unavailable.');
    expect(screen.queryByText('old-meeting-notes.txt')).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove old-meeting-notes/ })).toBeNull();
  });

  it('does not revoke the download address in the same tick as the click (some browsers then drop the download)', async () => {
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: revoke }));
    stubApi({ 'GET /attachments/a1/download': () => ({ body: null, raw: 'bytes' }) });
    const { downloadAttachment } = await import('../api/client');
    await downloadAttachment({ id: 'a1', name: 'Spec.pdf' });
    expect(revoke).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 1200));
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('a Remove click cannot be repeated while the first request is still running', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const calls = stubApi({
      'GET /tasks/t1/attachments': () => ({ body: { data: [att()] } }),
      'DELETE /attachments/a1': () => ({ status: 204, body: null }),
    });
    const orig = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => { if (i?.method === 'DELETE') await gate; return (orig as typeof fetch)(u, i); }));
    render(<AttachmentsPanel kind="tasks" targetId="t1" canAdd canRemove />);
    const btn = await screen.findByRole('button', { name: 'Remove Spec.pdf' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    release();
    await screen.findByText(/No files attached|Spec\.pdf/);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });
});