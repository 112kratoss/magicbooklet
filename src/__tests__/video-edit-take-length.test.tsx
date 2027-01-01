import { fireEvent, render, screen, within } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { EditFilmDesk, FilmForm, gapFormIsOpen, GapRow, TakeRow, useFilmDesk } from '@/app/create-edit/EditFilm';
import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import type { VideoEditShot } from '@/lib/video-edit-doc';
import { trimShot } from '@/lib/video-edit-ops';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { editOf, made } from './video-edit-test-support';

const site = vi.hoisted(() => ({ madeBy: '', long: 0, pictures: 0, settings: {} as Record<string, unknown>, unread: false, prompt: '', start: null as null | 'there' | 'gone', file: 'ready', failed: null as null | { pictures: number[]; settings: Record<string, unknown>; unread?: boolean; gone?: number[]; last?: boolean } }));
const FAILED = '00000000-0000-4000-8000-000000000099';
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
    const { failed } = site;
    const again = id.endsWith('99') && failed ? failed : null;
    if (again?.unread) throw new Error('offline');
    const settings = again?.settings ?? site.settings;
    const elements = (again?.pictures ?? Array.from({ length: site.pictures }, (_, at) => at)).map((at) => ({ id: `el-${at}`, displayName: `Picture ${at + 1}`, handle: `@picture_${at + 1}`, url: again?.gone?.includes(at) ? null : `https://media.example.supabase.co/${at}.png` }));
    if (again?.last) elements.push({ id: 'last', displayName: 'Last picture', handle: '@last_picture', url: 'https://media.example.supabase.co/last.png' });
    return { generation: { id, title: '', prompt: '', category: 'video', model: site.madeBy }, result: null, inputs: { video: { referenceMode: elements.length > 0 ? 'elements' : 'frames', startFrame: site.start && !again ? { kind: 'image', url: site.start === 'there' ? 'https://media.example.supabase.co/start.png' : null } : null, endFrame: null, elements } }, workflowSettings: settings, restoreIssues: site.start === 'gone' && !again ? ['video-start-frame'] : [] };
  },
}));
vi.mock('@/lib/use-creator-quote', () => ({
  useCreatorQuote: (request: unknown) => (request ? { status: 'ready', quote: quoteGenerationModel(request as never, catalog as never), error: null } : { status: 'idle', quote: null, error: null }),
}));
vi.mock('@/lib/use-video-edit', () => ({
  useEditDoc: () => editOf(site.long),
  useEditFilming: () => ({ starting: null, trouble: null, fresh: new Map() }),
  useEditListed: () => ({ model: site.madeBy, prompt: site.prompt || 'They fight on the roof.' }),
  useEditRoom: () => ({ filming: { forget() {} } }),
  useEditSource: () => (site.file !== 'ready' ? { state: site.file } : { state: 'ready', url: 'blob:x', width: 1280, height: 720, seconds: site.long }),
}));

const words = VIDEO_EDIT_WORDS.ai;
/** The row in the shot's panel and the form it opens, of a shot that this model made this long, all of it used or a part. */
async function draw(madeBy: string, long: number, part?: { in: number; out: number } | null, over: Partial<typeof site> & { kind?: 'take' | 'next' } = {}) {
  const { kind = 'take', ...how } = over;
  Object.assign(site, { madeBy, long, pictures: 0, settings: {}, unread: false, prompt: '', start: null, file: 'ready', failed: null }, how);
  const film = editOf(long);
  const [shot] = (part ? made(trimShot(film, film.shots[0].id, part)) : film).shots;
  render(
    <EditFilmDesk>
      <TakeRow shot={shot} onOpen={() => undefined} />
      <FilmForm
        place={{ kind, shotId: shot.id, nextId: null, ...(site.failed ? { insteadOf: 'failed-shot' } : {}) }}
        shot={shot}
        next={null}
        instead={site.failed ? { ...shot, id: 'failed-shot', source: { kind: 'creation', id: FAILED } } : null}
      />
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

  it('stays with its own pictures by another model when a name is taken out of the words', async () => {
    await draw('happywan', 5, null, { pictures: 2, prompt: '@picture_1 fights on the roof.' });
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.model), { target: { value: 'kling-4.5-preview' } });
    expect(screen.getByLabelText(words.from)).toHaveDisplayValue(words.fromOwn(2));
    fireEvent.change(screen.getByLabelText(new RegExp(`^${words.takeWhat.replace('?', '\\?')}`, 'u')), { target: { value: 'She fights on the roof.' } });
    expect(screen.getByLabelText(words.from)).toHaveDisplayValue(words.fromOwn(2));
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

describe('the picture a take starts on beside the others', () => {
  const with2 = { pictures: 2, settings: { referenceMode: 'elements', resolution: '720p' } };

  it('is said, and so is that it is gone, by a model that takes one there', async () => {
    await draw('wan-2.7', 5, null, { ...with2, start: 'there' });
    expect(screen.getByText(words.ownStart)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(words.from), { target: { value: 'first' } });
    expect(screen.queryByText(words.ownStart)).not.toBeInTheDocument();
  });

  it('is said not to go where the model is changed to one that takes none there', async () => {
    await draw('wan-2.7', 5, null, { ...with2, start: 'there', prompt: '@picture_1 fights on the roof.' });
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.model), { target: { value: 'happywan' } });
    expect(screen.getByLabelText(words.from)).toHaveDisplayValue(words.fromOwn(2));
    expect(screen.queryByText(words.ownStart)).not.toBeInTheDocument();
    expect(screen.getByText(/does not take the picture it started on beside these/u)).toBeInTheDocument();
  });

  it('is said to be gone', async () => {
    await draw('wan-2.7', 5, null, { ...with2, start: 'gone' });
    expect(screen.getByText(words.ownStartLost)).toBeInTheDocument();
    expect(screen.queryByText(words.ownStart)).not.toBeInTheDocument();
  });
});

