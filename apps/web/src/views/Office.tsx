import { hasWebGL } from '../office/webgl';
import { OfficeCanvas } from '../office/OfficeCanvas';
import { layoutToScene } from '../office/layout';
import { useOfficeData } from '../office/useOfficeData';
import { useOfficeState, type Connection } from '../office/useOfficeState';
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

export function Office() {
  const { layout, roster, error } = useOfficeData();
  const feed = useOfficeState();
  const webgl = hasWebGL();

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
      <OfficeCanvas scene={layoutToScene(layout, roster)} states={feed.states} loaded={feed.loaded} />
      <div className="absolute left-2 top-2"><ConnectionBadge connection={feed.connection} /></div>
      <p className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-slate-200">
        Positions come from the API. Status and poses come only from live events; with no session an employee is shown as available.
      </p>
    </div>
  );
}
