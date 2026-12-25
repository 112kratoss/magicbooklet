// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { drawLayoutStoryboard, layoutStoryboard, layoutStoryboardSheet } from '@/lib/layout-storyboard';
import { createLayoutDeliver } from '@/lib/layout-studio-deliver';
import { createLayoutStudioStore, initialLayoutStudioState } from '@/lib/layout-studio-store';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

const apply = (doc: LayoutDoc, ...ops: Record<string, unknown>[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const film = (...cuts: Record<string, unknown>[]): LayoutDoc =>
  apply(
    createLayoutDoc(),
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'JUNE' },
    { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 6, lookAt: { entityId: 'june' }, focalLengthMm: 24 }, { time: 4, x: 0, y: 1.6, z: 5, lookAt: { entityId: 'june' }, focalLengthMm: 50 }] },
    { op: 'create_shot', sceneId: 'sc1', shotId: 'b' },
    { op: 'frame_subject', shotId: 'b', subjectIds: ['june'], size: 'CU' },
    { op: 'create_scene', sceneId: 'sc2', shotId: 'c' },
    { op: 'set_film', filmId: 'film', name: 'Whiteout', cuts, fadeOutS: 0.5 },
  );
const three = film({ shotId: 'sh1', toS: 4 }, { shotId: 'b', fromS: 4, toS: 5, in: { kind: 'dissolve', s: 0.5 }, speed: [{ atS: 4, rate: 0.5 }] }, { shotId: 'c', toS: 1 });

/** A view that remembers what it was asked for, and a page canvas that keeps what was written and laid on it. */
function studio({ known = ['sh1', 'b', 'c'] } = {}) {
  const asked: string[] = [];
  const laid: unknown[][] = [];
  const said: string[] = [];
  const source = {
    canvas: {},
    showShot: (place: { shotId: string } | null) => (asked.push(place ? place.shotId : 'own'), !place || known.includes(place.shotId)),
    draw: (time: number, width: number, height: number) => asked.push(`${Math.round(time * 100) / 100} ${width}x${height}`),
  } as unknown as LayoutCleanFrameSource;
  const context = { measureText: (text: string) => ({ width: text.length * 8 }), fillText: (text: string) => said.push(text), fillRect: () => {}, drawImage: (_: unknown, ...at: unknown[]) => laid.push(at) };
  const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (done: (blob: Blob) => void) => done(new Blob(['png'], { type: 'image/png' })) } as unknown as HTMLCanvasElement;
  return { asked, laid, said, source, canvas };
}

