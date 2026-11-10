import { useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Vector3, type Group } from 'three';
import { detailAt, type Detail, type PlateInfo } from './labels';

const DOT: Record<PlateInfo['dot'], string> = { ok: 'bg-emerald-500', busy: 'bg-sky-500', warn: 'bg-red-500', muted: 'bg-[#94a3b8]' };
const tmp = new Vector3();

/** Name, role and (when there is one) the true current activity. Detail shrinks with camera distance; the name always stays. */
export function Nameplate({ info, dimmed = false }: { info: PlateInfo; dimmed?: boolean }) {
  const anchor = useRef<Group>(null);
  const [detail, setDetail] = useState<Detail>('full');
  const last = useRef(detail);

  useFrame(({ camera }) => {
    if (!anchor.current) return;
    anchor.current.getWorldPosition(tmp);
    const d = detailAt(camera.position.distanceTo(tmp));
    if (d !== last.current) { last.current = d; setDetail(d); }
  });

  return (
    <group ref={anchor} position={[0, 2.5, 0]}>
      <Html center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className={`flex flex-col items-center gap-0.5 whitespace-nowrap ${dimmed ? 'opacity-25' : ''}`} title={info.full || `${info.name}, ${info.role}`}>
          {(detail === 'full' || detail === 'bubble') && info.bubble && (
            <div className="pointer-events-auto max-w-[200px] truncate rounded-md bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#0f172a]">{info.bubble}</div>
          )}
          {detail !== 'dot' ? (
            <div className="pointer-events-auto flex max-w-[220px] items-center gap-1 rounded-full bg-[#0f172a] px-2 py-0.5 text-[10px] text-white">
              <span className={`inline-block h-1.5 w-1.5 rounded-full ${DOT[info.dot]}`} />
              <span className="truncate font-semibold">{info.name}</span>
              {detail === 'full' && <span className="truncate text-[#cbd5e1]">· {info.role}</span>}
            </div>
          ) : (
            <span className={`inline-block h-2 w-2 rounded-full ring-1 ring-white ${DOT[info.dot]}`} />
          )}
        </div>
      </Html>
    </group>
  );
}
