import type { SceneRoom } from './layout';

export interface Pt { x: number; z: number }

/** Walkability grid: room walls are blocked cells with one door gap per room. */
export interface NavGrid { cell: number; x0: number; z0: number; w: number; h: number; blocked: Uint8Array }

const CELL = 0.5;
const WALL_HALF = 0.1; // wall half-thickness (m); a cell touching the wall line is blocked
const DOOR_HALF = 0.8; // door half-width (m)
const PAD = 1.5;

export function roomAt(rooms: SceneRoom[], p: Pt): string | null {
  for (const r of rooms) {
    const b = r.bounds;
    if (p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1) return r.key;
  }
  return null;
}

type Rect = { x0: number; x1: number; z0: number; z1: number };

function fill(g: NavGrid, rect: Rect, value: 0 | 1): void {
  const i0 = Math.max(0, Math.floor((rect.x0 - g.x0) / g.cell));
  const i1 = Math.min(g.w - 1, Math.floor((rect.x1 - g.x0) / g.cell));
  const j0 = Math.max(0, Math.floor((rect.z0 - g.z0) / g.cell));
  const j1 = Math.min(g.h - 1, Math.floor((rect.z1 - g.z0) / g.cell));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) g.blocked[j * g.w + i] = value;
}

const inside = (b: Rect, p: Pt): boolean => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1;

export interface Door { key: string; edge: 'l' | 'r' | 't' | 'b'; /** Centre of the door on the wall line. */ x: number; z: number }

/** One door per room, on the edge whose outward side is free and closest to the middle of the office (the hall side). */
export function doorsOf(rooms: SceneRoom[]): Door[] {
  const xs = rooms.flatMap((r) => [r.bounds.x0, r.bounds.x1]);
  const zs = rooms.flatMap((r) => [r.bounds.z0, r.bounds.z1]);
  const cx = xs.reduce((a, c) => a + c, 0) / (xs.length || 1);
  const cz = zs.reduce((a, c) => a + c, 0) / (zs.length || 1);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const out: Door[] = [];
  for (const r of rooms) {
    const b = r.bounds;
    const mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2;
    const all: { door: Door; out: Pt }[] = [
      { door: { key: r.key, edge: 'l', x: b.x0, z: mz }, out: { x: b.x0 - 1, z: mz } },
      { door: { key: r.key, edge: 'r', x: b.x1, z: mz }, out: { x: b.x1 + 1, z: mz } },
      { door: { key: r.key, edge: 't', x: mx, z: b.z0 }, out: { x: mx, z: b.z0 - 1 } },
      { door: { key: r.key, edge: 'b', x: mx, z: b.z1 }, out: { x: mx, z: b.z1 + 1 } },
    ];
    const cands = all.filter((c) => !rooms.some((o) => o !== r && inside(o.bounds, c.out)));
    cands.sort((a, c) => Math.hypot(a.out.x - cx, a.out.z - cz) - Math.hypot(c.out.x - cx, c.out.z - cz));
    const best = cands[0];
    if (!best) continue;
    out.push(best.door);
    // A second door on the opposite side when that side also faces the interior (not the building's outer wall).
    const opposite = { l: 'r', r: 'l', t: 'b', b: 't' }[best.door.edge];
    const second = cands.find((c) => c.door.edge === opposite);
    if (second && second.out.x > minX && second.out.x < maxX && second.out.z > minZ && second.out.z < maxZ) out.push(second.door);
  }
  return out;
}

export interface WallSeg { x0: number; z0: number; x1: number; z1: number }

/** Wall lines for drawing, with a gap at every door; matches the blocked cells of the grid. */
export function wallSegments(rooms: SceneRoom[]): WallSeg[] {
  const doors = doorsOf(rooms);
  const segs: WallSeg[] = [];
  for (const r of rooms) {
    const b = r.bounds;
    const side = (edge: Door['edge'], x0: number, z0: number, x1: number, z1: number) => {
      const d = doors.find((x) => x.key === r.key && x.edge === edge);
      if (d) {
        if (edge === 'l' || edge === 'r') {
          segs.push({ x0, z0, x1, z1: d.z - DOOR_HALF }, { x0, z0: d.z + DOOR_HALF, x1, z1 });
        } else {
          segs.push({ x0, z0, x1: d.x - DOOR_HALF, z1 }, { x0: d.x + DOOR_HALF, z0, x1, z1 });
        }
      } else segs.push({ x0, z0, x1, z1 });
    };
    side('l', b.x0, b.z0, b.x0, b.z1);
    side('r', b.x1, b.z0, b.x1, b.z1);
    side('t', b.x0, b.z0, b.x1, b.z0);
    side('b', b.x0, b.z1, b.x1, b.z1);
  }
  return segs;
}
/**
 * Builds the grid from room bounds only (not tied to the seeded layout). Each room gets walls on its perimeter and
 * one door on the edge whose outward side is free and closest to the middle of the office (the hall side).
 */
