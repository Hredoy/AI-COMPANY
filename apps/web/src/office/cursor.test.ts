import { afterEach, describe, expect, it } from 'vitest';
import { hoverCursor, resetCursor } from './cursor';

afterEach(() => { document.body.style.cursor = ''; });

describe('hover cursor', () => {
  it('is a pointer while the pointer is over a person and normal otherwise', () => {
    hoverCursor(true);
    expect(document.body.style.cursor).toBe('pointer');
    hoverCursor(false);
    expect(document.body.style.cursor).toBe('');
  });

  it('is a plain on/off state: repeating it, or an extra "off", never leaves it stuck', () => {
    hoverCursor(true);
    hoverCursor(true);
    hoverCursor(false); // one "off" is enough, however many "on" came before (an object removed while hovered sends no "off")
    expect(document.body.style.cursor).toBe('');
    hoverCursor(false);
    expect(document.body.style.cursor).toBe('');
  });

  it('resetCursor clears it (the pointer left the scene, or the office was left)', () => {
    hoverCursor(true);
    resetCursor();
    expect(document.body.style.cursor).toBe('');
  });
});