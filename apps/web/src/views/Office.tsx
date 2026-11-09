import { hasWebGL } from '../office/webgl';
import { OfficeCanvas } from '../office/OfficeCanvas';
import { layoutToScene } from '../office/layout';
import { useOfficeData } from '../office/useOfficeData';
import { Directory } from './Directory';

export function Office() {
  const { layout, roster, error } = useOfficeData();
  const webgl = hasWebGL();

  if (!webgl) {
    return (
      <div className="overflow-auto">
        <div className="p-8" role="alert">
          <h2 className="text-lg font-semibold">2D office view</h2>
          <p className="mt-2 text-slate-300">
            WebGL is not available in this browser, so the 3D office cannot be shown. The directory below lists every employee.
          </p>
        </div>
        {roster && <Directory roster={roster} />}
        {error && <p className="px-8 text-red-400">Could not load the roster: {error}</p>}
      </div>
    );
  }
  if (error) return <p className="p-8 text-red-400" role="alert">Could not load the office: {error}</p>;
  if (!layout || !roster) return <p className="p-8 text-slate-400">Loading office…</p>;
  return (
    <div className="relative h-full" data-testid="office-canvas">
      <OfficeCanvas scene={layoutToScene(layout, roster)} />
      <p className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-slate-200">
        Positions come from the API. Employee status is simulated until live events arrive.
      </p>
    </div>
  );
}
