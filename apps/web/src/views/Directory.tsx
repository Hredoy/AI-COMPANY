import type { RosterItem } from '@aico/shared-types';

export function Directory({ roster }: { roster: RosterItem[] }) {
  if (roster.length === 0) {
    return <p className="p-6 text-slate-400">No employees yet.</p>;
  }
  const groups = new Map<string, RosterItem[]>();
  for (const e of roster) groups.set(e.department_key, [...(groups.get(e.department_key) ?? []), e]);
  return (
    <div className="grid gap-4 p-6 md:grid-cols-2">
      {[...groups.entries()].map(([dept, people]) => (
        <section key={dept} aria-label={dept} className="rounded border border-slate-800 p-3">
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-300">{dept} · {people.length}</h3>
          <ul className="space-y-1 text-sm">
            {people.map((p) => (
              <li key={p.employee_id} className="flex items-baseline gap-2">
                <span className="font-mono text-xs text-slate-400">{p.employee_id}</span>
                <span>{p.name}</span>
                <span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-400">{p.status}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
