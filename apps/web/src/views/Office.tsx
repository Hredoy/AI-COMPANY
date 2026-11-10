import { useEffect, useMemo, useRef, useState } from 'react';
import { hasWebGL } from '../office/webgl';
import { OfficeCanvas } from '../office/OfficeCanvas';
import { layoutToScene } from '../office/layout';
import { useOfficeData } from '../office/useOfficeData';
import { useOfficeState, type Connection } from '../office/useOfficeState';
import { loadQuality, saveQuality, shouldFallBack, type Quality } from '../office/quality';
import { EmployeePanel } from '../office/EmployeePanel';
import { departmentsOf, isFiltering, matchingIds, NO_FILTER, type OfficeFilter } from '../office/filter';
import { AttentionList } from '../office/AttentionList';
import { attentionItems } from '../office/attention';
import { OfficeFilters } from '../office/OfficeFilters';
import { Minimap } from '../office/Minimap';
import { buildMinimap } from '../office/mapmodel';
import type { CameraRequest } from '../office/camera';
import { useApp } from '../store/app';
import { Directory } from './Directory';

const BADGE: Record<Connection, { text: string; cls: string }> = {
  live: { text: 'Live', cls: 'bg-emerald-700 text-emerald-50' },
  reconnecting: { text: 'Reconnecting… showing last known state', cls: 'bg-amber-700 text-amber-50' },
  stale: { text: 'Stale: live feed unavailable, data may be out of date', cls: 'bg-red-800 text-red-50' },
};

export function ConnectionBadge({ connection }: { connection: Connection }) {
  const b = BADGE[connection];
  return <span role="status" className={`rounded px-2 py-1 text-xs ${b.cls}`}>{b.text}</span>;
}

const NONE = new Set<string>();

export function Office() {
  const { layout, roster, error } = useOfficeData();
  const feed = useOfficeState();
  const webgl = hasWebGL();
  const [quality, setQuality] = useState<Quality>(loadQuality);
  const [fellBack, setFellBack] = useState(false);
  const userChose = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<OfficeFilter>(NO_FILTER);
  const [camera, setCamera] = useState<CameraRequest | null>(null);
  const flyTo = (kind: CameraRequest['kind'], id?: string) => setCamera((c) => ({ kind, ...(id ? { id } : {}), nonce: (c?.nonce ?? 0) + 1 }));
  const setView = useApp((s) => s.setView);
  const selected = roster?.find((r) => r.employee_id === selectedId) ?? null;

  // Escape closes the details panel.
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      // Escape inside the search box or a list belongs to that control (it clears the text), not to the panel.
      const t = e.target as HTMLElement | null;
      if (e.key === 'Escape' && !(t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA'))) setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);
  const matching = useMemo(() => (roster ? matchingIds(roster, feed.states, feed.loaded, filter) : new Set<string>()), [roster, feed.states, feed.loaded, filter]);
  const dimmedIds = useMemo(() => (roster && isFiltering(filter) ? new Set(roster.filter((r) => !matching.has(r.employee_id)).map((r) => r.employee_id)) : NONE), [roster, filter, matching]);
  const attention = useMemo(() => (roster ? attentionItems(roster, feed.states, feed.loaded) : []), [roster, feed.states, feed.loaded]);
  const selectFirstMatch = () => { const first = roster?.find((r) => matching.has(r.employee_id)); if (first) setSelectedId(first.employee_id); };
  const scene = useMemo(() => (layout && roster ? layoutToScene(layout, roster) : null), [layout, roster]);
  const placed = !!selected && !!scene && scene.seats.some((s) => s.employeeId === selected.employee_id);
  const mapModel = useMemo(() => (scene ? buildMinimap(scene, feed.states, feed.loaded) : null), [scene, feed.states, feed.loaded]);

  if (!webgl) {
    return (
      <div className="overflow-auto">
        <div className="p-8" role="alert">
          <h2 className="text-lg font-semibold">2D office view</h2>
          <p className="mt-2 text-slate-300">
            WebGL is not available in this browser, so the 3D office cannot be shown. The directory below lists every employee.
          </p>
          <div className="mt-3"><ConnectionBadge connection={feed.connection} /></div>
        </div>
        {roster && <Directory roster={roster} states={feed.states} loaded={feed.loaded} />}
        {error && <p className="px-8 text-red-400">Could not load the roster: {error}</p>}
      </div>
    );
  }
  if (error) return <p className="p-8 text-red-400" role="alert">Could not load the office: {error}</p>;
  if (!layout || !roster) return <p className="p-8 text-slate-400">Loading office…</p>;
  return (
    <div className="relative h-full" data-testid="office-canvas">
      <OfficeCanvas scene={scene!} states={feed.states} loaded={feed.loaded} quality={quality} selectedId={selected ? selected.employee_id : null} onSelect={setSelectedId} dimmedIds={dimmedIds} cameraRequest={camera}
        onFrameSamples={(ms) => { if (!userChose.current && quality === 'high' && shouldFallBack(ms)) { setQuality('low'); setFellBack(true); } }} />
      <div className="absolute left-2 top-2 z-30 flex items-center gap-2">
        <ConnectionBadge connection={feed.connection} />
        <button type="button" className="rounded bg-slate-800/90 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700"
          onClick={() => { const q: Quality = quality === 'high' ? 'low' : 'high'; userChose.current = true; setQuality(q); setFellBack(false); saveQuality(q); }}>
          Quality: {quality === 'high' ? 'High' : 'Low'}
        </button>
        <button type="button" className="rounded bg-slate-800/90 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700" onClick={() => flyTo('overview')}>Overview</button>
        <button type="button" className="rounded bg-slate-800/90 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700 disabled:opacity-40" disabled={!selected || !placed} onClick={() => selected && placed && flyTo('focus', selected.employee_id)}>Focus on selected</button>
        {fellBack && <span className="rounded bg-amber-700 px-2 py-1 text-xs text-amber-50">Switched to Low quality: the 3D view was running slowly.</span>}
      </div>
      <div className="absolute left-2 top-12 z-30 flex flex-col items-start gap-2">
        <OfficeFilters filter={filter} departments={departmentsOf(roster)} total={roster.length} matching={matching.size} onChange={setFilter} onEnter={selectFirstMatch} />
        <AttentionList items={attention} selectedId={selected ? selected.employee_id : null} onSelect={setSelectedId} />
      </div>
      {selected && (
        <div className="absolute bottom-2 right-2 top-2 z-30 flex items-start">
          <EmployeePanel
            person={selected} state={feed.states[selected.employee_id]} loaded={feed.loaded} connection={feed.connection} placed={placed}
            onClose={() => setSelectedId(null)} onOpenChat={() => setView('chat')} onOpenTasks={() => setView('tasks')}
          />
        </div>
      )}
      {mapModel && mapModel.dots.length > 0 && (
        <div className="absolute bottom-12 left-2 z-30">
          <Minimap model={mapModel} selectedId={selected ? selected.employee_id : null} dimmedIds={dimmedIds} onSelect={setSelectedId} />
        </div>
      )}
      <p className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-[#e2e8f0]">
        Positions come from the API. Status and poses come only from live events; with no session an employee is shown as available.
      </p>
    </div>
  );
}
