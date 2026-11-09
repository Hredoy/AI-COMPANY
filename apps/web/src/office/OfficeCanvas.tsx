import { useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import type { Group } from 'three';
import type { EmployeeState } from '@aico/events';
import type { SceneModel, SceneSeat } from './layout';
import { Avatar } from './Avatar';
import { isSpeaking, poseFor } from './pose';

const WALK_SPEED = 2.5; // metres per second

/** One employee: sits at the desk while working/waiting/blocked, otherwise stands beside it. Walks between the two. */
function Person({ seat, state, loaded }: { seat: SceneSeat; state: EmployeeState | undefined; loaded: boolean }) {
  const pose = loaded ? poseFor(state) : 'idle';
  const atDesk = pose === 'type' || pose === 'sit' || pose === 'blocked';
  const target = atDesk ? { x: seat.x, z: seat.z + 0.25 } : { x: seat.x + 1.1, z: seat.z + 0.7 };
  const group = useRef<Group>(null);
  const [standing, setStanding] = useState(!atDesk);
  const standingRef = useRef(!atDesk);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const dx = target.x - g.position.x;
    const dz = target.z - g.position.z;
    const dist = Math.hypot(dx, dz);
    let walking = false;
    if (dist > 0.03) {
      const step = Math.min(dist, WALK_SPEED * dt);
      g.position.x += (dx / dist) * step;
      g.position.z += (dz / dist) * step;
      g.rotation.y = Math.atan2(dx, dz);
      walking = true;
    } else {
      g.rotation.y = atDesk ? seat.yaw : g.rotation.y;
    }
    const nowStanding = walking || !atDesk;
    if (nowStanding !== standingRef.current) { standingRef.current = nowStanding; setStanding(nowStanding); }
  });

  return (
    <group ref={group} position={[target.x, 0, target.z]} rotation={[0, seat.yaw, 0]}>
      <Avatar params={seat.avatar} pose={pose} standing={standing} speaking={loaded && isSpeaking(state)} />
    </group>
  );
}

/** Renders rooms and avatars from API layout plus authoritative live state. */
export function OfficeCanvas({ scene, states, loaded }: { scene: SceneModel; states: Record<string, EmployeeState>; loaded: boolean }) {
  return (
    <Canvas camera={{ position: [0, 22, 24], fov: 40 }} dpr={[1, 1.5]}>
      <color attach="background" args={['#e4eaf2']} />
      <hemisphereLight args={['#ffffff', '#d9c7ad', 1.6]} />
      <directionalLight position={[-12, 30, 22]} intensity={1.6} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[27, 19]} />
        <meshStandardMaterial color="#d8c3a0" />
      </mesh>
      {scene.rooms.map((r) => {
        const w = r.bounds.x1 - r.bounds.x0;
        const d = r.bounds.z1 - r.bounds.z0;
        const cx = (r.bounds.x0 + r.bounds.x1) / 2;
        const cz = (r.bounds.z0 + r.bounds.z1) / 2;
        return (
          <group key={r.key}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.01, cz]}>
              <planeGeometry args={[w - 0.15, d - 0.15]} />
              <meshStandardMaterial color={r.accent} transparent opacity={0.22} />
            </mesh>
            <Html position={[cx, 0.05, r.bounds.z0 + 0.4]} center distanceFactor={22}>
              <div className="pointer-events-none rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-800">{r.name}</div>
            </Html>
          </group>
        );
      })}
      {scene.seats.map((s) => (
        <group key={s.employeeId}>
          <mesh position={[s.x, 0.4, s.z - 0.5]}><boxGeometry args={[0.9, 0.05, 0.5]} /><meshStandardMaterial color="#8a6a45" /></mesh>
          <Person seat={s} state={states[s.employeeId]} loaded={loaded} />
        </group>
      ))}
      <OrbitControls maxPolarAngle={Math.PI / 2.2} minDistance={6} maxDistance={45} />
    </Canvas>
  );
}
