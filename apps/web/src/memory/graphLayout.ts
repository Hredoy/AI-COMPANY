export interface Point { x: number; y: number }
interface Body { x: number; y: number; dx: number; dy: number }

/**
 * A small deterministic force layout: nodes start on a circle, repel each other, and linked nodes pull together.
 * Same input, same output (no randomness), and every point stays inside the box.
 */
export function layoutGraph(ids: string[], edges: { from: string; to: string }[], width: number, height: number): Record<string, Point> {
  const n = ids.length;
  const cx = width / 2, cy = height / 2;
  if (n === 0) return {};
  if (n === 1) return { [ids[0] as string]: { x: cx, y: cy } };

  const pad = 24;
  const index = new Map(ids.map((id, i) => [id, i]));
  const bodies: Body[] = ids.map((_, i) => {
    const r0 = Math.min(width, height) / 2 - pad;
    return { x: cx + r0 * Math.cos((2 * Math.PI * i) / n), y: cy + r0 * Math.sin((2 * Math.PI * i) / n), dx: 0, dy: 0 };
  });
  const pairs: [Body, Body][] = [];
  for (const e of edges) {
    const a = index.get(e.from), b = index.get(e.to);
    const ba = a === undefined ? undefined : bodies[a], bb = b === undefined ? undefined : bodies[b];
    if (ba && bb && ba !== bb) pairs.push([ba, bb]);
  }
  const ideal = Math.max(30, Math.sqrt((width * height) / n) * 0.7);

  for (let step = 0; step < 220; step++) {
    const cool = 1 - step / 220;
    for (const b of bodies) { b.dx = 0; b.dy = 0; }
    bodies.forEach((a, i) => {
      for (let j = i + 1; j < n; j++) {
        const b = bodies[j] as Body;
        let vx = a.x - b.x, vy = a.y - b.y;
        let d = Math.hypot(vx, vy);
        if (d < 0.01) { vx = Math.cos(i + j); vy = Math.sin(i + j); d = 1; }
        const push = (ideal * ideal) / d;
        a.dx += (vx / d) * push; a.dy += (vy / d) * push;
        b.dx -= (vx / d) * push; b.dy -= (vy / d) * push;
      }
    });
    for (const [a, b] of pairs) {
      const vx = a.x - b.x, vy = a.y - b.y;
      const d = Math.max(0.01, Math.hypot(vx, vy));
      const pull = (d * d) / ideal;
      a.dx -= (vx / d) * pull; a.dy -= (vy / d) * pull;
      b.dx += (vx / d) * pull; b.dy += (vy / d) * pull;
    }
    for (const b of bodies) {
      b.dx += (cx - b.x) * 0.05; b.dy += (cy - b.y) * 0.05; // gentle gravity keeps islands on screen
      const m = Math.max(0.01, Math.hypot(b.dx, b.dy));
      const move = Math.min(m, 12 * cool + 0.5);
      b.x = Math.min(width - pad, Math.max(pad, b.x + (b.dx / m) * move));
      b.y = Math.min(height - pad, Math.max(pad, b.y + (b.dy / m) * move));
    }
  }
  return Object.fromEntries(ids.map((id, i) => [id, { x: (bodies[i] as Body).x, y: (bodies[i] as Body).y }]));
}
