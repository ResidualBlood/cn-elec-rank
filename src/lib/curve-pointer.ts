export function curvePointerIntent(dx: number, dy: number, pointerType: string): 'waiting' | 'dragging' | 'cancelled' {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);
  if (vertical > 8 && vertical > horizontal) return 'cancelled';
  if (horizontal < (pointerType === 'mouse' ? 5 : 7) || horizontal < vertical) return 'waiting';
  return 'dragging';
}
