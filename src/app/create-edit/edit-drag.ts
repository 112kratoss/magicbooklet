import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Follows a press until it is let go, wherever the hand goes. `move` hears how far it is from where it
 * began; `end` hears whether it ever moved, so a press that stayed put is a press and not a drag.
 */
export function followPointer(event: ReactPointerEvent<HTMLElement>, { move, end, slack = 4 }: {
  move: (dx: number, dy: number, event: PointerEvent) => void;
  end: (moved: boolean) => void;
  /** Pixels a hand may shake before it is a drag. */
  slack?: number;
}): void {
  if (event.button !== 0) return;
  const { pointerId, clientX, clientY, currentTarget } = event;
  let moved = false;
  const onMove = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    const dx = next.clientX - clientX;
    const dy = next.clientY - clientY;
    if (!moved && Math.hypot(dx, dy) < slack) return;
    moved = true;
    move(dx, dy, next);
  };
  const onEnd = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
    end(moved);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
  if (currentTarget.setPointerCapture) currentTarget.setPointerCapture(pointerId);
}
