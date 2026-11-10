export type Vec3 = [number, number, number];
export interface CamPose { position: Vec3; target: Vec3 }

/** What a camera button asks the 3D scene to do. `nonce` changes on every press, so pressing the same button twice works. */
export interface CameraRequest { kind: 'overview' | 'focus'; id?: string; nonce: number }

/** The default high view of the whole floor (same as the scene's starting camera). */
export const OVERVIEW: CamPose = { position: [0, 21, 22], target: [0, 0, 0] };

/** Look at a person at head height from above and a little behind, much closer than the overview. */
export const focusPose = (p: { x: number; z: number }): CamPose => ({ target: [p.x, 0.8, p.z], position: [p.x, 8.5, p.z + 9.5] });

/** Exponential smoothing toward a goal: never overshoots, and the same total time gives the same result however it is split into frames. */
export function damp(current: number, goal: number, dt: number, rate = 4): number {
  if (!Number.isFinite(dt) || dt <= 0) return current;
  return current + (goal - current) * (1 - Math.exp(-rate * dt));
}

export const dampVec = (c: Vec3, g: Vec3, dt: number, rate = 4): Vec3 => [damp(c[0], g[0], dt, rate), damp(c[1], g[1], dt, rate), damp(c[2], g[2], dt, rate)];

export const closeEnough = (a: Vec3, b: Vec3, eps = 0.02): boolean => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < eps;
