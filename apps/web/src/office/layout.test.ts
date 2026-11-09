import { describe, expect, it } from 'vitest';
import type { OfficeLayout, RosterItem } from '@aico/shared-types';
import { layoutToScene } from './layout';

const layout: OfficeLayout = {
  rooms: [
    { key: 'engineering', name: 'Engineering Floor', kind: 'work', accent: '#16a34a', department_key: 'engineering',
      bounds: { x0: -2.6, x1: 5, z0: -3, z1: 4.15 },
      workstations: [{ slot: 1, position: { x: -1.2, z: -1.5, yaw: 0 }, employee_id: 'u1' }, { slot: 2, position: { x: 0.9, z: -1.5, yaw: 0 }, employee_id: 'u2' }] },
    { key: 'qa', name: 'QA Lab', kind: 'work', accent: '#9333ea', department_key: 'qa', bounds: { x0: 6.5, x1: 13, z0: -9, z1: -3 },
      workstations: [{ slot: 1, position: { x: 8, z: -6, yaw: 0 }, employee_id: 'u3' }] },
  ],
};
const person = (id: string, room: string, slot: number): RosterItem => ({
  employee_id: id, name: id, role: 'r', department_key: 'd', avatar: null, workstation: { room_key: room, slot }, status: 'simulated',
});

describe('layoutToScene', () => {
  it('places every workstation inside its room bounds', () => {
    const scene = layoutToScene(layout, [person('BE-001', 'engineering', 1), person('BE-002', 'engineering', 2), person('QA-001', 'qa', 1)]);
    expect(scene.seats).toHaveLength(3);
    for (const s of scene.seats) {
      const room = scene.rooms.find((r) => r.key === s.roomKey)!;
      expect(s.x).toBeGreaterThan(room.bounds.x0);
      expect(s.x).toBeLessThan(room.bounds.x1);
      expect(s.z).toBeGreaterThan(room.bounds.z0);
      expect(s.z).toBeLessThan(room.bounds.z1);
    }
  });

  it('skips employees without a desk or whose desk is missing from the layout', () => {
    const noDesk = { ...person('X-1', 'engineering', 1), workstation: null };
    const ghost = person('X-2', 'engineering', 99);
    expect(layoutToScene(layout, [noDesk, ghost]).seats).toHaveLength(0);
  });

  it('returns an empty scene for an empty layout', () => {
    expect(layoutToScene({ rooms: [] }, [])).toEqual({ rooms: [], seats: [] });
  });
});
