import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutDeliverPanel from '@/app/create-layout/LayoutDeliverPanel';
import LayoutMarkLane from '@/app/create-layout/LayoutMarkLane';
import LayoutPromptCard from '@/app/create-layout/LayoutPromptCard';
import LayoutStudioBar from '@/app/create-layout/LayoutStudioBar';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { IDLE_LAYOUT_DELIVER, type LayoutDeliveredClip, type LayoutStudioState } from '@/lib/layout-studio-store';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { LayoutStudioActionsProvider, LayoutStudioProvider, type LayoutStudioActions } from '@/lib/use-layout-studio';
import { shotOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

// The catalog as the code builds it for the web, which is what the page is served where the
// catalog's source is the code: real descriptors, so the limits below are the video creator's.
const served = vi.hoisted(() => ({
  catalog: null as null | { models: unknown[] },
  error: null as Error | null,
  missingIds: [] as string[],
  refetch: (() => {}) as () => void,
}));
vi.mock('@/lib/generation-model-client', () => ({ useWebGenerationModelCatalog: () => served }));
const CATALOG = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }).models;

beforeEach(() => {
  Object.assign(served, { catalog: { models: CATALOG }, error: null, missingIds: [], refetch: vi.fn() });
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

function studio(more: Partial<LayoutStudioState> = {}, actions: Partial<LayoutStudioActions> = {}) {
  const store = sampleStudioStore({ mode: 'deliver', layoutId: 'layout-1', docVersion: 2, saveState: 'saved', ...more });
  const controller = createLayoutStudioController(store);
  const deliver = { warm: vi.fn(), start: vi.fn(async () => {}), cancel: vi.fn(), store: vi.fn(async () => {}) } as unknown as LayoutDeliver;
  const saves = {} as LayoutSaveCoordinator;
  const show = (children: ReactNode) => (
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ controller, saves, deliver, ...actions }}>{children}</LayoutStudioActionsProvider>
    </LayoutStudioProvider>
  );
  const clip = (extra: Partial<LayoutDeliveredClip> = {}): LayoutDeliveredClip => ({
    url: 'blob:clip',
    firstFrameUrl: 'blob:first',
    lastFrameUrl: 'blob:last',
    fileName: 'street-crossing-layout.mp4',
    bytes: 1_048_095,
    frames: 168,
    width: 1280,
    height: 720,
    fps: 24,
    durationS: 7,
    aspect: '16:9',
    ms: 1930,
    doc: store.getState().doc!,
    modelId: 'seedance-2-5',
    sceneId: 'scene-1',
    shotId: 'shot-1',
    ...extra,
  });
  return { store, controller, deliver, show, clip };
}

afterEach(cleanup);

