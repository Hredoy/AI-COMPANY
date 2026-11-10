let hovering = 0;

/** Pointer cursor while the mouse is over any person. Counts enters and leaves so sliding from one person to the next never sticks or flickers. */
export function hoverCursor(over: boolean): void {
  hovering = Math.max(0, hovering + (over ? 1 : -1));
  document.body.style.cursor = hovering > 0 ? 'pointer' : '';
}

/** Back to normal no matter what (the scene was torn down while someone was hovered). */
export function resetCursor(): void {
  hovering = 0;
  document.body.style.cursor = '';
}
