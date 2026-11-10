import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { MemoryKind, MemoryNote, MemoryNoteDetail, MemoryScope, MemoryStatus } from '@aico/shared-types';
import { MemoryGraph } from '../memory/MemoryGraph';
import { ApiError, createMemory, decideMemory, getMemory, listMemory, firstDetail } from '../api/client';

const message = (e: unknown) => {
  const x = e as ApiError;
  const first = firstDetail(x);
  return first ?? x.message ?? 'Something went wrong.';
};

const KINDS: MemoryKind[] = ['lesson', 'decision', 'outcome'];
const STATUSES: MemoryStatus[] = ['unreviewed', 'proposed', 'approved', 'rejected'];
const LABEL: Record<MemoryStatus, string> = { unreviewed: 'Unreviewed', proposed: 'Proposed', approved: 'Approved', rejected: 'Rejected' };
// Each status has a text label AND its own style (dashed border for unreviewed), so it never relies on colour alone.
const STYLE: Record<MemoryStatus, string> = {
  unreviewed: 'border border-dashed border-amber-400 text-amber-300 italic',
  proposed: 'border border-sky-400 bg-sky-900 text-sky-200',
  approved: 'bg-emerald-800 text-emerald-100 font-semibold',
  rejected: 'bg-slate-800 text-slate-400 line-through',
};

export function StatusBadge({ status }: { status: MemoryStatus }) {
  return <span data-status={status} className={`rounded px-1.5 text-xs ${STYLE[status]}`}>{LABEL[status]}</span>;
}

