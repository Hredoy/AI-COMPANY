import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding, TaskSummary } from '@aico/shared-types';
import { FindingsPanel } from './Findings';

afterEach(() => vi.unstubAllGlobals());

const task = (over: Partial<TaskSummary> = {}): TaskSummary => ({
  id: 't1', project_id: 'p1', project_key: 'ERP', origin: 'api', plane_id: null, title: 'T', description: null, task_class: 'coding', status: 'qa', priority: 3,
  plan: null, assignee: null, assignment_source: null, assignment_reason: null, last_failure: null, created_at: '', updated_at: '', ...over,
});
const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1', task_id: 't1', stage: 'qa', severity: 'critical', title: 'SQL injection', detail: null, status: 'open', source: 'model', reported_by: 'QA-001',
  waive_reason: null, created_at: '', fixed_at: null, fixed_by: null, waived_at: null, ...over,
});
const list = (data: Finding[], blocking: Finding[] = data.filter((f) => f.status === 'open' && ['critical', 'high'].includes(f.severity))) => ({ body: { data, blocking } });

interface Call { method: string; path: string; body: unknown }
function stubApi(routes: Record<string, (c: Call) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/v1', '');
    const call: Call = { method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const h = routes[`${call.method} ${path}`];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no route ${call.method} ${path}` } }), { status: 404 });
    const r = await h(call);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}

describe('FindingsPanel', () => {
  it('lists_findings_with_severity_as_text', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding(), finding({ id: 'f2', severity: 'low', title: 'Typo' })]) });
    render(<FindingsPanel task={task()} role="viewer" />);
    const row = (await screen.findByText('SQL injection')).closest('li')!;
    expect(within(row).getByText('critical')).toHaveAttribute('data-severity', 'critical');
    expect(within(screen.getByText('Typo').closest('li')!).getByText('low')).toBeInTheDocument();
  });

  it('ceo_sees_waive_and_approve', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding()]) });
    render(<FindingsPanel task={task({ status: 'awaiting_approval' })} role="ceo" />);
    await screen.findByText('SQL injection');
    expect(screen.getByRole('button', { name: 'Waive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve/ })).toBeInTheDocument();
  });

  it('manager_sees_advance_but_not_waive_or_approve', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding()]) });
    render(<FindingsPanel task={task()} role="manager" />);
    await screen.findByText('SQL injection');
    expect(screen.getByRole('button', { name: /Advance to security_review/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark fixed' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Waive' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
  });

  it('viewer_sees_no_action_buttons', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding()]) });
    render(<FindingsPanel task={task({ status: 'awaiting_approval' })} role="viewer" />);
    await screen.findByText('SQL injection');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('release_blocked_on_advance_lists_blocking_titles', async () => {
    stubApi({
      'GET /tasks/t1/findings': () => list([finding()]),
      'POST /tasks/t1/advance': () => ({ status: 409, body: { error: { code: 'release_blocked', message: 'Release blocked.', details: { findings: [{ id: 'f1', severity: 'critical', title: 'SQL injection', stage: 'qa' }, { id: 'f9', severity: 'high', title: 'Open redirect', stage: 'security' }] } } } }),
    });
    render(<FindingsPanel task={task()} role="manager" />);
    await screen.findByText('SQL injection');
    fireEvent.click(screen.getByRole('button', { name: /Advance to/ }));
    const blocked = await screen.findByLabelText('Blocking findings');
    expect(within(blocked).getByText(/Open redirect/)).toBeInTheDocument();
    expect(within(blocked).getByText(/SQL injection/)).toBeInTheDocument();
    expect(screen.getByText('Release blocked.')).toBeInTheDocument();
  });

  it('waive_posts_reason_and_needs_one', async () => {
    const calls = stubApi({ 'GET /tasks/t1/findings': () => list([finding()]), 'POST /findings/f1/waive': () => ({ body: { data: finding({ status: 'waived' }) } }) });
    render(<FindingsPanel task={task()} role="ceo" />);
    await screen.findByText('SQL injection');
    const btn = screen.getByRole('button', { name: 'Waive' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Waive reason/), { target: { value: 'accepted risk' } });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    await waitFor(() => expect(calls.some((c) => c.path === '/findings/f1/waive')).toBe(true));
    expect(calls.find((c) => c.path === '/findings/f1/waive')!.body).toEqual({ reason: 'accepted risk' });
  });

  it('double_click_advance_posts_once_and_sends_from', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const calls = stubApi({
      'GET /tasks/t1/findings': () => list([]),
      'POST /tasks/t1/advance': async () => { await gate; return { body: { data: {} } }; },
    });
    const onChanged = vi.fn();
    render(<FindingsPanel task={task()} role="manager" onChanged={onChanged} />);
    const btn = await screen.findByRole('button', { name: /Advance to/ });
    fireEvent.click(btn);
    fireEvent.click(btn);
    release();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const posts = calls.filter((c) => c.method === 'POST' && c.path === '/tasks/t1/advance');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ from: 'qa' });
  });

  it('out_of_order_reload_does_not_show_a_stale_list', async () => {
    let n = 0;
    let releaseFirst: () => void = () => {};
    const first = new Promise<void>((r) => { releaseFirst = r; });
    stubApi({
      'GET /tasks/t1/findings': async () => {
        n += 1;
        if (n === 1) { await first; return list([finding({ title: 'Stale one' })]); }
        return list([finding({ title: 'Fresh one' })]);
      },
      'POST /tasks/t1/findings': () => ({ status: 201, body: { data: finding() } }),
    });
    render(<FindingsPanel task={task()} role="manager" />);
    fireEvent.change(screen.getByLabelText(/Finding title/), { target: { value: 'new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add finding' }));
    expect(await screen.findByText('Fresh one')).toBeInTheDocument();
    releaseFirst();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Stale one')).toBeNull();
    expect(screen.getByText('Fresh one')).toBeInTheDocument();
  });

  it('script_title_renders_as_text', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding({ title: '<script>alert(1)</script>', detail: '<img src=x onerror=alert(1)>' })]) });
    const { container } = render(<FindingsPanel task={task()} role="viewer" />);
    expect(await screen.findByText('<script>alert(1)</script>')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('run_review_ok_shows_created_count', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([]), 'POST /tasks/t1/review': () => ({ body: { data: { reviewer: 'QA-001', created: 3, skipped: 1, status: 'ok', reason: null } } }) });
    render(<FindingsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run review' }));
    expect(await screen.findByText(/3 new finding/)).toBeInTheDocument();
  });

  it('run_review_failed_shows_reason_not_zero_findings', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([]), 'POST /tasks/t1/review': () => ({ body: { data: { reviewer: 'QA-001', created: 0, skipped: 0, status: 'failed', reason: 'Reviewer returned invalid JSON' } } }) });
    render(<FindingsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run review' }));
    const msg = await screen.findByText(/failed: Reviewer returned invalid JSON/);
    expect(msg).toBeInTheDocument();
    expect(screen.queryByText(/new finding/)).toBeNull();
  });

  it('add_finding_422_shows_first_message', async () => {
    stubApi({
      'GET /tasks/t1/findings': () => list([]),
      'POST /tasks/t1/findings': () => ({ status: 422, body: { error: { code: 'validation_failed', message: 'Invalid.', details: { title: ['The title field is required.', 'other'] } } } }),
    });
    render(<FindingsPanel task={task()} role="manager" />);
    await screen.findByText('No findings.');
    fireEvent.change(screen.getByLabelText(/Finding title/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add finding' }));
    expect(await screen.findByText('The title field is required.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Finding title/)).toHaveValue('x');
  });

  it('failed_add_keeps_typed_detail_and_successful_add_clears_both', async () => {
    let fail = true;
    stubApi({
      'GET /tasks/t1/findings': () => list([]),
      'POST /tasks/t1/findings': () => (fail ? { status: 403, body: { error: { code: 'forbidden', message: 'Nope.' } } } : { status: 201, body: { data: finding() } }),
    });
    render(<FindingsPanel task={task()} role="manager" />);
    await screen.findByText('No findings.');
    fireEvent.change(screen.getByLabelText(/Finding title/), { target: { value: 'T1' } });
    fireEvent.change(screen.getByLabelText(/Finding detail/), { target: { value: 'D1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add finding' }));
    expect(await screen.findByText('Nope.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Finding title/)).toHaveValue('T1');
    expect(screen.getByLabelText(/Finding detail/)).toHaveValue('D1');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Add finding' }));
    await waitFor(() => expect(screen.getByLabelText(/Finding title/)).toHaveValue(''));
    expect(screen.getByLabelText(/Finding detail/)).toHaveValue('');
  });

  it('header_counts_come_from_the_blocking_list', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding(), finding({ id: 'f2', severity: 'high', title: 'H' }), finding({ id: 'f3', severity: 'low', title: 'L' })]) });
    render(<FindingsPanel task={task()} role="viewer" />);
    expect(await screen.findByText('(1 critical, 1 high open)')).toBeInTheDocument();
  });

  it('review_result_clears_when_task_status_changes', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([]), 'POST /tasks/t1/review': () => ({ body: { data: { reviewer: 'QA-001', created: 2, skipped: 0, status: 'ok', reason: null } } }) });
    const { rerender } = render(<FindingsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run review' }));
    expect(await screen.findByText(/2 new finding/)).toBeInTheDocument();
    rerender(<FindingsPanel task={task({ status: 'security_review' })} role="manager" />);
    await waitFor(() => expect(screen.queryByText(/2 new finding/)).toBeNull());
  });

  it('shows who marked a finding fixed (short id, no name is exposed by the API)', async () => {
    stubApi({ 'GET /tasks/t1/findings': () => list([finding({ status: 'fixed', fixed_by: 'abcdef12-3456-7890-abcd-ef1234567890' })]) });
    render(<FindingsPanel task={task()} role="manager" />);
    expect(await screen.findByText('fixed by abcdef12')).toBeTruthy();
  });
});
