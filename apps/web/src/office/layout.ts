import type { AvatarParams, Bounds, OfficeLayout, RosterItem } from '@aico/shared-types';

export interface SceneRoom { key: string; name: string; kind: string; accent: string; bounds: Bounds }
export interface SceneSeat {
  employeeId: string;
  name: string;
  role: string;
  roomKey: string;
  x: number;
  z: number;
  yaw: number;
  avatar: AvatarParams | null;
}
export interface SceneModel { rooms: SceneRoom[]; seats: SceneSeat[] }

/** Pure mapping from API data to scene geometry. Employees without a resolvable desk are omitted, never invented. */
export function layoutToScene(layout: OfficeLayout, roster: RosterItem[]): SceneModel {
  const rooms = layout.rooms.map(({ key, name, kind, accent, bounds }) => ({ key, name, kind, accent, bounds }));
  const seats: SceneSeat[] = [];
  for (const p of roster) {
    if (!p.workstation) continue;
    const room = layout.rooms.find((r) => r.key === p.workstation!.room_key);
    const ws = room?.workstations.find((w) => w.slot === p.workstation!.slot);
    if (!room || !ws) continue;
    seats.push({ employeeId: p.employee_id, name: p.name, role: p.role, roomKey: room.key, x: ws.position.x, z: ws.position.z, yaw: ws.position.yaw, avatar: p.avatar });
  }
  return { rooms, seats };
}

export const hexColor = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