/** Memory: browse and search the second-brain notes; the CEO approves or rejects proposed ones. Note text is only ever rendered as text. */
export function MemoryView({ isCeo }: { isCeo: boolean }) {
  const [notes, setNotes] = useState<MemoryNote[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [project, setProject] = useState('');
  const [searchText, setSearchText] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemoryNoteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [mode, setMode] = useState<'list' | 'graph'>('list');

  const [projectText, setProjectText] = useState('');
  const [deciding, setDeciding] = useState(false);
  const listSeq = useRef(0);
  const selectedRef = useRef<string | null>(null);
  const decidingRef = useRef(false);

  // Only the latest list request may update the screen (an older, slower one is ignored).
  const load = useCallback(async () => {
    const seq = ++listSeq.current;
    try {
      const r = await listMemory({ kind, status, project: project.trim(), q: q.trim() });
      if (seq !== listSeq.current) return;
      setNotes(r.data);
      setLoaded(true);
      setError((cur) => (cur?.startsWith('Could not load memory') ? null : cur));
    } catch (e) {
      if (seq === listSeq.current) setError(`Could not load memory: ${message(e)}`);
    }
    // The "waiting for you" count must not depend on the current filters; if it cannot load, keep the last value.
    try {
      const w = await listMemory({ status: 'proposed' });
      if (seq === listSeq.current) setWaiting(w.data.length);
    } catch { /* keep last count */ }
  }, [kind, status, project, q]);
  useEffect(() => { void load(); }, [load]);

  async function open(id: string) {
    selectedRef.current = id;
    setSelected(id);
    setDetail(null);
    setError(null);
    try {
      const r = await getMemory(id);
      if (selectedRef.current === id) setDetail(r.data);
    } catch (e) {
      if (selectedRef.current === id) setError(message(e));
    }
  }

  async function decide(id: string, d: 'approve' | 'reject') {
    if (decidingRef.current || selectedRef.current !== id) return;
    decidingRef.current = true;
    setDeciding(true);
    setError(null);
    try {
      await decideMemory(id, d);
      await load();
      const r = await getMemory(id);
      if (selectedRef.current === id) setDetail(r.data);
    } catch (e) {
      setError(message(e));
      await load();
    } finally {
      decidingRef.current = false;
      setDeciding(false);
    }
  }

  async function add(body: { kind: MemoryKind; title: string; body: string; scope: MemoryScope; project?: string }) {
    setError(null);
    try { await createMemory(body); await load(); } catch (e) { setError(message(e)); }
  }

  function onSearch(e: FormEvent) { e.preventDefault(); setQ(searchText); }

  return (
    <section aria-label="Memory" className="grid gap-4 p-4 md:grid-cols-[22rem_1fr]">
      <div>
        <h2 className="sr-only">Memory</h2>
        <p className="text-sm text-amber-300">{waiting} waiting for you</p>
        <div className="mt-1 flex gap-1 text-sm" role="group" aria-label="View">
          {(['list', 'graph'] as const).map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)} className={`rounded px-2 py-0.5 capitalize ${mode === m ? 'bg-indigo-700' : 'bg-slate-800 hover:bg-slate-700'}`}>{m === 'list' ? 'List' : 'Graph'}</button>
          ))}
        </div>
        {error && <p role="alert" className="py-2 text-sm text-red-400">{error}</p>}
        <form role="search" onSubmit={onSearch} className="mt-2 space-y-1 text-sm">
          <label className="block">Search <input className="ml-1 rounded bg-slate-800 p-1" value={searchText} onChange={(e) => setSearchText(e.target.value)} /></label>
          <button className="rounded bg-slate-700 px-2 py-0.5">Search</button>
        </form>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          <label>Kind <select className="rounded bg-slate-800 p-1" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All</option>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
          <label>Status <select className="rounded bg-slate-800 p-1" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}</select></label>
          <form onSubmit={(e) => { e.preventDefault(); setProject(projectText); }}><label>Project <input className="w-40 rounded bg-slate-800 p-1" placeholder="project key, e.g. ERP" value={projectText} onChange={(e) => setProjectText(e.target.value)} onBlur={() => setProject(projectText)} /></label></form>
        </div>
        {isCeo && <AddForm onAdd={(b) => void add(b)} />}
        <ul className="mt-2 space-y-1">
          {loaded && notes.length === 0 && <li className="text-sm text-slate-400">No notes found.</li>}
          {notes.map((n) => (
            <li key={n.id}>
              <button onClick={() => void open(n.id)} className={`w-full rounded px-2 py-1 text-left text-sm ${selected === n.id ? 'bg-indigo-700' : 'bg-slate-800 hover:bg-slate-700'}`}>
                <span className="block">{n.title}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <StatusBadge status={n.status} />
                  <span>{n.kind} · {n.scope}{n.project_key ? ` · ${n.project_key}` : ''}</span>
                  {n.broken && <span className="text-red-300">file needs fixing</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div>
      {mode === 'graph' && <div className="mb-4"><MemoryGraph onOpen={(id) => void open(id)} /></div>}
      {detail && (
        <div aria-label="Note detail" className="text-sm">
          <h3 className="text-base font-semibold">{detail.title} <StatusBadge status={detail.status} /></h3>
          <p className="text-xs text-slate-400">{detail.kind} · {detail.scope}{detail.project_key ? ` · ${detail.project_key}` : ''} · confidence {detail.confidence}% · by {detail.created_by ?? 'unknown'}</p>
          {detail.broken && <p className="mt-1 text-red-300">This note's file needs fixing; it is not used until it is.</p>}
          <p className="mt-2 whitespace-pre-wrap">{detail.body}</p>
          <p className="mt-2 text-xs text-slate-400">File: {detail.path}</p>
          <h4 className="mt-2 font-semibold">Sources</h4>
          <ul aria-label="Sources" className="list-disc pl-5">
            {detail.source_refs.length === 0 && <li className="list-none text-slate-400">None.</li>}
            {detail.source_refs.map((s) => <li key={s}>{s}</li>)}
          </ul>
          <h4 className="mt-2 font-semibold">Used in</h4>
          <ul aria-label="Used in" className="list-disc pl-5">
            {detail.usages.length === 0 && <li className="list-none text-slate-400">Not used yet.</li>}
            {detail.usages.map((u) => <li key={`${u.subject_type}:${u.subject_id}:${u.employee_id}:${u.created_at}`}>{u.subject_type} {u.subject_id} · {u.employee_id} · {u.created_at}</li>)}
          </ul>
          {isCeo && detail.status === 'proposed' && detail.id === selected && (
            <div className="mt-3 flex gap-2">
              <button disabled={deciding} onClick={() => void decide(detail.id, 'approve')} className="rounded bg-emerald-700 px-3 py-1 disabled:opacity-40">Approve</button>
              <button disabled={deciding} onClick={() => void decide(detail.id, 'reject')} className="rounded bg-slate-800 px-3 py-1 text-red-300 disabled:opacity-40">Reject</button>
            </div>
          )}
        </div>
      )}
      </div>
    </section>
  );
}

function AddForm({ onAdd }: { onAdd: (b: { kind: MemoryKind; title: string; body: string; scope: MemoryScope; project?: string }) => void }) {
  const [kind, setKind] = useState<MemoryKind>('lesson');
  const [scope, setScope] = useState<MemoryScope>('org');
  const [project, setProject] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    onAdd({ kind, title: title.trim(), body: body.trim(), scope, ...(scope === 'project' && project.trim() ? { project: project.trim() } : {}) });
    setTitle(''); setBody('');
  }
  return (
    <form onSubmit={submit} className="mt-2 space-y-1 rounded border border-slate-800 p-2 text-sm">
      <label className="block">Title <input className="ml-1 w-full rounded bg-slate-800 p-1" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="block">Body <textarea className="ml-1 w-full rounded bg-slate-800 p-1" rows={2} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <label>Kind <select className="rounded bg-slate-800 p-1" value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
      <label className="ml-2">Scope <select className="rounded bg-slate-800 p-1" value={scope} onChange={(e) => setScope(e.target.value as MemoryScope)}><option value="org">org</option><option value="project">project</option></select></label>
      {scope === 'project' && <label className="ml-2">Project key <input className="w-20 rounded bg-slate-800 p-1" value={project} onChange={(e) => setProject(e.target.value)} /></label>}
      <div><button className="rounded bg-indigo-600 px-3 py-1">Add note</button></div>
    </form>
  );
}
