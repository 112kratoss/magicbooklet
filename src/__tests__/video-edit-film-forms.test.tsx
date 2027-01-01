import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EditFilmDesk } from '@/app/create-edit/EditFilm';
import EditPanel from '@/app/create-edit/EditPanel';
import { readFeedbackSnapshot, resetFeedbackState } from '@/components/feedback-state';
import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import { EditRoomProvider, type EditRoom } from '@/lib/use-video-edit';
import type { VideoEditSource } from '@/lib/video-edit-doc';
import { createEditFilming } from '@/lib/video-edit-filming-run';
import { addShots, removeItems } from '@/lib/video-edit-ops';
import type { EditSources } from '@/lib/video-edit-sources';
import type { StartAnswer } from '@/lib/video-edit-starts';
import { createEditStudio, type EditStudio } from '@/lib/video-edit-studio';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { clip, creationId, editOf } from './video-edit-test-support';

const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ session: null, credits: 10_000 }) }));
vi.mock('@/lib/generation-model-client', () => ({
  webCatalogStartRequest: (run: unknown) => run,
  useWebGenerationModelCatalog: () => ({ catalog, summaries: catalog.models, ensureDetails() {}, refetch() {}, error: null }),
}));
// How a clip was filmed is not known here: the part between two shots never asks.
vi.mock('@/lib/use-remix-source-read', () => ({ readRemixSource: async () => { throw new Error('offline'); } }));
vi.mock('@/lib/use-creator-quote', () => ({
  useCreatorQuote: (request: unknown) => (request ? { status: 'ready', quote: quoteGenerationModel(request as never, catalog as never), error: null } : { status: 'idle', quote: null, error: null }),
}));

const words = VIDEO_EDIT_WORDS;
const NEW = creationId(20);

/** The panel beside an edit of clips of these lengths, with the edit and the filming themselves, and the site's answer to a start held back until it is given. */
function openPanel(...seconds: number[]) {
  const studio = createEditStudio(editOf(...seconds));
  let sent = 0;
  let give: (answer: StartAnswer) => void = () => {};
  const states = new Map<string, unknown>();
  const ready = { state: 'ready', url: 'blob:x', width: 1280, height: 720, seconds: 8 };
  const stateOf = ({ id }: VideoEditSource) => states.get(id) ?? ready;
  const sources = { get: stateOf, settled: async (source: VideoEditSource) => stateOf(source), listed: () => undefined, subscribe: () => () => {} } as unknown as EditSources;
  const filming = createEditFilming({
    studio,
    sources,
    picture: async () => new Blob(['picture']),
    upload: async () => ({ url: 'https://files.test/start.png', storagePath: 'start.png' }),
    send: () => {
      sent += 1;
      return new Promise((resolve) => (give = resolve));
    },
    started() {},
    newKey: () => `key-${sent}`,
    isWriting: () => document.activeElement instanceof HTMLTextAreaElement,
  });
  const still = { time: 0, playing: false };
  const making = { starting: null, trouble: null };
  const quiet = { subscribe: () => () => {} };
  const room = {
    studio,
    sources,
    filming,
    player: { ...quiet, getState: () => still, seek() {}, play() {}, pause() {} },
    making: { ...quiet, getState: () => making },
    strips: { ...quiet, version: () => 0, holds: () => null, peaks: () => null, pictures: () => null },
  } as unknown as EditRoom;
  render(<EditRoomProvider value={room}><EditFilmDesk><EditPanel onAdd={() => {}} onReplace={() => {}} onReplaceSound={() => {}} /></EditFilmDesk></EditRoomProvider>);
  return {
    studio,
    states,
    /** Presses the button that has the price, and waits until the start is on its way. */
    async send() {
      const before = sent;
      fireEvent.click(screen.getByRole('button', { name: /^Fill the gap/u }));
      await waitFor(() => expect(sent).toBe(before + 1));
    },
    answer: (given: StartAnswer) => act(async () => give(given)),
  };
}

