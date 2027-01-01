'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';

import type { LayoutStart } from './layout-list';
import type { LayoutStudioController } from './layout-studio-controller';
import type { LayoutAgentExport } from './layout-studio-agent-export';
import type { LayoutDeliver } from './layout-studio-deliver';
import type { LayoutStudioModal } from './layout-studio-modal';
import type { LayoutStudioPictures } from './layout-studio-pictures';
import type { LayoutStudioAssistant } from './layout-studio-assistant';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import type { LayoutStudioState, LayoutStudioStore } from './layout-studio-store';

const LayoutStudioContext = createContext<LayoutStudioStore | null>(null);

export const LayoutStudioProvider = LayoutStudioContext.Provider;

export function useLayoutStudioStore(): LayoutStudioStore {
  const store = useContext(LayoutStudioContext);
  if (!store) throw new Error('useLayoutStudioStore is used outside the layout studio.');
  return store;
}

/**
 * One slice of the studio's state. The component renders again only when its slice changes, so a
 * selector must return a value that is the same (by `Object.is`) while nothing it reads has changed:
 * a field of the state, or something worked out from fields into a string, number or boolean. Never
 * select `time`: it changes every frame while a shot plays (layout-studio-store.ts).
 */
export function useLayoutStudio<Slice>(selector: (state: LayoutStudioState) => Slice): Slice {
  const store = useLayoutStudioStore();
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}

/** What changes a layout and what stores it. Panels call these; none of them writes the document. */
export interface LayoutStudioActions {
  controller: LayoutStudioController;
  saves: LayoutSaveCoordinator;
  deliver: LayoutDeliver;
  /** Makes the clips an agent asks for. Absent where a panel is drawn by itself. */
  agentExport?: Pick<LayoutAgentExport, 'stop'>;
  /** What a new layout began as: the sample or a blank one. Null or absent for a stored layout. */
  start?: LayoutStart | null;
  /**
   * Leaves the studio by `navigate`, a way out that is not a link's own (the bar's, once what is
   * unsaved was sent). Where leaving would lose work the studio asks first, and `navigate` runs
   * only on a yes. Absent where nothing guards the page: the caller navigates.
   */
  leaveStudio?: (navigate: () => void) => void;
  /** The chat assistant, where the studio offers it. */
  assistant?: LayoutStudioAssistant;
  /** The transform the keyboard holds (G, R, S). Absent where a panel is drawn by itself. */
  modal?: LayoutStudioModal;
  /** The creator's own pictures, for the looks. Absent where a panel is drawn by itself. */
  pictures?: LayoutStudioPictures;
}

const LayoutStudioActionsContext = createContext<LayoutStudioActions | null>(null);

export const LayoutStudioActionsProvider = LayoutStudioActionsContext.Provider;

export function useLayoutStudioActions(): LayoutStudioActions {
  const actions = useContext(LayoutStudioActionsContext);
  if (!actions) throw new Error('useLayoutStudioActions is used outside the layout studio.');
  return actions;
}
