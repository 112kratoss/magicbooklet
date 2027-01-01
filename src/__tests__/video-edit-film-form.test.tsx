import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EditFilmDesk, FilmForm, TakeRow } from '@/app/create-edit/EditFilm';
import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import { FILM_BEGINS_ON, FILM_LAST_PICTURE } from '@/lib/video-edit-film-references';
import { createEditFilming, type FilmPlace } from '@/lib/video-edit-filming-run';
import { replaceShot } from '@/lib/video-edit-ops';
import { createEditStudio } from '@/lib/video-edit-studio';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { clip, creationId, editOf } from './video-edit-test-support';

/** What the site answers: how the clip was filmed, and by what. */
const site = vi.hoisted(() => ({ model: '', prompt: '', bundle: null as unknown, reads: 0, room: null as unknown }));
const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const words = VIDEO_EDIT_WORDS.ai;

vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ session: null, credits: 10_000 }) }));
vi.mock('@/lib/generation-model-client', async (original) => ({
  ...(await original<typeof import('@/lib/generation-model-client')>()),
  useWebGenerationModelCatalog: () => ({ catalog, summaries: catalog.models, ensureDetails() {}, refetch() {}, error: null }),
}));
vi.mock('@/lib/use-remix-source-read', () => ({
  readRemixSource: async () => {
    site.reads += 1;
    if (!site.bundle) throw new Error('offline');
    return site.bundle;
  },
}));
vi.mock('@/lib/use-creator-quote', () => ({
  useCreatorQuote: (request: unknown) => (request
    ? { status: 'ready', quote: quoteGenerationModel(request as never, catalog as never), error: null, key: JSON.stringify(request) }
    : { status: 'idle', quote: null, error: null, key: null }),
}));
vi.mock('@/lib/use-video-edit', async () => {
  const { useSyncExternalStore } = await import('react');
  type Room = { studio: ReturnType<typeof createEditStudio>; filming: ReturnType<typeof createEditFilming> };
  const room = () => site.room as Room;
  return {
    useEditDoc: () => useSyncExternalStore(room().studio.subscribe, () => room().studio.getState().doc),
    useEditFilming: () => useSyncExternalStore(room().filming.subscribe, room().filming.getState),
    useEditListed: () => ({ model: site.model, prompt: site.prompt }),
    useEditRoom: room,
    useEditSource: () => ({ state: 'ready', url: 'blob:clip', width: 720, height: 1280, seconds: 5 }),
  };
});

const pictures = (count: number, lost: number[] = []) => Array.from({ length: count }, (_, at) => ({
  id: `el-${at + 1}`, displayName: `Picture ${at + 1}`, handle: `@picture_${at + 1}`, url: lost.includes(at + 1) ? null : `https://media.example.supabase.co/${at + 1}.png`, storagePath: `generation_inputs/user-1/${at + 1}.png`,
}));
const filmedWith = (elements: unknown[], { video = {}, settings = { resolution: '720P', aspectRatio: '9:16' } }: { video?: object; settings?: object } = {}) => ({
  generation: { id: 'g', title: '', prompt: site.prompt, category: 'video', model: site.model }, result: null, workflowSettings: settings, restoreIssues: [],
  inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements, ...video } },
});

type Sent = { modelId: string; prompt: string; expectedCostCredits?: number; sourceGenerationId?: string; settings: Record<string, unknown>; inputs: Array<{ slot: string; handle?: string }> };
async function open({ bundle, kind = 'take', model = 'happywan', prompt = 'They fight on the roof.', again = false }: { bundle: () => unknown; kind?: 'take' | 'next'; model?: string; prompt?: string; again?: boolean }) {
  Object.assign(site, { model, prompt, reads: 0 });
  site.bundle = bundle();
  const studio = createEditStudio(editOf(5, 5));
  const sent: Sent[] = [];
  const filming = createEditFilming({
    studio, sources: { settled: async () => ({ state: 'ready', url: 'x', width: 720, height: 1280, seconds: 5, file: new Blob() }) } as never,
    picture: async () => new Blob(['x']), upload: async () => ({ url: 'https://media.example.supabase.co/start.png', storagePath: 'uploads/user-1/start.png' }),
    send: async (run) => {
      sent.push(run as never);
      return { ok: true, creationId: creationId(40) };
    },
    started: () => {}, newKey: () => 'key',
  });
  site.room = { studio, filming };
  const shot = studio.getState().doc.shots[0]!;
  const instead = again ? studio.getState().doc.shots[1]! : null;
  const place: FilmPlace = { kind, shotId: shot.id, nextId: null, ...(instead ? { insteadOf: instead.id } : {}) };
  const view = render(<EditFilmDesk><TakeRow shot={shot} onOpen={() => {}} /><FilmForm place={place} shot={shot} next={null} instead={instead} /></EditFilmDesk>);
  await act(async () => {});
  return { studio, sent, shot, view };
}
const button = () => screen.getByRole('button', { name: /^Film it/u });
const along = () => within(screen.getByRole('group', { name: words.ownPictures })).getAllByRole('button');
const from = () => screen.getByLabelText(words.from);
const handles = (run: Sent | undefined) => run?.inputs.map(({ slot, handle }) => handle ?? slot);