describe('the shape of a take while its clip is not here', () => {
  const press = () => screen.getByRole('button', { name: /^Film it/u });

  it('is the one it was filmed in, where no picture it began on decided it', async () => {
    await draw('happywan', 5, null, { pictures: 2, settings: { aspectRatio: '9:16' }, file: 'gone' });
    expect(press()).toBeEnabled();
  });

  it('is waited for while its clip is on its way: what began it may not have been kept', async () => {
    await draw('happywan', 5, null, { pictures: 2, settings: { aspectRatio: '9:16' }, file: 'loading' });
    expect(press()).toBeDisabled();
    expect(screen.getByText(words.noShape)).toBeInTheDocument();
  });

  it.each(['there', 'gone'] as const)('is waited for where it began on a picture that is %s', async (start) => {
    await draw('kling-4.5-preview', 5, null, { settings: { aspectRatio: '16:9' }, file: 'loading', start });
    fireEvent.click(screen.getByRole('switch', { name: words.keepFirst }));
    expect(press()).toBeDisabled();
    expect(screen.getByText(words.noShape)).toBeInTheDocument();
  });
});

describe('filming again what failed', () => {
  const along = () => screen.getByRole('switch', { name: words.along });
  const going = () => within(screen.getByRole('group', { name: words.ownPictures })).getAllByRole('button', { pressed: true }).map((button) => button.getAttribute('aria-label'));

  it('opens as it was asked for: with its people, those that were left out still out, and as sharp', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 3, prompt: 'She lands and turns.', failed: { pictures: [0, 2], settings: { referenceMode: 'elements', resolution: '1080P' } } });
    expect(along()).toBeChecked();
    expect(going()).toEqual(['Picture 1', 'Picture 3']);
    expect(screen.getByTitle(words.settings)).toHaveTextContent('1080P');
  });

  it('opens with them by a model whose words say nothing of it', async () => {
    await draw('wan-2.7', 5, null, { kind: 'next', pictures: 2, prompt: 'She lands and turns.', failed: { pictures: [0, 1], settings: { referenceMode: 'elements', resolution: '720p' } } });
    expect(along()).toBeChecked();
    expect(going()).toHaveLength(2);
  });

  it('leaves nothing out of itself where one that went is gone: it may be that one', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 3, prompt: 'She lands and turns.', failed: { pictures: [0, 1, 2], gone: [1], settings: { referenceMode: 'elements', resolution: '720P' } } });
    expect(going()).toHaveLength(3);
  });

  it('opens with them where of its own only the last picture is there still', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 2, prompt: 'She lands and turns.', failed: { pictures: [0, 1], gone: [0, 1], last: true, settings: { referenceMode: 'elements', resolution: '720P' } } });
    expect(along()).toBeChecked();
    expect(going()).toHaveLength(2);
  });

  it('says so where how it was asked for could not be read', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 2, prompt: 'She lands and turns.', failed: { pictures: [0], unread: true, settings: {} } });
    expect(screen.getByText(words.askedUnknown)).toBeInTheDocument();
  });

  it('opens from the last picture alone where it was asked for so', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 2, prompt: 'She lands and turns.', failed: { pictures: [], settings: { referenceMode: 'frames', resolution: '720P' } } });
    expect(along()).not.toBeChecked();
    expect(screen.getByTitle(words.settings)).toHaveTextContent('720P');
  });
});

describe('what comes next', () => {
  it('says how a name in the words can be sent, where turning its people on would send it', async () => {
    await draw('happywan', 5, null, { kind: 'next', pictures: 2 });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${words.nextWhat.replace('?', '\\?')}`, 'u')), { target: { value: '@picture_1 lands.' } });
    expect(screen.getByText(words.unsentYet(['@picture_1']))).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${words.nextWhat.replace('?', '\\?')}`, 'u')), { target: { value: '@nobody lands.' } });
    expect(screen.getByText(words.unsent(['@nobody']))).toBeInTheDocument();
  });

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
