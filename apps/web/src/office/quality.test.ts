import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadQuality, saveQuality, shouldFallBack } from './quality';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe('quality setting', () => {
  it('defaults to high', () => { expect(loadQuality()).toBe('high'); });

  it('round-trips low', () => {
    saveQuality('low');
    expect(loadQuality()).toBe('low');
  });

  it('ignores an unknown stored value', () => {
    localStorage.setItem('aico.office.quality', 'ultra');
    expect(loadQuality()).toBe('high');
  });

  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(loadQuality()).toBe('high');
    expect(() => saveQuality('low')).not.toThrow();
  });
});

describe('shouldFallBack', () => {
  it('needs 120 samples', () => { expect(shouldFallBack(Array(119).fill(100))).toBe(false); });
  it('triggers when the median frame is slower than 25 ms', () => { expect(shouldFallBack(Array(120).fill(40))).toBe(true); });
  it('does not trigger on a single spike', () => {
    const s = Array(120).fill(10);
    s[5] = 500;
    expect(shouldFallBack(s)).toBe(false);
  });
});
