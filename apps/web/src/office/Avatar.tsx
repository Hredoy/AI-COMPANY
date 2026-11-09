import type { AvatarParams } from '@aico/shared-types';
import { hexColor } from './layout';

const DEFAULT: AvatarParams = { skin: 0xd9a37c, hair: 0x2a1a12, hairStyle: 'short', shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, glasses: false, headset: false };

/** Static seated figure from primitives (ported look from the HQ prototype). Pose is fixed: no activity is implied. */
export function Avatar({ params, position, yaw }: { params: AvatarParams | null; position: [number, number, number]; yaw: number }) {
  const a = params ?? DEFAULT;
  const skin = hexColor(a.skin);
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh position={[0, 0.45, 0]}><boxGeometry args={[0.5, 0.3, 0.3]} /><meshStandardMaterial color={hexColor(a.pants)} /></mesh>
      <mesh position={[0, 0.95, 0]}><boxGeometry args={[0.5, 0.65, 0.28]} /><meshStandardMaterial color={hexColor(a.shirt)} /></mesh>
      <mesh position={[0, 0.98, 0.15]}><boxGeometry args={[0.08, 0.4, 0.02]} /><meshStandardMaterial color={hexColor(a.tie)} /></mesh>
      <mesh position={[0, 1.45, 0]}><sphereGeometry args={[0.2, 16, 12]} /><meshStandardMaterial color={skin} /></mesh>
      {a.hairStyle !== 'bald' && (
        <mesh position={[0, 1.55, -0.02]}><sphereGeometry args={[0.21, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={hexColor(a.hair)} /></mesh>
      )}
      {a.hairStyle === 'long' && <mesh position={[0, 1.35, -0.14]}><boxGeometry args={[0.38, 0.4, 0.08]} /><meshStandardMaterial color={hexColor(a.hair)} /></mesh>}
      {a.hairStyle === 'bun' && <mesh position={[0, 1.76, -0.05]}><sphereGeometry args={[0.09, 10, 8]} /><meshStandardMaterial color={hexColor(a.hair)} /></mesh>}
      {a.hairStyle === 'pony' && <mesh position={[0, 1.4, -0.24]}><boxGeometry args={[0.08, 0.3, 0.08]} /><meshStandardMaterial color={hexColor(a.hair)} /></mesh>}
      {a.glasses && <mesh position={[0, 1.47, 0.19]}><boxGeometry args={[0.28, 0.06, 0.02]} /><meshStandardMaterial color="#14141c" /></mesh>}
      {a.headset && <mesh position={[0.22, 1.42, 0.05]}><boxGeometry args={[0.04, 0.12, 0.12]} /><meshStandardMaterial color="#222436" /></mesh>}
    </group>
  );
}
