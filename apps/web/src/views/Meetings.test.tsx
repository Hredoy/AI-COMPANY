import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeetingMessageInfo, MeetingReportInfo, MeetingSummary } from '@aico/shared-types';
import { MeetingsView } from './Meetings';

afterEach(() => vi.unstubAllGlobals());

const people = [
  { employee_id: 'BE-001', name: 'Dana', role: 'Backend Developer', position: 1 },
  { employee_id: 'BE-002', name: 'Eli', role: 'Backend Developer', position: 2 },
];
const meeting = (over: Partial<MeetingSummary> = {}): MeetingSummary => ({
  id: 'm1', project_id: 'p1', project_key: 'ERP', title: 'Login rewrite', goal: 'Decide how to rewrite login', rounds: 1, status: 'planned',
  current_turn: 0, total_turns: 3, last_error: null, next_speaker: null, participants: people, created_at: 't', started_at: null, ended_at: null,
  messages: [], report: null, ...over,
});
let n = 0;
const turn = (code: string, over: Partial<MeetingMessageInfo> = {}): MeetingMessageInfo => ({
  id: `x${++n}`, seq: n, kind: 'turn', round: 1, employee_id: code, body: `Point from ${code}`, source: 'model', status: 'ok', error: null, cost_cents: 0, created_at: 't', ...over,
});
const report = (over: Partial<MeetingReportInfo> = {}): MeetingReportInfo => ({
  id: 'r1', meeting_id: 'm1', status: 'pending_approval', summary: 'Rewrite login in two steps.', decisions: ['Use sessions'],
  action_items: [{ title: 'Rewrite login endpoint', task_class: 'coding' }, { title: 'Verify login', task_class: 'qa' }], raw: null, source: 'model',
  decided_by: null, decided_at: null, created_task_ids: [], lessons: [], ...over,
});
const project = { id: 'p1', key: 'ERP', name: 'SaaS ERP', status: 'active', priority: 2, deadline: null, budget: null, depends_on: [] };
const roster = people.map((p) => ({ ...p, department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' }));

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
const shared = (m: MeetingSummary) => ({
  'GET /projects': () => ({ body: { data: [project] } }),
  'GET /office/roster': () => ({ body: { data: roster } }),
  'GET /meetings': () => ({ body: { data: [m] } }),
  'GET /meetings/m1': () => ({ body: { data: m } }),
  'GET /meetings/m1/attachments': () => ({ body: { data: [] } }),
});
const open = async () => fireEvent.click(await screen.findByRole('button', { name: /Login rewrite/ }));

describe('MeetingsView', () => {
  it('lists_meetings_and_hides_write_controls_for_viewers', async () => {
    stubApi(shared(meeting({ status: 'running', next_speaker: 'BE-001', messages: [turn('BE-001')] })));
    render(<MeetingsView canWrite={false} isCeo={false} turnDelayMs={0} />);
    await open();
    expect(await screen.findByText('Point from BE-001')).toBeInTheDocument();
    for (const name of [/create meeting/i, /^start/i, /run meeting/i, /cancel meeting/i]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('meeting_runner_calls_advance_until_done_and_shows_the_speaker', async () => {
    let m = meeting({ status: 'running', next_speaker: 'BE-001' });
    const steps = [
      meeting({ status: 'running', current_turn: 1, next_speaker: 'BE-002', messages: [turn('BE-001')] }),
      meeting({ status: 'running', current_turn: 2, next_speaker: 'BE-001', messages: [turn('BE-001'), turn('BE-002')] }),
      meeting({ status: 'completed', current_turn: 3, next_speaker: null, messages: [turn('BE-001'), turn('BE-002'), turn('BE-001', { kind: 'report', round: null })], report: report() }),
    ];
    let i = 0;
    const calls = stubApi({
      ...shared(m),
      'GET /meetings/m1': () => ({ body: { data: m } }),
      'POST /meetings/m1/advance': () => { m = steps[i++]!; return { body: { data: { meeting: m, message: m.messages!.at(-1) } } }; },
    });
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    expect(await screen.findByText(/speaking next/i)).toHaveTextContent(/BE-001/);
    fireEvent.click(screen.getByRole('button', { name: /run meeting/i }));
    await waitFor(() => expect(screen.getByText(/meeting completed/i)).toBeInTheDocument());
    expect(calls.filter((c) => c.path === '/meetings/m1/advance').length).toBe(3);
    expect(screen.getByText('Rewrite login in two steps.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /run meeting/i })).toBeNull();
  });

  it('a_failed_turn_stops_the_runner_and_offers_retry', async () => {
    const failed = meeting({ status: 'running', current_turn: 0, next_speaker: 'BE-001', last_error: 'The runtime is not reachable.', messages: [turn('BE-001', { status: 'failed', body: '', error: 'The runtime is not reachable.' })] });
    const ok = meeting({ status: 'running', current_turn: 1, next_speaker: 'BE-002', messages: [turn('BE-001', { status: 'failed', body: '', error: 'x' }), turn('BE-001')] });
    let state = meeting({ status: 'running', next_speaker: 'BE-001' });
    const calls = stubApi({
      ...shared(state),
      'GET /meetings/m1': () => ({ body: { data: state } }),
      'POST /meetings/m1/advance': () => { state = failed; return { body: { data: { meeting: failed, message: failed.messages![0] } } }; },
      'POST /meetings/m1/retry': () => { state = ok; return { body: { data: { meeting: ok, message: ok.messages![1] } } }; },
    });
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /run meeting/i }));
    expect(await screen.findByText(/paused: the runtime is not reachable/i)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === '/meetings/m1/advance').length).toBe(1); // it did not keep going
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(calls.some((c) => c.path === '/meetings/m1/retry')).toBe(true));
    await waitFor(() => expect(screen.queryByText(/paused:/i)).toBeNull());
  });

  it('errors_from_the_api_are_shown', async () => {
    stubApi({
      ...shared(meeting({ status: 'running', next_speaker: 'BE-001' })),
      'POST /meetings/m1/advance': () => ({ status: 409, body: { error: { code: 'budget_exceeded', message: 'The project budget is exhausted.' } } }),
    });
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /run meeting/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/budget is exhausted/i));
  });

  it('report_approval_buttons_only_for_the_ceo', async () => {
    const done = meeting({ status: 'completed', messages: [turn('BE-001')], report: report() });
    stubApi(shared(done));
    const { unmount } = render(<MeetingsView canWrite isCeo={false} turnDelayMs={0} />);
    await open();
    expect(await screen.findByText('Rewrite login in two steps.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^reject/i })).toBeNull();
    expect(screen.getByText(/only the ceo can approve/i)).toBeInTheDocument();
    unmount();

    const calls = stubApi({
      ...shared(done),
      'POST /meetings/m1/report/approve': () => ({ body: { data: { report: report({ status: 'approved', created_task_ids: ['t1', 't2'] }), tasks: [
        { id: 't1', title: 'Rewrite login endpoint', status: 'created' }, { id: 't2', title: 'Verify login', status: 'created' },
      ] } } }),
    });
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /^approve/i }));
    expect(await screen.findByText(/2 tasks created/i)).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/meetings/m1/report/approve' && c.method === 'POST')).toBe(true);
  });

  it('simulated_messages_and_reports_are_labelled', async () => {
    stubApi(shared(meeting({ status: 'completed', messages: [turn('BE-001', { source: 'simulated', body: '[Simulated] scripted point' })], report: report({ source: 'simulated' }) })));
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    const row = (await screen.findByText(/scripted point/)).closest('li')!;
    expect(within(row).getByText(/simulated/i, { selector: '[data-badge]' })).toBeInTheDocument();
    expect(screen.getByLabelText(/decision report/i)).toHaveTextContent(/simulated/i);
  });

  it('a_draft_report_shows_the_raw_text_and_can_be_written_by_hand', async () => {
    const calls = stubApi({
      ...shared(meeting({ status: 'completed', report: report({ status: 'draft', summary: '', decisions: [], action_items: [], raw: 'We talked, no JSON.' }) })),
      'PATCH /meetings/m1/report': () => ({ body: { data: report({ source: 'human' }) } }),
    });
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    expect(await screen.findByText(/we talked, no json/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve/i })).toBeNull();
    fireEvent.change(screen.getByLabelText(/summary/i), { target: { value: 'We will fix login.' } });
    fireEvent.change(screen.getByLabelText(/decisions/i), { target: { value: 'Use sessions' } });
    fireEvent.change(screen.getByLabelText(/action items/i), { target: { value: 'coding | Rewrite login\nqa | Verify login' } });
    fireEvent.click(screen.getByRole('button', { name: /save report/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      summary: 'We will fix login.', decisions: ['Use sessions'], action_items: [{ task_class: 'coding', title: 'Rewrite login' }, { task_class: 'qa', title: 'Verify login' }],
    });
  });

  it('create_posts_the_chosen_participants_and_rounds', async () => {
    const calls = stubApi({
      ...shared(meeting()),
      'POST /projects/p1/meetings': () => ({ status: 201, body: { data: meeting({ id: 'm2', title: 'New one' }) } }),
    });
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    fireEvent.change(await screen.findByLabelText(/^title/i), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText(/goal/i), { target: { value: 'Plan the sprint' } });
    fireEvent.click(await screen.findByLabelText(/BE-001/));
    fireEvent.click(screen.getByLabelText(/BE-002/));
    fireEvent.click(screen.getByRole('button', { name: /create meeting/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/projects/p1/meetings')).toBe(true));
    expect(calls.find((c) => c.path === '/projects/p1/meetings')!.body).toEqual({ title: 'New one', goal: 'Plan the sprint', participants: ['BE-001', 'BE-002'], rounds: 2 });
  });

  it('report_shows_proposed_lessons_read_only', async () => {
    stubApi(shared(meeting({ status: 'completed', report: report({ lessons: [{ title: 'Always pin versions', body: 'Pinning avoids drift.', scope: 'project' }] }) })));
    render(<MeetingsView canWrite isCeo turnDelayMs={0} />);
    await open();
    expect(await screen.findByText(/lessons proposed/i)).toBeInTheDocument();
    expect(screen.getByText(/Always pin versions/)).toBeInTheDocument();
  });
});
