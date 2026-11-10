import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ProjectSummary, RosterItem, TaskStatus, TaskSummary } from '@aico/shared-types';
import { ApiError, apiGet, apiPost, firstDetail } from '../api/client';
import { AttachmentsPanel, FilePicker, attachAll } from './Attachments';
import { FINDINGS_STATUSES, FindingsPanel } from './Findings';
import { PR_STATUSES, PullRequestsPanel } from './PullRequests';

interface RepoOption { id: string; full_name: string }

const TERMINAL: TaskStatus[] = ['done', 'cancelled'];
const TONE: Record<string, string> = {
  created: 'bg-slate-800 text-slate-300', planned: 'bg-slate-800 text-slate-300', assigned: 'bg-sky-900 text-sky-200',
  running: 'bg-indigo-900 text-indigo-200', blocked: 'bg-red-900 text-red-200', in_review: 'bg-amber-900 text-amber-200',
  done: 'bg-emerald-900 text-emerald-200', cancelled: 'bg-slate-800 text-slate-500',
};

const message = (e: unknown) => {
  const x = e as ApiError;
  const first = firstDetail(x);
  return first ?? x.message ?? 'Something went wrong.';
};

/** Tasks: list, create, assign (explicit or automatic), dispatch to the runtime. The API enforces who may write; `canWrite` only hides controls. */
export function TasksView({ canWrite, role = canWrite ? 'manager' : 'viewer' }: { canWrite: boolean; role?: string }) {
  const [tasks, setTasks] = useState<TaskSummary[] | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [repos, setRepos] = useState<Record<string, RepoOption[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, t, r] = await Promise.all([
        apiGet<{ data: ProjectSummary[] }>('/projects'),
        apiGet<{ data: TaskSummary[] }>('/tasks'),
        apiGet<{ data: RosterItem[] }>('/office/roster'),
      ]);
      setProjects(p.data);
      setTasks(t.data);
      setRoster(r.data);
    } catch (e) {
      setError(`Could not load tasks: ${message(e)}`);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Repositories are needed only to dispatch assigned tasks; fetch each project's once.
  useEffect(() => {
    const need = new Set((tasks ?? []).filter((t) => t.status === 'assigned').map((t) => t.project_id));
    for (const id of need) {
      if (repos[id]) continue;
      setRepos((r) => ({ ...r, [id]: [] }));
      apiGet<{ data: { repositories?: RepoOption[] } }>(`/projects/${id}`)
        .then((res) => setRepos((r) => ({ ...r, [id]: res.data.repositories ?? [] })))
        .catch((e) => setError(`Could not load repositories: ${message(e)}`));
    }
  }, [tasks, repos]);

  async function act(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <section aria-label="Tasks" className="p-4">
      <h2 className="text-lg font-semibold">Tasks</h2>
      {error && <p role="alert" className="py-2 text-sm text-red-400">{error}</p>}
      {canWrite && <CreateTaskForm projects={projects} onCreate={(pid, body, files) => act(async () => {
        const r = await apiPost<{ data: { id: string } }>(`/projects/${pid}/tasks`, body);
        const problems = await attachAll('tasks', r.data.id, files);
        if (problems.length > 0) await load(); // the task exists, so show it even though a file failed
        if (problems.length > 0) throw new Error(`Task created, but some files could not be attached: ${problems.join('; ')}`);
      })} />}
      {tasks === null && !error && <p className="p-2 text-slate-400">Loading…</p>}
      {tasks && tasks.length === 0 && <p className="p-2 text-slate-400">No tasks yet.</p>}
      {tasks && tasks.length > 0 && (
        <table className="mt-2 w-full text-left text-sm">
          <thead className="text-slate-400">
            <tr><th className="p-2">Task</th><th className="p-2">Status</th><th className="p-2">Assignee</th>{canWrite && <th className="p-2">Actions</th>}</tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <TaskRow
                key={t.id} t={t} role={role} expanded={open === t.id} onToggle={() => setOpen((o) => (o === t.id ? null : t.id))} onChanged={() => void load()} roster={roster} repos={repos[t.project_id] ?? []} canWrite={canWrite} notice={notice[t.id]}
                onAssign={(code) => act(async () => { await apiPost(`/tasks/${t.id}/assign`, { employee_id: code }); })}
                onAuto={() => act(async () => { await apiPost(`/tasks/${t.id}/assign`, { auto: true }); })}
                onCancel={() => act(async () => { await apiPost(`/tasks/${t.id}/cancel`, {}); })}
                onDispatch={(repoId) => act(async () => {
                  const r = await apiPost<{ data: { job_id: string; duplicate: boolean } }>(`/tasks/${t.id}/dispatch`, { repository_id: repoId });
                  setNotice((n) => ({ ...n, [t.id]: `Queued as ${r.data.job_id}${r.data.duplicate ? ' (already queued)' : ''}` }));
                })}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function CreateTaskForm({ projects, onCreate }: { projects: ProjectSummary[]; onCreate: (projectId: string, body: Record<string, unknown>, files: File[]) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [taskClass, setTaskClass] = useState<'coding' | 'qa'>('coding');
  const [description, setDescription] = useState('');
  const pid = projectId || projects[0]?.id || '';

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!pid || !title.trim()) return;
    onCreate(pid, { title: title.trim(), description: description.trim() || undefined, task_class: taskClass }, files);
    setTitle('');
    setDescription('');
    setFiles([]);
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 py-2">
      <label className="text-sm">Project <select className="ml-1 rounded bg-slate-800 p-1" value={pid} onChange={(e) => setProjectId(e.target.value)}>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.key}</option>)}
      </select></label>
      <label className="text-sm">Title <input className="ml-1 w-64 rounded bg-slate-800 p-1" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="text-sm">Details <input className="ml-1 w-64 rounded bg-slate-800 p-1" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label className="text-sm">Class <select className="ml-1 rounded bg-slate-800 p-1" value={taskClass} onChange={(e) => setTaskClass(e.target.value as 'coding' | 'qa')}>
        <option value="coding">coding</option><option value="qa">qa</option>
      </select></label>
      <button className="rounded bg-indigo-600 px-3 py-1 text-sm">Create task</button>
      <div className="w-full"><FilePicker files={files} onChange={setFiles} /></div>
    </form>
  );
}

