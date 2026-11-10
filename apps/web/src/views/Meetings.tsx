import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { MeetingMessageInfo, MeetingReportInfo, MeetingSummary, ProjectSummary, ReportActionItem, RosterItem } from '@aico/shared-types';
import { ApiError, apiGet, apiPatch, apiPost, firstDetail } from '../api/client';
import { AttachmentsPanel, FilePicker, attachAll } from './Attachments';
import { SourceBadge } from './Chat';

const message = (e: unknown) => {
  const x = e as ApiError;
  const first = firstDetail(x);
  return first ?? x.message ?? 'Something went wrong.';
};

interface CreatedTask { id: string; title: string; status: string }

/**
 * Meetings: create, start, run turn by turn, read the transcript, edit the decision report and (CEO only) approve it.
 * Only the CEO's approval turns the report's action items into tasks; the view just calls the API and shows what it says.
 */
export function MeetingsView({ canWrite, isCeo, turnDelayMs = 600 }: { canWrite: boolean; isCeo: boolean; turnDelayMs?: number }) {
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<MeetingSummary | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedTask[] | null>(null);
  const stop = useRef(false);
  const alive = useRef(true);

  useEffect(() => { alive.current = true; return () => { alive.current = false; stop.current = true; }; }, []);

  const loadList = useCallback(async () => {
    try {
      const [m, p, r] = await Promise.all([
        apiGet<{ data: MeetingSummary[] }>('/meetings'), apiGet<{ data: ProjectSummary[] }>('/projects'), apiGet<{ data: RosterItem[] }>('/office/roster'),
      ]);
      setMeetings(m.data);
      setProjects(p.data);
      setRoster(r.data);
    } catch (e) {
      setError(`Could not load meetings: ${message(e)}`);
    }
  }, []);
  useEffect(() => { void loadList(); }, [loadList]);

  const loadDetail = useCallback(async (id: string) => {
    const r = await apiGet<{ data: MeetingSummary }>(`/meetings/${id}`);
    if (alive.current) setDetail(r.data);
    return r.data;
  }, []);

  async function open(id: string) {
    stop.current = true;
    setSelected(id);
    setCreated(null);
    setError(null);
    try { await loadDetail(id); } catch (e) { setError(message(e)); }
  }

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      if (selected) await loadDetail(selected);
      await loadList();
    } catch (e) {
      setError(message(e));
    }
  }

  /** Approve or reject: show exactly what the API answered (the report and any tasks it created). */
  async function decide(path: string) {
    setError(null);
    try {
      const r = await apiPost<{ data: { report: MeetingReportInfo; tasks: CreatedTask[] } }>(path);
      setCreated(r.data.tasks);
      setDetail((d) => (d ? { ...d, report: r.data.report } : d));
      await loadList();
    } catch (e) {
      setError(message(e));
    }
  }

  /** One API call per turn, so the speaker is visible and the meeting stops at the first problem. */
  async function run() {
    if (!detail || running) return;
    stop.current = false;
    setRunning(true);
    setError(null);
    try {
      for (;;) {
        if (stop.current) break;
        const r = await apiPost<{ data: { meeting: MeetingSummary; message: MeetingMessageInfo } }>(`/meetings/${detail.id}/advance`);
        const { meeting, message: msg } = r.data;
        if (!alive.current) return;
        setDetail((d) => ({ ...meeting, messages: [...(d?.messages ?? []), msg], report: d?.report ?? null }));
        if (msg.status === 'failed' || meeting.status !== 'running') break;
        if (turnDelayMs > 0) await new Promise((res) => setTimeout(res, turnDelayMs));
      }
      if (alive.current) { await loadDetail(detail.id); await loadList(); }
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      if (alive.current) setRunning(false);
    }
  }

  const nameOf = (code: string) => detail?.participants.find((p) => p.employee_id === code)?.name ?? code;

  return (
    <section aria-label="Meetings" className="grid gap-4 p-4 md:grid-cols-[18rem_1fr]">
      <div>
        <h2 className="text-lg font-semibold">Meetings</h2>
        {error && <p role="alert" className="py-2 text-sm text-red-400">{error}</p>}
        {canWrite && <CreateForm projects={projects} roster={roster} onCreate={(pid, body, files) => act(async () => {
          const r = await apiPost<{ data: MeetingSummary }>(`/projects/${pid}/meetings`, body);
          setSelected(r.data.id);
          const problems = await attachAll('meetings', r.data.id, files);
          if (problems.length > 0) { await loadList(); await loadDetail(r.data.id); } // the meeting exists, so show it even though a file failed
          if (problems.length > 0) throw new Error(`Meeting created, but some files could not be attached: ${problems.join('; ')}`);
        })} />}
        <ul className="mt-2 space-y-1">
          {meetings.length === 0 && <li className="text-sm text-slate-400">No meetings yet.</li>}
          {meetings.map((m) => (
            <li key={m.id}>
              <button onClick={() => void open(m.id)} className={`w-full rounded px-2 py-1 text-left text-sm ${selected === m.id ? 'bg-indigo-700' : 'bg-slate-800 hover:bg-slate-700'}`}>
                {m.title} <span className="text-xs text-slate-400">{m.project_key} · {m.status}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {detail && (
        <div aria-label="Meeting detail">
          <h3 className="text-base font-semibold">{detail.title} <span className="ml-2 rounded bg-slate-800 px-1.5 text-xs">{detail.status}</span></h3>
          <p className="text-sm text-slate-300">Goal: {detail.goal}</p>
          <div className="my-2"><AttachmentsPanel kind="meetings" targetId={detail.id} canAdd={canWrite && !['completed', 'cancelled'].includes(detail.status)} canRemove={canWrite} /></div>
          <p className="text-xs text-slate-400">Turn {Math.min(detail.current_turn, detail.total_turns)} of {detail.total_turns} · {detail.participants.map((p) => `${p.employee_id} ${p.name}`).join(', ')}</p>
          {detail.status === 'running' && detail.next_speaker && !detail.last_error && <p className="mt-1 text-sm text-emerald-300">Speaking next: {detail.next_speaker} {nameOf(detail.next_speaker)}</p>}
          {detail.status === 'completed' && <p className="mt-1 text-sm text-emerald-300">Meeting completed.</p>}
          {detail.status === 'cancelled' && <p className="mt-1 text-sm text-slate-400">Meeting cancelled.</p>}
          {detail.last_error && <p className="mt-1 text-sm text-amber-300">Paused: {detail.last_error}</p>}

          {canWrite && (
            <div className="mt-2 flex flex-wrap gap-2">
              {detail.status === 'planned' && <button onClick={() => void act(() => apiPost(`/meetings/${detail.id}/start`))} className="rounded bg-indigo-600 px-3 py-1 text-sm">Start meeting</button>}
              {detail.status === 'running' && !detail.last_error && !running && <button onClick={() => void run()} className="rounded bg-indigo-600 px-3 py-1 text-sm">Run meeting</button>}
              {running && <button onClick={() => { stop.current = true; }} className="rounded bg-slate-700 px-3 py-1 text-sm">Pause after this turn</button>}
              {detail.status === 'running' && detail.last_error && <button onClick={() => void act(() => apiPost(`/meetings/${detail.id}/retry`))} className="rounded bg-amber-700 px-3 py-1 text-sm">Retry the failed turn</button>}
              {(detail.status === 'planned' || detail.status === 'running') && <button disabled={running} onClick={() => void act(() => apiPost(`/meetings/${detail.id}/cancel`))} className="rounded bg-slate-800 px-3 py-1 text-sm text-red-300 disabled:opacity-40">Cancel meeting</button>}
            </div>
          )}

          <ul aria-label="Transcript" className="mt-3 space-y-2">
            {(detail.messages ?? []).length === 0 && <li className="text-sm text-slate-400">Nobody has spoken yet.</li>}
            {(detail.messages ?? []).map((m) => (
              <li key={m.id} className="rounded bg-slate-800 p-2 text-sm">
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-400">
                  <span>{m.employee_id} {nameOf(m.employee_id)}</span>
                  {m.kind === 'report' ? <span className="rounded bg-slate-700 px-1.5">Report</span> : <span>round {m.round}</span>}
                  <SourceBadge source={m.source} failed={m.status === 'failed'} />
                </div>
                {m.status === 'failed' ? <p className="text-red-300">{m.error}</p> : <p className="whitespace-pre-wrap">{m.body}</p>}
              </li>
            ))}
          </ul>

          {detail.report && (
            <ReportPanel
              report={detail.report} canWrite={canWrite} isCeo={isCeo} created={created}
              onSave={(body) => act(async () => { await apiPatch(`/meetings/${detail.id}/report`, body); })}
              onApprove={() => void decide(`/meetings/${detail.id}/report/approve`)}
              onReject={() => void decide(`/meetings/${detail.id}/report/reject`)}
            />
          )}
        </div>
      )}
    </section>
  );
}

function CreateForm({ projects, roster, onCreate }: { projects: ProjectSummary[]; roster: RosterItem[]; onCreate: (projectId: string, body: Record<string, unknown>, files: File[]) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [rounds, setRounds] = useState(2);
  const [picked, setPicked] = useState<string[]>([]);
  const pid = projectId || projects[0]?.id || '';
  const toggle = (c: string) => setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!pid || !title.trim() || !goal.trim() || picked.length < 2) return;
    onCreate(pid, { title: title.trim(), goal: goal.trim(), participants: picked, rounds }, files);
    setTitle(''); setGoal(''); setPicked([]); setFiles([]);
  }

  return (
    <form onSubmit={submit} className="mt-2 space-y-2 rounded border border-slate-800 p-2 text-sm">
      <label className="block">Project <select className="ml-1 rounded bg-slate-800 p-1" value={pid} onChange={(e) => setProjectId(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.key}</option>)}</select></label>
      <label className="block">Title <input className="ml-1 w-full rounded bg-slate-800 p-1" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="block">Goal <textarea className="ml-1 w-full rounded bg-slate-800 p-1" rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
      <label className="block">Rounds <select className="ml-1 rounded bg-slate-800 p-1" value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <fieldset>
        <legend className="text-slate-400">Participants (pick 2 to 8, in speaking order; the first facilitates)</legend>
        <div className="max-h-40 overflow-auto">
          {roster.map((r) => (
            <label key={r.employee_id} className="block"><input type="checkbox" checked={picked.includes(r.employee_id)} onChange={() => toggle(r.employee_id)} /> {r.employee_id} {r.name}</label>
          ))}
        </div>
      </fieldset>
      <FilePicker files={files} onChange={setFiles} />
      <button className="rounded bg-indigo-600 px-3 py-1">Create meeting</button>
    </form>
  );
}

