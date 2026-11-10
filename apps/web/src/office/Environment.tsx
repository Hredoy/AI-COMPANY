import { useMemo } from 'react';
import { Html } from '@react-three/drei';
import type { SceneModel, SceneRoom, SceneSeat } from './layout';
import { wallSegments } from './nav';
import type { Quality } from './quality';

const WALL_H = 0.9;
const WALL_T = 0.14;

/** Desk, monitor and chair for one workstation; the person sits at (x, z) facing `yaw`, the desk is in front of them. */
function Workstation({ seat, shadows }: { seat: SceneSeat; shadows: boolean }) {
  return (
    <group position={[seat.x, 0, seat.z]} rotation={[0, seat.yaw, 0]}>
      {/* desk in front (local +z) */}
      <mesh position={[0, 0.74, 0.62]} castShadow={shadows} receiveShadow><boxGeometry args={[1.3, 0.05, 0.62]} /><meshStandardMaterial color="#b08a5a" roughness={0.7} /></mesh>
      {[-0.6, 0.6].map((x) => <mesh key={x} position={[x, 0.37, 0.62]} castShadow={shadows}><boxGeometry args={[0.05, 0.74, 0.55]} /><meshStandardMaterial color="#8a6a45" /></mesh>)}
      <mesh position={[0, 0.98, 0.78]}><boxGeometry args={[0.56, 0.34, 0.03]} /><meshStandardMaterial color="#1b1d26" /></mesh>
      <mesh position={[0, 0.98, 0.765]}><boxGeometry args={[0.5, 0.28, 0.01]} /><meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={0.55} /></mesh>
      <mesh position={[0, 0.78, 0.5]}><boxGeometry args={[0.42, 0.015, 0.14]} /><meshStandardMaterial color="#2a2d38" /></mesh>
      {/* chair */}
      <mesh position={[0, 0.4, -0.04]} castShadow={shadows}><boxGeometry args={[0.46, 0.06, 0.46]} /><meshStandardMaterial color="#334155" /></mesh>
      <mesh position={[0, 0.72, -0.28]} castShadow={shadows}><boxGeometry args={[0.46, 0.5, 0.06]} /><meshStandardMaterial color="#334155" /></mesh>
      <mesh position={[0, 0.2, -0.04]}><cylinderGeometry args={[0.04, 0.04, 0.4, 8]} /><meshStandardMaterial color="#1f2937" /></mesh>
    </group>
  );
}

function Plant({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.2, 0.16, 0.4, 10]} /><meshStandardMaterial color="#9a5b3a" /></mesh>
      <mesh position={[0, 0.7, 0]}><sphereGeometry args={[0.34, 12, 10]} /><meshStandardMaterial color="#2f9e5b" roughness={0.9} /></mesh>
    </group>
  );
}

function ConferenceTable({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.72, 0]} scale={[1.55, 1, 1]} castShadow><cylinderGeometry args={[1, 1, 0.06, 32]} /><meshStandardMaterial color="#c9a36a" roughness={0.5} /></mesh>
      <mesh position={[0, 0.36, 0]}><cylinderGeometry args={[0.18, 0.3, 0.72, 12]} /><meshStandardMaterial color="#6b5334" /></mesh>
    </group>
  );
}

function Racks({ room }: { room: SceneRoom }) {
  const b = room.bounds;
  const n = 4;
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const x = b.x0 + 0.6 + (i * (b.x1 - b.x0 - 1.2)) / (n - 1);
        return (
          <group key={i} position={[x, 0, b.z0 + 0.7]}>
            <mesh position={[0, 0.9, 0]}><boxGeometry args={[0.6, 1.8, 0.7]} /><meshStandardMaterial color="#1f2433" /></mesh>
            {[0.4, 0.8, 1.2, 1.6].map((y, k) => <mesh key={y} position={[0, y, 0.36]}><boxGeometry args={[0.5, 0.05, 0.02]} /><meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={0.6 + (k % 2) * 0.3} /></mesh>)}
          </group>
        );
      })}
    </>
  );
}

function Counter({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.5, 0]} castShadow><boxGeometry args={[2.2, 1, 0.6]} /><meshStandardMaterial color="#e2e8f0" /></mesh>
      <mesh position={[0, 1.02, 0]}><boxGeometry args={[2.3, 0.05, 0.7]} /><meshStandardMaterial color="#334155" /></mesh>
    </group>
  );
}

/** Floor, low cutaway walls with door gaps (same geometry the walkers navigate), furniture and room labels. */
export function Environment({ scene, quality }: { scene: SceneModel; quality: Quality }) {
  const shadows = quality === 'high';
  const segs = useMemo(() => wallSegments(scene.rooms), [scene.rooms]);
  const seatedRooms = new Set(scene.seats.map((s) => s.roomKey));
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[34, 24]} />
        <meshStandardMaterial color="#cfd6e0" roughness={0.95} />
      </mesh>
      {scene.rooms.map((r) => {
        const b = r.bounds, w = b.x1 - b.x0, d = b.z1 - b.z0, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
        return (
          <group key={r.key}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.005, cz]} receiveShadow>
              <planeGeometry args={[w, d]} />
              <meshStandardMaterial color={r.kind === 'meeting' ? '#e7d9bd' : '#e9e2d3'} roughness={0.9} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.012, cz]}>
              <planeGeometry args={[w - 0.3, d - 0.3]} />
              <meshStandardMaterial color={r.accent} transparent opacity={0.12} />
            </mesh>
            <Html position={[cx, 0.05, b.z0 + 0.45]} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
              <div className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-slate-800 shadow-sm">{r.name}</div>
            </Html>
            {r.kind === 'meeting' && <ConferenceTable x={cx} z={cz} />}
            {r.kind === 'server' && <Racks room={r} />}
            {r.kind === 'lobby' && <><Counter x={cx + 1.5} z={b.z0 + 1} /><Plant x={b.x0 + 0.6} z={b.z1 - 0.6} /></>}
            {(r.kind === 'work' || r.kind === 'executive') && <Plant x={b.x1 - 0.5} z={b.z1 - 0.5} />}
            {r.kind === 'executive' && !seatedRooms.has(r.key) && (
              <mesh position={[cx, 0.4, cz]} castShadow={shadows}><boxGeometry args={[1.8, 0.8, 0.8]} /><meshStandardMaterial color="#6b4f2a" /></mesh>
            )}
          </group>
        );
      })}
      {segs.map((s, i) => {
        const horizontal = s.z0 === s.z1;
        const len = horizontal ? Math.abs(s.x1 - s.x0) : Math.abs(s.z1 - s.z0);
        if (len < 0.01) return null;
        return (
          <mesh key={i} position={[(s.x0 + s.x1) / 2, WALL_H / 2, (s.z0 + s.z1) / 2]} receiveShadow>
            <boxGeometry args={horizontal ? [len, WALL_H, WALL_T] : [WALL_T, WALL_H, len]} />
            <meshStandardMaterial color="#f4f1ea" roughness={0.85} />
          </mesh>
        );
      })}
      {scene.seats.map((s) => <Workstation key={s.employeeId} seat={s} shadows={shadows} />)}
    </>
  );
}
