/**
 * Has a voice or a sound made and puts it in the edit: sent at the price that was shown, and on the row at
 * once, still being made. How a start is paid for once, whatever answer comes, is video-edit-starts.ts.
 */
import { editSoundName, editSoundRoom, type EditSoundAsk, type EditSoundPrices, type EditVoiceName } from './video-edit-made-sounds';
import { addSound, replaceSound, type NewSound, type VideoEditChange } from './video-edit-ops';
import type { VideoEditDoc } from './video-edit-doc';
import { NOBODY, createEditStarts, type EditStarts, type StartAnswer, type StartKeeper, type StartOutcome, type StartState, type StartTrouble } from './video-edit-starts';
import { sameSelection, type EditSelection, type EditStudio } from './video-edit-studio';

/** Where a sound goes: at a moment of the film, or in the place of one that is there. */
export interface SoundPlace {
  time: number;
  insteadOf?: string;
}

export interface MakingState extends StartState<SoundPlace, StartTrouble> {
  /** Null while they are read, and `failed` where they did not come. */
  prices: EditSoundPrices | 'failed' | null;
}

/** What is sent for one sound. */
export interface SoundSent {
  ask: EditSoundAsk;
  shownCredits: number;
}

export interface EditMaking extends Pick<EditStarts<SoundPlace, unknown, StartTrouble>, 'subscribe' | 'again' | 'leave' | 'forget' | 'settled' | 'letGo'> {
  getState(): MakingState;
  /** Resolves true once the sound is in the edit. */
  make(place: SoundPlace, ask: EditSoundAsk, shownCredits: number): Promise<boolean>;
  /** Reads what sounds cost, once for as long as the edit is open. `again` reads them anew. */
  readPrices(again?: boolean): void;
  /** What was typed and chosen for a place, kept while the edit is open: a dialog put away loses nothing. */
  draftOf(place: SoundPlace): SoundDraft;
  keepDraft(place: SoundPlace, draft: SoundDraft): void;
  /** Whether anything was written for a place since what stood there was sent: that is for the next one. */
  wroteOn(place: SoundPlace): boolean;
}

/** Null where nothing was typed or chosen yet. */
export interface SoundDraft {
  voice: string | null;
  effect: string | null;
  speaker: EditVoiceName | null;
}
const EMPTY_DRAFT: SoundDraft = { voice: null, effect: null, speaker: null };
const draftKey = ({ insteadOf }: SoundPlace): string => insteadOf ?? 'new';

export interface MakingDeps {
  studio: EditStudio;
  prices: () => Promise<EditSoundPrices | null>;
  send: (ask: EditSoundAsk, shownCredits: number, key: string) => Promise<StartAnswer>;
  started: (outcome: StartOutcome) => void;
  newKey: () => string;
  /** Whether somebody is writing in a field of the page behind the dialog: nothing is chosen from under them. */
  isWriting?: () => boolean;
  keeper?: StartKeeper<SoundPlace, SoundSent>;
}

const soundOf = (ask: EditSoundAsk, creationId: string): NewSound => ({
  role: ask.kind, source: { kind: 'creation', id: creationId }, name: editSoundName(ask), seconds: editSoundRoom(ask), ...(ask.kind === 'voice' ? { speaker: ask.voice } : {}),
});

/** Puts a sound where it was asked for: at its moment, where the one it was to replace was taken out meanwhile. */
function placeSound(doc: VideoEditDoc, { time, insteadOf }: SoundPlace, sound: NewSound): VideoEditChange {
  return insteadOf && doc.sounds.some(({ id }) => id === insteadOf) ? replaceSound(doc, insteadOf, sound) : addSound(doc, time, sound);
}

export function createEditMaking({ studio, prices: read, send, started, newKey, isWriting = () => false, keeper }: MakingDeps): EditMaking {
  /** What was chosen at the press. The new sound is chosen in its place only where the person still stands there. */
  let stood: EditSelection = null;
  const starts = createEditStarts<SoundPlace, SoundSent>({
    send: ({ ask, shownCredits }, key) => send(ask, shownCredits, key),
    put(place, { ask }, creationId) {
      const { selection } = studio.getState();
      const stays = !sameSelection(stood, selection) || isWriting();
      return studio.change((doc) => placeSound(doc, place, soundOf(ask, creationId)), stays ? { select: selection } : {});
    },
    started,
    newKey,
    keeper,
  });
  let state: MakingState = { ...starts.getState(), prices: null };
  let reading = false;
  const drafts = new Map<string, SoundDraft>();
  const sent = new Map<string, SoundDraft | undefined>();
  const listeners = new Set<() => void>();
  const show = (prices: MakingState['prices']) => {
    state = { ...starts.getState(), prices };
    for (const listener of listeners) listener();
  };
  starts.subscribe(() => show(state.prices));

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    make(place, ask, shownCredits) {
      if (!starts.getState().starting) stood = studio.getState().selection;
      sent.set(draftKey(place), drafts.get(draftKey(place)));
      return starts.start(place, async () => {
        const fits = placeSound(studio.getState().doc, place, soundOf(ask, NOBODY));
        return fits.ok ? { run: { ask, shownCredits } } : { trouble: { why: 'room', refusal: fits.why } };
      });
    },
    again() {
      if (!starts.getState().starting) stood = studio.getState().selection;
      return starts.again();
    },
    leave: starts.leave,
    settled: starts.settled,
    forget: starts.forget,
    letGo: starts.letGo,
    readPrices(again = false) {
      if (reading || (!again && state.prices !== null && state.prices !== 'failed')) return;
      reading = true;
      if (state.prices !== null) show(null);
      void read().catch(() => null).then((prices) => {
        reading = false;
        show(prices ?? 'failed');
      });
    },
    draftOf: (place) => drafts.get(draftKey(place)) ?? EMPTY_DRAFT,
    keepDraft: (place, draft) => void drafts.set(draftKey(place), draft),
    wroteOn: (place) => drafts.get(draftKey(place)) !== sent.get(draftKey(place)),
  };
}
