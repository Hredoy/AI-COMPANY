import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ProjectSummary } from '@aico/shared-types';
import { ApiError, apiGet, apiPost } from '../api/client';

const usd = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function Portfolio({ projects }: { projects: ProjectSummary[] }) {
  if (projects.length === 0) return <p className="p-6 text-slate-400">No projects yet.</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-slate-400">
        <tr><th className="p-2">Project</th><th className="p-2">Status</th><th className="p-2">Deadline</th><th className="p-2">Budget</th><th className="p-2">Depends on</th></tr>
      </thead>
      <tbody>
        {projects.map((p) => {
          const b = p.budget;
          const pct = b && b.limit_cents > 0 ? Math.floor((b.spent_cents * 100) / b.limit_cents) : 0;
          const over = !!b && b.spent_cents >= b.limit_cents;
          return (
            <tr key={p.id} className="border-t border-slate-800" aria-label={p.key}>
              <td className="p-2"><span className="font-mono text-xs text-slate-400">{p.key}</span> {p.name}</td>
              <td className="p-2">{p.status}</td>
              <td className="p-2">{p.deadline ?? '—'}</td>
              <td className="p-2">
                {b ? (
                  <div>
                    <div className="flex items-center gap-2">
                      <span>{pct}%</span>
                      {over && <span className="rounded bg-red-900 px-1.5 text-xs text-red-200">Over budget</span>}
                    </div>
                    <div className="text-xs text-slate-400">{usd(b.spent_cents)} / {usd(b.limit_cents)}</div>
                  </div>
                ) : <span className="text-slate-500">No budget set</span>}
              </td>
              <td className="p-2">{p.depends_on.length ? p.depends_on.join(', ') : '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function CreateProjectForm({ onCreated }: { onCreated: () => void }) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await apiPost('/projects', { key, name });
      setKey(''); setName('');
      onCreated();
    } catch (x) {
      const ex = x as ApiError;
      const first = ex.details ? Object.values(ex.details).flat()[0] : undefined;
      setErr(first ?? ex.message);
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 p-2">
      <label className="text-sm">Key <input className="ml-1 w-24 rounded bg-slate-800 p-1" value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} /></label>
      <label className="text-sm">Name <input className="ml-1 w-56 rounded bg-slate-800 p-1" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button className="rounded bg-indigo-600 px-3 py-1 text-sm">Create project</button>
      {err && <p role="alert" className="w-full text-sm text-red-400">{err}</p>}
    </form>
  );
}

/** Container: fetches real projects. Create form is shown to everyone; the API enforces who may write. */
export function PortfolioView() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    apiGet<{ data: ProjectSummary[] }>('/projects').then((r) => setProjects(r.data)).catch((e: ApiError) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return (
    <section aria-label="Project portfolio" className="p-4">
      <h2 className="text-lg font-semibold">Projects</h2>
      <CreateProjectForm onCreated={load} />
      {error && <p className="p-2 text-red-400">Could not load projects: {error}</p>}
      {projects && <Portfolio projects={projects} />}
    </section>
  );
}
