import { describe, expect, it } from 'vitest';
import { layoutGraph } from './graphLayout';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `n${i}`);

describe('layoutGraph', () => {
  it('returns nothing for an empty graph and the centre for a single node', () => {
    expect(layoutGraph([], [], 400, 300)).toEqual({});
    expect(layoutGraph(['a'], [], 400, 300)).toEqual({ a: { x: 200, y: 150 } });
  });

  it('keeps every node finite and inside the box, even with self or dangling edges', () => {
    const p = layoutGraph(ids(30), [{ from: 'n0', to: 'n0' }, { from: 'n1', to: 'ghost' }, { from: 'n2', to: 'n3' }], 400, 300);
    expect(Object.keys(p)).toHaveLength(30);
    for (const { x, y } of Object.values(p)) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(400);
      expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(300);
    }
  });

  it('is deterministic and pulls linked notes closer than unlinked ones', () => {
    const nodes = ids(8);
    const edges = [{ from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }];
    const a = layoutGraph(nodes, edges, 400, 300);
    expect(layoutGraph(nodes, edges, 400, 300)).toEqual(a);
    const d = (u: string, v: string) => Math.hypot((a[u]?.x ?? 0) - (a[v]?.x ?? 0), (a[u]?.y ?? 0) - (a[v]?.y ?? 0));
    expect(d('n0', 'n1')).toBeLessThan(d('n0', 'n7'));
  });

  it('no two notes land on the same spot', () => {
    const p = Object.values(layoutGraph(ids(12), [], 400, 300));
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) expect(Math.hypot((p[i]?.x ?? 0) - (p[j]?.x ?? 0), (p[i]?.y ?? 0) - (p[j]?.y ?? 0))).toBeGreaterThan(1);
  });
});
