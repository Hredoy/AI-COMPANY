import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ChatMessage, ConversationSummary, RosterItem } from '@aico/shared-types';
import { ApiError, apiGet, apiPost } from '../api/client';

const message = (e: unknown) => (e as ApiError).message ?? 'Something went wrong.';

const BADGE = {
  simulated: 'bg-amber-900 text-amber-200',
  model: 'bg-indigo-900 text-indigo-200',
  failed: 'bg-red-900 text-red-200',
} as const;

/** Where a message came from, shown on every employee message: a scripted stand-in is never passed off as a model. */
export function SourceBadge({ source, failed }: { source: ChatMessage['source']; failed?: boolean }) {
  if (failed) return <span data-badge className={`rounded px-1.5 text-xs ${BADGE.failed}`}>Failed</span>;
  if (source === 'simulated') return <span data-badge className={`rounded px-1.5 text-xs ${BADGE.simulated}`}>Simulated</span>;
  if (source === 'model') return <span data-badge className={`rounded px-1.5 text-xs ${BADGE.model}`}>Model</span>;
  return null;
}

/** Chat with one employee at a time. Writers get-or-create the conversation; viewers only see existing ones. */
export function ChatView({ canWrite }: { canWrite: boolean }) {
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [code, setCode] = useState('');
  const [conv, setConv] = useState<ConversationSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [none, setNone] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ data: RosterItem[] }>('/office/roster').then((r) => setRoster(r.data)).catch((e) => setError(`Could not load employees: ${message(e)}`));
  }, []);

  const loadMessages = useCallback(async (id: string) => {
    const r = await apiGet<{ data: ChatMessage[] }>(`/conversations/${id}/messages`);
    setMessages(r.data);
  }, []);

  async function choose(next: string) {
    setCode(next);
    setConv(null);
    setMessages([]);
    setNone(false);
    setError(null);
    if (!next) return;
    try {
      if (canWrite) {
        const c = await apiPost<{ data: ConversationSummary }>(`/employees/${next}/conversation`);
        setConv(c.data);
        await loadMessages(c.data.id);
      } else {
        const all = await apiGet<{ data: ConversationSummary[] }>('/conversations');
        const found = all.data.find((c) => c.employee === next);
        if (!found) { setNone(true); return; }
        setConv(found);
        await loadMessages(found.id);
      }
    } catch (e) {
      setError(message(e));
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!conv || !draft.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      await apiPost(`/conversations/${conv.id}/messages`, { body: draft.trim() });
      setDraft('');
      await loadMessages(conv.id);
    } catch (x) {
      setError(message(x));
    } finally {
      setSending(false);
    }
  }

  const nameOf = (id: string | null) => roster.find((r) => r.employee_id === id)?.name ?? id ?? '';

  return (
    <section aria-label="Chat" className="mx-auto max-w-3xl p-4">
      <h2 className="text-lg font-semibold">Chat</h2>
      {error && <p role="alert" className="py-2 text-sm text-red-400">{error}</p>}
      <label className="mt-2 block text-sm">Employee{' '}
        <select className="ml-1 rounded bg-slate-800 p-1" value={code} onChange={(e) => void choose(e.target.value)}>
          <option value="">Choose…</option>
          {roster.map((r) => <option key={r.employee_id} value={r.employee_id}>{r.employee_id} {r.name} — {r.role}</option>)}
        </select>
      </label>
      {none && <p className="mt-3 text-slate-400">No conversation yet with {code}.</p>}
      {conv && (
        <>
          <ul aria-label="Conversation" className="mt-3 space-y-2">
            {messages.length === 0 && <li className="text-sm text-slate-400">No messages yet. Say hello.</li>}
            {messages.map((m) => (
              <li key={m.id} className={`rounded p-2 text-sm ${m.author_type === 'employee' ? 'bg-slate-800' : 'bg-indigo-950'}`}>
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-400">
                  <span>{m.author_type === 'employee' ? nameOf(m.author_id) : 'You'}</span>
                  {m.author_type === 'employee' && <SourceBadge source={m.source} failed={m.status === 'failed'} />}
                </div>
                {m.status === 'failed' ? <p className="text-red-300">{m.error}</p> : <p className="whitespace-pre-wrap">{m.body}</p>}
              </li>
            ))}
          </ul>
          {canWrite && (
            <form onSubmit={send} className="mt-3 flex items-end gap-2">
              <label className="flex-1 text-sm">Message
                <textarea className="mt-1 w-full rounded bg-slate-800 p-2" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} />
              </label>
              <button disabled={sending || !draft.trim()} className="rounded bg-indigo-600 px-3 py-1 text-sm disabled:opacity-40">{sending ? 'Waiting…' : 'Send'}</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
