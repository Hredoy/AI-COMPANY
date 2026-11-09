import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import type { AvatarParams } from '@aico/shared-types';
import { hexColor } from './layout';
import type { Pose } from './pose';

const DEFAULT: AvatarParams = { skin: 0xd9a37c, hair: 0x2a1a12, hairStyle: 'short', shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, glasses: false, headset: false };

function Mat({ color, opacity }: { color: string; opacity: number }) {
  return <meshStandardMaterial color={color} transparent={opacity < 1} opacity={opacity} />;
}

interface Props { params: AvatarParams | null; pose: Pose; standing: boolean; /** Holds the floor in a meeting right now (green, livelier marker). */ speaking?: boolean }

/**
 * Procedural figure (look ported from the HQ prototype). Pose comes from server state only:
 * `type` animates the arms, `blocked` shows a red marker, `offline` is faded, `meeting` shows a blue marker.
 */
export function Avatar({ params, pose, standing, speaking = false }: Props) {
  const a = params ?? DEFAULT;
  const op = pose === 'offline' ? 0.35 : 1;
  const left = useRef<Group>(null);
  const right = useRef<Group>(null);
  const marker = useRef<Group>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const typing = pose === 'type';
    if (left.current) left.current.rotation.x = typing ? -0.9 + Math.sin(t * 14) * 0.18 : -0.15;
    if (right.current) right.current.rotation.x = typing ? -0.9 + Math.sin(t * 14 + 1.7) * 0.18 : -0.15;
    if (marker.current) marker.current.position.y = 1.95 + Math.sin(t * (speaking ? 9 : 4)) * (speaking ? 0.09 : 0.05);
  });

  const skin = hexColor(a.skin);
  const hair = hexColor(a.hair);
  const legsY = standing ? 0.22 : 0.45;
  return (
    <group>
      {standing ? (
        <>
          <mesh position={[-0.13, 0.22, 0]}><boxGeometry args={[0.2, 0.45, 0.22]} /><Mat color={hexColor(a.pants)} opacity={op} /></mesh>
          <mesh position={[0.13, 0.22, 0]}><boxGeometry args={[0.2, 0.45, 0.22]} /><Mat color={hexColor(a.pants)} opacity={op} /></mesh>
        </>
      ) : (
        <mesh position={[0, legsY, 0.05]}><boxGeometry args={[0.5, 0.3, 0.45]} /><Mat color={hexColor(a.pants)} opacity={op} /></mesh>
      )}
      <mesh position={[0, 0.95, 0]}><boxGeometry args={[0.5, 0.65, 0.28]} /><Mat color={hexColor(a.shirt)} opacity={op} /></mesh>
      <mesh position={[0, 0.98, 0.15]}><boxGeometry args={[0.08, 0.4, 0.02]} /><Mat color={hexColor(a.tie)} opacity={op} /></mesh>
      <group ref={left} position={[-0.32, 1.2, 0]}><mesh position={[0, -0.25, 0]}><boxGeometry args={[0.12, 0.5, 0.14]} /><Mat color={hexColor(a.shirt)} opacity={op} /></mesh></group>
      <group ref={right} position={[0.32, 1.2, 0]}><mesh position={[0, -0.25, 0]}><boxGeometry args={[0.12, 0.5, 0.14]} /><Mat color={hexColor(a.shirt)} opacity={op} /></mesh></group>
      <mesh position={[0, 1.45, 0]}><sphereGeometry args={[0.2, 16, 12]} /><Mat color={skin} opacity={op} /></mesh>
      {a.hairStyle !== 'bald' && (
        <mesh position={[0, 1.55, -0.02]}><sphereGeometry args={[0.21, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} /><Mat color={hair} opacity={op} /></mesh>
      )}
      {a.hairStyle === 'long' && <mesh position={[0, 1.35, -0.14]}><boxGeometry args={[0.38, 0.4, 0.08]} /><Mat color={hair} opacity={op} /></mesh>}
      {a.hairStyle === 'bun' && <mesh position={[0, 1.76, -0.05]}><sphereGeometry args={[0.09, 10, 8]} /><Mat color={hair} opacity={op} /></mesh>}
      {a.hairStyle === 'pony' && <mesh position={[0, 1.4, -0.24]}><boxGeometry args={[0.08, 0.3, 0.08]} /><Mat color={hair} opacity={op} /></mesh>}
      {a.glasses && <mesh position={[0, 1.47, 0.19]}><boxGeometry args={[0.28, 0.06, 0.02]} /><meshStandardMaterial color="#14141c" /></mesh>}
      {a.headset && <mesh position={[0.22, 1.42, 0.05]}><boxGeometry args={[0.04, 0.12, 0.12]} /><meshStandardMaterial color="#222436" /></mesh>}
      {(pose === 'blocked' || pose === 'meeting') && (
        <group ref={marker} position={[0, 1.95, 0]}>
          <mesh><sphereGeometry args={[0.1, 12, 10]} /><meshStandardMaterial color={pose === 'blocked' ? '#dc2626' : speaking ? '#16a34a' : '#2563eb'} emissive={pose === 'blocked' ? '#dc2626' : speaking ? '#16a34a' : '#2563eb'} emissiveIntensity={speaking ? 1.1 : 0.6} /></mesh>
        </group>
      )}
    </group>
  );
}
