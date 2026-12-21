import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutDeliverPanel from '@/app/create-layout/LayoutDeliverPanel';
import LayoutMarkLane from '@/app/create-layout/LayoutMarkLane';
import LayoutStudioBar from '@/app/create-layout/LayoutStudioBar';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { IDLE_LAYOUT_DELIVER, type LayoutDeliveredClip, type LayoutStudioState } from '@/lib/layout-studio-store';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';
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

function studio(more: Partial<LayoutStudioState> = {}) {
  const store = sampleStudioStore({ mode: 'deliver', layoutId: 'layout-1', docVersion: 2, saveState: 'saved', ...more });
  const controller = createLayoutStudioController(store);
  const deliver = { warm: vi.fn(), start: vi.fn(async () => {}), cancel: vi.fn(), store: vi.fn(async () => {}) } as unknown as LayoutDeliver;
  const saves = {} as LayoutSaveCoordinator;
  const show = (children: ReactNode) => (
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ controller, saves, deliver }}>{children}</LayoutStudioActionsProvider>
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
  it('lists the models a layout clip is for with what each asks, the documented one first and chosen', () => {
    const { store, deliver, show } = studio();
    render(show(<LayoutDeliverPanel />));
    const models = within(screen.getByRole('radiogroup', { name: 'Make the clip for' })).getAllByRole('radio');
    expect(models[0].dataset.model).toBe('seedance-2-5');
    expect(models[0].getAttribute('aria-checked')).toBe('true');
    expect(models[0].textContent).toMatch(/^Seedance 2\.5Runs \d+ to \d+ s\./);
    expect(models.length).toBeGreaterThan(5);
    // The video creator's own sentence for the chosen model.
    expect(screen.getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.')).toBeTruthy();
    // The encoder is fetched as the panel opens.
    expect(deliver.warm).toHaveBeenCalledTimes(1);

    const other = models.find((model) => model.dataset.model === 'wan-2.7')!;
    fireEvent.click(other);
    expect(store.getState().deliverModelId).toBe('wan-2.7');
    expect(other.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/may follow a layout only loosely\. Seedance 2\.5 is the model documented to follow one\./)).toBeTruthy();

    // Seedance 2.6 takes a clip, and its guide does not say it follows one: offered, with the softer line.
    const newer = models.find((model) => model.dataset.model === 'seedance-2-6')!;
    fireEvent.click(newer);
    expect(screen.getByText('Seedance 2.6 may follow a layout only loosely. Seedance 2.5 is the model documented to follow one.')).toBeTruthy();
  });

  it('offers what the catalog lists: a model it withdraws goes, and one whose clip slot it takes away', () => {
    Object.assign(served, {
      catalog: { models: CATALOG.filter((model) => model.id !== 'wan-2.7') },
      missingIds: ['wan-2.7'],
    });
    const { show } = studio({ deliverModelId: 'wan-2.7' });
    render(show(<LayoutDeliverPanel />));
    const models = within(screen.getByRole('radiogroup', { name: 'Make the clip for' })).getAllByRole('radio');
    expect(models.map((model) => model.dataset.model)).not.toContain('wan-2.7');
    // The model chosen before is gone, so the first one is chosen.
    expect(models[0].getAttribute('aria-checked')).toBe('true');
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
    expect(screen.queryByRole('radiogroup', { name: 'Make the clip for' })).toBeNull();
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
    expect(length.textContent).toMatch(/Seedance 2\.5 runs \d+ to \d+ s\. This shot is 7\.5 s\./);
    // 7.5 s is as near to 8 as to 7: the shorter is offered, and the walk that ends at 7 s allows it.
    fireEvent.click(within(length).getByRole('button', { name: 'Set the shot to 7 s' }));
    expect(shotOf(store.getState())!.duration).toBe(7);
    expect(document.querySelector('[data-layout-studio-problem]')).toBeNull();
    // Each press was an edit like any other.
    act(() => controller.undo());
    expect(shotOf(store.getState())!.duration).toBe(7.5);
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
    expect(store.getState().notice?.text).toBe('Export finished, 168 frames.');
    const shown = document.querySelector('[data-layout-studio-clip]') as HTMLElement;
    expect((shown.querySelector('video') as HTMLVideoElement).getAttribute('src')).toBe('blob:clip');
    expect(within(shown).getByAltText('First frame').getAttribute('src')).toBe('blob:first');
    expect(within(shown).getByAltText('Last frame').getAttribute('src')).toBe('blob:last');
    expect(shown.textContent).toContain('1.05 MB, made in 1.9 s');
    const download = within(shown).getByRole('link', { name: 'Download' });
    expect(download.getAttribute('download')).toBe('street-crossing-layout.mp4');
    expect(download.getAttribute('href')).toBe('blob:clip');
    // Not yet stored: the creator cannot open it, and the panel says what it is waiting for.
    expect(within(shown).queryByRole('link', { name: 'Use in the video creator' })).toBeNull();
    expect(within(shown).getByText('Saving the clip to your account')).toBeTruthy();

    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'stored', exportId: 'export-1' } }));
    expect(within(shown).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );

    // The clip was made for Seedance 2.5 and held to its limits: picking another model afterwards
    // does not send this clip there.
    expect(shown.textContent).toContain('Made for Seedance 2.5.');
    act(() => store.setState({ deliverModelId: 'wan-2.7' }));
    expect(within(shown).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );
    act(() => store.setState({ deliverModelId: 'seedance-2-5' }));

    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', exportId: null } }));
    expect(within(shown).getByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeTruthy();
    fireEvent.click(within(shown).getByRole('button', { name: 'Try again' }));
    expect(deliver.store).toHaveBeenCalledTimes(1);
    // A clip that is on record with another layout says that, and the same press sends it afresh.
    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', storeProblem: 'clipInUse' } }));
    expect(within(shown).getByText('This clip is stored with another layout. Try again to store it with this one.')).toBeTruthy();
    expect(within(shown).queryByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeNull();
    fireEvent.click(within(shown).getByRole('button', { name: 'Try again' }));
    expect(deliver.store).toHaveBeenCalledTimes(2);
    // The way on is to make it again, not the main action once a clip is there.
    expect(screen.getByRole('button', { name: 'Export again' })).toBeTruthy();
  });

  it('says when the layout has changed since the clip was made, and takes the way to the creator away', () => {
    const { store, controller, show, clip } = studio();
    render(show(<LayoutDeliverPanel />));
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'stored', exportId: 'export-1' } }));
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
});
