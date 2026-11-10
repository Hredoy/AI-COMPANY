import { describe, expect, it } from 'vitest';
import type { EmployeeState } from '@aico/events';
import type { SceneModel, SceneRoom, SceneSeat } from './layout';
import { buildMinimap } from './mapmodel';

const room = (key: string, kind: string, x0: number, x1: number, z0: number, z1: number): SceneRoom => ({ key, name: `${key} room`, kind, accent: '#16a34a', bounds: { x0, x1, z0, z1 } });
const seat = (id: string, roomKey: string, x: number, z: number): SceneSeat => ({ employeeId: id, name: `Name ${id}`, role: 'Dev', roomKey, x, z, yaw: 0, avatar: null });
const scene: SceneModel = {
  rooms: [room('engineering', 'work', -2.6, 5, -3, 4.15), room('conference', 'meeting', 6.5, 13, -3, 2.4)],
  seats: [seat('BE-001', 'engineering', -1, 0), seat('BE-002', 'engineering', 1, 0), seat('BE-003', 'engineering', 3, 0)],
};
const st = (id: string, o: Partial<EmployeeState>): EmployeeState => ({
  employee_id: id, status: 'available', activity: '', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null, ...o,
});
const dot = (m: ReturnType<typeof buildMinimap>, id: string) => m.dots.find((d) => d.id === id)!;

describe('buildMinimap', () => {
  it('draws every room and one dot per seated person, inside a view box that holds the whole floor', () => {
    const m = buildMinimap(scene, {}, true);
    expect(m.rooms.map((r) => r.key)).toEqual(['engineering', 'conference']);
    expect(m.dots.map((d) => d.id)).toEqual(['BE-001', 'BE-002', 'BE-003']);
    for (const r of m.rooms) {
      expect(r.x).toBeGreaterThanOrEqual(m.viewBox.x);
      expect(r.x + r.w).toBeLessThanOrEqual(m.viewBox.x + m.viewBox.w);
      expect(r.z + r.d).toBeLessThanOrEqual(m.viewBox.z + m.viewBox.h);
    }
  });

  it('colours and words follow the true live status', () => {
    const m = buildMinimap(scene, { 'BE-001': st('BE-001', { status: 'working' }), 'BE-002': st('BE-002', { status: 'blocked' }), 'BE-003': st('BE-003', { status: 'offline' }) }, true);
    expect(dot(m, 'BE-001')).toMatchObject({ tone: 'busy', label: 'Working' });
    expect(dot(m, 'BE-002')).toMatchObject({ tone: 'warn', label: 'Blocked' });
    expect(dot(m, 'BE-003')).toMatchObject({ tone: 'muted', label: 'Offline' });
  });

  it('a person with no session is available; before the first snapshot everyone is unknown', () => {
    expect(dot(buildMinimap(scene, {}, true), 'BE-001')).toMatchObject({ tone: 'ok', label: 'Available' });
    const before = buildMinimap(scene, {}, false);
    for (const d of before.dots) expect(d).toMatchObject({ tone: 'muted', label: 'Unknown' });
  });

  it('people in a meeting are shown at the meeting table, in the conference room, each in their own spot', () => {
    const m = buildMinimap(scene, { 'BE-001': st('BE-001', { status: 'in_meeting' }), 'BE-002': st('BE-002', { status: 'in_meeting' }) }, true);
    const conf = scene.rooms[1]!.bounds;
    const a = dot(m, 'BE-001'), b = dot(m, 'BE-002');
    for (const d of [a, b]) {
      expect(d.x).toBeGreaterThan(conf.x0); expect(d.x).toBeLessThan(conf.x1);
      expect(d.z).toBeGreaterThan(conf.z0); expect(d.z).toBeLessThan(conf.z1);
    }
    expect(`${a.x},${a.z}`).not.toBe(`${b.x},${b.z}`);
  });

  it('a standing (available) person is drawn beside the desk but still in their own room', () => {
    const d = dot(buildMinimap(scene, {}, true), 'BE-003');
    const eng = scene.rooms[0]!.bounds;
    expect(d.x).toBeGreaterThan(eng.x0); expect(d.x).toBeLessThan(eng.x1);
    expect(d.z).toBeGreaterThan(eng.z0); expect(d.z).toBeLessThan(eng.z1);
  });

  it('an empty office gives an empty map with a usable view box', () => {
    const m = buildMinimap({ rooms: [], seats: [] }, {}, true);
    expect(m.rooms).toEqual([]);
    expect(m.dots).toEqual([]);
    expect(m.viewBox.w).toBeGreaterThan(0);
    expect(m.viewBox.h).toBeGreaterThan(0);
  });
});

describe('buildMinimap: standing spots match the 3D scene', () => {
  it('never draws a standing person inside a wall, even for a desk at the edge of its room', () => {
    const edge: SceneModel = { rooms: [room('engineering', 'work', -2.6, 5, -3, 4.15)], seats: [seat('BE-001', 'engineering', 4.83, 0)] };
    const d = buildMinimap(edge, {}, true).dots[0]!;
    const b = edge.rooms[0]!.bounds;
    expect(d.x).toBeGreaterThan(b.x0 + 0.4);
    expect(d.x).toBeLessThan(b.x1 - 0.4);
  });
});