export function buildNavGrid(rooms: SceneRoom[], opts: { doors?: boolean } = {}): NavGrid {
  const doors = opts.doors !== false;
  if (rooms.length === 0) return { cell: CELL, x0: 0, z0: 0, w: 1, h: 1, blocked: new Uint8Array(1) }; // nothing to walk between
  const xs = rooms.flatMap((r) => [r.bounds.x0, r.bounds.x1]);
  const zs = rooms.flatMap((r) => [r.bounds.z0, r.bounds.z1]);
  const minX = Math.min(...xs) - PAD, maxX = Math.max(...xs) + PAD, minZ = Math.min(...zs) - PAD, maxZ = Math.max(...zs) + PAD;
  const g: NavGrid = {
    cell: CELL, x0: minX, z0: minZ,
    w: Math.ceil((maxX - minX) / CELL), h: Math.ceil((maxZ - minZ) / CELL),
    blocked: new Uint8Array(0),
  };
  g.blocked = new Uint8Array(g.w * g.h);

  for (const r of rooms) {
    const b = r.bounds;
    fill(g, { x0: b.x0 - WALL_HALF, x1: b.x0 + WALL_HALF, z0: b.z0 - WALL_HALF, z1: b.z1 + WALL_HALF }, 1);
    fill(g, { x0: b.x1 - WALL_HALF, x1: b.x1 + WALL_HALF, z0: b.z0 - WALL_HALF, z1: b.z1 + WALL_HALF }, 1);
    fill(g, { x0: b.x0 - WALL_HALF, x1: b.x1 + WALL_HALF, z0: b.z0 - WALL_HALF, z1: b.z0 + WALL_HALF }, 1);
    fill(g, { x0: b.x0 - WALL_HALF, x1: b.x1 + WALL_HALF, z0: b.z1 - WALL_HALF, z1: b.z1 + WALL_HALF }, 1);
  }
  if (!doors) return g;

  for (const d of doorsOf(rooms)) {
    const T = WALL_HALF + CELL; // clear the whole wall band plus a cell either side
    if (d.edge === 'l' || d.edge === 'r') fill(g, { x0: d.x - T, x1: d.x + T, z0: d.z - DOOR_HALF, z1: d.z + DOOR_HALF }, 0);
    else fill(g, { x0: d.x - DOOR_HALF, x1: d.x + DOOR_HALF, z0: d.z - T, z1: d.z + T }, 0);
  }
  return g;
}

const cellOf = (g: NavGrid, p: Pt): { i: number; j: number } => ({ i: Math.floor((p.x - g.x0) / g.cell), j: Math.floor((p.z - g.z0) / g.cell) });
const centerOf = (g: NavGrid, i: number, j: number): Pt => ({ x: g.x0 + (i + 0.5) * g.cell, z: g.z0 + (j + 0.5) * g.cell });
const open = (g: NavGrid, i: number, j: number): boolean => i >= 0 && j >= 0 && i < g.w && j < g.h && g.blocked[j * g.w + i] === 0;

/** True when the point is inside a wall cell or outside the grid. */
export function isBlocked(g: NavGrid, p: Pt): boolean {
  const { i, j } = cellOf(g, p);
  return !open(g, i, j);
}

function nearestOpen(g: NavGrid, p: Pt): { i: number; j: number } | null {
  const c = cellOf(g, p);
  if (open(g, c.i, c.j)) return c;
  for (let r = 1; r <= 8; r++) {
    let best: { i: number; j: number } | null = null, bestD = Infinity;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !open(g, c.i + di, c.j + dj)) continue;
      const q = centerOf(g, c.i + di, c.j + dj), d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < bestD) { bestD = d; best = { i: c.i + di, j: c.j + dj }; }
    }
    if (best) return best;
  }
  return null;
}

function lineClear(g: NavGrid, a: Pt, b: Pt): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
  for (let k = 0; k <= n; k++) {
    if (isBlocked(g, { x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n })) return false;
  }
  return true;
}

/** Shortest wall-respecting route from `from` to `to` (both kept exactly); the direct segment when no route exists. */
export function findPath(g: NavGrid, from: Pt, to: Pt): Pt[] {
  if (lineClear(g, from, to)) return [from, to];
  const s = nearestOpen(g, from), t = nearestOpen(g, to);
  if (!s || !t) return [from, to];

  const idx = (i: number, j: number) => j * g.w + i;
  const gScore = new Float64Array(g.w * g.h).fill(Infinity);
  const prev = new Int32Array(g.w * g.h).fill(-1);
  const heur = (i: number, j: number) => {
    const dx = Math.abs(i - t.i), dz = Math.abs(j - t.j);
    return Math.max(dx, dz) + 0.414 * Math.min(dx, dz);
  };
  const frontier: { k: number; f: number }[] = [{ k: idx(s.i, s.j), f: heur(s.i, s.j) }];
  gScore[idx(s.i, s.j)] = 0;
  const done = new Uint8Array(g.w * g.h);
  let found = false;
  while (frontier.length) {
    let bi = 0;
    for (let q = 1; q < frontier.length; q++) if (frontier[q]!.f < frontier[bi]!.f) bi = q;
    const { k } = frontier.splice(bi, 1)[0]!;
    if (done[k]) continue;
    done[k] = 1;
    const ci = k % g.w, cj = Math.floor(k / g.w);
    if (ci === t.i && cj === t.j) { found = true; break; }
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = ci + di, nj = cj + dj;
      if (!open(g, ni, nj)) continue;
      if (di && dj && (!open(g, ci + di, cj) || !open(g, ci, cj + dj))) continue; // no corner cutting
      const nk = idx(ni, nj), cost = gScore[k]! + (di && dj ? 1.414 : 1);
      if (cost < gScore[nk]!) { gScore[nk] = cost; prev[nk] = k; frontier.push({ k: nk, f: cost + heur(ni, nj) }); }
    }
  }
  if (!found) return [from, to];

  const cells: Pt[] = [];
  for (let k = idx(t.i, t.j); k !== -1; k = prev[k]!) cells.push(centerOf(g, k % g.w, Math.floor(k / g.w)));
  cells.reverse();
  const pts = [from, ...cells.slice(1, -1), to];

  // String pulling: keep only the waypoints needed to avoid walls.
  const out: Pt[] = [pts[0]!];
  let a = 0;
  while (a < pts.length - 1) {
    let b = pts.length - 1;
    while (b > a + 1 && !lineClear(g, pts[a]!, pts[b]!)) b--;
    out.push(pts[b]!);
    a = b;
  }
  return out;
}