describe("Deliver's panel", () => {
  it('gives the sentence that says what an effect\'s colour stands for, and nothing where there is none', async () => {
    const { controller, show, store } = studio();
    render(show(<LayoutDeliverPanel />));
    expect(document.querySelector('[data-layout-studio-effect-words]')).toBeNull();
    act(() => void controller.commit('Snow', [{ op: 'set_effect', sceneId: store.getState().sceneId!, effectId: 'snow', kind: 'snow' }]));
    await waitFor(() => expect(document.querySelector('[data-layout-studio-effect-words]')?.textContent).toContain('the white shapes are snow'));
  });

  it('offers the models a layout clip is for, the documented one first and chosen, with what it asks', () => {
    const { store, deliver, show } = studio();
    render(show(<LayoutDeliverPanel />));
    // One select, its label the card's title, the documented model first and chosen.
    const select = screen.getByRole('combobox', { name: 'Make the clip for' }) as HTMLSelectElement;
    const options = within(select).getAllByRole('option') as HTMLOptionElement[];
    expect(options[0].value).toBe('seedance-2-5');
    expect(select.value).toBe('seedance-2-5');
    expect(options.length).toBeGreaterThan(5);
    // What the chosen model asks of a clip, and the video creator's own sentence for it.
    const card = document.querySelector('[data-layout-studio-models]')!;
    expect(card.textContent).toMatch(/Runs \d+ to \d+ s with a clip\. Clips up to \d+ s\./);
    expect(screen.getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.')).toBeTruthy();
    // The encoder is fetched as the panel opens.
    expect(deliver.warm).toHaveBeenCalledTimes(1);
    // Nothing in a card scrolls by itself: the cards are the one scroll region.
    expect(card.querySelector('[style*="overflow"]')).toBeNull();

    fireEvent.change(select, { target: { value: 'wan-2.7' } });
    expect(store.getState().deliverModelId).toBe('wan-2.7');
    expect(select.value).toBe('wan-2.7');
    expect(screen.getByText(/may follow a layout only loosely\. Seedance 2\.5 is the model documented to follow one\./)).toBeTruthy();

    // Seedance 2.6 takes a clip, and its guide does not say it follows one: offered, with the softer line.
    expect(options.map((option) => option.value)).toContain('seedance-2-6');
    fireEvent.change(select, { target: { value: 'seedance-2-6' } });
    expect(screen.getByText('Seedance 2.6 may follow a layout only loosely. Seedance 2.5 is the model documented to follow one.')).toBeTruthy();
  });

  it('scrolls its cards as one region that ends past the last card, over actions that do not scroll', () => {
    const { show } = studio();
    render(show(<LayoutDeliverPanel />));
    const cards = document.querySelector('[data-layout-studio-deliver-cards]') as HTMLElement;
    const foot = document.querySelector('[data-layout-studio-actions]') as HTMLElement;
    expect(cards.style.overflowY).toBe('auto');
    expect(cards.style.minHeight).toBe('0px');
    // A browser snaps the region's height and its content's to whole pixels separately. At a text
    // size that makes them fractional (110%: a rem of 17.6px) the scroll could stop up to a pixel
    // short of the last card's edge, as it did on CI's fonts. The region ends a pixel past the card.
    expect(cards.style.paddingBottom).toBe('1px');
    // The actions are beside the region, not in it: nothing scrolls under them.
    expect(cards.contains(foot)).toBe(false);
    expect(foot.parentElement).toBe(cards.parentElement);
    // They take the height they need and no more than leaves the cards eight rems: in a window
    // too short for a tall foot (a clip not stored, beside another model that does not fit) the
    // foot scrolls by itself, where it used to push the cards to nothing and be cut with no way
    // to reach the rest of it.
    expect(foot.style.flex).toBe('0 1 auto');
    expect(foot.style.maxHeight).toBe('calc(100% - 8.75rem)');
    expect(foot.style.overflowY).toBe('auto');
    expect(foot.style.minHeight).toBe('0px');
  });

  it('offers what the catalog lists: a model it withdraws goes, and one whose clip slot it takes away', () => {
    Object.assign(served, {
      catalog: { models: CATALOG.filter((model) => model.id !== 'wan-2.7') },
      missingIds: ['wan-2.7'],
    });
    const { show } = studio({ deliverModelId: 'wan-2.7' });
    render(show(<LayoutDeliverPanel />));
    const select = screen.getByRole('combobox', { name: 'Make the clip for' }) as HTMLSelectElement;
    const offered = (within(select).getAllByRole('option') as HTMLOptionElement[]).map((option) => option.value);
    expect(offered).not.toContain('wan-2.7');
    // The model chosen before is gone, so the first one is chosen.
    expect(select.value).toBe(offered[0]);
  });

  it('waits for the catalog before it lets a clip be made, and says so when the catalog cannot be read', () => {
    // Still arriving: no list yet, and no Export, since there is nothing to hold the clip to.
    Object.assign(served, { catalog: null });
    const loading = studio();
    const first = render(loading.show(<LayoutDeliverPanel />));
    expect(screen.getByText('Loading the models')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Export layout clip' }) as HTMLButtonElement).disabled).toBe(true);
    first.unmount();

    // It could not be read. The app's built-in table is not offered in its place: it may hold a
    // model the catalog has withdrawn. The clip can still be made, for no model in particular.
    Object.assign(served, { catalog: null, error: new Error('offline') });
    const offline = studio();
    render(offline.show(<LayoutDeliverPanel />));
    expect(screen.queryByRole('combobox', { name: 'Make the clip for' })).toBeNull();
    expect(screen.getByText('The models could not be loaded, so the clip is not checked against one.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(served.refetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Export layout clip' }));
    expect(offline.deliver.start).toHaveBeenCalledWith(expect.objectContaining({ frameCount: 168 }), { model: null });
  });

  it('says what the clip will be, and that it fits', () => {
    const { show } = studio();
    render(show(<LayoutDeliverPanel />));
    const plan = document.querySelector('[data-layout-studio-clip-plan]')!;
    expect(plan.textContent).toContain('7 s · 1280 × 720 · 16:9 · 168 frames');
    expect(plan.textContent).toContain('It fits Seedance 2.5.');
    expect(document.querySelector('[data-layout-studio-problem]')).toBeNull();
  });

  it('fixes a shape and a length that do not fit, each in one press', () => {
    const { store, controller, show } = studio();
    act(() => controller.setShot({ aspect: '2.39:1' }));
    act(() => controller.setShot({ durationS: 7.5 }));
    render(show(<LayoutDeliverPanel />));
    const plan = document.querySelector('[data-layout-studio-clip-plan]')!;
    expect(plan.textContent).toContain('7.5 s · 1280 × 536 · 2.39:1 · 180 frames');
    expect(plan.textContent).not.toContain('It fits');

    const shape = document.querySelector('[data-layout-studio-problem="shape"]') as HTMLElement;
    expect(shape.textContent).toContain('Seedance 2.5 has no 2.39:1 shape.');
    fireEvent.click(within(shape).getByRole('button', { name: 'Set the shape to 16:9' }));
    expect(shotOf(store.getState())!.aspect).toBe('16:9');

    const length = document.querySelector('[data-layout-studio-problem="length"]') as HTMLElement;
    expect(length.textContent).toMatch(/Seedance 2\.5 runs \d+ to \d+ s with a clip\. This shot is 7\.5 s\./);
    // 7.5 s is as near to 8 as to 7: the shorter is offered, and the walk that ends at 7 s allows it.
    fireEvent.click(within(length).getByRole('button', { name: 'Set the shot to 7 s' }));
    expect(shotOf(store.getState())!.duration).toBe(7);
    expect(document.querySelector('[data-layout-studio-problem]')).toBeNull();
    // Each press was an edit like any other.
    act(() => controller.undo());
    expect(shotOf(store.getState())!.duration).toBe(7.5);
  });

  it('says before anything is pressed that a shot is longer than any run the model makes with a clip', () => {
    // Wan 2.7 makes 15 s from words and 10 s from a clip: a 12 s clip for it was made, and then refused.
    const { store, controller, deliver, show } = studio({ deliverModelId: 'wan-2.7' });
    act(() => controller.setShot({ durationS: 12 }));
    render(show(<LayoutDeliverPanel />));
    expect(document.querySelector('[data-layout-studio-models]')!.textContent).toContain('Runs 2 to 10 s with a clip.');
    const length = document.querySelector('[data-layout-studio-problem="length"]') as HTMLElement;
    expect(length.textContent).toContain('Wan 2.7 runs 2 to 10 s with a clip. This shot is 12 s.');
    const press = () => screen.getByRole('button', { name: 'Export layout clip' }) as HTMLButtonElement;
    expect(press().disabled).toBe(true);
    expect(screen.getByText('Make the shot fit Wan 2.7 to export it.')).toBeTruthy();

    fireEvent.click(within(length).getByRole('button', { name: 'Set the shot to 10 s' }));
    expect(shotOf(store.getState())!.duration).toBe(10);
    expect(document.querySelector('[data-layout-studio-problem]')).toBeNull();
    fireEvent.click(press());
    expect(deliver.start).toHaveBeenCalledWith(expect.objectContaining({ durationS: 10 }), { model: expect.objectContaining({ id: 'wan-2.7' }) });

    // One frame past the longest clip a model takes is past it too.
    act(() => store.setState({ deliverModelId: 'seedance-2-5' }));
    act(() => controller.setShot({ durationS: 30.04 }));
    expect(document.querySelector('[data-layout-studio-problem="length"]')!.textContent).toContain('Seedance 2.5 takes a clip of up to 30 s. This shot is 30.04 s.');
    expect(press().disabled).toBe(true);
  });

  it('exports only a shot the chosen model can take', () => {
    const { store, controller, deliver, show } = studio();
    act(() => controller.setShot({ durationS: 7.5 }));
    render(show(<LayoutDeliverPanel />));
    const press = () => screen.getByRole('button', { name: 'Export layout clip' }) as HTMLButtonElement;
    expect(press().disabled).toBe(true);
    expect(screen.getByText('Make the shot fit Seedance 2.5 to export it.')).toBeTruthy();
    fireEvent.click(press());
    expect(deliver.start).not.toHaveBeenCalled();

    // The one press that makes it fit, and Export is there.
    fireEvent.click(screen.getByRole('button', { name: 'Set the shot to 7 s' }));
    expect(press().disabled).toBe(false);
    expect(screen.queryByText('Make the shot fit Seedance 2.5 to export it.')).toBeNull();
    fireEvent.click(press());
    expect(deliver.start).toHaveBeenCalledWith(expect.objectContaining({ frameCount: 168 }), { model: expect.objectContaining({ id: 'seedance-2-5' }) });

    // Another model, which the same shot does not fit: Export waits again.
    act(() => store.setState({ deliverModelId: 'wan-2.7' }));
    const fits = shotOf(store.getState())!.duration === 7 && document.querySelector('[data-layout-studio-problem]') === null;
    expect(press().disabled).toBe(!fits);
  });

  it('exports the planned clip, shows the frames done, and can be cancelled', () => {
    const { store, deliver, show } = studio();
    render(show(<LayoutDeliverPanel />));
    fireEvent.click(screen.getByRole('button', { name: 'Export layout clip' }));
    expect(deliver.start).toHaveBeenCalledWith(
      { width: 1280, height: 720, fps: 24, frameCount: 168, durationS: 7, endTime: 7, aspect: '16:9', bitrate: 8_000_000 },
      { model: expect.objectContaining({ id: 'seedance-2-5', name: 'Seedance 2.5' }) },
    );

    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'checking', total: 168 } }));
    expect(screen.getByText('Getting the encoder ready')).toBeTruthy();
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 42, total: 168 } }));
    expect(screen.getByText('42 of 168 frames')).toBeTruthy();
    const bar = screen.getByRole('progressbar', { name: 'Layout clip' }) as HTMLProgressElement;
    expect([bar.value, bar.max]).toEqual([42, 168]);
    // While a clip is being made there is no second Export.
    expect(screen.queryByRole('button', { name: 'Export layout clip' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(deliver.cancel).toHaveBeenCalledTimes(1);

    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'cancelled' } }));
    expect(screen.getByText('The export was cancelled.')).toBeTruthy();
    expect(store.getState().notice?.text).toBe('The export was cancelled.');
    expect(screen.getByRole('button', { name: 'Export layout clip' })).toBeTruthy();
  });

  it('shows the clip with its stills and Download, and the way to the video creator once it is stored', () => {
    const { store, deliver, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'storing' } }));
    expect(store.getState().notice?.text).toBe('Exported 168 frames.');
    const shown = document.querySelector('[data-layout-studio-clip]') as HTMLElement;
    expect((shown.querySelector('video') as HTMLVideoElement).getAttribute('src')).toBe('blob:clip');
    expect(within(shown).getByAltText('First frame').getAttribute('src')).toBe('blob:first');
    expect(within(shown).getByAltText('Last frame').getAttribute('src')).toBe('blob:last');
    expect(shown.textContent).toContain('1.05 MB, made in 1.9 s');
    // What can be done with it is with the actions, at the column's foot.
    const actions = document.querySelector('[data-layout-studio-export]') as HTMLElement;
    const download = within(actions).getByRole('link', { name: 'Download' });
    expect(download.getAttribute('download')).toBe('street-crossing-layout.mp4');
    expect(download.getAttribute('href')).toBe('blob:clip');
    // Not yet stored: the creator cannot open it, and the panel says what it is waiting for.
    expect(within(actions).queryByRole('link', { name: 'Use in the video creator' })).toBeNull();
    expect(within(actions).getByText('Saving the clip to your account')).toBeTruthy();

    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'stored', exportId: 'export-1', exportLayoutId: 'layout-1' } }));
    // Stored a moment after it was made, as it mostly is: the line that takes the first one's
    // place still says the clip was made, so neither fact is lost to the other. Short enough for
    // the bar's one line: at its first length the bar cut it before "saved" at 125% text.
    expect(store.getState().notice).toMatchObject({ text: 'Exported 168 frames. Saved to your account.', tone: 'done' });
    for (const line of [
      LAYOUT_STUDIO_WORDS.deliver.finishedStored(168),
      LAYOUT_STUDIO_WORDS.deliver.finishedNotStored(168),
      LAYOUT_STUDIO_WORDS.deliver.stored,
      LAYOUT_STUDIO_WORDS.deliver.notStored,
      LAYOUT_STUDIO_WORDS.deliver.clipInUseNotice,
    ]) {
      expect(line.length, line).toBeLessThanOrEqual(50);
    }
    expect(within(actions).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );

    // The studio comes to show another layout with this clip still in hand (a copy kept after a
    // conflict, then Undo): the export is the first layout's, and is read through it.
    act(() => store.setState({ layoutId: 'layout-2' }));
    expect(within(actions).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );
    act(() => store.setState({ layoutId: 'layout-1' }));

    // A film's clip is handed over as one, so the prompt's opening lines say it has cuts.
    const { deliver: made, doc: before } = store.getState();
    const cut = applyLayoutOps(before!, [{ op: 'set_film', filmId: 'film-1', cuts: [{ shotId: 'shot-1' }] }]);
    if (!cut.ok) throw new Error(JSON.stringify(cut.errors));
    act(() => store.setState({ doc: cut.doc, deliverFilmId: 'film-1', deliver: { ...made, clip: { ...made.clip!, doc: cut.doc, filmId: 'film-1' } } }));
    expect(within(actions).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&layoutFilm=1&model=seedance-2-5&aspectRatio=16%3A9',
    );
    act(() => store.setState({ doc: before, deliverFilmId: null, deliver: made }));

    // The clip was made for Seedance 2.5 and held to its limits: picking another model afterwards
    // does not send this clip there.
    expect(shown.textContent).toContain('Made for Seedance 2.5.');
    act(() => store.setState({ deliverModelId: 'wan-2.7' }));
    expect(within(actions).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );
    // The same shot can be made for the model chosen now, where it fits that model: the press is
    // there, and it starts a clip held to that model's limits.
    const forOther = within(actions).getByRole('button', { name: 'Export for Wan 2.7' }) as HTMLButtonElement;
    const fitsOther = document.querySelector('[data-layout-studio-problem]') === null;
    expect(forOther.disabled).toBe(!fitsOther);
    expect(within(actions).queryByText('Make the shot fit Wan 2.7 to export it.') === null).toBe(fitsOther);
    if (fitsOther) {
      fireEvent.click(forOther);
      expect(deliver.start).toHaveBeenLastCalledWith(expect.objectContaining({ frameCount: 168 }), { model: expect.objectContaining({ id: 'wan-2.7' }) });
    }
    act(() => store.setState({ deliverModelId: 'seedance-2-5' }));
    expect(within(actions).queryByRole('button', { name: /^Export for / })).toBeNull();

    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', exportId: null } }));
    expect(within(actions).getByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeTruthy();
    fireEvent.click(within(actions).getByRole('button', { name: 'Try again' }));
    expect(deliver.store).toHaveBeenCalledTimes(1);
    // A clip that is on record with another layout says that, and the same press sends it afresh.
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', storeProblem: 'clipInUse' } }));
    expect(within(actions).getByText('This clip is stored with another layout. Try again to store it with this one.')).toBeTruthy();
    expect(within(actions).queryByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeNull();
    fireEvent.click(within(actions).getByRole('button', { name: 'Try again' }));
    expect(deliver.store).toHaveBeenCalledTimes(2);
    // The layout has not changed, so making the clip again would make the same file: no Export.
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
  });

  it('keeps every action in one place at the foot of the column, and brings the clip into sight as it arrives', () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const { store, controller, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    const foot = document.querySelector('[data-layout-studio-actions]') as HTMLElement;
    const actions = () => [...foot.querySelectorAll('a, button')].map((element) => element.textContent);
    // The cards scroll; the actions are outside what scrolls, so they stay in sight under it.
    const cards = document.querySelector('[data-layout-studio-deliver-cards]') as HTMLElement;
    expect(cards.style.overflowY).toBe('auto');
    expect(cards.contains(foot)).toBe(false);
    expect(cards.nextElementSibling).toBe(foot);
    expect(actions()).toEqual(['Export layout clip']);
    const outside = () => [...document.querySelectorAll('button, a')].filter((element) => !foot.contains(element));
    expect(outside()).toEqual([]);
    expect(scrolled).not.toHaveBeenCalled();

    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 3, total: 168 } }));
    expect(actions()).toEqual(['Cancel']);

    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'stored', exportId: 'export-1', exportLayoutId: 'layout-1' } }));
    // The clip's card joins the column and is scrolled to.
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
    const shown = document.querySelector('[data-layout-studio-clip]') as HTMLElement;
    expect([...shown.querySelectorAll('video, img')].map((element) => (element.tagName === 'VIDEO' ? 'player' : (element as HTMLImageElement).alt))).toEqual([
      'player',
      'First frame',
      'Last frame',
    ]);
    expect(actions()).toEqual(['Use in the video creator', 'Download']);
    expect(outside()).toEqual([]);

    // The layout changes: the way on is to export again, and the old clip can still be kept.
    act(() => controller.setLabel('kenji', 'LATER'));
    expect(actions()).toEqual(['Export again', 'Download']);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('says that an agent’s change waits, while a clip that was not saved holds it back', () => {
    const { store, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    const words = LAYOUT_STUDIO_WORDS.deliver.agentChangeWaits;
    act(() => store.setState({ layoutId: 'layout-1', docVersion: 4, deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'failed' } }));
    expect(screen.queryByText(words)).toBeNull();
    act(() => store.setState({ agentChange: { layoutId: 'layout-1', docVersion: 5 } }));
    expect(screen.getByText(words).closest('[role="status"]')).toBeTruthy();
    // Taken since, or of a layout this one was copied from.
    act(() => store.setState({ docVersion: 5 }));
    expect(screen.queryByText(words)).toBeNull();
    act(() => store.setState({ docVersion: 1, layoutId: 'the-copy' }));
    expect(screen.queryByText(words)).toBeNull();
  });

  it('keeps the focus with the actions, and says how storing ended, when "Try again" is pressed', () => {
    const { store, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    const card = document.querySelector('[data-layout-studio-export]') as HTMLElement;
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'failed' } }));
    // Said in the studio's live region: nothing else on the page announces it. Both facts, in
    // the order they happened: the clip was made, and it was not saved.
    expect(store.getState().notice).toMatchObject({ text: 'Exported 168 frames. Not saved to your account.', tone: 'refused' });
    // Why, and what to do, is with the actions, where there is room for the whole sentence.
    expect(within(card).getByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeTruthy();

    const again = screen.getByRole('button', { name: 'Try again' });
    again.focus();
    fireEvent.click(again);
    // The pressed button gives way to "Saving the clip": the focus stays with the actions.
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'storing' } }));
    expect(document.activeElement).toBe(card);
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'stored', exportId: 'export-1', exportLayoutId: 'layout-1' } }));
    expect(store.getState().notice).toMatchObject({ text: 'The clip is saved to your account.', tone: 'done' });
    expect(document.activeElement).toBe(card);

    // Another export beginning beside the stored clip says nothing more of the first one's storing.
    act(() => store.setState({ deliver: { ...store.getState().deliver, phase: 'drawing', done: 1, total: 168 } }));
    expect(store.getState().notice?.text).toBe('The clip is saved to your account.');
    const said = store.getState().notice?.n;
    act(() => store.setState({ deliver: { ...store.getState().deliver, phase: 'cancelled' } }));
    expect(store.getState().notice?.text).toBe('The export was cancelled.');
    expect(store.getState().notice?.n).toBe((said ?? 0) + 1);
    act(() => store.setState({ deliver: { ...store.getState().deliver, phase: 'ready' } }));

    // On record with another layout: that sentence, not the general one.
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', storeProblem: 'clipInUse', exportId: null } }));
    expect(store.getState().notice?.text).toBe('Not saved: the clip is stored with another layout.');
    expect(within(card).getByText('This clip is stored with another layout. Try again to store it with this one.')).toBeTruthy();
    // A later try that fails says so alone, in the bar's length.
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'storing', storeProblem: null } }));
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed' } }));
    expect(store.getState().notice).toMatchObject({ text: 'The clip was not saved to your account.', tone: 'refused' });
  });

  it('keeps the focus in the card when the pressed button goes away, so the studio still hears its keys', () => {
    const { store, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    const card = document.querySelector('[data-layout-studio-export]') as HTMLElement;
    // Opening Deliver takes no focus.
    expect(document.activeElement).toBe(document.body);

    const start = screen.getByRole('button', { name: 'Export layout clip' });
    start.focus();
    fireEvent.click(start);
    // The export starts: Export is gone, and the focus with it would be on the body.
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 1, total: 168 } }));
    expect(document.activeElement).toBe(card);
    expect(card.getAttribute('role')).toBe('group');
    expect(card.getAttribute('aria-label')).toBe('Layout clip');

    // Focus somewhere else in the studio is left alone when the clip arrives.
    const select = screen.getByRole('combobox', { name: 'Make the clip for' });
    select.focus();
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'stored', exportId: 'export-1', exportLayoutId: 'layout-1' } }));
    expect(document.activeElement).toBe(select);

    // The player and the stills hold the clip's shape before they have loaded.
    const shown = document.querySelector('[data-layout-studio-clip]') as HTMLElement;
    for (const box of shown.querySelectorAll<HTMLElement>('video, img')) expect(box.style.aspectRatio).toBe('1280 / 720');
  });

  it('says when the layout has changed since the clip was made, and takes the way to the creator away', () => {
    const { store, controller, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'stored', exportId: 'export-1', exportLayoutId: 'layout-1' } }));
    expect(screen.getByRole('link', { name: 'Use in the video creator' })).toBeTruthy();
    act(() => controller.setLabel('kenji', 'LATER'));
    expect(screen.getByText('The layout has changed since this clip was made.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Use in the video creator' })).toBeNull();
    // The old clip can still be played and downloaded.
    expect(screen.getByRole('link', { name: 'Download' })).toBeTruthy();

    // An old clip that was never stored is not offered another try: no stored layout is its own
    // any more, so the try could only fail. The way on is to export again.
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', exportId: null } }));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Export again' })).toBeTruthy();
  });

  it('says in the approved words that a browser cannot make the clip, and that one failed', () => {
    const { store, show } = studio();
    render(show(<LayoutDeliverPanel />));
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'unsupported' } }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe("This browser can't make the clipOpen Layout Studio in Chrome or Edge on a computer.");
    expect(screen.queryByRole('button', { name: 'Export layout clip' })).toBeNull();

    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'failed' } }));
    expect(screen.getByText('The clip could not be made. Try again.')).toBeTruthy();
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
    expect(screen.getByRole('button', { name: 'Export layout clip' })).toBeTruthy();
  });
});

