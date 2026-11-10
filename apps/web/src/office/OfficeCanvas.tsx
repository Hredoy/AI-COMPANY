import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { ACESFilmicToneMapping, type Group } from 'three';
import type { EmployeeState } from '@aico/events';
import type { SceneModel, SceneSeat } from './layout';
import { Character, type Anim } from './Character';
import { Environment } from './Environment';
import { plateFor } from './labels';
import { separate, stepAlong } from './motion';
import { buildNavGrid, findPath, isBlocked, type NavGrid, type Pt } from './nav';
import { Nameplate } from './Nameplate';
import { isSpeaking, poseFor } from './pose';
import type { Quality } from './quality';
import { hoverCursor, resetCursor } from './cursor';
import { destFor, meetingSeatFor } from './targets';

const WALK_SPEED = 1.7; // metres per second
const SEPARATION = 0.6;

const turn = (cur: number, target: number, k: number): number => {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * k;
};

interface PersonProps {
  seat: SceneSeat;
  state: EmployeeState | undefined;
  loaded: boolean;
  scene: SceneModel;
  grid: NavGrid;
  registry: React.MutableRefObject<Map<string, Pt>>;
  meet: { index: number; count: number };
  shadows: boolean;
  /** Called when this person is clicked. */
  onSelect?: (id: string) => void;
  /** Draw the selection ring under this person. */
  selected?: boolean;
  /** Does not match the current search or filters: shown faded. */
  dimmed?: boolean;
}

/**
 * One employee. Where they are and what they do follow the live state only: working/waiting/blocked sit at the desk,
 * a meeting goes to the conference table, everyone else stands beside the desk. They walk there through the doors.
 */
function Person({ seat, state, loaded, scene, grid, registry, meet, shadows, onSelect, selected = false, dimmed = false }: PersonProps) {
  const pose = loaded ? poseFor(state) : 'idle';
  const meetSeat = pose === 'meeting' ? meetingSeatFor(scene.rooms, meet.index, meet.count) : null;
  const dest = destFor(seat, pose, scene.rooms, meetSeat, (p) => !isBlocked(grid, p));
  const destKey = `${dest.x.toFixed(2)},${dest.z.toFixed(2)},${dest.sit}`;

  const group = useRef<Group>(null);
  const anim = useRef<Anim>({ walking: false, sitting: dest.sit, phase: 0 });
  const pos = useRef<Pt>({ x: dest.x, z: dest.z });
  const rest = useRef<Pt[]>([]);
  const lastKey = useRef(destKey);
  const yaw = useRef(dest.yaw ?? seat.yaw);
  const targetYaw = useRef(yaw.current);
  const others = useRef<Pt[]>([]);
  useEffect(() => () => { registry.current.delete(seat.employeeId); }, [registry, seat.employeeId]);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    if (lastKey.current !== destKey) {
      lastKey.current = destKey;
      anim.current.sitting = false;
      rest.current = findPath(grid, pos.current, { x: dest.x, z: dest.z }).slice(1);
    }
    const r = stepAlong(rest.current, pos.current, WALK_SPEED, dt);
    rest.current = r.rest;
    const next = rest.current[0];
    if (r.walking && next && Math.hypot(next.x - r.pos.x, next.z - r.pos.z) > 0.8) {
      others.current.length = 0;
      for (const [id, p] of registry.current) if (id !== seat.employeeId) others.current.push(p);
      const moved = separate(r.pos, others.current, SEPARATION, { x: next.x - r.pos.x, z: next.z - r.pos.z });
      pos.current = isBlocked(grid, moved) ? r.pos : moved; // never sidestep into a wall
    } else pos.current = r.pos;
    anim.current.walking = r.walking;
    if (r.walking) {
      anim.current.phase += Math.min(dt, 0.1) * WALK_SPEED * 5;
      if (r.yaw !== null) targetYaw.current = r.yaw;
    } else {
      anim.current.sitting = dest.sit;
      if (dest.yaw !== null) targetYaw.current = dest.yaw;
    }
    yaw.current = turn(yaw.current, targetYaw.current, 1 - Math.exp(-10 * Math.min(dt, 0.1)));
    g.position.set(pos.current.x, 0, pos.current.z);
    g.rotation.y = yaw.current;
    registry.current.set(seat.employeeId, pos.current);
  });

  const info = plateFor(seat.name, seat.role, state, loaded);
  return (
    <group ref={group} position={[dest.x, 0, dest.z]} rotation={[0, yaw.current, 0]} onClick={(e) => { e.stopPropagation(); onSelect?.(seat.employeeId); }} onPointerOver={(e) => { e.stopPropagation(); hoverCursor(true); }} onPointerOut={() => hoverCursor(false)}>
      {selected && <SelectionRing />}
      <Character params={seat.avatar} pose={pose} anim={anim} speaking={loaded && isSpeaking(state)} shadows={shadows} dimmed={dimmed} />
      <Nameplate info={info} dimmed={dimmed} />
    </group>
  );
}

