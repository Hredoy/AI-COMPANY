import { describe, expect, it } from 'vitest';
import type { SceneRoom, SceneSeat } from './layout';
import { destFor, meetingSeatFor } from './targets';
import { buildNavGrid, isBlocked, roomAt } from './nav';

const room = (key: string, kind: string, x0: number, x1: number, z0: number, z1: number): SceneRoom =>
  ({ key, name: key, kind, accent: '#000', bounds: { x0, x1, z0, z1 } });
const ROOMS = [room('engineering', 'work', -2.6, 5, -3, 4.15), room('conference', 'meeting', 6.5, 13, -3, 2.4)];
const seat: SceneSeat = { employeeId: 'BE-001', name: 'Ada', role: 'Backend', roomKey: 'engineering', x: 0, z: 0, yaw: 0, avatar: null };

describe('meetingSeatFor', () => {
  it('gives every participant of a full meeting a distinct seat inside the conference room', () => {
    const seats = Array.from({ length: 8 }, (_, i) => meetingSeatFor(ROOMS, i, 8)!);
    const b = ROOMS[1]!.bounds;
    for (const s of seats) {
      expect(s.x).toBeGreaterThan(b.x0); expect(s.x).toBeLessThan(b.x1);
      expect(s.z).toBeGreaterThan(b.z0); expect(s.z).toBeLessThan(b.z1);
    }
    expect(new Set(seats.map((s) => `${s.x.toFixed(2)},${s.z.toFixed(2)}`)).size).toBe(8);
  });
  it('is null when there is no meeting room', () => {
    expect(meetingSeatFor([ROOMS[0]!], 0, 2)).toBeNull();
  });
});

describe('destFor', () => {
  it('a typing person sits at the desk', () => {
    expect(destFor(seat, 'type', ROOMS, null)).toMatchObject({ sit: true, x: 0, z: 0 });
  });
  it('blocked and waiting people also stay seated at the desk', () => {
    expect(destFor(seat, 'blocked', ROOMS, null).sit).toBe(true);
    expect(destFor(seat, 'sit', ROOMS, null).sit).toBe(true);
  });
  it('an available person stands beside the desk, not at it', () => {
    const d = destFor(seat, 'idle', ROOMS, null);
    expect(d.sit).toBe(false);
    expect(Math.hypot(d.x - seat.x, d.z - seat.z)).toBeGreaterThan(0.8);
  });
  it('a person in a meeting goes to their meeting seat in the conference room', () => {
    const ms = meetingSeatFor(ROOMS, 2, 4)!;
    expect(destFor(seat, 'meeting', ROOMS, ms)).toMatchObject({ sit: true, x: ms.x, z: ms.z });
  });
  it('falls back to standing beside the desk when there is no meeting seat', () => {
    expect(destFor(seat, 'meeting', ROOMS, null).sit).toBe(false);
  });
});

describe('standing spot', () => {
  const grid = buildNavGrid(ROOMS);
  const free = (p: { x: number; z: number }) => !isBlocked(grid, p);
  const standing = (x: number, z: number) => destFor({ ...seat, x, z }, 'idle', ROOMS, null, free);

  it('stays inside their own room and off the walls, even for desks at the right or bottom edge', () => {
    for (const [x, z] of [[4.83, 0], [4.9, 3.9], [-2.4, 0], [0, -2.8], [0, 4.0], [4.83, 3.9]] as const) {
      const d = standing(x, z);
      expect(roomAt(ROOMS, d), `desk (${x},${z})`).toBe('engineering');
      expect(free(d), `desk (${x},${z}) free`).toBe(true);
      expect(d.sit).toBe(false);
    }
  });
  it('is still beside the desk (not on it) when there is room', () => {
    const d = standing(0, 0);
    expect(Math.hypot(d.x - 0, d.z - 0)).toBeGreaterThan(0.8);
  });
});