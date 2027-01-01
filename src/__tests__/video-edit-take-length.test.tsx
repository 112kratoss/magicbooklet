import { fireEvent, render, screen, within } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { EditFilmDesk, FilmForm, gapFormIsOpen, GapRow, TakeRow, useFilmDesk } from '@/app/create-edit/EditFilm';
import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import type { VideoEditShot } from '@/lib/video-edit-doc';
import { trimShot } from '@/lib/video-edit-ops';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { editOf, made } from './video-edit-test-support';

const site = vi.hoisted(() => ({ madeBy: '', long: 0, pictures: 0, settings: {} as Record<string, unknown>, unread: false }));
const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });

vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ session: null, credits: 10_000 }) }));
vi.mock('@/lib/generation-model-client', () => ({
  webCatalogStartRequest: vi.fn(),
  useWebGenerationModelCatalog: () => ({ catalog, summaries: catalog.models, ensureDetails() {}, refetch() {}, error: null }),
}));
vi.mock('@/lib/use-remix-source-read', () => ({
  // How the clip was filmed, as the site answers its creator.
  readRemixSource: async ({ id }: { id: string }) => {
    if (site.unread) throw new Error('offline');
    const elements = Array.from({ length: site.pictures }, (_, at) => ({ id: `el-${at}`, displayName: `Picture ${at + 1}`, handle: `@picture_${at + 1}`, url: `https://media.example.supabase.co/${at}.png` }));
    return { generation: { id, title: '', prompt: '', category: 'video', model: site.madeBy }, result: null, inputs: { video: { referenceMode: site.pictures > 0 ? 'elements' : 'frames', startFrame: null, endFrame: null, elements } }, workflowSettings: site.settings, restoreIssues: [] };
  },
}));
vi.mock('@/lib/use-creator-quote', () => ({
  useCreatorQuote: (request: unknown) => (request ? { status: 'ready', quote: quoteGenerationModel(request as never, catalog as never), error: null } : { status: 'idle', quote: null, error: null }),
}));
vi.mock('@/lib/use-video-edit', () => ({
  useEditDoc: () => editOf(site.long),
  useEditFilming: () => ({ starting: null, trouble: null, fresh: new Map() }),
  useEditListed: () => ({ model: site.madeBy, prompt: 'They fight on the roof.' }),
  useEditRoom: () => ({ filming: { forget() {} } }),
  useEditSource: () => ({ state: 'ready', url: 'blob:x', width: 1280, height: 720, seconds: site.long }),
}));

const words = VIDEO_EDIT_WORDS.ai;
/** The row in the shot's panel and the form it opens, of a shot that this model made this long, all of it used or a part. */
async function draw(madeBy: string, long: number, part?: { in: number; out: number } | null, over: Partial<typeof site> & { kind?: 'take' | 'next' } = {}) {
  const { kind = 'take', ...how } = over;
  Object.assign(site, { madeBy, long, pictures: 0, settings: {}, unread: false }, how);
  const film = editOf(long);
  const [shot] = (part ? made(trimShot(film, film.shots[0].id, part)) : film).shots;
  render(
    <EditFilmDesk>
      <TakeRow shot={shot} onOpen={() => undefined} />
      <FilmForm place={{ kind, shotId: shot.id, nextId: null }} shot={shot} next={null} />
    </EditFilmDesk>,
  );
  // Once it is known how the clip was filmed.
  await screen.findByRole('button', { name: /^Film it/u });
}

const costIn = (name: RegExp) => /\d+ credits/u.exec(screen.getByRole('button', { name }).textContent ?? '')?.[0];

describe('how long a new take will be', () => {
  it('is as long as the shot, with nothing to warn of, on a model that films that long', async () => {
    await draw('happywan', 28.04);
    expect(screen.getByTitle(words.settings)).toHaveTextContent('28 seconds');
    expect(screen.getByText(words.newTakeAbout)).toBeInTheDocument();
    expect(screen.queryByText(/This take will be/u)).not.toBeInTheDocument();
    // The row and the button ask for the same thing, so they say the same price.
    const cost = /\d+ credits/u.exec(screen.getByRole('button', { name: /^Film it/u }).textContent!)![0];
    expect(screen.getByRole('button', { name: new RegExp(`^${words.newTake}`, 'u') })).toHaveTextContent(cost);
  });

  it('is said beside the price where the model cannot film that long, before the form is opened and in it', async () => {
    await draw('happyhorse-1.1', 28.04);
    expect(screen.getByText(words.newTakeShorter(15, 28.04))).toBeInTheDocument();
    expect(screen.getByText(/^This take will be 15 s\. The one you have is 28 s\. .+ films up to 15 s\.$/u)).toBeInTheDocument();
  });

  it('is not called shorter where the shot uses less of its clip than the take will have', async () => {
    await draw('happyhorse-1.1', 36, { in: 0, out: 5 });
    expect(screen.getByText(words.newTakeAbout)).toBeInTheDocument();
    expect(screen.queryByText(/This take will be/u)).not.toBeInTheDocument();
  });

  it('is said to be the whole clip’s, in the row and in the form, where the shot uses a part of it', async () => {
    await draw('happywan', 28.04, { in: 0, out: 3 });
    expect(screen.getByText(words.newTakeWhole(28.04))).toBeInTheDocument();
    expect(screen.getByText(words.takeWhole(3, 28.04))).toBeInTheDocument();
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.longFor), { target: { value: '5' } });
    expect(screen.queryByText(words.takeWhole(3, 28.04))).not.toBeInTheDocument();
  });

  it('is said where a shorter one was chosen, and does not blame the model', async () => {
    await draw('happywan', 28.04);
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.longFor), { target: { value: '10' } });
    expect(screen.getByText(words.takeShorter(10, 28.04))).toBeInTheDocument();
  });
});

