'use client';

import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';

import type { LayoutSessionFetch } from './layout-session-fetch';
import type { EditApi } from './video-edit-api';
import { sourceKey, type VideoEditDoc, type VideoEditSource } from './video-edit-doc';
import type { EditFiles } from './video-edit-files';
import type { EditFilming, FilmState } from './video-edit-filming-run';
import type { EditCreation, EditLibrary } from './video-edit-library';
import type { EditFileOf } from './video-edit-media';
import type { EditPlayer, EditPlayerState } from './video-edit-player';
import type { EditSaves, EditSaveState } from './video-edit-saves';
import type { EditMaking, MakingState } from './video-edit-sound-run';
import type { EditSources, EditSourceState } from './video-edit-sources';
import type { EditStrips } from './video-edit-strips';
import type { EditStudio, EditStudioState } from './video-edit-studio';
import { planVideoEdit, type VideoEditPlan } from './video-edit-time';

/** Everything an open edit is made of, one of each for as long as it is open. */
export interface EditRoom {
  id: string;
  studio: EditStudio;
  saves: EditSaves;
  player: EditPlayer;
  sources: EditSources;
  strips: EditStrips;
  library: EditLibrary;
  files: EditFiles;
  filming: EditFilming;
  making: EditMaking;
  api: EditApi;
  requests: LayoutSessionFetch;
  /** The page's own family of letters, by the name its stylesheet gives it: what words are drawn in. */
  siteFamily: string;
  /** A document from before its clips were read, with what has been read of them since: how long each is, and the film's rate. */
  known(doc: VideoEditDoc): VideoEditDoc;
  /** Its creator was asked, and leaves without what is not saved: nothing is said of that again, but where to find what was paid for. */
  leaveUnsaved(): void;
  /** The decoders and the encoder, fetched when something first needs them. */
  media: () => Promise<typeof import('./video-edit-media')>;
}

/** The files the page already holds, for whatever reads the edit. */
export const fileOfRoom = ({ sources }: Pick<EditRoom, 'sources'>): EditFileOf => (source) => {
  const state = sources.get(source);
  return state.state === 'ready' ? { file: state.file, url: state.url, width: state.width, height: state.height } : null;
};

const EditRoomContext = createContext<EditRoom | null>(null);
export const EditRoomProvider = EditRoomContext.Provider;

export function useEditRoom(): EditRoom {
  const room = useContext(EditRoomContext);
  if (!room) throw new Error('useEditRoom is used outside an open edit.');
  return room;
}

/** One slice of the open edit: it must be the same value while nothing it reads has changed. */
export function useEditStudio<Slice>(selector: (state: EditStudioState) => Slice): Slice {
  const { studio } = useEditRoom();
  return useSyncExternalStore(studio.subscribe, () => selector(studio.getState()), () => selector(studio.getState()));
}

export const useEditDoc = (): VideoEditDoc => useEditStudio((state) => state.doc);

/** Where everything stands in time. Worked out once for each document, whoever asks. */
const plans = new WeakMap<VideoEditDoc, VideoEditPlan>();
export function editPlanOf(doc: VideoEditDoc): VideoEditPlan {
  let plan = plans.get(doc);
  if (!plan) {
    plan = planVideoEdit(doc);
    plans.set(doc, plan);
  }
  return plan;
}
export const useEditPlan = (): VideoEditPlan => editPlanOf(useEditDoc());

export function useEditPlayer<Slice>(selector: (state: EditPlayerState) => Slice): Slice {
  const { player } = useEditRoom();
  return useSyncExternalStore(player.subscribe, () => selector(player.getState()), () => selector(player.getState()));
}

export function useEditSaveState(): EditSaveState {
  const { saves } = useEditRoom();
  return useSyncExternalStore(saves.subscribe, saves.getState, saves.getState);
}

/** What is known of a source, and again whenever that changes. */
export function useEditSource(source: VideoEditSource): EditSourceState {
  const { sources } = useEditRoom();
  const key = sourceKey(source);
  const subscribe = useMemo(() => (listener: () => void) => sources.subscribe((changed) => {
    if (changed === key) listener();
  }), [sources, key]);
  return useSyncExternalStore(subscribe, () => sources.get(source), () => sources.get(source));
}

/** What the library says of a creation, without fetching its file. Undefined until it has answered, and while there is none to ask of. */
export function useEditListed(id: string | null): EditCreation | null | undefined {
  const { sources } = useEditRoom();
  const subscribe = useMemo(() => (listener: () => void) => sources.subscribe((changed) => {
    if (changed === id) listener();
  }), [sources, id]);
  const read = () => (id === null ? undefined : sources.listed(id));
  return useSyncExternalStore(subscribe, read, read);
}

export function useEditFilming(): FilmState {
  const { filming } = useEditRoom();
  return useSyncExternalStore(filming.subscribe, filming.getState, filming.getState);
}

export function useEditMaking(): MakingState {
  const { making } = useEditRoom();
  return useSyncExternalStore(making.subscribe, making.getState, making.getState);
}

/** Changes whenever a strip was made, so what is drawn from one is drawn again. */
export function useEditStripsVersion(): number {
  const { strips } = useEditRoom();
  return useSyncExternalStore(strips.subscribe, strips.version, strips.version);
}
