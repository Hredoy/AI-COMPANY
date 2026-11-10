import { afterEach, describe, expect, it } from 'vitest';
import { hoverCursor, resetCursor } from './cursor';

afterEach(() => { document.body.style.cursor = ''; });

describe('hover cursor', () => {
  it('shows a pointer over a person and goes back to the normal cursor off them', () => {
    hoverCursor(true);
    expect(document.body.style.cursor).toBe('pointer');
    hoverCursor(false);
    expect(document.body.style.cursor).toBe('');
  });

  it('two people hovered at once (the pointer slides from one to the next) never leave the cursor stuck', () => {
    hoverCursor(true); // enter A
    hoverCursor(true); // enter B
    hoverCursor(false); // leave A
    expect(document.body.style.cursor).toBe('pointer'); // still over B
    hoverCursor(false); // leave B
    expect(document.body.style.cursor).toBe('');
  });

  it('resetCursor clears it whatever the count (for example when the scene is torn down while hovering)', () => {
    hoverCursor(true);
    hoverCursor(true);
    resetCursor();
    expect(document.body.style.cursor).toBe('');
    hoverCursor(true);
    hoverCursor(false);
    expect(document.body.style.cursor).toBe(''); // the count started again from zero
  });

  it('an extra "leave" never makes the count negative', () => {
    hoverCursor(false);
    hoverCursor(false);
    hoverCursor(true);
    expect(document.body.style.cursor).toBe('pointer');
  });
});
