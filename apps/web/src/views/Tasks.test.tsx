import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskSummary } from '@aico/shared-types';
import { TasksView } from './Tasks';

afterEach(() => vi.unstubAllGlobals());

const task = (over: Partial<TaskSummary> = {}): TaskSummary => ({
  id: 't1', project_id: 'p1', project_key: 'ERP', origin: 'api', plane_id: null, title: 'Fix login', description: 'Users cannot log in',
  task_class: 'coding', status: 'created', priority: 3, plan: null, assignee: null, assignment_source: null, assignment_reason: null,
  last_failure: null, created_at: '2026-11-10T09:00:00Z', updated_at: '2026-11-10T09:00:00Z', ...over,
});
const project = { id: 'p1', key: 'ERP', name: 'SaaS ERP', status: 'active', priority: 2, deadline: null, budget: null, depends_on: [] };
const roster = [
  { employee_id: 'BE-001', name: 'Backend One', role: 'Backend Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' },
  { employee_id: 'QA-001', name: 'Quality One', role: 'SQA Engineer', department_key: 'qa', avatar: null, workstation: null, status: 'simulated' },
];

interface Call { method: string; path: string; body: unknown }

/** Routes fetch by "METHOD path"; records every call in order. */
function stubApi(routes: Record<string, (call: Call) => { status?: number; body: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/v1', '');
    const call: Call = { method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const handler = routes[`${call.method} ${path}`];
    if (!handler) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no route ${call.method} ${path}` } }), { status: 404 });
    const r = handler(call);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}

const base = (tasks: TaskSummary[]) => ({
  'GET /projects': () => ({ body: { data: [project] } }),
  'GET /tasks': () => ({ body: { data: tasks } }),
  'GET /office/roster': () => ({ body: { data: roster } }),
});

describe('TasksView', () => {
  it('lists_tasks_and_hides_write_controls_for_viewers', async () => {
    stubApi(base([task({ status: 'assigned', assignee: 'BE-001', assignment_source: 'ceo' }), task({ id: 't2', title: 'Write docs', status: 'running', assignee: 'QA-001' })]));
    render(<TasksView canWrite={false} />);
    expect(await screen.findByText('Fix login')).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /Fix login/ });
    expect(within(row).getByText('assigned')).toBeInTheDocument();
    expect(within(row).getByText('BE-001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create task/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /auto-assign/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /dispatch/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
  });

  it('shows_an_empty_state_and_a_failed_task_reason', async () => {
    stubApi(base([]));
    const { unmount } = render(<TasksView canWrite={false} />);
    expect(await screen.findByText(/no tasks yet/i)).toBeInTheDocument();
    unmount();
    stubApi(base([task({ status: 'assigned', assignee: 'BE-001', last_failure: 'auth' })]));
    render(<TasksView canWrite={false} />);
    expect(await screen.findByText(/last attempt failed: auth/i)).toBeInTheDocument();
  });

  it('create_then_auto_assign_calls_the_api_in_order_and_shows_the_reason', async () => {
    let tasks: TaskSummary[] = [];
    const calls = stubApi({
      ...base([]),
      'GET /tasks': () => ({ body: { data: tasks } }),
      'POST /projects/p1/tasks': () => { tasks = [task()]; return { status: 201, body: { data: tasks[0] } }; },
      'POST /tasks/t1/assign': () => {
        tasks = [task({ status: 'assigned', assignee: 'BE-001', assignment_source: 'auto', assignment_reason: 'Auto: BE-001 has 0 open tasks among 1 candidates in engineering (mid).' })];
        return { body: { data: tasks[0] } };
      },
    });
    render(<TasksView canWrite />);
    await screen.findByText(/no tasks yet/i);
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: 'Fix login' } });
    fireEvent.click(screen.getByRole('button', { name: /create task/i }));
    const row = await screen.findByRole('row', { name: /Fix login/ });
    fireEvent.click(within(row).getByRole('button', { name: /auto-assign/i }));
    expect(await screen.findByText(/0 open tasks among 1 candidates/i)).toBeInTheDocument();
    const writes = calls.filter((c) => c.method === 'POST');
    expect(writes.map((c) => c.path)).toEqual(['/projects/p1/tasks', '/tasks/t1/assign']);
    expect(writes[0]!.body).toMatchObject({ title: 'Fix login', task_class: 'coding' });
    expect(writes[1]!.body).toEqual({ auto: true });
  });

  it('assigns_a_chosen_employee_explicitly', async () => {
    const calls = stubApi({
      ...base([task()]),
      'POST /tasks/t1/assign': () => ({ body: { data: task({ status: 'assigned', assignee: 'QA-001', assignment_source: 'ceo' }) } }),
    });
    render(<TasksView canWrite />);
    const row = await screen.findByRole('row', { name: /Fix login/ });
    fireEvent.change(within(row).getByLabelText(/assign to/i), { target: { value: 'QA-001' } });
    fireEvent.click(within(row).getByRole('button', { name: /^assign$/i }));
    await waitFor(() => expect(calls.some((c) => c.path === '/tasks/t1/assign')).toBe(true));
    expect(calls.find((c) => c.path === '/tasks/t1/assign')!.body).toEqual({ employee_id: 'QA-001' });
  });

  it('api_error_is_shown_not_swallowed', async () => {
    stubApi({
      ...base([task()]),
      'POST /tasks/t1/assign': () => ({ status: 409, body: { error: { code: 'precedence', message: 'The task was assigned by ceo; a manager assignment cannot replace it.' } } }),
    });
    render(<TasksView canWrite />);
    const row = await screen.findByRole('row', { name: /Fix login/ });
    fireEvent.click(within(row).getByRole('button', { name: /auto-assign/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/cannot replace it/i));
  });

  it('dispatch_is_only_offered_for_assigned_tasks_and_posts_the_chosen_repository', async () => {
    const calls = stubApi({
      ...base([task({ status: 'assigned', assignee: 'BE-001', assignment_source: 'ceo' }), task({ id: 't2', title: 'Other', status: 'created' })]),
      'GET /projects/p1': () => ({ body: { data: { ...project, repositories: [{ id: 'r1', full_name: 'acme/erp', local_path: 'E:/repos/erp' }] } } }),
      'POST /tasks/t1/dispatch': () => ({ status: 202, body: { data: { job_id: 'task-t1-a1', duplicate: false, idempotency_key: 'task-t1-a1' } } }),
    });
    render(<TasksView canWrite />);
    const assigned = await screen.findByRole('row', { name: /Fix login/ });
    expect(within(screen.getByRole('row', { name: /Other/ })).queryByRole('button', { name: /dispatch/i })).toBeNull();
    await within(assigned).findByRole('option', { name: 'acme/erp' });
    fireEvent.click(within(assigned).getByRole('button', { name: /dispatch/i }));
    expect(await screen.findByText(/queued as task-t1-a1/i)).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/tasks/t1/dispatch')!.body).toEqual({ repository_id: 'r1' });
  });

  it('a_failed_dispatch_shows_the_worker_error', async () => {
    stubApi({
      ...base([task({ status: 'assigned', assignee: 'BE-001' })]),
      'GET /projects/p1': () => ({ body: { data: { ...project, repositories: [{ id: 'r1', full_name: 'acme/erp', local_path: null }] } } }),
      'POST /tasks/t1/dispatch': () => ({ status: 502, body: { error: { code: 'worker_unavailable', message: 'The worker-manager is not reachable.' } } }),
    });
    render(<TasksView canWrite />);
    const row = await screen.findByRole('row', { name: /Fix login/ });
    await within(row).findByRole('option', { name: 'acme/erp' });
    fireEvent.click(within(row).getByRole('button', { name: /dispatch/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not reachable/i));
  });
});