/** A ring on the floor under the selected person. It rides with them (it is a child of the person), so it follows when they walk. */
function SelectionRing() {
  return (
    <group rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
      <mesh>
        <ringGeometry args={[0.85, 1.05, 48]} />
        <meshBasicMaterial color="#818cf8" transparent opacity={1} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0, -0.005]}>
        <circleGeometry args={[0.85, 48]} />
        <meshBasicMaterial color="#6366f1" transparent opacity={0.28} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Reports frame times (ms) in batches of 120 so the page can fall back to Low quality on slow machines. */
function FrameProbe({ onSamples }: { onSamples: (ms: number[]) => void }) {
  const buf = useRef<number[]>([]);
  useFrame((_, dt) => {
    buf.current.push(dt * 1000);
    if (buf.current.length >= 120) { onSamples(buf.current); buf.current = []; }
  });
  return null;
}

interface CanvasProps {
  scene: SceneModel;
  states: Record<string, EmployeeState>;
  loaded: boolean;
  quality: Quality;
  onFrameSamples?: (ms: number[]) => void;
  /** The person to highlight (step 2) and the callback for a click on a person, or on empty floor (null). */
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** People who do not match the search or filters; they are drawn faded. */
  dimmedIds?: ReadonlySet<string>;
}

/** Renders rooms, furniture and people from API layout plus authoritative live state. */
export function OfficeCanvas({ scene, states, loaded, quality, onFrameSamples, onSelect, selectedId, dimmedIds }: CanvasProps) {
  useEffect(() => resetCursor, []); // never leave the pointer cursor behind when the office is left
  const grid = useMemo(() => buildNavGrid(scene.rooms), [scene.rooms]);
  const registry = useRef(new Map<string, Pt>());
  const shadows = quality === 'high';

  // Stable meeting seats: participants are the seated employees currently in a meeting, ordered by id.
  const meeting = scene.seats
    .filter((s) => loaded && poseFor(states[s.employeeId]) === 'meeting')
    .map((s) => s.employeeId)
    .sort();

  return (
    <Canvas
      shadows={shadows}
      camera={{ position: [0, 21, 22], fov: 40 }}
      dpr={shadows ? [1, 1.75] : [1, 1]}
      gl={{ antialias: shadows, toneMapping: ACESFilmicToneMapping }}
      onPointerMissed={() => onSelect?.(null)}
    >
      <color attach="background" args={['#dfe6ef']} />
      <hemisphereLight args={['#ffffff', '#cdbfa6', 1.1]} />
      <directionalLight
        position={[-10, 28, 18]} intensity={1.7} castShadow={shadows}
        shadow-mapSize={[1024, 1024]} shadow-camera-left={-18} shadow-camera-right={18} shadow-camera-top={13} shadow-camera-bottom={-13} shadow-camera-near={1} shadow-camera-far={70}
      />
      <Environment scene={scene} quality={quality} />
      {scene.seats.map((s) => (
        <Person
          key={s.employeeId} seat={s} state={states[s.employeeId]} loaded={loaded} scene={scene} grid={grid} registry={registry}
          meet={{ index: Math.max(0, meeting.indexOf(s.employeeId)), count: meeting.length }} shadows={shadows} onSelect={onSelect} selected={selectedId === s.employeeId} dimmed={dimmedIds?.has(s.employeeId) ?? false}
        />
      ))}
      {onFrameSamples && <FrameProbe onSamples={onFrameSamples} />}
      <OrbitControls maxPolarAngle={Math.PI / 2.2} minDistance={6} maxDistance={45} target={[0, 0, 0]} />
    </Canvas>
  );
}
