import { describe, expect, it } from 'vitest';
import type { SceneRoom } from './layout';
import { buildNavGrid, doorsOf, findPath, isBlocked, roomAt, wallSegments, type Pt } from './nav';

// Seeded layout (apps/api/database/seeders/OfficeSeeder.php ROOMS).
const r = (key: string, x0: number, x1: number, z0: number, z1: number): SceneRoom =>
  ({ key, name: key, kind: 'work', accent: '#000', bounds: { x0, x1, z0, z1 } });
const ROOMS: SceneRoom[] = [
  r('lobby', -13, -4.5, -4.5, -1.0), r('devops', -13, -4.5, -1.0, 2.6), r('director', -13, -6.5, 2.6, 9),
  r('server', -4.5, -1.4, -6.6, -3.0), r('engineering', -2.6, 5.0, -3.0, 4.15), r('design', -2.6, 3.5, 4.15, 9),
  r('conference', 6.5, 13, -3.0, 2.4), r('ceo', 6.5, 13, 2.4, 9), r('qa', 6.5, 13, -9, -3.0),
];
const center = (key: string): Pt => {
  const b = ROOMS.find((x) => x.key === key)!.bounds;
  return { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
};
const grid = buildNavGrid(ROOMS);

/** Every point sampled along the polyline must be walkable. */
function walkable(path: Pt[]): boolean {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
    for (let k = 0; k <= n; k++) {
      if (isBlocked(grid, { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n })) return false;
    }
  }
  return true;
}

describe('roomAt', () => {
  it('finds the room containing a point and null outside every room', () => {
    expect(roomAt(ROOMS, { x: 0, z: 0 })).toBe('engineering');
    expect(roomAt(ROOMS, { x: 10, z: 0 })).toBe('conference');
    expect(roomAt(ROOMS, { x: -3.5, z: 0 })).toBeNull();
  });
});

describe('findPath', () => {
  it('stays a single straight segment inside one room', () => {
    const p = findPath(grid, { x: -1, z: -1 }, { x: 3, z: 2 });
    expect(p).toEqual([{ x: -1, z: -1 }, { x: 3, z: 2 }]);
  });

  it('starts and ends exactly at the requested points', () => {
    const from = center('engineering'), to = center('conference');
    const p = findPath(grid, from, to);
    expect(p[0]).toEqual(from);
    expect(p[p.length - 1]).toEqual(to);
  });

  it('never walks through a wall between engineering and conference', () => {
    const from = center('engineering'), to = center('conference');
    const p = findPath(grid, from, to);
    expect(walkable(p)).toBe(true);
  });

  it('detours around walls when the straight line would cross them (QA to CEO office)', () => {
    const p = findPath(grid, center('qa'), center('ceo'));
    expect(p.length).toBeGreaterThan(2);
    expect(walkable(p)).toBe(true);
  });

  it('every pair of seeded rooms is reachable without crossing a wall', () => {
    for (const a of ROOMS) for (const b of ROOMS) {
      if (a.key === b.key) continue;
      const p = findPath(grid, center(a.key), center(b.key));
      expect(walkable(p), `${a.key} -> ${b.key}`).toBe(true);
    }
  });

  it('snaps a start inside a wall to the nearest free spot instead of failing', () => {
    const onWall = { x: -4.5, z: -2.75 };
    const p = findPath(grid, onWall, center('engineering'));
    expect(p.length).toBeGreaterThanOrEqual(2);
    expect(p[p.length - 1]).toEqual(center('engineering'));
  });

  it('falls back to the direct segment when no route exists', () => {
    const closed = buildNavGrid([r('box', 0, 4, 0, 4), r('other', 10, 14, 0, 4)], { doors: false });
    const p = findPath(closed, { x: 2, z: 2 }, { x: 12, z: 2 });
    expect(p).toEqual([{ x: 2, z: 2 }, { x: 12, z: 2 }]);
  });
});

describe('wallSegments', () => {
  it('leaves a gap for every room door and never covers a door cell', () => {
    const segs = wallSegments(ROOMS);
    expect(segs.length).toBeGreaterThan(ROOMS.length * 4 - 1); // each room: 4 sides, one side split by its door
    for (const d of doorsOf(ROOMS)) {
      for (const s of segs) {
        const onLine = d.edge === 'l' || d.edge === 'r' ? s.x0 === s.x1 && Math.abs(s.x0 - d.x) < 1e-6 : s.z0 === s.z1 && Math.abs(s.z0 - d.z) < 1e-6;
        if (!onLine) continue;
        const [lo, hi] = d.edge === 'l' || d.edge === 'r' ? [Math.min(s.z0, s.z1), Math.max(s.z0, s.z1)] : [Math.min(s.x0, s.x1), Math.max(s.x0, s.x1)];
        const mid = d.edge === 'l' || d.edge === 'r' ? d.z : d.x;
        expect(mid >= lo + 1e-6 && mid <= hi - 1e-6, `door of ${d.key} inside a wall`).toBe(false);
      }
    }
  });
});

describe('routes between neighbouring rooms', () => {
  const length = (p: Pt[]) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - p[i]!.x, q.z - p[i]!.z), 0);
  it('engineering to conference takes a short route, not a lap around the building', () => {
    const p = findPath(grid, center('engineering'), center('conference'));
    expect(length(p)).toBeLessThan(14);
  });
  it('a room whose opposite side also faces the interior gets a second door; exterior walls stay solid', () => {
    const keys = doorsOf(ROOMS).filter((d) => d.key === 'engineering').map((d) => d.edge).sort();
    expect(keys).toEqual(['l', 'r']);
    expect(doorsOf(ROOMS).filter((d) => d.key === 'lobby')).toHaveLength(1); // its west wall is the building's outer wall
  });
});

describe('buildNavGrid with no rooms', () => {
  it('gives a tiny empty grid instead of crashing, so an office with no layout still renders', () => {
    const g = buildNavGrid([]);
    expect(g.w * g.h).toBeLessThan(10);
    expect(findPath(g, { x: 0, z: 0 }, { x: 3, z: 3 })).toEqual([{ x: 0, z: 0 }, { x: 3, z: 3 }]);
  });
});