const between = (studio: EditStudio, second: number) => act(() => studio.select({ kind: 'join', id: studio.getState().doc.shots[second].id }));
const openForm = () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${words.shot.film}`, 'u') }));
const field = () => screen.getByRole('textbox', { name: words.ai.gapWhat });
const write = (said: string) => fireEvent.change(field(), { target: { value: said } });
const close = () => fireEvent.click(screen.getByRole('button', { name: words.ai.cancel }));
const clipsOf = (studio: EditStudio) => studio.getState().doc.shots.map(({ source }) => source.id);

/** What was said in passing, and not in the panel. */
const passing = () => readFeedbackSnapshot().toasts.map(({ message }) => message);
beforeEach(() => resetFeedbackState());

describe('the form for the part between two shots, while another shot is on its way', () => {

  it('stays under a hand that writes for another place when the first one lands', async () => {
    const { studio, send, answer } = openPanel(8, 6);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    close();
    // A clip is put between the two meanwhile, and what comes after that one is being written.
    act(() => void studio.change((doc) => addShots(doc, [clip(9)], 1)));
    between(studio, 2);
    openForm();
    expect(field()).toHaveValue('');
    write('She turns');
    await answer({ ok: true, creationId: NEW });
    expect(clipsOf(studio)).toEqual([creationId(1), NEW, creationId(9), creationId(2)]);
    expect(field()).toHaveValue('She turns');
    expect(field()).toHaveFocus();
  });

  it('is put away by its own shot, also where it was closed and opened again', async () => {
    const { studio, send, answer } = openPanel(8, 6);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    close();
    openForm();
    expect(field()).toHaveValue('They leap.');
    act(() => field().blur());
    await answer({ ok: true, creationId: NEW });
    expect(screen.queryByRole('textbox', { name: words.ai.gapWhat })).not.toBeInTheDocument();
  });

  it('stays under a hand that is back in it, before a letter is typed', async () => {
    const { studio, send, answer } = openPanel(8, 6);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    close();
    openForm();
    expect(field()).toHaveFocus();
    await answer({ ok: true, creationId: NEW });
    expect(clipsOf(studio)).toEqual([creationId(1), NEW, creationId(2)]);
    expect(field()).toHaveFocus();
    expect(passing()).toEqual([words.ai.goesOn]);
  });

  it('is put away by its next shot after it had stayed for one, also under somebody who writes in another field', async () => {
    const { studio, send, answer } = openPanel(8, 6);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    write('Then they land.');
    await answer({ ok: true, creationId: NEW });
    await send();
    // Whoever writes keeps what is chosen, so nothing but the shot itself takes the form away.
    const name = document.body.appendChild(document.createElement('textarea'));
    act(() => name.focus());
    await answer({ ok: true, creationId: creationId(21) });
    expect(clipsOf(studio)).toEqual([creationId(1), NEW, creationId(21), creationId(2)]);
    expect(screen.queryByRole('textbox', { name: words.ai.gapWhat })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: words.join.transition })).toBeInTheDocument();
    name.remove();
  });

  it('keeps what was written on with where the form is now: after the shot that came, and not before it', async () => {
    const { studio, send, answer } = openPanel(8, 6);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    write('Then they land.');
    await answer({ ok: true, creationId: NEW });
    expect(clipsOf(studio)).toEqual([creationId(1), NEW, creationId(2)]);
    expect(field()).toHaveValue('Then they land.');
    close();
    openForm();
    expect(field()).toHaveValue('Then they land.');
    between(studio, 1);
    openForm();
    expect(field()).toHaveValue('');

    // Sent in its turn with nothing written since, it is put away like any other.
    between(studio, 2);
    openForm();
    await send();
    act(() => field().blur());
    await answer({ ok: true, creationId: creationId(21) });
    expect(clipsOf(studio)).toEqual([creationId(1), NEW, creationId(21), creationId(2)]);
    expect(screen.queryByRole('textbox', { name: words.ai.gapWhat })).not.toBeInTheDocument();
  });

  it('closes, and is written in, without wiping what went wrong at another place', async () => {
    const { studio, send, answer } = openPanel(8, 6, 5);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    between(studio, 2);
    openForm();
    await answer({ ok: false, why: 'refused', message: 'These words cannot be filmed.' });
    expect(screen.queryByText('These words cannot be filmed.')).not.toBeInTheDocument();
    write('She turns.');
    close();
    between(studio, 1);
    expect(screen.getByText('These words cannot be filmed.')).toBeInTheDocument();
    // Read in its own form, it is said no more once that is put away.
    openForm();
    expect(screen.getByText('These words cannot be filmed.')).toBeInTheDocument();
    close();
    expect(screen.queryByText('These words cannot be filmed.')).not.toBeInTheDocument();
  });

  it('is told in passing of a shot that was not filmed, where that is not said on the screen', async () => {
    const why = 'These words cannot be filmed.';
    const { studio, send, answer } = openPanel(8, 6, 5);
    const ask = async (second: number) => {
      between(studio, second);
      openForm();
      write('They leap.');
      await send();
    };
    // In its own form, and where that was put away: it is read there.
    await ask(1);
    await answer({ ok: false, why: 'refused', message: why });
    await send();
    close();
    await answer({ ok: false, why: 'refused', message: why });
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(passing()).toEqual([]);
    // In another form, whose button comes alive by it.
    openForm();
    await send();
    between(studio, 2);
    openForm();
    await answer({ ok: false, why: 'refused', message: why });
    expect(passing()).toEqual([words.ai.trouble.elsewhere(why)]);
  });

  it('is told of it also where the shot before it was taken out meanwhile', async () => {
    const why = 'These words cannot be filmed.';
    const { studio, send, answer } = openPanel(8, 6, 5);
    between(studio, 2);
    openForm();
    write('They leap.');
    await send();
    close();
    act(() => void studio.change((doc) => removeItems(doc, [doc.shots[1].id])));
    between(studio, 1);
    await answer({ ok: false, why: 'refused', message: why });
    expect(screen.queryByText(why)).not.toBeInTheDocument();
    expect(passing()).toEqual([words.ai.trouble.elsewhere(why)]);
  });

  it('is said to be on its way where its shot will stand, and nowhere else', async () => {
    const { studio, send } = openPanel(8, 6);
    between(studio, 1);
    openForm();
    write('They leap.');
    await send();
    close();
    expect(screen.getByText(words.ai.sending)).toBeInTheDocument();
    act(() => void studio.change((doc) => addShots(doc, [clip(9)], 1)));
    between(studio, 2);
    expect(screen.queryByText(words.ai.sending)).not.toBeInTheDocument();
    between(studio, 1);
    expect(screen.getByText(words.ai.sending)).toBeInTheDocument();
  });
});

describe('a button in the panel that takes itself away as it is pressed', () => {
  // What the test before this one left for the next picture would hand the keyboard over here.
  beforeEach(() => new Promise<void>((drawn) => requestAnimationFrame(() => drawn())));
  /** Pressed with Enter: the button has the keyboard, and is gone. */
  const pressWithKey = async (name: string) => {
    const button = screen.getByRole('button', { name });
    button.focus();
    fireEvent.click(button);
    expect(button).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('complementary')).toHaveFocus());
  };

  it('leaves the keyboard in the panel, and not at the top of the page', async () => {
    const { studio } = openPanel(8, 6, 5);
    between(studio, 1);
    fireEvent.change(screen.getByRole('combobox', { name: words.join.transition }), { target: { value: 'fade' } });
    await pressWithKey(words.join.everywhere);
    openForm();
    await pressWithKey(words.ai.cancel);
    await pressWithKey(words.panel.close);
    expect(studio.getState().selection).toBeNull();
  });

  it('takes it from nothing else that has it', async () => {
    const { studio } = openPanel(8, 6);
    between(studio, 1);
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    fireEvent.click(screen.getByRole('button', { name: words.panel.close }));
    await new Promise((drawn) => requestAnimationFrame(drawn));
    expect(field).toHaveFocus();
    field.remove();
  });
});

describe('what the AI tab says of a shot nothing can be filmed from', () => {
  // jsdom scrolls nothing; the panel goes to its top as a tab is opened.
  beforeEach(() => void (Element.prototype.scrollTo = vi.fn()));
  const openTab = (state: string) => {
    const { studio, states } = openPanel(8, 6);
    const { id, source } = studio.getState().doc.shots[1];
    states.set(source.id, { state });
    act(() => studio.select({ kind: 'shot', id }));
    fireEvent.click(screen.getByRole('tab', { name: words.shot.tabs.ai }));
    return screen.getByRole('tabpanel');
  };

  it('does not call one that is being filmed missing', () => {
    const tab = openTab('filming');
    expect(tab).toHaveTextContent(words.ai.notFilmedYet);
    expect(tab).not.toHaveTextContent(words.ai.notHere);
  });

  it('says of one that is gone that it is not here', () => {
    expect(openTab('gone')).toHaveTextContent(words.ai.notHere);
  });
});
