// What a key or a button does to the studio: the transport's commands, which move the clock and
// the view, and the editing ones, which are the same calls the panels' buttons make. Beside the
// store, not in the page component: the timeline and the page both run these, and a module that
// exports a function beside a component makes Fast Refresh reload the whole page on every edit.
import type { LayoutStudioController } from './layout-studio-controller';
import type { LayoutStudioCommand } from './layout-studio-keymap';
import { clampToShot, layoutExportIsDrawing, shotDuration, shotFps, type LayoutStudioStore } from './layout-studio-store';
import { snapToFrame, stepFrames } from './layout-studio-timeline-math';

export type LayoutStudioTransportCommand = Extract<
  LayoutStudioCommand,
  { kind: 'togglePlay' | 'stepFrames' | 'stepSeconds' | 'toStart' | 'toEnd' | 'toggleCameraView' }
>;
export type LayoutStudioEditCommand = Exclude<LayoutStudioCommand, LayoutStudioTransportCommand | { kind: 'openHelp' }>;

export function isLayoutStudioTransportCommand(command: LayoutStudioCommand): command is LayoutStudioTransportCommand {
  return ['togglePlay', 'stepFrames', 'stepSeconds', 'toStart', 'toEnd', 'toggleCameraView'].includes(command.kind);
}

/** Runs a transport command against the store. The one place the clock is moved from the page. */
export function runLayoutStudioCommand(store: LayoutStudioStore, command: LayoutStudioTransportCommand): void {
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

/** Runs a key's editing command: the same calls the panels' buttons make. */
export function runLayoutStudioEdit({ store, controller }: { store: LayoutStudioStore; controller: LayoutStudioController }, command: LayoutStudioEditCommand): void {
  const state = store.getState();
  // Deliver's view is the clip: nothing in it is picked up, dragged or removed. Undo, redo and
  // the way to another step stay, except while a clip is being drawn: the controller turns those
  // down then, and says why.
  if (state.mode === 'deliver' && !['undo', 'redo', 'mode'].includes(command.kind)) return;
  if (layoutExportIsDrawing(state) && !['undo', 'redo', 'mode'].includes(command.kind)) return;
  switch (command.kind) {
    case 'undo':
      controller.undo();
      return;
    case 'redo':
      controller.redo();
      return;
    case 'duplicate':
      controller.duplicateSelected();
      return;
    case 'remove':
      // A key pressed with nothing selected is a slip, not a request to be told off for.
      if (state.selection) controller.removeSelected();
      return;
    case 'gizmo':
      store.setState({ gizmo: command.gizmo });
      return;
    case 'toggleMarkTool':
      store.setState(state.tool?.kind === 'mark' ? { tool: null } : { tool: { kind: 'mark' }, mode: 'shoot' });
      return;
    case 'mode':
      controller.enterMode(command.mode);
      return;
    case 'letGo':
      store.setState(state.tool ? { tool: null } : { selection: null });
      return;
  }
}
