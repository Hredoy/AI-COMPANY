import { Canvas } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import type { SceneModel } from './layout';
import { Avatar } from './Avatar';

/** Renders rooms and seated avatars from API data. Employee status is a placeholder (simulated) until Phase 4. */
export function OfficeCanvas({ scene }: { scene: SceneModel }) {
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
          <Avatar params={s.avatar} position={[s.x, 0, s.z]} yaw={s.yaw} />
        </group>
      ))}
      <OrbitControls maxPolarAngle={Math.PI / 2.2} minDistance={6} maxDistance={45} />
    </Canvas>
  );
}
