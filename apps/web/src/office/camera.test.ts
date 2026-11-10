import { describe, expect, it } from 'vitest';
import { closeEnough, damp, dampVec, focusPose, OVERVIEW } from './camera';

describe('camera poses', () => {
  it('the overview is the default high view of the whole floor', () => {
    expect(OVERVIEW).toEqual({ position: [0, 21, 22], target: [0, 0, 0] });
  });

  it('focusing a person looks at them (head height) from above and behind, much closer than the overview', () => {
    const f = focusPose({ x: 3, z: -2 });
    expect(f.target).toEqual([3, 0.8, -2]);
    expect(f.position[0]).toBe(3);
    expect(f.position[1]).toBeGreaterThan(5);
    expect(f.position[2]).toBeGreaterThan(-2); // toward the viewer, like the overview
    const dist = Math.hypot(...f.position.map((v, i) => v - f.target[i]!) as [number, number, number]);
    const overviewDist = Math.hypot(...OVERVIEW.position);
    expect(dist).toBeLessThan(overviewDist / 1.5);
  });
});

describe('damp (smooth movement)', () => {
  it('does not move with no time passing and never overshoots the goal', () => {
    expect(damp(0, 10, 0)).toBe(0);
    for (const dt of [0.016, 0.1, 1, 100]) {
      const v = damp(0, 10, dt);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(10);
    }
  });

  it('moves toward the goal from either side', () => {
    expect(damp(0, 10, 0.1)).toBeGreaterThan(0);
    expect(damp(20, 10, 0.1)).toBeLessThan(20);
  });

  it('gives the same result whether time is taken in one step or two halves (frame-rate independent)', () => {
    const one = damp(0, 10, 0.2);
    const two = damp(damp(0, 10, 0.1), 10, 0.1);
    expect(two).toBeCloseTo(one, 6);
  });

  it('a negative or non-finite step is ignored rather than throwing the camera away', () => {
    expect(damp(5, 10, -1)).toBe(5);
    expect(damp(5, 10, Number.NaN)).toBe(5);
  });

  it('dampVec moves every axis', () => {
    const v = dampVec([0, 0, 0], [10, 20, 30], 0.1);
    expect(v[0]).toBeGreaterThan(0);
    expect(v[1]).toBeGreaterThan(v[0]);
    expect(v[2]).toBeGreaterThan(v[1]);
  });
});

describe('closeEnough', () => {
  it('is true within a small distance and false beyond', () => {
    expect(closeEnough([0, 0, 0], [0.01, 0, 0])).toBe(true);
    expect(closeEnough([0, 0, 0], [0.5, 0, 0])).toBe(false);
  });
});
