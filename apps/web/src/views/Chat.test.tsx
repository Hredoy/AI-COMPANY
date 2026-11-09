import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@aico/shared-types';
import { ChatView } from './Chat';

afterEach(() => vi.unstubAllGlobals());

let n = 0;
const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: `m${++n}`, seq: 1, author_type: 'ceo', author_id: 'u1', body: 'hello', source: 'human', status: 'ok', error: null, cost_cents: 0, created_at: '2026-11-10T10:00:00Z', ...over,
});
const roster = [
  { employee_id: 'BE-001', name: 'Dana Backend', role: 'Backend Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' },
  { employee_id: 'QA-001', name: 'Quinn QA', role: 'SQA Engineer', department_key: 'qa', avatar: null, workstation: null, status: 'simulated' },
];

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

const conv = { id: 'c1', employee: 'BE-001', employee_name: 'Dana Backend', updated_at: 't', preview: null };
const badge = { selector: '[data-badge]' };

describe('ChatView', () => {
  it('chat_shows_simulated_and_failed_badges_and_posts_messages', async () => {
    let messages: ChatMessage[] = [
      msg({ seq: 1, body: 'What are you on?' }),
      msg({ seq: 2, author_type: 'employee', author_id: 'BE-001', source: 'simulated', body: '[Simulated reply from Dana] scripted' }),
      msg({ seq: 3, body: 'And now?' }),
      msg({ seq: 4, author_type: 'employee', author_id: 'BE-001', source: 'model', status: 'failed', body: '', error: 'The runtime is not reachable.' }),
      msg({ seq: 5, author_type: 'employee', author_id: 'BE-001', source: 'model', body: 'A real answer.' }),
    ];
    const calls = stubApi({
      'GET /office/roster': () => ({ body: { data: roster } }),
      'POST /employees/BE-001/conversation': () => ({ status: 201, body: { data: conv } }),
      'GET /conversations/c1/messages': () => ({ body: { data: messages } }),
      'POST /conversations/c1/messages': (c) => {
        messages = [...messages, msg({ seq: 6, body: (c.body as { body: string }).body })];
        return { status: 201, body: { data: messages.slice(-1) } };
      },
    });
    render(<ChatView canWrite />);
    fireEvent.change(await screen.findByLabelText(/employee/i), { target: { value: 'BE-001' } });
    expect(await screen.findByText(/scripted/)).toBeInTheDocument();
    const simulated = screen.getByText(/scripted/).closest('li')!;
    expect(within(simulated).getByText(/simulated/i, badge)).toBeInTheDocument();
    const failed = screen.getByText(/not reachable/i).closest('li')!;
    expect(within(failed).getByText(/failed/i, badge)).toBeInTheDocument();
    const real = screen.getByText('A real answer.').closest('li')!;
    expect(within(real).queryByText(/simulated/i, badge)).toBeNull();
    expect(within(real).getByText(/model/i, badge)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'Ship it' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/conversations/c1/messages')).toBe(true));
    expect(calls.find((c) => c.path === '/conversations/c1/messages' && c.method === 'POST')!.body).toEqual({ body: 'Ship it' });
    expect(await screen.findByText('Ship it')).toBeInTheDocument();
  });

  it('viewer_can_read_existing_conversations_but_cannot_send', async () => {
    stubApi({
      'GET /office/roster': () => ({ body: { data: roster } }),
      'GET /conversations': () => ({ body: { data: [conv] } }),
      'GET /conversations/c1/messages': () => ({ body: { data: [msg({ body: 'earlier question' })] } }),
    });
    render(<ChatView canWrite={false} />);
    fireEvent.change(await screen.findByLabelText(/employee/i), { target: { value: 'BE-001' } });
    expect(await screen.findByText('earlier question')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send/i })).toBeNull();
    expect(screen.queryByLabelText(/message/i)).toBeNull();
  });

  it('a_viewer_choosing_someone_without_a_conversation_sees_that_instead_of_creating_one', async () => {
    const calls = stubApi({
      'GET /office/roster': () => ({ body: { data: roster } }),
      'GET /conversations': () => ({ body: { data: [] } }),
    });
    render(<ChatView canWrite={false} />);
    fireEvent.change(await screen.findByLabelText(/employee/i), { target: { value: 'QA-001' } });
    expect(await screen.findByText(/no conversation yet/i)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('shows_the_api_error_when_sending_fails', async () => {
    stubApi({
      'GET /office/roster': () => ({ body: { data: roster } }),
      'POST /employees/BE-001/conversation': () => ({ status: 201, body: { data: conv } }),
      'GET /conversations/c1/messages': () => ({ body: { data: [] } }),
      'POST /conversations/c1/messages': () => ({ status: 422, body: { error: { code: 'validation_failed', message: 'That employee is not active.' } } }),
    });
    render(<ChatView canWrite />);
    fireEvent.change(await screen.findByLabelText(/employee/i), { target: { value: 'BE-001' } });
    await screen.findByLabelText(/message/i);
    fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not active/i));
  });
});