afterEach(() => {
  vi.useRealTimers();
});

describe('filming a shot again with what it was filmed with', () => {
  it('sends the pictures it shows at the price it shows, however long it stood open, and reads nothing on the way', async () => {
    const clock = vi.spyOn(Date, 'now');
    try {
      const { sent, shot } = await open({ bundle: () => filmedWith(pictures(3)) });
      expect(along()).toHaveLength(3);
      // By now a read would bring one picture less.
      site.bundle = filmedWith(pictures(3, [3]));
      clock.mockReturnValue(Date.now() + 40 * 60_000);
      const price = Number(/\d+/u.exec(button().textContent ?? '')![0]);
      fireEvent.click(button());
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(handles(sent[0])).toEqual(['@picture_1', '@picture_2', '@picture_3']);
      expect(sent[0]!.expectedCostCredits).toBe(price);
      expect(sent[0]!.sourceGenerationId).toBe((shot.source as { id: string }).id);
      expect(site.reads).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('lets one picture stay out, and sends the rest', async () => {
    const { sent } = await open({ bundle: () => filmedWith(pictures(2)) });
    fireEvent.click(along()[0]!);
    expect(along().map((tile) => tile.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    fireEvent.click(button());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(handles(sent[0])).toEqual(['@picture_2']);
  });

  it('is filmed from its first picture where the last one is left out', async () => {
    await open({ bundle: () => filmedWith(pictures(1)) });
    fireEvent.click(along()[0]!);
    expect(from()).toHaveValue('first');
  });

  it('says which name has nothing to go by before the press, and lets nothing go until it is out', async () => {
    const { sent } = await open({ bundle: () => filmedWith(pictures(2)), prompt: '@picture_1 fights on the roof.' });
    expect(button()).toBeEnabled();
    fireEvent.change(from(), { target: { value: 'first' } });
    expect(screen.getByText(words.unsent(['@picture_1']))).toBeInTheDocument();
    expect(button()).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'She fights on the roof.' } });
    fireEvent.click(button());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.prompt).toBe('She fights on the roof.');
  });

  it('says what does not go, also where none of its pictures can', async () => {
    const first = await open({ bundle: () => filmedWith(pictures(2, [1, 2]), { video: { referenceVideos: [{ kind: 'video', url: 'x' }] } }) });
    expect(screen.getByText(words.ownLost(2))).toBeInTheDocument();
    expect(screen.getByText(words.ownOthers)).toBeInTheDocument();
    first.view.unmount();
    const second = await open({ bundle: () => null });
    expect(screen.getByText(words.ownUnknown)).toBeInTheDocument();
    // The row beside the shot says what the form would ask.
    expect(screen.getByRole('button', { name: /^New take.+credits/u })).toBeInTheDocument();
    second.view.unmount();
    await open({ bundle: () => null, kind: 'next' });
    expect(screen.getByText(words.nextUnknown)).toBeInTheDocument();
  });

  it('keeps the words of one clip from the one put in its place', async () => {
    const { studio, shot, view } = await open({ bundle: () => filmedWith(pictures(1)) });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Words for the first clip.' } });
    const form = (key: string, of: typeof shot) => <EditFilmDesk><FilmForm key={key} place={{ kind: 'take', shotId: shot.id, nextId: null }} shot={of} next={null} /></EditFilmDesk>;
    act(() => void studio.change((doc) => replaceShot(doc, shot.id, clip(50))));
    view.rerender(form('other', studio.getState().doc.shots[0]!));
    await act(async () => {});
    expect(screen.getByRole('textbox')).toHaveValue('They fight on the roof.');
  });
});

describe('going on from a shot with what it was filmed with', () => {
  it('films one that failed as it was asked: its own words in the field, and its pictures along', async () => {
    const { sent } = await open({ kind: 'next', again: true, bundle: () => filmedWith(pictures(2)), prompt: `@picture_1 lands and turns.\n\n${FILM_BEGINS_ON}` });
    expect(screen.getByRole('textbox')).toHaveValue('@picture_1 lands and turns.');
    expect(screen.getByRole('switch', { name: words.along })).toBeChecked();
    fireEvent.click(button());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.prompt).toBe(`@picture_1 lands and turns.\n\n${FILM_BEGINS_ON}`);
    expect(handles(sent[0])).toEqual([FILM_LAST_PICTURE, '@picture_1', '@picture_2']);
  });

  it('is as sharp as the clip it goes on from, and as was chosen before', async () => {
    const { sent } = await open({ kind: 'next', bundle: () => filmedWith(pictures(1), { settings: { resolution: '1080P' } }) });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'He lands.' } });
    fireEvent.click(screen.getByRole('switch', { name: words.along }));
    await act(async () => {});
    fireEvent.click(button());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ modelId: 'happywan', settings: { resolution: '1080P' } });
  });
});
