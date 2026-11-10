import { useMemo, useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { CapsuleGeometry, MeshStandardMaterial, SphereGeometry, BoxGeometry, TorusGeometry, CylinderGeometry, type Group } from 'three';
import type { AvatarParams } from '@aico/shared-types';
import { hexColor } from './layout';
import { limbsFor } from './motion';
import type { Pose } from './pose';

/** Mutable animation inputs written by the walker every frame (a ref, so no React re-render per frame). */
export interface Anim { walking: boolean; sitting: boolean; phase: number }

const DEFAULT: AvatarParams = { skin: 0xd9a37c, hair: 0x2a1a12, hairStyle: 'short', shirt: 0xffffff, tie: 0x1b2a49, pants: 0x24262c, glasses: false, headset: false };

// Shared geometry (proportions follow the HQ prototype's chibi figures).
const G = {
  torso: new CapsuleGeometry(0.21, 0.3, 4, 12), head: new SphereGeometry(0.29, 20, 16),
  thigh: new CapsuleGeometry(0.095, 0.16, 4, 8), shin: new CapsuleGeometry(0.085, 0.16, 4, 8), foot: new BoxGeometry(0.17, 0.09, 0.3),
  arm: new CapsuleGeometry(0.07, 0.24, 4, 8), hand: new SphereGeometry(0.075, 10, 8), eye: new SphereGeometry(0.036, 8, 6),
  hair: new SphereGeometry(0.315, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), ball: new SphereGeometry(0.11, 10, 8), back: new CapsuleGeometry(0.14, 0.26, 4, 8),
  glass: new TorusGeometry(0.075, 0.012, 6, 14), band: new TorusGeometry(0.31, 0.02, 6, 20, Math.PI), cup: new CylinderGeometry(0.07, 0.07, 0.06, 10),
  tie: new BoxGeometry(0.07, 0.26, 0.03), belt: new BoxGeometry(0.46, 0.06, 0.34), marker: new SphereGeometry(0.1, 12, 10),
};

interface Props {
  params: AvatarParams | null;
  pose: Pose;
  anim: MutableRefObject<Anim>;
  /** Holds the floor in a meeting right now (green, livelier marker). */
  speaking?: boolean;
  shadows?: boolean;
  /** Faded because the person does not match the current search or filters. */
  dimmed?: boolean;
}

/**
 * Procedural figure. Limb angles come from `limbsFor` (pure); pose comes from server state only. `blocked` shows a
 * red marker, `meeting` a blue one (green and livelier for the speaker), `offline` is faded.
 */
export function Character({ params, pose, anim, speaking = false, shadows = false, dimmed = false }: Props) {
  const a = params ?? DEFAULT;
  const opacity = pose === 'offline' ? (dimmed ? 0.12 : 0.35) : dimmed ? 0.18 : 1;
  const mats = useMemo(() => {
    const m = (c: number, r = 0.7) => new MeshStandardMaterial({ color: hexColor(c), roughness: r, transparent: opacity < 1, opacity });
    return { skin: m(a.skin, 0.8), hair: m(a.hair, 0.9), shirt: m(a.shirt), tie: m(a.tie, 0.45), pants: m(a.pants), shoe: m(0x15161a, 0.4), dark: m(0x14141c, 0.5), belt: m(0x14151a, 0.5), band: m(0x222436, 0.4), cup: m(0x22d3ee, 0.4) };
  }, [a.skin, a.hair, a.shirt, a.tie, a.pants, opacity]);
  const markerColor = pose === 'blocked' ? '#dc2626' : speaking ? '#16a34a' : '#2563eb';
  const markerMat = useMemo(() => new MeshStandardMaterial({ color: markerColor, emissive: markerColor, emissiveIntensity: speaking ? 1.1 : 0.6 }), [markerColor, speaking]);

  const hips = useRef<Group>(null);
  const head = useRef<Group>(null);
  const legL = useRef<Group>(null), legR = useRef<Group>(null), kneeL = useRef<Group>(null), kneeR = useRef<Group>(null);
  const armL = useRef<Group>(null), armR = useRef<Group>(null);
  const marker = useRef<Group>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const l = limbsFor(pose, anim.current.walking, anim.current.sitting, t, anim.current.phase);
    if (hips.current) hips.current.position.y = l.hipY;
    if (head.current) head.current.rotation.y = l.headY;
    if (legL.current) legL.current.rotation.x = l.legL;
    if (legR.current) legR.current.rotation.x = l.legR;
    if (kneeL.current) kneeL.current.rotation.x = l.kneeL;
    if (kneeR.current) kneeR.current.rotation.x = l.kneeR;
    if (armL.current) armL.current.rotation.x = l.armL;
    if (armR.current) armR.current.rotation.x = l.armR;
    if (marker.current) marker.current.position.y = 2.25 + Math.sin(t * (speaking ? 9 : 4)) * (speaking ? 0.09 : 0.05);
  });

  const cast = shadows;
  const leg = (x: number, hipRef: typeof legL, kneeRef: typeof kneeL) => (
    <group ref={hipRef} position={[x, 0, 0]}>
      <mesh geometry={G.thigh} material={mats.pants} position={[0, -0.15, 0]} castShadow={cast} />
      <group ref={kneeRef} position={[0, -0.29, 0]}>
        <mesh geometry={G.shin} material={mats.pants} position={[0, -0.15, 0]} castShadow={cast} />
        <mesh geometry={G.foot} material={mats.shoe} position={[0, -0.3, 0.05]} castShadow={cast} />
      </group>
    </group>
  );
  const arm = (x: number, ref: typeof armL) => (
    <group ref={ref} position={[x, 0.62, 0]}>
      <mesh geometry={G.arm} material={mats.shirt} position={[0, -0.17, 0]} castShadow={cast} />
      <mesh geometry={G.hand} material={mats.skin} position={[0, -0.35, 0]} />
    </group>
  );

  return (
    <group>
      <group ref={hips} position={[0, 0.6, 0]}>
        <mesh geometry={G.torso} material={mats.shirt} position={[0, 0.36, 0]} castShadow={cast} />
        <mesh geometry={G.belt} material={mats.belt} position={[0, 0.05, 0]} />
        <mesh geometry={G.tie} material={mats.tie} position={[0, 0.42, 0.205]} />
        {leg(-0.1, legL, kneeL)}
        {leg(0.1, legR, kneeR)}
        {arm(-0.3, armL)}
        {arm(0.3, armR)}
        <group ref={head} position={[0, 0.98, 0]}>
          <mesh geometry={G.head} material={mats.skin} castShadow={cast} />
          {[-1, 1].map((s) => <mesh key={s} geometry={G.eye} material={mats.dark} position={[s * 0.1, 0.03, 0.265]} scale={[1, 1.3, 0.6]} />)}
          {a.hairStyle !== 'bald' && <mesh geometry={G.hair} material={mats.hair} position={[0, 0.02, 0]} rotation={[-0.22, 0, 0]} />}
          {a.hairStyle === 'long' && <mesh geometry={G.back} material={mats.hair} position={[0, -0.12, -0.17]} />}
          {a.hairStyle === 'pony' && <mesh geometry={G.back} material={mats.hair} position={[0, -0.05, -0.34]} rotation={[0.5, 0, 0]} scale={[0.7, 0.8, 0.7]} />}
          {a.hairStyle === 'bun' && <mesh geometry={G.ball} material={mats.hair} position={[0, 0.33, -0.08]} />}
          {a.glasses && [-1, 1].map((s) => <mesh key={s} geometry={G.glass} material={mats.dark} position={[s * 0.1, 0.03, 0.285]} />)}
          {a.headset && (
            <>
              <mesh geometry={G.band} material={mats.band} position={[0, 0.02, 0]} />
              {[-1, 1].map((s) => <mesh key={s} geometry={G.cup} material={mats.cup} position={[s * 0.3, 0, 0]} rotation={[0, 0, Math.PI / 2]} />)}
            </>
          )}
        </group>
      </group>
      {(pose === 'blocked' || pose === 'meeting') && (
        <group ref={marker} position={[0, 2.25, 0]}><mesh geometry={G.marker} material={markerMat} /></group>
      )}
    </group>
  );
}
