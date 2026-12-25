// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { createLayoutFilmSource, planLayoutFilmExport } from '@/lib/layout-film-source';
import { applyLayoutOps } from '@/lib/layout-ops';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

const apply = (doc: LayoutDoc, ...ops: Record<string, unknown>[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};

const filmOf = (...cuts: Record<string, unknown>[]): LayoutDoc =>
  apply(
    createLayoutDoc(),
    { op: 'create_shot', sceneId: 'sc1', shotId: 'b' },
    { op: 'create_scene', sceneId: 'sc2', shotId: 'c' },
    { op: 'set_film', filmId: 'film', name: 'Film', cuts },
  );

type Picture = { shotId: string; time: number };

/**
 * The 3D view's own source, whose canvas remembers the moment last drawn, and page canvases that
 * keep what was laid on them: the layers of a frame, each with how much of it shows.
 */
function studio({ context = true, unknown = [] as string[] } = {}) {
  const shown: (string | null)[] = [];
  const view = { picture: null as Picture | null };
  let shotId = 'open';
  const source = {
    canvas: view as unknown as HTMLCanvasElement,
    draw: (time: number) => {
      view.picture = { shotId, time: Math.round(time * 1000) / 1000 };
    },
    showShot: (place: { sceneId: string; shotId: string } | null) => {
      shown.push(place && `${place.sceneId}/${place.shotId}`);
      if (place && unknown.includes(place.shotId)) return false;
      shotId = place?.shotId ?? 'open';
      return true;
    },
  } as unknown as LayoutCleanFrameSource;
  const makeCanvas = () => {
    const layers: { what: unknown; share: number }[] = [];
    const canvas = { width: 0, height: 0, layers };
    const ctx = {
      globalAlpha: 1,
      fillStyle: '',
      drawImage: (from: { picture?: Picture; layers?: typeof layers }) => {
        if (ctx.globalAlpha === 1) layers.length = 0;
        layers.push({ what: from.picture ?? from.layers!.at(-1)!.what, share: ctx.globalAlpha });
      },
      fillRect: () => layers.push({ what: ctx.fillStyle, share: ctx.globalAlpha }),
    };
    return { ...canvas, getContext: () => (context ? ctx : null) } as unknown as HTMLCanvasElement;
  };
  return { source, shown, makeCanvas };
}
const layersOf = (canvas: unknown) => (canvas as { layers: { what: unknown; share: number }[] }).layers;

describe('a film drawn as one long shot', () => {
  it('shows each frame its own shot at its own moment, asking the view for a shot once a cut', () => {
    const { source, shown, makeCanvas } = studio();
    const film = createLayoutFilmSource(source, filmOf({ shotId: 'sh1', toS: 1 }, { shotId: 'b', fromS: 3, toS: 4 }), 'film', makeCanvas)!;
    expect(film.plan.frameCount).toBe(48);
    const drawn = Array.from({ length: 48 }, (_, frame) => {
      film.draw(frame / 24, 640, 360);
      return layersOf(film.canvas)[0]!.what;
    });
    expect(film.canvas).toMatchObject({ width: 640, height: 360 });
    expect(drawn[0]).toEqual({ shotId: 'sh1', time: 0 });
    expect(drawn[23]).toEqual({ shotId: 'sh1', time: 0.958 });
    expect(drawn[24]).toEqual({ shotId: 'b', time: 3 });
    expect(drawn[47]).toEqual({ shotId: 'b', time: 3.958 });
    expect(shown).toEqual(['sc1/sh1', 'sc1/b']);
    film.release();
    expect(shown.at(-1)).toBeNull();
  });

  it('lays the shot that comes in over the one that goes, whichever of the two was drawn first', () => {
    const { source, shown, makeCanvas } = studio();
    const doc = filmOf({ shotId: 'sh1', toS: 1 }, { shotId: 'c', toS: 1, in: { kind: 'dissolve', s: 0.25 } });
    const film = createLayoutFilmSource(source, doc, 'film', makeCanvas)!;
    for (let frame = 0; frame < 24; frame++) {
      film.draw(frame / 24, 640, 360);
      if (frame < 18) continue;
      const [under, over] = layersOf(film.canvas);
      expect(under).toEqual({ what: { shotId: 'sh1', time: Math.round((frame / 24) * 1000) / 1000 }, share: 1 });
      expect(over).toEqual({ what: { shotId: 'c', time: Math.round(((frame - 18) / 24) * 1000) / 1000 }, share: (frame - 17) / 7 });
    }
    // Six frames of two scenes change the scene once each, not twice.
    expect(shown).toHaveLength(1 + 6);
  });

  it('puts black over a fade, and is a clip as long as its frames', () => {
    const { source, makeCanvas } = studio();
    const film = createLayoutFilmSource(source, filmOf({ shotId: 'sh1', toS: 1, in: { kind: 'fade', s: 0.25 } }), 'film', makeCanvas)!;
    film.draw(0, 640, 360);
    expect(layersOf(film.canvas)).toEqual([{ what: { shotId: 'sh1', time: 0 }, share: 1 }, { what: '#000', share: 1 }]);
    film.draw(0.5, 640, 360);
    expect(layersOf(film.canvas)).toHaveLength(1);
    expect(planLayoutFilmExport(film.plan)).toMatchObject({ fps: 24, frameCount: 24, durationS: 1, endTime: 23 / 24, aspect: '16:9' });
  });

  it('is not made for no film or no canvas, and stops at a shot the view cannot show', () => {
    const doc = filmOf({ shotId: 'sh1', toS: 1 }, { shotId: 'b', toS: 1 });
    const { source, makeCanvas } = studio({ unknown: ['b'] });
    expect(createLayoutFilmSource(source, doc, 'other', makeCanvas)).toBeNull();
    const blind = studio({ context: false });
    expect(createLayoutFilmSource(blind.source, doc, 'film', blind.makeCanvas)).toBeNull();
    const film = createLayoutFilmSource(source, doc, 'film', makeCanvas)!;
    film.draw(0, 640, 360);
    expect(() => film.draw(1, 640, 360)).toThrow(/no shot "b"/);
  });
});
