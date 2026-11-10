import { describe, expect, it } from 'vitest';
import type { Pose } from './pose';
import { limbsFor, separate, stepAlong } from './motion';
import type { Pt } from './nav';

const spread = (pose: Pose, sitting: boolean, pick: (l: ReturnType<typeof limbsFor>) => number): number => {
  const vals = [0, 0.13, 0.31, 0.47, 0.8, 1.1].map((t) => pick(limbsFor(pose, false, sitting, t, 0)));
  return Math.max(...vals) - Math.min(...vals);
};

describe('limbsFor', () => {
  it('typing moves both arms and keeps the legs still when sitting', () => {
    expect(spread('type', true, (l) => l.armL)).toBeGreaterThan(0.15);
    expect(spread('type', true, (l) => l.armR)).toBeGreaterThan(0.15);
    expect(spread('type', true, (l) => l.legL)).toBeLessThan(1e-9);
    expect(spread('type', true, (l) => l.legR)).toBeLessThan(1e-9);
  });

  it('walking swings the legs in opposite directions', () => {
    const l = limbsFor('idle', true, false, 0, 1.0);
    expect(Math.abs(l.legL)).toBeGreaterThan(0.2);
    expect(l.legL + l.legR).toBeCloseTo(0, 6);
  });

  it('only the type pose types: idle, offline, sit, blocked and meeting keep the arms nearly still', () => {
    for (const pose of ['idle', 'offline', 'sit', 'blocked', 'meeting'] as const) {
      expect(spread(pose, pose !== 'idle', (l) => l.armL), pose).toBeLessThan(0.06);
      expect(spread(pose, pose !== 'idle', (l) => l.armR), pose).toBeLessThan(0.06);
    }
  });

  it('sitting lowers the hips and bends the knees', () => {
    const stand = limbsFor('idle', false, false, 0, 0);
    const sit = limbsFor('type', false, true, 0, 0);
    expect(sit.hipY).toBeLessThan(stand.hipY);
    expect(sit.kneeL).toBeGreaterThan(stand.kneeL);
  });
});

describe('stepAlong', () => {
  it('advances toward the next waypoint and faces it', () => {
    const r = stepAlong([{ x: 10, z: 0 }], { x: 0, z: 0 }, 2, 0.1);
    expect(r.pos.x).toBeCloseTo(0.2, 6);
    expect(r.pos.z).toBeCloseTo(0, 6);
    expect(r.yaw).toBeCloseTo(Math.PI / 2, 6); // +x direction, yaw = atan2(dx, dz)
    expect(r.walking).toBe(true);
    expect(r.arrived).toBe(false);
    expect(r.rest).toHaveLength(1);
  });

  it('reports arrived at the end of the path and stops walking', () => {
    const r = stepAlong([{ x: 0.05, z: 0 }], { x: 0, z: 0 }, 2, 0.1);
    expect(r.arrived).toBe(true);
    expect(r.walking).toBe(false);
    expect(r.pos).toEqual({ x: 0.05, z: 0 });
    expect(r.rest).toHaveLength(0);
  });

  it('clamps a huge dt so it cannot skip waypoints', () => {
    const path = [{ x: 1, z: 0 }, { x: 1, z: 50 }];
    const r = stepAlong(path, { x: 0, z: 0 }, 2, 30); // a 30 s hitch behaves like 0.1 s
    expect(r.pos.x).toBeLessThanOrEqual(1);
    expect(r.pos.z).toBeLessThan(1);
  });

  it('carries leftover distance through consecutive waypoints', () => {
    const r = stepAlong([{ x: 0.1, z: 0 }, { x: 0.1, z: 5 }], { x: 0, z: 0 }, 2, 0.1); // 0.2 m budget
    expect(r.pos.x).toBeCloseTo(0.1, 6);
    expect(r.pos.z).toBeCloseTo(0.1, 6);
    expect(r.rest).toHaveLength(1);
  });

  it('is already arrived with an empty path', () => {
    const r = stepAlong([], { x: 3, z: 3 }, 2, 0.1);
    expect(r.arrived).toBe(true);
    expect(r.pos).toEqual({ x: 3, z: 3 });
  });
});

describe('separate', () => {
  const north = { x: 0, z: 1 };
  it('pushes sideways (never along the walking line) and leaves distant points alone', () => {
    const a = separate({ x: 0, z: 0 }, [{ x: 0.1, z: 0 }], 0.6, north);
    expect(a.x).toBeLessThan(0);
    expect(a.z).toBe(0);
    expect(separate({ x: 0, z: 0 }, [{ x: 5, z: 5 }], 0.6, north)).toEqual({ x: 0, z: 0 });
  });

  it('handles two points at exactly the same spot without NaN', () => {
    const a = separate({ x: 1, z: 1 }, [{ x: 1, z: 1 }], 0.6, north);
    expect(Number.isFinite(a.x) && Number.isFinite(a.z)).toBe(true);
  });

  /** Runs the same per-frame update the office uses. */
  function simulate(starts: Pt[], goals: Pt[], stationary: Pt[] = [], seconds = 20) {
    const pos = starts.map((p) => ({ ...p }));
    const rest = goals.map((g) => [g]);
    for (let f = 0; f < seconds * 60; f++) {
      for (let i = 0; i < pos.length; i++) {
        const r = stepAlong(rest[i]!, pos[i]!, 1.7, 1 / 60);
        rest[i] = r.rest;
        const others = [...pos.filter((_, j) => j !== i), ...stationary];
        const tgt = rest[i]![0];
        const heading = tgt ? { x: tgt.x - r.pos.x, z: tgt.z - r.pos.z } : north;
        const nearEnd = tgt && Math.hypot(tgt.x - r.pos.x, tgt.z - r.pos.z) < 0.8;
        pos[i] = r.walking && !nearEnd ? separate(r.pos, others, 0.6, heading) : r.pos;
      }
    }
    return { pos, rest };
  }

  it('two walkers heading straight at each other on the same line both arrive', () => {
    const { rest } = simulate([{ x: 0, z: 0 }, { x: 5, z: 0 }], [{ x: 5, z: 0 }, { x: 0, z: 0 }]);
    expect(rest[0]).toHaveLength(0);
    expect(rest[1]).toHaveLength(0);
  });

  it('a walker still reaches a destination right next to someone standing there', () => {
    const { rest } = simulate([{ x: 0, z: 0 }], [{ x: 3, z: 0 }], [{ x: 3.4, z: 0.1 }]);
    expect(rest[0]).toHaveLength(0);
  });
});