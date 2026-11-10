/** Pointer cursor while the mouse is over a person. A plain on/off state set from what the pointer is over right now. */
export function hoverCursor(over: boolean): void {
  document.body.style.cursor = over ? 'pointer' : '';
}

/** Back to normal (the pointer left the scene, or the office was left). */
export function resetCursor(): void {
  document.body.style.cursor = '';
}