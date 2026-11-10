import type { EmployeeState } from '@aico/events';
import type { SceneModel } from './layout';
import { buildNavGrid, isBlocked, type NavGrid } from './nav';
import { poseFor, statusLabel, type StatusLabel } from './pose';
import { destFor, meetingSeatFor } from './targets';

export interface MapRoom { key: string; name: string; accent: string; x: number; z: number; w: number; d: number }
export interface MapDot { id: string; name: string; x: number; z: number; tone: StatusLabel['tone']; label: string }
export interface MapModel { rooms: MapRoom[]; dots: MapDot[]; viewBox: { x: number; z: number; w: number; h: number } }

const PAD = 0.5;

// The same walkability test the 3D scene uses for standing spots, built once per set of rooms.
const grids = new WeakMap<object, NavGrid>();
function gridFor(rooms: SceneModel['rooms']): NavGrid {
  let g = grids.get(rooms);
  if (!g) { g = buildNavGrid(rooms); grids.set(rooms, g); }
  return g;
}

/**
 * A plan of the floor with one dot per person. Where a dot sits and what colour it has come from the same rules as the 3D
 * scene (`destFor` and the live status), so the map never shows anyone doing or being somewhere the scene does not.
 */
export function buildMinimap(scene: SceneModel, states: Record<string, EmployeeState>, loaded: boolean): MapModel {
  const grid = gridFor(scene.rooms);
  const rooms: MapRoom[] = scene.rooms.map((r) => ({ key: r.key, name: r.name, accent: r.accent, x: r.bounds.x0, z: r.bounds.z0, w: r.bounds.x1 - r.bounds.x0, d: r.bounds.z1 - r.bounds.z0 }));

  const inMeeting = scene.seats.filter((s) => loaded && poseFor(states[s.employeeId]) === 'meeting').map((s) => s.employeeId).sort();
  const dots: MapDot[] = scene.seats.map((s) => {
    const state = states[s.employeeId];
    const pose = loaded ? poseFor(state) : 'idle';
    const meetSeat = pose === 'meeting' ? meetingSeatFor(scene.rooms, Math.max(0, inMeeting.indexOf(s.employeeId)), inMeeting.length) : null;
    const dest = destFor(s, pose, scene.rooms, meetSeat, (p) => !isBlocked(grid, p));
    const label = statusLabel(state, loaded);
    return { id: s.employeeId, name: s.name, x: dest.x, z: dest.z, tone: label.tone, label: label.text };
  });

  if (rooms.length === 0) return { rooms, dots, viewBox: { x: -1, z: -1, w: 2, h: 2 } };
  const x0 = Math.min(...rooms.map((r) => r.x)) - PAD, z0 = Math.min(...rooms.map((r) => r.z)) - PAD;
  const x1 = Math.max(...rooms.map((r) => r.x + r.w)) + PAD, z1 = Math.max(...rooms.map((r) => r.z + r.d)) + PAD;
  return { rooms, dots, viewBox: { x: x0, z: z0, w: x1 - x0, h: z1 - z0 } };
}
