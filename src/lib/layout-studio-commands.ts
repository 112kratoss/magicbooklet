// What a key or a button of the transport does to the studio's clock and view. Beside the store,
// not in the page component: the timeline and the page both run these, and a module that exports a
// function beside a component makes Fast Refresh reload the whole page on every edit to it.
import type { LayoutStudioCommand } from './layout-studio-keymap';
import { clampToShot, shotDuration, shotFps, type LayoutStudioStore } from './layout-studio-store';
import { snapToFrame, stepFrames } from './layout-studio-timeline-math';

/** Runs a transport command against the store. The one place the clock is moved from the page. */
export function runLayoutStudioCommand(store: LayoutStudioStore, command: Exclude<LayoutStudioCommand, { kind: 'openHelp' }>): void {
  const state = store.getState();
  const duration = shotDuration(state);
  const fps = shotFps(state);
  switch (command.kind) {
    case 'togglePlay':
      // Play from the end starts the shot again.
      store.setState(
        state.playing ? { playing: false } : { playing: true, time: state.time >= duration ? 0 : state.time },
      );
      return;
    case 'stepFrames':
      store.setState({ playing: false, time: stepFrames(state.time, command.frames, fps, duration) });
      return;
    case 'stepSeconds':
      store.setState({ playing: false, time: snapToFrame(clampToShot(state, state.time + command.seconds), fps, duration) });
      return;
    case 'toStart':
      store.setState({ playing: false, time: 0 });
      return;
    case 'toEnd':
      store.setState({ playing: false, time: duration });
      return;
    case 'toggleCameraView':
      store.setState({ lookThrough: !state.lookThrough });
      return;
  }
}
