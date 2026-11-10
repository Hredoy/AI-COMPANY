import { useState, type KeyboardEvent } from 'react';
import type { MapModel } from './mapmodel';

const FILL = { ok: '#22c55e', busy: '#38bdf8', warn: '#ef4444', muted: '#94a3b8' } as const;

interface Props {
  model: MapModel;
  selectedId: string | null;
  /** People who do not match the current search or filters. */
  dimmedIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
}

/** A small plan of the floor with a live dot per person. Click (or Enter/Space on a focused dot) to select. */
export function Minimap({ model, selectedId, dimmedIds, onSelect }: Props) {
  const [open, setOpen] = useState(true);
  const { x, z, w, h } = model.viewBox;
  const key = (id: string) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id); } };

  return (
    <div className="w-60 max-w-[calc(100vw-1rem)] rounded-lg border border-slate-700 bg-slate-900/90 p-2 text-slate-100 shadow-lg">
      <div className="mb-1 flex items-center">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Map</span>
        <button type="button" aria-label={open ? 'Hide map' : 'Show map'} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="ml-auto rounded px-1.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-100">
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open && (
        <svg role="group" aria-label="Office map" viewBox={`${x} ${z} ${w} ${h}`} preserveAspectRatio="xMidYMid meet" className="block h-auto w-full">
          {model.rooms.map((r) => (
            <rect key={r.key} x={r.x} y={r.z} width={r.w} height={r.d} fill={r.accent} fillOpacity={0.22} stroke={r.accent} strokeOpacity={0.7} strokeWidth={0.12}>
              <title>{r.name}</title>
            </rect>
          ))}
          {model.dots.map((d) => (
            <g key={d.id}>
              {selectedId === d.id && <circle data-testid="selected-ring" cx={d.x} cy={d.z} r={0.95} fill="none" stroke="#818cf8" strokeWidth={0.2} />}
              <circle
                role="button" tabIndex={0} aria-label={`${d.name}, ${d.label}`} {...(selectedId === d.id ? { 'aria-current': 'true' as const } : {})}
                {...(dimmedIds.has(d.id) ? { 'data-dimmed': 'true' } : {})} cx={d.x} cy={d.z} r={0.5} fill={FILL[d.tone]} fillOpacity={dimmedIds.has(d.id) ? 0.2 : 1}
                stroke="#0f172a" strokeWidth={0.1} className="cursor-pointer" onClick={() => onSelect(d.id)} onKeyDown={key(d.id)}
              >
                <title>{`${d.name}, ${d.label}`}</title>
              </circle>
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
