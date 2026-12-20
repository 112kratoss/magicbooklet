import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutDeliverPanel from '@/app/create-layout/LayoutDeliverPanel';
import LayoutMarkLane from '@/app/create-layout/LayoutMarkLane';
import LayoutStudioBar from '@/app/create-layout/LayoutStudioBar';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { IDLE_LAYOUT_DELIVER, type LayoutDeliveredClip, type LayoutStudioState } from '@/lib/layout-studio-store';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';
import { shotOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

// The catalog did not load: the panel then reads the app's built-in model table, which is real
// data, so the limits below are the ones the video creator holds.
vi.mock('@/lib/generation-model-client', () => ({
  useWebGenerationModelCatalog: () => ({ catalog: null, error: new Error('offline') }),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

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
    sceneId: 'scene-1',
    shotId: 'shot-1',
    ...extra,
  });
  return { store, controller, deliver, show, clip };
}

afterEach(cleanup);

describe("Deliver's panel", () => {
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
    expect(card.textContent).toMatch(/Runs \d+ to \d+ s\./);
    expect(screen.getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.')).toBeTruthy();
    // The encoder is fetched as the panel opens.
    expect(deliver.warm).toHaveBeenCalledTimes(1);
    // Nothing in a card scrolls by itself: the cards are the one scroll region.
    expect(card.querySelector('[style*="overflow"]')).toBeNull();

    fireEvent.change(select, { target: { value: 'wan-2.7' } });
    expect(store.getState().deliverModelId).toBe('wan-2.7');
    expect(select.value).toBe('wan-2.7');
    expect(screen.getByText(/may follow a layout only loosely\. Seedance 2\.5 is the model documented to follow one\./)).toBeTruthy();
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

  it('exports the planned clip, shows the frames done, and can be cancelled', () => {
    const { store, deliver, show } = studio();
    render(show(<LayoutDeliverPanel />));
    fireEvent.click(screen.getByRole('button', { name: 'Export layout clip' }));
    expect(deliver.start).toHaveBeenCalledWith({ width: 1280, height: 720, fps: 24, frameCount: 168, durationS: 7, aspect: '16:9', bitrate: 8_000_000 });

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
    // What can be done with it is with the actions, at the column's foot.
    const actions = document.querySelector('[data-layout-studio-export]') as HTMLElement;
    const download = within(actions).getByRole('link', { name: 'Download' });
    expect(download.getAttribute('download')).toBe('street-crossing-layout.mp4');
    expect(download.getAttribute('href')).toBe('blob:clip');
    // Not yet stored: the creator cannot open it, and the panel says what it is waiting for.
    expect(within(actions).queryByRole('link', { name: 'Use in the video creator' })).toBeNull();
    expect(within(actions).getByText('Saving the clip to your account')).toBeTruthy();

    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'stored', exportId: 'export-1' } }));
    expect(within(actions).getByRole('link', { name: 'Use in the video creator' }).getAttribute('href')).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );

    act(() => store.setState({ deliver: { ...store.getState().deliver, storing: 'failed', exportId: null } }));
    expect(within(actions).getByText('The clip was not saved to your account, so the video creator cannot open it yet.')).toBeTruthy();
    fireEvent.click(within(actions).getByRole('button', { name: 'Try again' }));
    expect(deliver.store).toHaveBeenCalledTimes(1);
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

    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'stored', exportId: 'export-1' } }));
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
    act(() => store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', clip: clip(), storing: 'stored', exportId: 'export-1' } }));
    expect(document.activeElement).toBe(select);

    // The player and the stills hold the clip's shape before they have loaded.
    const shown = document.querySelector('[data-layout-studio-clip]') as HTMLElement;
    for (const box of shown.querySelectorAll<HTMLElement>('video, img')) expect(box.style.aspectRatio).toBe('1280 / 720');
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

  it('keeps the lane of marks empty, since nothing is selected there', () => {
    const { show } = studio();
    render(show(<LayoutMarkLane />));
    expect(document.querySelector('[data-layout-studio-lane]')!.textContent).toBe('');
  });
});
