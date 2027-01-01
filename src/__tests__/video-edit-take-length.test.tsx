import { fireEvent, render, screen } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { EditFilmDesk, FilmForm, gapFormIsOpen, GapRow, TakeRow, useFilmDesk } from '@/app/create-edit/EditFilm';
import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import type { VideoEditShot } from '@/lib/video-edit-doc';
import { trimShot } from '@/lib/video-edit-ops';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { editOf, made } from './video-edit-test-support';

const site = vi.hoisted(() => ({ madeBy: '', long: 0 }));
const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });

vi.mock('@/components/AuthProvider', () => ({ useAuth: () => ({ session: null, credits: 10_000 }) }));
vi.mock('@/lib/generation-model-client', () => ({
  webCatalogStartRequest: vi.fn(),
  useWebGenerationModelCatalog: () => ({ catalog, summaries: catalog.models, ensureDetails() {}, refetch() {}, error: null }),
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
function draw(madeBy: string, long: number, part?: { in: number; out: number }) {
  Object.assign(site, { madeBy, long });
  const film = editOf(long);
  const [shot] = (part ? made(trimShot(film, film.shots[0].id, part)) : film).shots;
  render(
    <EditFilmDesk>
      <TakeRow shot={shot} onOpen={() => undefined} />
      <FilmForm place={{ kind: 'take', shotId: shot.id, nextId: null }} shot={shot} next={null} />
    </EditFilmDesk>,
  );
}

describe('how long a new take will be', () => {
  it('is as long as the shot, with nothing to warn of, on a model that films that long', () => {
    draw('happywan', 28.04);
    expect(screen.getByTitle(words.settings)).toHaveTextContent('28 seconds');
    expect(screen.getByText(words.newTakeAbout)).toBeInTheDocument();
    expect(screen.queryByText(/This take will be/u)).not.toBeInTheDocument();
    // The row and the button ask for the same thing, so they say the same price.
    const cost = /\d+ credits/u.exec(screen.getByRole('button', { name: /^Film it/u }).textContent!)![0];
    expect(screen.getByRole('button', { name: new RegExp(`^${words.newTake}`, 'u') })).toHaveTextContent(cost);
  });

  it('is said beside the price where the model cannot film that long, before the form is opened and in it', () => {
    draw('happyhorse-1.1', 28.04);
    expect(screen.getByText(words.newTakeShorter(15, 28.04))).toBeInTheDocument();
    expect(screen.getByText(/^This take will be 15 s\. The one you have is 28 s\. .+ films up to 15 s\.$/u)).toBeInTheDocument();
  });

  it('is not called shorter where the shot uses less of its clip than the take will have', () => {
    draw('happyhorse-1.1', 36, { in: 0, out: 5 });
    expect(screen.getByText(words.newTakeAbout)).toBeInTheDocument();
    expect(screen.queryByText(/This take will be/u)).not.toBeInTheDocument();
  });

  it('is said to be the whole clip’s, in the row and in the form, where the shot uses a part of it', () => {
    draw('happywan', 28.04, { in: 0, out: 3 });
    expect(screen.getByText(words.newTakeWhole(28.04))).toBeInTheDocument();
    expect(screen.getByText(words.takeWhole(3, 28.04))).toBeInTheDocument();
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.longFor), { target: { value: '5' } });
    expect(screen.queryByText(words.takeWhole(3, 28.04))).not.toBeInTheDocument();
  });

  it('is said where a shorter one was chosen, and does not blame the model', () => {
    draw('happywan', 28.04);
    fireEvent.click(screen.getByTitle(words.settings));
    fireEvent.change(screen.getByLabelText(words.longFor), { target: { value: '10' } });
    expect(screen.getByText(words.takeShorter(10, 28.04))).toBeInTheDocument();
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