interface RowProps {
  t: TaskSummary;
  roster: RosterItem[];
  repos: RepoOption[];
  canWrite: boolean;
  notice: string | undefined;
  role: string;
  expanded: boolean;
  onToggle: () => void;
  onChanged: () => void;
  onAssign: (code: string) => void;
  onAuto: () => void;
  onCancel: () => void;
  onDispatch: (repoId: string) => void;
}

function TaskRow({ t, roster, repos, canWrite, notice, role, expanded, onToggle, onChanged, onAssign, onAuto, onCancel, onDispatch }: RowProps) {
  const [pick, setPick] = useState('');
  const [showFiles, setShowFiles] = useState(false);
  const [repo, setRepo] = useState('');
  const repoId = repo || repos[0]?.id || '';
  const assignable = ['created', 'planned', 'assigned'].includes(t.status);
  return (
    <>
    <tr className="border-t border-slate-800 align-top" aria-label={t.title}>
      <td className="p-2">
        <span className="font-mono text-xs text-slate-400">{t.project_key}</span> {t.title}
        <button type="button" aria-expanded={showFiles} aria-label={`Files for ${t.title}`} onClick={() => setShowFiles((s) => !s)} className="ml-2 rounded bg-slate-800 px-1.5 text-xs">{showFiles ? 'Hide files' : 'Files'}</button>
        {t.origin === 'plane' && <span className="ml-2 rounded bg-slate-800 px-1 text-xs text-slate-400">Plane</span>}
        {t.last_failure && <div className="text-xs text-red-300">Last attempt failed: {t.last_failure}</div>}
      </td>
      <td className="p-2"><span className={`rounded px-1.5 py-0.5 text-xs ${TONE[t.status] ?? TONE.created}`}>{t.status}</span>
        {FINDINGS_STATUSES.includes(t.status) && <button aria-expanded={expanded} onClick={onToggle} className="ml-2 rounded bg-slate-800 px-1.5 text-xs">{expanded ? 'Hide findings' : 'Findings'}</button>}
      </td>
      <td className="p-2">
        {t.assignee ? <span className="font-mono text-xs">{t.assignee}</span> : <span className="text-slate-500">—</span>}
        {t.assignment_source && <span className="ml-1 text-xs text-slate-400">({t.assignment_source})</span>}
        {t.assignment_reason && <div className="text-xs text-slate-400">{t.assignment_reason}</div>}
        {notice && <div className="text-xs text-emerald-300">{notice}</div>}
      </td>
      {canWrite && (
        <td className="p-2">
          <div className="flex flex-wrap items-center gap-1">
            {assignable && (
              <>
                <select aria-label="Assign to" className="rounded bg-slate-800 p-1 text-xs" value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">Choose…</option>
                  {roster.map((r) => <option key={r.employee_id} value={r.employee_id}>{r.employee_id} {r.name}</option>)}
                </select>
                <button disabled={!pick} onClick={() => onAssign(pick)} className="rounded bg-slate-700 px-2 py-0.5 text-xs disabled:opacity-40">Assign</button>
                <button onClick={onAuto} className="rounded bg-slate-700 px-2 py-0.5 text-xs">Auto-assign</button>
              </>
            )}
            {t.status === 'assigned' && (
              <>
                <select aria-label="Repository" className="rounded bg-slate-800 p-1 text-xs" value={repoId} onChange={(e) => setRepo(e.target.value)}>
                  {repos.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
                </select>
                <button disabled={!repoId} onClick={() => onDispatch(repoId)} className="rounded bg-indigo-600 px-2 py-0.5 text-xs disabled:opacity-40">Dispatch</button>
              </>
            )}
            {!TERMINAL.includes(t.status) && <button onClick={onCancel} className="rounded bg-slate-800 px-2 py-0.5 text-xs text-red-300">Cancel</button>}
          </div>
        </td>
      )}
    </tr>
    {showFiles && (
      <tr><td colSpan={canWrite ? 4 : 3} className="p-2"><AttachmentsPanel kind="tasks" targetId={t.id} canAdd={canWrite && !TERMINAL.includes(t.status)} canRemove={canWrite} /></td></tr>
    )}
    {expanded && FINDINGS_STATUSES.includes(t.status) && (
      <tr><td colSpan={canWrite ? 4 : 3} className="p-2"><FindingsPanel task={t} role={role} onChanged={onChanged} />{PR_STATUSES.includes(t.status) && <PullRequestsPanel task={t} role={role} onChanged={onChanged} />}</td></tr>
    )}
    </>
  );
}
