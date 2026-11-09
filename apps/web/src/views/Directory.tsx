import type { EmployeeState } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';
import { statusLabel } from '../office/pose';

const TONE = { ok: 'bg-emerald-900 text-emerald-200', busy: 'bg-indigo-900 text-indigo-200', warn: 'bg-red-900 text-red-200', muted: 'bg-slate-800 text-slate-400' };

export function Directory({ roster, states, loaded }: { roster: RosterItem[]; states: Record<string, EmployeeState>; loaded: boolean }) {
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
            {people.map((p) => {
              const l = statusLabel(states[p.employee_id], loaded);
              return (
                <li key={p.employee_id} className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-xs text-slate-400">{p.employee_id}</span>
                  <span>{p.name}</span>
                  <span className={`ml-auto rounded px-1.5 py-0.5 text-xs ${TONE[l.tone]}`}>{l.text}</span>
                  <span className="w-full pl-14 text-xs text-slate-400">{l.detail}{l.manual && <span className="ml-2 rounded bg-amber-900 px-1 text-amber-200">manual test</span>}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