describe('a film on one sheet', () => {
  it('has a cell for every cut: its number and shot, when it is on screen, its lens, and what it does', () => {
    const board = layoutStoryboard(three, 'film')!;
    expect(board).toMatchObject({ title: 'Whiteout', line: '3 cuts · 6.5 s · 16:9' });
    expect(board.cells.map(({ title, when, what }) => [title, when, what])).toEqual([
      ['1 · 1A', '0 to 4 s · 24 to 50 mm', 'JUNE'],
      ['2 · 1B', expect.stringMatching(/^3\.5 to 5\.5 s · \d+ mm$/), 'JUNE · dissolves in over 0.5 s · slows to 0.5×'],
      ['3 · 2A', expect.stringMatching(/^5\.5 to 6\.5 s · \d+ mm$/), ''],
    ]);
    expect(layoutStoryboard(three, 'none')).toBeNull();
  });

  it('shows each cut near its middle, where nothing else is laid over it', () => {
    const [first, second, third] = layoutStoryboard(three, 'film')!.cells;
    expect(first!.time).toBeCloseTo(2, 1);
    // On screen from 3.5 to 5.5 s at half speed: the dissolve is its first half second.
    expect(second!.time).toBeCloseTo(4.5, 1);
    expect(third!.time).toBeLessThan(0.51);
    // Nothing but a dissolve in it: drawn all the same, at a moment of its own.
    const brief = layoutStoryboard(film({ shotId: 'sh1', toS: 1 }, { shotId: 'b', fromS: 1, toS: 2, in: { kind: 'dissolve', s: 0.5 } }), 'film')!.cells[1]!;
    expect(brief.shotId).toBe('b');
    expect(brief.time).toBeGreaterThanOrEqual(1);
    expect(brief.time).toBeLessThanOrEqual(2);
  });

  it('lays the cells in rows that fit one picture a phone can open, however many cuts there are', () => {
    const cells = Array.from({ length: 40 }, () => ({}) as never);
    for (const aspect of ['16:9', '9:16', '2.39:1', '1:1', '4:3'] as const) {
      const sheet = layoutStoryboardSheet({ aspect, cells });
      expect(sheet.width * sheet.height, aspect).toBeLessThan(16_000_000);
      expect(Math.max(sheet.width, sheet.height), aspect).toBeLessThan(8_192);
      expect(new Set(sheet.places.map(({ x, y }) => `${x} ${y}`)).size).toBe(40);
      const last = sheet.places.at(-1)!;
      expect(last.x + sheet.cell.width).toBeLessThan(sheet.width);
      expect(last.y + sheet.cell.height).toBeLessThan(sheet.height);
    }
  });

  it('draws them with the view, gives the view back, and cuts a name that is too long', () => {
    const { asked, laid, said, source, canvas } = studio();
    const board = layoutStoryboard(three, 'film')!;
    drawLayoutStoryboard({ ...board, cells: board.cells.map((cell) => ({ ...cell, what: 'x'.repeat(200) })) }, source, { makeCanvas: () => canvas });
    // Shot by shot within a scene, whatever their order in the film, each in its own cut's place.
    expect(asked.filter((what) => !what.includes(' '))).toEqual(['b', 'sh1', 'c', 'own']);
    expect(asked[3]).toMatch(/^2(\.0\d)? 1280x720$/);
    expect(laid.map(([x, y, width, height]) => [x, y, width, height])).toEqual([[528, 84, 480, 270], [24, 84, 480, 270], [1032, 84, 480, 270]]);
    expect(said).toContain('Whiteout');
    const cut = said.find((text) => text.startsWith('xxx'))!;
    expect(cut.length * 8).toBeLessThanOrEqual(480);
    expect(cut.endsWith('…')).toBe(true);
    // A family is one letter to a reader, and eleven of the machine's: it is there whole or not at all.
    const family = '👩‍👩‍👧‍👦';
    drawLayoutStoryboard({ ...board, cells: board.cells.map((cell) => ({ ...cell, what: family.repeat(20) })) }, source, { makeCanvas: () => canvas });
    const families = said.find((text) => text.startsWith(family))!;
    expect(families.length).toBeGreaterThan(family.length * 2);
    expect(families.slice(0, -1).replaceAll(family, '')).toBe('');
    // A shot the view cannot show ends it, and the view is still given back.
    const without = studio({ known: ['sh1'] });
    expect(() => drawLayoutStoryboard(board, without.source, { makeCanvas: () => without.canvas })).toThrow(/no shot "b"/);
    expect(without.asked.at(-1)).toBe('own');
  });
});

describe('Save storyboard', () => {
  const deliverOf = (state: Record<string, unknown> = {}) => {
    const view = studio();
    vi.stubGlobal('document', { createElement: () => view.canvas, querySelectorAll: () => [] });
    const store = createLayoutStudioStore(initialLayoutStudioState());
    store.setState({ doc: three, title: 'My Film!', sceneId: 'sc1', shotId: 'sh1', ...state });
    const deliver = createLayoutDeliver({ store, api: {} as never, saves: {} as never, urls: { create: () => '', revoke: () => {} } });
    return { ...view, store, deliver };
  };

  it('answers a PNG named for the layout, and puts the film on screen down while it draws', async () => {
    const { deliver, store, source, asked } = deliverOf({ filmView: { id: 'film', time: 2, playing: true } });
    deliver.attachFrames(source);
    const seen: unknown[] = [];
    store.subscribe((state) => seen.push(state.filmView && [state.filmView.time, asked.length > 0]));
    const board = await deliver.storyboard('film');
    expect(board).toMatchObject({ fileName: 'my-film-storyboard.png', picture: { type: 'image/png' } });
    expect(seen).toEqual([null, [2, true]]);
    expect(store.getState().filmView).toEqual({ id: 'film', time: 2, playing: false });
    vi.unstubAllGlobals();
  });

  it('draws nothing without a view, for no film, or while a clip is drawn', async () => {
    const { deliver, store, source, asked } = deliverOf();
    expect(await deliver.storyboard('film')).toBeNull();
    deliver.attachFrames(source);
    expect(await deliver.storyboard('none')).toBeNull();
    store.setState({ deliver: { ...store.getState().deliver, phase: 'drawing' } });
    expect(await deliver.storyboard('film')).toBeNull();
    expect(asked).toEqual([]);
    vi.unstubAllGlobals();
  });
});
