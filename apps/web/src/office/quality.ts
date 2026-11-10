export type Quality = 'high' | 'low';

const KEY = 'aico.office.quality';
const SAMPLES = 120;
const SLOW_MS = 25;

export function loadQuality(): Quality {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'low' ? 'low' : 'high';
  } catch { return 'high'; }
}

export function saveQuality(q: Quality): void {
  try { localStorage.setItem(KEY, q); } catch { /* storage blocked: the setting simply is not remembered */ }
}

/** True when a full window of frame times has a median above 25 ms (a single spike does not count). */
export function shouldFallBack(frameMs: number[]): boolean {
  if (frameMs.length < SAMPLES) return false;
  const s = frameMs.slice(-SAMPLES).sort((a, b) => a - b);
  return s[Math.floor(SAMPLES / 2)]! > SLOW_MS;
}
