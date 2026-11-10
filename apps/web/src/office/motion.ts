import type { Pose } from './pose';
import type { Pt } from './nav';

/** Joint angles in radians (positive = forward swing / bend) plus hip height in metres. Pure data, no three.js. */
export interface Limbs { legL: number; legR: number; kneeL: number; kneeR: number; armL: number; armR: number; headY: number; hipY: number }

const STAND_HIP = 0.6;
const SIT_HIP = 0.42;

/**
 * Pose targets. Only the `type` pose, while seated and not walking, moves the arms as typing.
 * Everything else is rest or a very small breathing motion, so an available person never looks busy.
 */
export function limbsFor(pose: Pose, walking: boolean, sitting: boolean, t: number, phase: number): Limbs {
  if (walking) {
    const s = Math.sin(phase);
    return {
      legL: s * 0.7, legR: -s * 0.7,
      kneeL: Math.max(0, -s) * 0.9, kneeR: Math.max(0, s) * 0.9,
      armL: -s * 0.5, armR: s * 0.5,
      headY: 0, hipY: STAND_HIP + Math.abs(Math.cos(phase)) * 0.03,
    };
  }
  const breathe = Math.sin(t * 1.5) * 0.01;
  const glance = Math.sin(t * 0.4) * 0.25;
  if (sitting) {
    const typing = pose === 'type';
    return {
      legL: -1.45, legR: -1.45, kneeL: 1.4, kneeR: 1.4,
      armL: typing ? -0.9 + Math.sin(t * 14) * 0.18 : -0.35 + breathe,
      armR: typing ? -0.9 + Math.sin(t * 14 + 1.7) * 0.18 : -0.35 + breathe,
      headY: typing ? 0 : glance * 0.5, hipY: SIT_HIP,
    };
  }
  return { legL: 0, legR: 0, kneeL: 0, kneeR: 0, armL: -0.1 + breathe, armR: -0.1 - breathe, headY: pose === 'offline' ? 0 : glance, hipY: STAND_HIP };
}

export interface StepResult { pos: Pt; /** Heading as atan2(dx, dz), or null when no movement happened. */ yaw: number | null; arrived: boolean; walking: boolean; rest: Pt[] }

const MAX_DT = 0.1;

/** Moves `speed` m/s along the remaining waypoints for `dt` seconds (dt clamped, so a tab hitch cannot skip walls). */
export function stepAlong(path: Pt[], pos: Pt, speed: number, dt: number): StepResult {
  let budget = speed * Math.min(Math.max(dt, 0), MAX_DT);
  let { x, z } = pos;
  let yaw: number | null = null;
  const rest = path.slice();
  while (rest.length > 0 && budget > 0) {
    const target = rest[0]!;
    const dx = target.x - x, dz = target.z - z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-9) yaw = Math.atan2(dx, dz);
    if (d <= budget + 1e-9) { x = target.x; z = target.z; budget -= d; rest.shift(); }
    else { x += (dx / d) * budget; z += (dz / d) * budget; budget = 0; }
  }
  const arrived = rest.length === 0;
  return { pos: { x, z }, yaw, arrived, walking: !arrived, rest };
}

/**
 * Gentle sidestep so two walkers do not occupy the same spot. The push is always perpendicular to `heading` (the
 * direction this walker is going), so it can never cancel forward progress: two people walking head-on slide past
 * each other instead of deadlocking. At most 1.2 cm per call per neighbour.
 */
export function separate(pos: Pt, others: readonly Pt[], radius: number, heading: Pt): Pt {
  let { x, z } = pos;
  const hl = Math.hypot(heading.x, heading.z);
  const hx = hl > 1e-9 ? heading.x / hl : 0, hz = hl > 1e-9 ? heading.z / hl : 1;
  for (const o of others) {
    const dx = x - o.x, dz = z - o.z;
    const d = Math.hypot(dx, dz);
    if (d >= radius) continue;
    // Component of "away from the other person" that is perpendicular to the walking direction.
    const along = dx * hx + dz * hz;
    let px = dx - along * hx, pz = dz - along * hz;
    let pl = Math.hypot(px, pz);
    if (pl < 1e-6) { px = hz; pz = -hx; pl = 1; } // exactly on the line: everyone sidesteps to their own right
    const push = Math.min((radius - d) / 2, 0.012);
    x += (px / pl) * push;
    z += (pz / pl) * push;
  }
  return { x, z };
}