function ReportPanel({ report, canWrite, isCeo, created, onSave, onApprove, onReject }: {
  report: MeetingReportInfo; canWrite: boolean; isCeo: boolean; created: CreatedTask[] | null;
  onSave: (body: { summary: string; decisions: string[]; action_items: ReportActionItem[] }) => void; onApprove: () => void; onReject: () => void;
}) {
  const [summary, setSummary] = useState(report.summary);
  const [decisions, setDecisions] = useState(report.decisions.join('\n'));
  const [items, setItems] = useState(report.action_items.map((i) => `${i.task_class} | ${i.title}`).join('\n'));
  useEffect(() => {
    setSummary(report.summary);
    setDecisions(report.decisions.join('\n'));
    setItems(report.action_items.map((i) => `${i.task_class} | ${i.title}`).join('\n'));
  }, [report.id, report.summary, report.decisions, report.action_items]);

  const editable = canWrite && (report.status === 'draft' || report.status === 'pending_approval');
  // A readable report is shown as text; the editor opens on request, or straight away when there is nothing readable yet.
  const [editing, setEditing] = useState(report.status === 'draft');
  useEffect(() => { setEditing(report.status === 'draft'); }, [report.id, report.status]);
  const parsedItems = (): ReportActionItem[] => items.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [cls, ...rest] = l.split('|');
    const hasClass = rest.length > 0;
    return { task_class: (hasClass && cls!.trim() === 'qa' ? 'qa' : 'coding') as 'coding' | 'qa', title: (hasClass ? rest.join('|') : l).trim() };
  });

  return (
    <section aria-label="Decision report" className="mt-4 rounded border border-slate-700 p-3 text-sm">
      <div className="flex items-center gap-2">
        <h4 className="font-semibold">Decision report</h4>
        <span className="rounded bg-slate-800 px-1.5 text-xs">{report.status.replace('_', ' ')}</span>
        <SourceBadge source={report.source} />
      </div>
      {report.status === 'draft' && report.raw && (
        <div className="mt-2">
          <p className="text-amber-300">The facilitator's answer could not be read as a report. Here is what it said; write the report by hand below.</p>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-slate-900 p-2 text-xs">{report.raw}</pre>
        </div>
      )}
      {report.status !== 'draft' && (
        <div className="mt-2 space-y-1">
          <p>{report.summary}</p>
          {report.decisions.length > 0 && <ul className="list-disc pl-5">{report.decisions.map((d) => <li key={d}>{d}</li>)}</ul>}
          {(report.lessons ?? []).length > 0 && (
            <div>
              <h5 className="mt-1 text-xs font-semibold text-slate-400">Lessons proposed</h5>
              <ul className="list-disc pl-5 text-slate-300">{report.lessons.map((l, i) => <li key={`${i}:${l.title}`}>{l.title} <span className="text-xs text-slate-400">({l.scope})</span>: {l.body}</li>)}</ul>
            </div>
          )}
          {report.action_items.length > 0 && <ul className="list-disc pl-5 text-slate-300">{report.action_items.map((i) => <li key={i.title}>{i.task_class}: {i.title}</li>)}</ul>}
        </div>
      )}

      {report.status === 'pending_approval' && (isCeo ? (
        <div className="mt-3 flex gap-2">
          <button onClick={onApprove} className="rounded bg-emerald-700 px-3 py-1">Approve and create tasks</button>
          <button onClick={onReject} className="rounded bg-slate-800 px-3 py-1 text-red-300">Reject</button>
        </div>
      ) : <p className="mt-3 text-slate-400">Only the CEO can approve or reject this report. No tasks exist until then.</p>)}
      {report.status === 'approved' && <p className="mt-3 text-emerald-300">{created ? `${created.length} tasks created: ${created.map((t) => t.title).join('; ')}` : `Approved. ${report.created_task_ids.length} tasks created.`}</p>}
      {report.status === 'rejected' && <p className="mt-3 text-slate-400">Rejected. No tasks were created.</p>}

      {editable && !editing && <button onClick={() => setEditing(true)} className="mt-3 rounded bg-slate-700 px-3 py-1">Edit report</button>}
      {editable && editing && (
        <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); setEditing(false); onSave({ summary: summary.trim(), decisions: decisions.split('\n').map((l) => l.trim()).filter(Boolean), action_items: parsedItems() }); }}>
          <label className="block">Summary <textarea className="mt-1 w-full rounded bg-slate-800 p-1" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
          <label className="block">Decisions (one per line) <textarea className="mt-1 w-full rounded bg-slate-800 p-1" rows={2} value={decisions} onChange={(e) => setDecisions(e.target.value)} /></label>
          <label className="block">Action items (one per line: coding | title, or qa | title) <textarea className="mt-1 w-full rounded bg-slate-800 p-1" rows={3} value={items} onChange={(e) => setItems(e.target.value)} /></label>
          <button className="rounded bg-slate-700 px-3 py-1">Save report</button>
        </form>
      )}
    </section>
  );
}
