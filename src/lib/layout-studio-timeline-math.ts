// The arithmetic of the layout studio's timeline: frames, the timecode, where the playhead sits.
// Pure, so the transport and the scrubber agree by sharing it.

/** The time of the frame nearest `time`, held to the shot. */
export function snapToFrame(time: number, fps: number, duration: number): number {
  if (!(fps > 0) || !(duration > 0) || !Number.isFinite(time)) return 0;
  const frame = Math.round(Math.min(Math.max(time, 0), duration) * fps);
  return Math.min(frame / fps, duration);
}

/** `time` moved by whole frames, held to the shot. */
export function stepFrames(time: number, frames: number, fps: number, duration: number): number {
  if (!(fps > 0)) return 0;
  return snapToFrame(Math.round(time * fps) / fps + frames / fps, fps, duration);
}

/** How far along the shot `time` is, from 0 to 1. */
export function timeFraction(time: number, duration: number): number {
  if (!(duration > 0) || !Number.isFinite(time)) return 0;
  return Math.min(Math.max(time / duration, 0), 1);
}

/** Minutes, seconds and tenths, as the timeline shows a time: "00:02.4". */
export function formatTimecode(time: number): string {
  const tenths = Math.floor(Math.max(Number.isFinite(time) ? time : 0, 0) * 10 + 1e-6);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}

/** The scrubber's range step: one frame. */
export function frameStep(fps: number): number {
  return fps > 0 ? 1 / fps : 1 / 24;
}