describe('Deliver in the studio', () => {
  it('is the third step in the bar, and entering it lets go of what was held', () => {
    const { store, show } = studio({ mode: 'shoot', selection: { kind: 'entity', entityId: 'kenji' }, tool: { kind: 'mark' }, playing: true });
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />));
    const steps = within(screen.getByRole('radiogroup', { name: 'Step' })).getAllByRole('radio');
    expect(steps.map((step) => step.textContent)).toEqual(['Stage', 'Shoot', 'Deliver']);
    fireEvent.click(steps[2]);
    expect(store.getState()).toMatchObject({ mode: 'deliver', selection: null, tool: null, playing: false });
    expect(steps[2].getAttribute('aria-checked')).toBe('true');
  });

  it('holds the step, Undo and Redo while a clip is drawn, and says why', () => {
    const { store, controller, show } = studio();
    act(() => controller.setLabel('kenji', 'ONCE'));
    const before = store.getState().doc;
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />));
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 3, total: 168 } }));
    // aria-disabled, as the bar's icon buttons are: a press does nothing.
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(undo);
    const steps = within(screen.getByRole('radiogroup', { name: 'Step' })).getAllByRole('radio');
    fireEvent.click(steps[0]);
    expect(store.getState().mode).toBe('deliver');
    expect(steps[2].getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('[data-layout-studio-notice]')!.textContent).toBe('The clip is being made. Cancel the export to change the layout.');
    // A line longer than the bar is cut there: its title holds the whole of it.
    expect(document.querySelector('[data-layout-studio-notice] [title]')!.getAttribute('title')).toBe(
      'The clip is being made. Cancel the export to change the layout.',
    );
    expect(store.getState().doc).toBe(before);

    // The clip made, or the export cancelled, and they are back.
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'cancelled' } }));
    expect(undo.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(steps[0]);
    expect(store.getState().mode).toBe('stage');
    fireEvent.click(undo);
    expect(store.getState().doc).not.toBe(before);
  });

  it('keeps the lane of marks empty, since nothing is selected there', () => {
    const { show } = studio();
    render(show(<LayoutMarkLane />));
    expect(document.querySelector('[data-layout-studio-lane]')!.textContent).toBe('');
  });

  it('offers the film once there is one, held to the model by its own length, which its last cut makes up', () => {
    const { store, controller, deliver, show } = studio();
    render(show(<LayoutDeliverPanel />));
    expect(screen.queryByRole('combobox', { name: 'Make the clip of' })).toBeNull();
    act(() => void controller.commit('Film', [{ op: 'set_film', filmId: 'film-1', name: 'Whiteout', cuts: [{ shotId: 'shot-1', toS: 1 }, { shotId: 'shot-1', fromS: 4, toS: 6 }] }]));
    const select = screen.getByRole('combobox', { name: 'Make the clip of' });
    // The open shot, until the film is asked for.
    expect(screen.getByRole('button', { name: 'Export layout clip' })).toBeTruthy();
    fireEvent.change(select, { target: { value: 'film-1' } });
    expect(store.getState().deliverFilmId).toBe('film-1');
    expect(document.querySelector('[data-layout-studio-clip-plan]')!.textContent).toContain('3 s · 1280 × 720 · 16:9 · 72 frames');
    // Too short for the model: the last cut stops a second later.
    const problem = document.querySelector('[data-layout-studio-problem="length"]')!;
    expect(problem.textContent).toContain('This film is 3 s.');
    expect((screen.getByRole('button', { name: 'Export the film' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Make the film 4 s' }));
    expect(store.getState().doc!.films![0]!.cuts).toMatchObject([{ from: 0, to: 1 }, { from: 4, to: 7 }]);
    expect(document.querySelector('[data-layout-studio-problem="length"]')).toBeNull();
    act(() => void controller.undo());
    // Where the last cut has nothing more to give, the strip is where it is put right.
    act(() => void controller.commit('Film', [{ op: 'set_film', filmId: 'film-1', cuts: [{ shotId: 'shot-1', toS: 1 }, { shotId: 'shot-1', fromS: 5, toS: 7 }] }]));
    expect(document.querySelector('[data-layout-studio-problem="length"]')!.textContent).toContain('Trim its cuts on the film strip');
    expect(document.querySelector('[data-layout-studio-problem="length"] button')).toBeNull();

    act(() => void controller.commit('Film', [{ op: 'set_film', filmId: 'film-1', cuts: [{ shotId: 'shot-1', toS: 3 }, { shotId: 'shot-1', fromS: 4, toS: 6 }] }]));
    fireEvent.click(screen.getByRole('button', { name: 'Export the film' }));
    expect(deliver.start).toHaveBeenCalledWith(expect.objectContaining({ durationS: 5, frameCount: 120 }), { model: expect.objectContaining({ id: 'seedance-2-5' }), filmId: 'film-1' });
    // Taken back, it leaves the open shot to be delivered.
    act(() => void controller.undo());
    act(() => void controller.undo());
    act(() => void controller.undo());
    expect(screen.getByRole('button', { name: 'Export layout clip' })).toBeTruthy();
  });

  it('writes the prompt of the film once that is chosen, with what the colours of all its cuts stand for', async () => {
    const { controller, show } = studio();
    render(show(<LayoutDeliverPanel />));
    act(() => void controller.commit('Film', [
      { op: 'create_shot', sceneId: 'scene-1', shotId: 'close', durationS: 7, name: 'Close', copyCameraFrom: 'shot-1' },
      { op: 'set_effect', sceneId: 'scene-1', effectId: 'snow', kind: 'snow' },
      { op: 'set_film', filmId: 'film-1', name: 'Whiteout', cuts: [{ shotId: 'shot-1', toS: 3 }, { shotId: 'close', fromS: 3, toS: 6 }] },
    ]));
    const written = () => document.querySelector('[data-layout-studio-prompt-text]')?.textContent ?? '';
    await waitFor(() => expect(written()).toContain('GOAL'));
    expect(written()).not.toContain('Shot 2');
    fireEvent.change(screen.getByRole('combobox', { name: 'Make the clip of' }), { target: { value: 'film-1' } });
    await waitFor(() => expect(written()).toMatch(/\nShot 2 \(3-6 s\)/u));
    await waitFor(() => expect(document.querySelector('[data-layout-studio-effect-words]')?.textContent).toContain('the white shapes are snow'));
  });

  it('shows a film that comes up from black from where it has', () => {
    const { store, controller, show } = studio();
    render(show(<LayoutDeliverPanel />));
    act(() => void controller.commit('Film', [{ op: 'set_film', filmId: 'film-1', name: 'Film', cuts: [{ shotId: 'shot-1', toS: 5, in: { kind: 'fade', s: 0.5 } }] }]));
    fireEvent.change(screen.getByRole('combobox', { name: 'Make the clip of' }), { target: { value: 'film-1' } });
    expect(store.getState().filmView).toEqual({ id: 'film-1', time: 0.5, playing: false });
    fireEvent.change(screen.getByRole('combobox', { name: 'Make the clip of' }), { target: { value: '' } });
    expect(store.getState().filmView).toBeNull();
  });
});

describe("Deliver's prompt", () => {
  const VIDEO = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models.filter((model) => model.kind === 'video');
  const text = () => document.querySelector('[data-layout-studio-prompt-text]')?.textContent ?? '';
  beforeEach(() => {
    Object.assign(served, { catalog: { models: VIDEO }, summaries: VIDEO });
  });
  afterEach(() => {
    Object.assign(served, { summaries: undefined });
  });

  it('is written for the clip\'s model, and for any other video model chosen, clip or none', async () => {
    const { store, show } = studio();
    render(show(<LayoutDeliverPanel />));
    await waitFor(() => expect(text()).toMatch(/^Video 1 is the layout reference/));
    const select = screen.getByRole('combobox', { name: 'Write it for' }) as HTMLSelectElement;
    expect(select.value).toBe('seedance-2-5');
    fireEvent.change(select, { target: { value: 'muse-video-2.0' } });
    await waitFor(() => expect(text()).toMatch(/^GOAL: /));
    expect(text()).toMatch(/AMARA in the centre \(50% across\)/);
    expect(document.querySelector('[data-layout-studio-prompt-notes="does-not-fit"]')!.textContent).toMatch(/takes no reference clip/);
    // The clip's own model is left as it was.
    expect(store.getState().deliverModelId).toBeNull();
    // Nothing a person reads names a tool of an agent's.
    expect(document.querySelector('[data-layout-studio-prompt]')!.textContent).not.toMatch(/_|undefined/);
  });

  it('keeps what happens in the shot as its notes, in one line, and writes the prompt again with it', async () => {
    const { store, show } = studio();
    render(show(<LayoutDeliverPanel />));
    const field = screen.getByRole('textbox', { name: 'What happens in this shot' }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Amara crosses\n to Kenji' } });
    fireEvent.blur(field);
    expect(shotOf(store.getState())!.notes).toBe('Amara crosses to Kenji');
    await waitFor(() => expect(text()).toContain('GOAL: Amara crosses to Kenji. One continuous 7 s shot'));
    // Emptied, it is gone from the layout and from the prompt, and is not put back.
    const goal = () => screen.getByRole('textbox', { name: 'What happens in this shot' }) as HTMLTextAreaElement;
    fireEvent.change(goal(), { target: { value: '' } });
    fireEvent.blur(goal());
    expect(shotOf(store.getState())).not.toHaveProperty('notes');
    expect(goal().value).toBe('');
    await waitFor(() => expect(text()).toContain('GOAL: One continuous 7 s shot'));
  });

  it('lists the pictures it calls by name, and calls none that is not the creator\'s', async () => {
    const JUNE = 'aaaaaaaa-0000-4000-8000-000000000001';
    const THEIRS = 'aaaaaaaa-0000-4000-8000-000000000009';
    const find = vi.fn(async (ids: readonly string[]) => new Map(ids.map((id) => [id, id === THEIRS ? null : { id, name: '', src: `https://media.example/${id}.png` }])));
    const { controller, show } = studio({}, { pictures: { page: vi.fn(), find } });
    controller.setLook('amara', { words: 'red raincoat', generationId: JUNE });
    controller.setLook('kenji', { words: 'grey suit', generationId: THEIRS });
    render(show(<LayoutDeliverPanel />));
    await waitFor(() => expect(text()).toContain('KENJI: grey suit.'));
    expect(text()).toContain('REFERENCES: @amara is AMARA: red raincoat. KENJI: grey suit.');
    const listed = document.querySelector('[data-layout-studio-prompt-notes="pictures"]')!;
    expect([...listed.querySelectorAll('li')].map((one) => one.textContent)).toEqual(['@amara: AMARA']);
    expect(listed.querySelector('img')!.getAttribute('src')).toContain(JUNE);
    expect(document.querySelector('[data-layout-studio-prompt-notes="does-not-fit"]')!.textContent).toContain('There is no picture to send for KENJI');
  });

  it('is of the film where the clip is, with what happens in each of its shots kept as that shot\'s notes', async () => {
    const KENJIS = 'aaaaaaaa-0000-4000-8000-000000000002';
    const find = vi.fn(async (ids: readonly string[]) => new Map(ids.map((id) => [id, { id, name: '', src: `https://media.example/${id}.png` }])));
    const { controller, store, show } = studio({}, { pictures: { page: vi.fn(), find } });
    controller.commit('Shot', [{ op: 'create_shot', sceneId: 'scene-1', shotId: 'close', durationS: 7, name: 'Close' }]);
    controller.setLook('kenji', { words: 'grey suit', generationId: KENJIS });
    const cuts = [{ shotId: 'shot-1', from: 0, to: 3 }, { shotId: 'close', from: 3, to: 5 }, { shotId: 'shot-1', from: 5, to: 7 }];
    store.setState({ doc: { ...store.getState().doc!, films: [{ id: 'film-1', name: 'Film', cuts }] } });
    // The open shot is one of them, and what it is called is what the field and the notes call it.
    const wide = shotOf(store.getState())!;
    expect(wide.id).toBe('shot-1');
    render(show(<LayoutPromptCard clipModelId="seedance-2-5" filmId="film-1" />));
    await waitFor(() => expect(text()).toContain('GOAL: One film of 7 s in 3 shots'));
    expect(text()).toMatch(/\nShot 2 \(3-5 s\): /);
    expect(text()).toContain('@kenji is KENJI: grey suit.');
    expect(screen.queryByRole('textbox', { name: 'What happens in this shot' })).toBeNull();
    const fields = screen.getAllByRole('textbox').map((field) => (field as HTMLTextAreaElement).labels![0]!.textContent);
    expect(fields).toEqual([`What happens in “${wide.name}”`, 'What happens in “Close”']);
    const missing = () => document.querySelector('[data-layout-studio-prompt-notes="missing"]')!.textContent!;
    expect(missing()).toContain('shot 2 (“Close”)');
    expect(document.querySelector('[data-layout-studio-prompt]')!.textContent).not.toMatch(/_|undefined|shot-1|film-1/);

    const field = screen.getByRole('textbox', { name: 'What happens in “Close”' });
    fireEvent.change(field, { target: { value: 'Kenji looks up' } });
    fireEvent.blur(field);
    expect(store.getState().doc!.scenes[0]!.shots.map(({ id, notes }) => [id, notes])).toContainEqual(['close', 'Kenji looks up']);
    expect(shotOf(store.getState())!.id).toBe('shot-1');
    await waitFor(() => expect(text()).toMatch(/\nShot 2 \(3-5 s\): Kenji looks up\./));
    expect(missing()).not.toContain('“Close”');
    // The film undone, the card is the open shot's again.
    act(() => store.setState({ doc: { ...store.getState().doc!, films: [] } }));
    await waitFor(() => expect(text()).toContain('GOAL: One continuous 7 s shot'));
  });

  it('is copied as the layout is, pressed in the same moment as a change, and the old one is marked till then', async () => {
    const writeText = vi.fn<(words: string) => Promise<void>>(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const { controller, show } = studio();
    render(show(<LayoutDeliverPanel />));
    const isBusy = () => document.querySelector('[data-layout-studio-prompt-text]')!.getAttribute('aria-busy');
    await waitFor(() => expect(text()).toContain('GOAL'));
    await waitFor(() => expect(isBusy()).toBe('false'));
    const before = text();
    act(() => void controller.commit('Notes', [{ op: 'update_shot', shotId: 'shot-1', notes: 'Amara waves at a bus' }]));
    expect(text()).toBe(before);
    expect(isBusy()).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Copy the prompt' }));
    expect(writeText.mock.calls.at(-1)![0]).toContain('Amara waves at a bus');
    await waitFor(() => expect(text()).toBe(writeText.mock.calls.at(-1)![0]));
    expect(isBusy()).toBe('false');
    vi.unstubAllGlobals();
  });

  it('is copied with one press, and says when it could not be', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    render(studio().show(<LayoutDeliverPanel />));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the prompt' }));
    await screen.findByRole('button', { name: 'Copied' });
    expect(writeText).toHaveBeenCalledWith(text());
    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: 'Copied' }));
    await screen.findByText(LAYOUT_STUDIO_WORDS.prompt.copyFailed);
    vi.unstubAllGlobals();
  });
});
