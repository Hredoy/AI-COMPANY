import type { SceneRoom, SceneSeat } from './layout';
import type { Pose } from './pose';

export interface Dest { x: number; z: number; sit: boolean; /** Final facing, atan2(dx, dz); null = keep the walking direction. */ yaw: number | null }
export interface MeetSeat { x: number; z: number; yaw: number; /** Table centre. */ cx: number; cz: number }

/** A seat around the meeting-room table for participant `index` of `count`, or null when there is no meeting room. */
export function meetingSeatFor(rooms: SceneRoom[], index: number, count: number): MeetSeat | null {
  const room = rooms.find((r) => r.kind === 'meeting');
  if (!room) return null;
  const b = room.bounds;
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
  const rx = Math.min(2.2, (b.x1 - b.x0) / 2 - 1.2), rz = Math.min(1.4, (b.z1 - b.z0) / 2 - 1.0);
  const a = (2 * Math.PI * index) / Math.max(count, 1);
  const x = cx + rx * Math.sin(a), z = cz + rz * Math.cos(a);
  return { x, z, yaw: Math.atan2(cx - x, cz - z), cx, cz };
}

/**
 * Where a person should be, from their pose only (which comes from live state). Working, waiting and blocked
 * people sit at their desk; a meeting goes to the meeting table; everyone else stands beside the desk.
 */
export function destFor(seat: SceneSeat, pose: Pose, rooms: SceneRoom[], meetSeat: MeetSeat | null): Dest {
  if (pose === 'type' || pose === 'sit' || pose === 'blocked') return { x: seat.x, z: seat.z, sit: true, yaw: seat.yaw };
  if (pose === 'meeting' && meetSeat) return { x: meetSeat.x, z: meetSeat.z, sit: true, yaw: meetSeat.yaw };
  void rooms;
  return { x: seat.x + 1.1, z: seat.z + 0.3, sit: false, yaw: null };
}
