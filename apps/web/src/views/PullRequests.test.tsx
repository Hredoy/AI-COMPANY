import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PullRequestInfo, TaskSummary } from '@aico/shared-types';
import { PullRequestsPanel } from './PullRequests';

afterEach(() => vi.unstubAllGlobals());

const task = (over: Partial<TaskSummary> = {}): TaskSummary => ({
  id: 't1', project_id: 'p1', project_key: 'ERP', origin: 'api', plane_id: null, title: 'T', description: null, task_class: 'coding', status: 'awaiting_approval', priority: 3,
  plan: null, assignee: null, assignment_source: null, assignment_reason: null, last_failure: null, created_at: '', updated_at: '', ...over,
});
const pr = (over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  id: 'pr1', task_id: 't1', repository_id: 'r1', branch: 'feature/x', base_branch: 'main', number: 7, url: 'https://github.com/acme/erp/pull/7', head_sha: 'abcdef123456',
  status: 'open', opened_by: null, merged_by: null, merge_approval_id: null, merge_error: null, source: 'github', pending_approval: null, created_at: '', updated_at: '', ...over,
});
const pending = { id: 'ap123456789', head_sha: 'abcdef123456', requested_at: '' };

interface Call { method: string; path: string }
type Res = { status?: number; body: unknown };
function stubApi(routes: Record<string, (c: Call) => Res | Promise<Res>>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/v1', '');
    const call: Call = { method: init?.method ?? 'GET', path };
    calls.push(call);
    const h = routes[`${call.method} ${path}`];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no route ${call.method} ${path}` } }), { status: 404 });
    const r = await h(call);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}
const L = '/tasks/t1/pull-requests';
const list = (...d: PullRequestInfo[]) => ({ body: { data: d } });

describe('PullRequestsPanel', () => {
  it('renders_list_with_link_simulated_and_error', async () => {
    stubApi({ [`GET ${L}`]: () => list(pr({ source: 'simulated', merge_error: 'boom' })) });
    render(<PullRequestsPanel task={task()} role="viewer" />);
    const a = await screen.findByRole('link', { name: '#7' });
    expect(a).toHaveAttribute('href', 'https://github.com/acme/erp/pull/7');
    expect(screen.getByText('simulated')).toBeInTheDocument();
    expect(screen.getByText(/Merge error: boom/)).toBeInTheDocument();
    expect(screen.getByText('feature/x → main')).toBeInTheDocument();
  });

  it('open_pr_posts_then_refetches', async () => {
    let n = 0;
    const calls = stubApi({
      [`GET ${L}`]: () => (++n === 1 ? list() : list(pr())),
      [`POST ${L}`]: () => ({ status: 201, body: { data: pr() } }),
    });
    render(<PullRequestsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }));
    await screen.findByRole('link', { name: '#7' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${L}`, `POST ${L}`, `GET ${L}`]);
  });

  it('open_pr_hidden_unless_awaiting_approval_or_done', async () => {
    stubApi({ [`GET ${L}`]: () => list() });
    render(<PullRequestsPanel task={task({ status: 'qa' })} role="manager" />);
    await screen.findByText('No pull requests.');
    expect(screen.queryByRole('button', { name: 'Open PR' })).toBeNull();
  });

  it('merge_202_shows_waiting', async () => {
    let merged = false;
    stubApi({
      [`GET ${L}`]: () => list(pr({ pending_approval: merged ? pending : null })),
      'POST /pull-requests/pr1/merge': () => { merged = true; return { status: 202, body: { error: { code: 'approval_required', message: 'x' }, data: { approval: { id: pending.id } } } }; },
    });
    render(<PullRequestsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    expect(await screen.findByText(/Waiting for CEO approval/)).toHaveTextContent('ap123456');
    expect(screen.queryByRole('button', { name: 'Approve merge' })).toBeNull();
  });

  it('ceo_approve_refetches_and_manager_has_no_decision_buttons', async () => {
    let done = false;
    const calls = stubApi({
      [`GET ${L}`]: () => list(done ? pr({ status: 'merged' }) : pr({ pending_approval: pending })),
      'POST /approvals/ap123456789/approve': () => { done = true; return { body: { data: {} } }; },
    });
    const { unmount } = render(<PullRequestsPanel task={task()} role="ceo" />);
    expect(await screen.findByRole('button', { name: 'Reject merge' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve merge' }));
    await waitFor(() => expect(screen.getByText('merged')).toBeInTheDocument());
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
    unmount();
    done = false;
    render(<PullRequestsPanel task={task()} role="manager" />);
    await screen.findByText(/Waiting for CEO approval/);
    expect(screen.queryByRole('button', { name: 'Approve merge' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject merge' })).toBeNull();
  });

  it('503_shows_github_not_configured', async () => {
    stubApi({
      [`GET ${L}`]: () => list(pr()),
      'POST /pull-requests/pr1/merge': () => ({ status: 503, body: { error: { code: 'github_unavailable', message: 'GitHub is not configured.' } } }),
    });
    render(<PullRequestsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/GitHub not configured/);
  });

  it('head_changed_says_approval_voided', async () => {
    stubApi({
      [`GET ${L}`]: () => list(pr()),
      'POST /pull-requests/pr1/merge': () => ({ status: 409, body: { error: { code: 'head_changed', message: 'm' } } }),
    });
    render(<PullRequestsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/voided.*new merge request/);
  });

  it('release_blocked_lists_findings', async () => {
    stubApi({
      [`GET ${L}`]: () => list(pr()),
      'POST /pull-requests/pr1/merge': () => ({ status: 409, body: { error: { code: 'release_blocked', message: 'Blocked.', details: { findings: [{ id: 'f1', severity: 'critical', title: 'SQL injection' }] } } } }),
    });
    render(<PullRequestsPanel task={task()} role="manager" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Merge' }));
    expect(await screen.findByText(/SQL injection/)).toBeInTheDocument();
  });

  it('viewer_sees_no_buttons', async () => {
    stubApi({ [`GET ${L}`]: () => list(pr({ pending_approval: pending })) });
    render(<PullRequestsPanel task={task()} role="viewer" />);
    await screen.findByRole('link', { name: '#7' });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('double_click_sends_one_request', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const calls = stubApi({
      [`GET ${L}`]: () => list(pr()),
      'POST /pull-requests/pr1/merge': async () => { await gate; return { body: { data: pr({ status: 'merged' }) } }; },
    });
    render(<PullRequestsPanel task={task()} role="manager" />);
    const b = await screen.findByRole('button', { name: 'Merge' });
    fireEvent.click(b);
    fireEvent.click(b);
    release();
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('stale_response_is_ignored', async () => {
    let n = 0;
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => { releaseFirst = r; });
    stubApi({
      [`GET ${L}`]: async () => {
        if (++n === 1) { await gate; return list(pr({ branch: 'stale-branch' })); }
        return list(pr({ branch: 'fresh-branch' }));
      },
    });
    const { rerender } = render(<PullRequestsPanel task={task({ status: 'awaiting_approval' })} role="manager" />);
    rerender(<PullRequestsPanel task={task({ status: 'done' })} role="manager" />);
    await screen.findByText('fresh-branch → main');
    releaseFirst();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/stale-branch/)).toBeNull();
    expect(screen.getByText('fresh-branch → main')).toBeInTheDocument();
  });
});
