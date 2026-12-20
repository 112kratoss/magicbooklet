// Every word Layout Studio shows or says to a creator, in one place, so a change of wording is one
// edit and a reviewer reads them together. No other studio file holds a sentence of its own.
import { formatTimecode } from './layout-studio-timeline-math';

export const LAYOUT_STUDIO_NAME = 'Layout Studio';

export const LAYOUT_STUDIO_WORDS = {
  pageTitle: LAYOUT_STUDIO_NAME,
  pageDescription: 'Block a shot in 3D and export a layout clip a video model follows.',

  /** While the studio's code is on its way. Read by a screen reader; the placeholder draws no words. */
  loading: 'Loading Layout Studio',

  loadFailed: {
    title: 'Layout Studio did not load',
    body: 'Check your connection, then try again.',
    retry: 'Try again',
  },

  viewFailed: {
    title: 'The 3D view could not start',
    body: 'This browser did not give the page a 3D canvas. Close other tabs that draw 3D, or open Layout Studio in Chrome or Edge on a computer.',
    retry: 'Reload the 3D view',
  },

  /** Approved 2026-12-20. */
  smallScreen: {
    title: 'Layout Studio needs a larger screen',
    body: 'Open it on a laptop or desktop.',
  },

  /** Approved 2026-12-20, for the export step. */
  noEncoder: {
    title: "This browser can't make the clip",
    body: 'Open Layout Studio in Chrome or Edge on a computer.',
  },

  /** Approved 2026-12-20, for a save that found a newer copy. */
  changedElsewhere: {
    title: 'This layout was changed somewhere else.',
    loadNewer: 'Load the newer version',
    keepMine: 'Keep mine as a copy',
  },

  outline: {
    title: 'In this scene',
    camera: 'Camera',
  },

  view: {
    label: '3D view',
    description: 'Drag to look around the scene. Scroll to move closer. Use the timeline to play the shot.',
    whichView: 'View',
    freeView: 'Free view',
    cameraView: 'Camera',
  },

  transport: {
    region: 'Timeline',
    play: 'Play',
    pause: 'Pause',
    toStart: 'Back to the start',
    toEnd: 'To the end',
    previousFrame: 'Back one frame',
    nextFrame: 'Forward one frame',
    loop: 'Loop',
    scrubber: 'Time in the shot',
  },

  help: {
    open: 'Help',
    title: 'Layout Studio',
    close: 'Close',
    intro:
      'Block a shot in grey: where people and things stand, how they move, and how the camera moves. A video model follows the layout clip for camera, positions and timing, and takes the look from your prompt and pictures.',
    shortcutsTitle: 'Keys',
    shortcuts: [
      { keys: 'Space or K', does: 'Play or pause' },
      { keys: '← →', does: 'Back or forward one frame' },
      { keys: 'Shift ← →', does: 'Back or forward one second' },
      { keys: 'Home, End', does: 'Start or end of the shot' },
      { keys: 'C', does: 'Camera or free view' },
      { keys: '?', does: 'Help' },
    ],
    creditTitle: 'Credits',
    /** The credit the vendored engine's licence asks for. The only place its name is shown. */
    credit: 'The 3D engine is based on Blockout by Sam Wasserman (wassermanproductions.com), used under the Apache License 2.0.',
  },
} as const;

/** What a screen reader hears for the scrubber's position: "2.4 seconds of 7". */
export function scrubberValueText(time: number, duration: number): string {
  const round = (value: number): string => String(Math.round(value * 10) / 10);
  return `${round(time)} seconds of ${round(duration)}`;
}

/** The timeline's readout: "00:02.4 / 00:07.0". */
export function timecodeReadout(time: number, duration: number): string {
  return `${formatTimecode(time)} / ${formatTimecode(duration)}`;
}
