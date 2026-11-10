import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ProjectSummary } from '@aico/shared-types';
import { ApiError, apiGet, apiPost, firstDetail } from '../api/client';

interface Step { title: string; description: string | null; task_class: 'coding' | 'qa'; priority: number }
interface Playbook { id: string; name: string; description: string | null; steps: Step[] }

const message = (e: unknown) => {
  const x = e as ApiError;
  return firstDetail(x) ?? x.message ?? 'Something went wrong.';
};

/** One task per non-empty line; a leading "qa:" makes it a QA task. */
export function parseSteps(text: string): { title: string; task_class: 'coding' | 'qa' }[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^qa:\s*(.*)$/i.exec(l);
    return m ? { title: (m[1] ?? '').trim(), task_class: 'qa' as const } : { title: l, task_class: 'coding' as const };
  }).filter((s) => s.title !== '');
}

/** Playbooks: saved, ordered task lists. Starting one only creates ordinary tasks (nothing runs until someone plans, assigns and dispatches them). */
export function PlaybooksView({ canWrite }: { canWrite: boolean }) {
  const [items, setItems] = useState<Playbook[] | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [stepText, setStepText] = useState('');

  const load = useCallback(async () => {
    try {
      const [p, pr] = await Promise.all([apiGet<{ data: Playbook[] }>('/playbooks'), apiGet<{ data: ProjectSummary[] }>('/projects')]);
      setItems(p.data);
      setProjects(pr.data);
      setError(null);
    } catch (e) {
      setError(`Could not load playbooks: ${message(e)}`);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function start(pb: Playbook) {
    const project_id = chosen[pb.id];
    if (!project_id || busy) return;
    setBusy(pb.id);
    setError(null);
    try {
      const r = await apiPost<{ data: unknown[] }>(`/playbooks/${pb.id}/instantiate`, { project_id });
      setNotice((n) => ({ ...n, [pb.id]: `Created ${r.data.length} tasks. Find them in Tasks.` }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const steps = parseSteps(stepText);
    if (!name.trim() || steps.length === 0) { setError('Give the playbook a name and at least one step.'); return; }
    setError(null);
    try {
      await apiPost('/playbooks', { name: name.trim(), steps });
      setName(''); setStepText('');
      await load();
    } catch (err) {
      setError(message(err));
    }
  }

  return (
    <section aria-label="Playbooks" className="space-y-4 p-4">
      <h2 className="text-lg font-semibold">Playbooks</h2>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      {items && items.length === 0 && <p className="text-sm text-slate-400">No playbooks yet.</p>}
      <ul className="space-y-3">
        {(items ?? []).map((pb) => (
          <li key={pb.id} className="rounded border border-slate-800 p-3">
            <h3 className="font-semibold">{pb.name}</h3>
            {pb.description && <p className="text-sm text-slate-400">{pb.description}</p>}
            <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm">
              {pb.steps.map((s, i) => <li key={i}>{s.title} <span className="text-xs text-slate-400">({s.task_class})</span></li>)}
            </ol>
            {canWrite && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <select aria-label={`Project for ${pb.name}`} className="rounded bg-slate-800 p-1" value={chosen[pb.id] ?? ''} onChange={(e) => setChosen((c) => ({ ...c, [pb.id]: e.target.value }))}>
                  <option value="">Choose a project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.key} - {p.name}</option>)}
                </select>
                <button aria-label={`Start ${pb.name}`} disabled={!chosen[pb.id] || busy === pb.id} onClick={() => void start(pb)} className="rounded bg-indigo-600 px-3 py-1 disabled:opacity-40">Start</button>
                {notice[pb.id] && <span role="status" className="text-emerald-300">{notice[pb.id]}</span>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {canWrite && (
        <form onSubmit={(e) => void save(e)} className="max-w-xl space-y-2 rounded border border-slate-800 p-3 text-sm">
          <h3 className="font-semibold">New playbook</h3>
          <label className="block">Name <input className="mt-1 w-full rounded bg-slate-800 p-1" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="block">Steps, one per line (start a line with "qa:" for a QA task)
            <textarea className="mt-1 w-full rounded bg-slate-800 p-1" rows={5} value={stepText} onChange={(e) => setStepText(e.target.value)} />
          </label>
          <button className="rounded bg-indigo-600 px-3 py-1">Save playbook</button>
        </form>
      )}
    </section>
  );
}
