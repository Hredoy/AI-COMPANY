import type { EmployeeState, Status } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';

/** `unknown` = no live snapshot has arrived yet, so nothing is known about anyone. */
export type StatusFilter = 'all' | Status | 'unknown';

export interface OfficeFilter {
  query: string;
  department: string;
  status: StatusFilter;
}

export const NO_FILTER: OfficeFilter = { query: '', department: 'all', status: 'all' };

export const isFiltering = (f: OfficeFilter): boolean => f.query.trim() !== '' || f.department !== 'all' || f.status !== 'all';

/** The true live status: no state means available once the feed is loaded, and unknown before. Never an invented activity. */
function statusOf(id: string, states: Record<string, EmployeeState>, loaded: boolean): StatusFilter {
  return loaded ? (states[id]?.status ?? 'available') : 'unknown';
}

/** Ids of the people who match every condition: all words of the query (name, id or role), the department and the status. */
export function matchingIds(roster: readonly RosterItem[], states: Record<string, EmployeeState>, loaded: boolean, f: OfficeFilter): Set<string> {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (const p of roster) {
    if (f.department !== 'all' && p.department_key !== f.department) continue;
    if (f.status !== 'all' && statusOf(p.employee_id, states, loaded) !== f.status) continue;
    const hay = `${p.name} ${p.employee_id} ${p.role}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) out.add(p.employee_id);
  }
  return out;
}

export const departmentsOf = (roster: readonly RosterItem[]): string[] => [...new Set(roster.map((p) => p.department_key))].sort();

/** Departments the way people say them: short keys are abbreviations (qa becomes QA), the rest are capitalised. */
export const departmentLabel = (key: string): string => (key.length <= 3 ? key.toUpperCase() : key ? key[0]!.toUpperCase() + key.slice(1) : key);
