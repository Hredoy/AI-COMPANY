import type { KeyboardEvent } from 'react';
import { departmentLabel, isFiltering, NO_FILTER, type OfficeFilter, type StatusFilter } from './filter';

const STATUSES: [StatusFilter, string][] = [
  ['all', 'Any status'], ['available', 'Available'], ['working', 'Working'], ['waiting', 'Waiting'], ['blocked', 'Blocked'], ['in_meeting', 'In a meeting'], ['offline', 'Offline'], ['unknown', 'Unknown'],
];
const CONTROL = 'rounded-md border border-slate-700 bg-slate-900/95 px-2 py-1 text-xs text-slate-100';

interface Props {
  filter: OfficeFilter;
  departments: string[];
  total: number;
  matching: number;
  onChange: (f: OfficeFilter) => void;
  /** Enter in the search box: select the first match. */
  onEnter: () => void;
}

/** Search and filters for the office. Who matches is decided in `filter.ts`; the scene dims everyone else. */
export function OfficeFilters({ filter, departments, total, matching, onChange, onEnter }: Props) {
  const filtering = isFiltering(filter);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); onEnter(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      if (filter.query) onChange({ ...filter, query: '' }); // first Escape clears the text, the next one leaves the box
      else e.currentTarget.blur();
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="search" aria-label="Search people" placeholder="Search people…" value={filter.query} onKeyDown={onKey}
        onChange={(e) => onChange({ ...filter, query: e.target.value })} className={`${CONTROL} w-44 placeholder:text-slate-500`}
      />
      <select aria-label="Department" value={filter.department} onChange={(e) => onChange({ ...filter, department: e.target.value })} className={CONTROL}>
        <option value="all">All departments</option>
        {departments.map((d) => <option key={d} value={d}>{departmentLabel(d)}</option>)}
      </select>
      <select aria-label="Status" value={filter.status} onChange={(e) => onChange({ ...filter, status: e.target.value as StatusFilter })} className={CONTROL}>
        {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <span className="rounded bg-black/60 px-2 py-1 text-xs text-[#e2e8f0]">{filtering ? `${matching} of ${total} people` : `${total} people`}</span>
      {filtering && <button type="button" aria-label="Clear filters" onClick={() => onChange(NO_FILTER)} className={`${CONTROL} hover:bg-slate-800`}>Clear</button>}
      <p role="status" className={filtering && matching === 0 ? 'rounded bg-amber-700 px-2 py-1 text-xs text-amber-50' : 'sr-only'}>{filtering && matching === 0 ? 'No one matches' : ''}</p>
    </div>
  );
}
