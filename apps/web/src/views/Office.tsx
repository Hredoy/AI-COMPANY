import { hasWebGL } from '../office/webgl';
import { OfficeCanvas } from '../office/OfficeCanvas';

export function Office() {
  if (!hasWebGL()) {
    return (
      <div className="p-8" role="alert">
        <h2 className="text-lg font-semibold">2D office view</h2>
        <p className="mt-2 text-slate-300">
          WebGL is not available in this browser, so the 3D office cannot be shown. Use the Command Center for the full employee and project list.
        </p>
      </div>
    );
  }
  return <div className="h-full" data-testid="office-canvas"><OfficeCanvas /></div>;
}