describe('what a new take is filmed from', () => {
  it('is the pictures its clip was filmed with, at the quality it has, at one price in the row and the form', async () => {
    await draw('happywan', 5, null, { pictures: 3, settings: { resolution: '1080p', aspectRatio: '9:16' } });
    expect(screen.getByLabelText(words.from)).toHaveDisplayValue(words.fromOwn(3));
    expect(within(screen.getByRole('group', { name: words.ownPictures })).getAllByRole('button', { pressed: true })).toHaveLength(3);
    expect(screen.getByTitle(words.settings)).toHaveTextContent('1080P');
    expect(costIn(/^Film it/u)).toBe(costIn(new RegExp(`^${words.newTake}`, 'u')));
    fireEvent.change(screen.getByLabelText(words.from), { target: { value: 'first' } });
    expect(screen.queryByRole('group', { name: words.ownPictures })).not.toBeInTheDocument();
  });

  it('is its first picture by a model that did not film it, with its own a choice away', async () => {
    await draw('happywan', 5, null, { pictures: 12 });
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.model), { target: { value: 'kling-4.5-preview' } });
    expect(screen.getByLabelText(words.from)).toHaveDisplayValue(words.fromFirst);
    fireEvent.change(screen.getByLabelText(words.from), { target: { value: 'own' } });
    // That model has room for nine.
    expect(within(screen.getByRole('group', { name: words.ownPictures })).getAllByRole('button', { pressed: true })).toHaveLength(9);
    expect(screen.getByText(words.ownFewer(9, 12))).toBeInTheDocument();
  });

  it('is its first picture where it had none, or where that could not be read, which is said', async () => {
    await draw('happywan', 5);
    expect(screen.queryByLabelText(words.from)).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: words.keepFirst })).toBeChecked();
  });

  it('says so where it could not be read, and prices what the form then asks for beside the shot', async () => {
    await draw('happywan', 5, null, { unread: true });
    expect(screen.getByText(words.ownUnknown)).toBeInTheDocument();
    expect(costIn(new RegExp(`^${words.newTake}`, 'u'))).toBe(costIn(/^Film it/u));
  });
});

describe('what comes next', () => {
  it('starts on the last picture alone, unless its people and places are to go along', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 2 });
    const along = screen.getByRole('switch', { name: words.along });
    expect(along).not.toBeChecked();
    expect(screen.queryByRole('group', { name: words.ownPictures })).not.toBeInTheDocument();
    fireEvent.click(along);
    // By what filmed the shot, which cannot begin on an exact picture as well: that is said before it is paid for.
    expect(screen.getByTitle(words.settings)).toHaveTextContent('HappyWan');
    expect(within(screen.getByRole('group', { name: words.ownPictures })).getAllByRole('button', { pressed: true })).toHaveLength(2);
    expect(screen.getByText(words.alongNamed('HappyWan'))).toBeInTheDocument();
  });
});

/** What stands between two shots: the row with its price, and the form in its place once it is opened. */
function Between({ shot, next }: { shot: VideoEditShot; next: VideoEditShot }) {
  const desk = useFilmDesk();
  const place = { kind: 'gap', shotId: shot.id, nextId: next.id } as const;
  return gapFormIsOpen(desk.open, next.id)
    ? <FilmForm place={place} shot={shot} next={next} />
    : <GapRow icon={Sparkles} place={place} shot={shot} next={next} onOpen={() => desk.setOpen(place)} />;
}

describe('the price of the part between two shots', () => {
  const priceIn = (said: string | null) => /\d+ credits/u.exec(said ?? '')?.[0];

  it('is the same before its form is opened and in it, also once something else was chosen there', () => {
    Object.assign(site, { madeBy: 'happywan', long: 8 });
    const [shot, next] = editOf(8, 6).shots;
    render(<EditFilmDesk><Between shot={shot} next={next} /></EditFilmDesk>);
    const row = () => screen.getByRole('button', { name: new RegExp(`^${VIDEO_EDIT_WORDS.shot.film}`, 'u') });
    const press = () => screen.getByRole('button', { name: /^Fill the gap/u });
    const first = priceIn(row().textContent);
    expect(first).toBeDefined();
    fireEvent.click(row());
    expect(priceIn(press().textContent)).toBe(first);
    // Another length is another price, and the row says that one when the form is put away.
    fireEvent.click(screen.getByTitle(words.settings));
    const lengths = screen.getByLabelText<HTMLSelectElement>(words.longFor);
    fireEvent.change(lengths, { target: { value: lengths.options[lengths.options.length - 1].value } });
    const later = priceIn(press().textContent);
    expect(later).not.toBe(first);
    fireEvent.click(screen.getByRole('button', { name: words.cancel }));
    expect(priceIn(row().textContent)).toBe(later);
  });
});
