import { Canvas } from '@react-three/fiber';
import { Grid, OrbitControls } from '@react-three/drei';

/** Empty office shell. Rooms, avatars and live state arrive in Phase 2/4. */
export function OfficeCanvas() {
  return (
    <Canvas camera={{ position: [18, 16, 22], fov: 40 }} dpr={[1, 1.5]}>
      <color attach="background" args={['#0b1020']} />
      <ambientLight intensity={0.8} />
      <directionalLight position={[10, 20, 10]} intensity={1.1} />
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[60, 40]} />
        <meshStandardMaterial color="#c9b79c" />
      </mesh>
      <Grid args={[60, 40]} cellColor="#8a7a62" sectionColor="#6b5d49" fadeDistance={60} position={[0, 0.01, 0]} />
      <OrbitControls maxPolarAngle={Math.PI / 2.2} minDistance={8} maxDistance={60} />
    </Canvas>
  );
}
