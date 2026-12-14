/**
 * A media position as a player writes it: 0:06, 1:05, 1:02:03. Whole seconds,
 * rounded down, so the time never reads ahead of the picture. Anything that is
 * not a finite position, such as a length the element does not know yet, reads
 * 0:00 rather than NaN:NaN.
 */
export function formatMediaTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const paddedSeconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${paddedSeconds}`
    : `${minutes}:${paddedSeconds}`;
}
