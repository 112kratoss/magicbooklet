import { describe, expect, it, vi } from 'vitest';

import { buildGenerationProviderRequest } from '@/lib/generation-model-adapters';
import { CatalogError, quoteGenerationModel } from '@/lib/generation-model-catalog';
import { loadPublishedGenerationModelCatalog } from '@/lib/generation-model-catalog-store';
import {
  buildUnifiedGenerationQuoteInputForCatalog,
  dispatchCatalogGenerationAdapter,
  loadUnifiedGenerationCatalog,
  parseUnifiedGenerationRequest,
} from '@/lib/unified-generation-start-service';
import { VIDEO_EDIT_ASPECTS, type VideoEditAspect } from '@/lib/video-edit-doc';
import type { FilmReference } from '@/lib/video-edit-film-references';
import { filmModels, filmNamesLast, filmReferencesOf, filmRoom, filmRun, nearestLength, type FilmAsk, type FilmKind } from '@/lib/video-edit-filming';
import { catalogRunQuoteInput } from '../../ugc-mobile/lib/model-catalog/protocol';

// What the editor sends, through the server's own code as far as the model: read as a request, priced, and
// handed to what asks the model. Every way of filming, with every model, quality and shape the editor
// offers, at the lengths it opens on and the shortest and longest. Nothing is stored, charged or filmed.

const START = { url: 'https://media.example.supabase.co/start.png', storagePath: 'uploads/user-1/start.png' };
const END = { url: 'https://media.example.supabase.co/end.png', storagePath: 'uploads/user-1/end.png' };
const WORDS = 'They leap across.';
/** The seconds a form is opened on. */
const OPENS_ON: Record<FilmKind, number> = { gap: 6, next: 5, take: 5 };

const PICTURES = ['hero', 'rival', 'roof'].map((name, at): FilmReference => ({ id: `el-${at}`, name, handle: `@${name}`, url: `https://media.example.supabase.co/${name}.png`, storagePath: `generation_inputs/user-1/${name}.png`, sourceGenerationId: null }));

const snapshot = await loadUnifiedGenerationCatalog(loadPublishedGenerationModelCatalog, 'web');

/** Every run the editor's form can ask for. */
function asks(kind: FilmKind): FilmAsk[] {
  return filmModels(snapshot.catalog.models, kind).flatMap((model) => {
    const qualities = model.qualities.length > 0 ? model.qualities.map(({ value }) => value) : [''];
    const lengths = [...new Set([OPENS_ON[kind], model.lengths[0]!, 10, model.lengths[model.lengths.length - 1]!].map((seconds) => nearestLength(model, seconds)))];
    const ways = kind === 'take' && model.needsNoPicture ? [true, false] : [true];
    return qualities.flatMap((quality) => lengths.flatMap((seconds) => (Object.keys(VIDEO_EDIT_ASPECTS) as VideoEditAspect[]).flatMap((aspect) => ways.map((fromPicture) => (
      { kind, model, revision: snapshot.catalog.revision, words: WORDS, seconds, quality, aspect, fromPicture }
    )))));
  });
}

/** The server's side of one run, up to the request a model is sent. */
async function serve(ask: FilmAsk) {
  const run = filmRun(ask, START, END);
  const shown = quoteGenerationModel(catalogRunQuoteInput({ ...run, inputs: run.inputs ?? [] }) as never, { catalog: snapshot.catalog, operations: snapshot.operations }).costCredits;
  const request = parseUnifiedGenerationRequest(JSON.parse(JSON.stringify({ ...run, expectedCostCredits: shown })));
  const quote = quoteGenerationModel(buildUnifiedGenerationQuoteInputForCatalog(request, snapshot), { catalog: snapshot.catalog, operations: snapshot.operations });
  const operation = snapshot.operations.get(ask.model.id)!;
  const startCatalog = vi.fn<(run: Parameters<typeof buildGenerationProviderRequest>[0]) => Promise<object>>(async () => ({}));
  const startVideo = vi.fn<(run: Record<string, unknown>) => Promise<object>>(async () => ({}));
  await dispatchCatalogGenerationAdapter({
    request, quote, operation, supabase: {} as never, adminSupabase: {} as never, userId: 'user-1', clientRequestKeyHash: 'hash', sourceGenerationId: null,
    dependencies: { startCatalog, startVideo, startImage: vi.fn(), startMotion: vi.fn() } as never,
  });
  const [generic] = startCatalog.mock.calls.map(([given]) => given);
  const [legacy] = startVideo.mock.calls.map(([given]) => given);
  return { shown, charged: quote.costCredits, legacy, sent: generic ? buildGenerationProviderRequest(generic).body.input as Record<string, unknown> : null };
}

describe('a shot the editor asks for, on the server', () => {
  it.each(['gap', 'next', 'take'] as const)('is charged what was shown and filmed from what was sent (%s)', async (kind) => {
    const refused = new Set<string>();
    for (const ask of asks(kind)) {
      const name = `${ask.model.id} ${kind} ${ask.quality} ${ask.seconds} s ${ask.aspect}${ask.fromPicture ? '' : ', from words'}`;
      const served = await serve(ask).catch((error: unknown) => error as Error);
      if (served instanceof Error) {
        // A model may not do every length at every quality. It says so in one sentence, which the form shows,
        // and never of what the form opens on.
        expect(served, name).toBeInstanceOf(CatalogError);
        expect((served as CatalogError).code, name).toBe('INVALID_MODEL_SETTINGS');
        expect(Object.values((served as CatalogError).fieldErrors), name).toEqual([expect.stringMatching(/^[A-Z].+\.$/u)]);
        expect(ask.quality === ask.model.quality && ask.seconds === nearestLength(ask.model, OPENS_ON[kind]), name).toBe(false);
        refused.add(ask.model.id);
        continue;
      }
      const { shown, charged, legacy, sent } = served;
      expect(shown, name).toBeGreaterThan(0);
      expect(charged, name).toBe(shown);
      if (legacy) {
        expect(legacy, name).toMatchObject({
          model: ask.model.id, prompt: WORDS, isMultiShot: false, duration: ask.seconds,
          startImageUrl: ask.fromPicture ? START.url : null, endImageUrl: kind === 'gap' ? END.url : null,
          imageUrls: [], elementImageUrls: [], referenceVideoUrls: [], referenceMode: 'frames', quotedCostCredits: shown,
        });
      } else {
        const flat = JSON.stringify(sent);
        expect(flat, name).toContain(WORDS);
        expect(flat.includes(START.url), `${name}: the first picture`).toBe(ask.fromPicture);
        expect(flat.includes(END.url), `${name}: the last picture`).toBe(kind === 'gap');
      }
    }
    // Few enough to be the models' own exceptions, and there are some: the form has to say why.
    expect(refused.size).toBeGreaterThan(0);
    expect(refused.size).toBeLessThan(4);
  });

  it.each(['next', 'take'] as const)('is filmed with the pictures the clip was filmed with, by every model that takes some (%s)', async (kind) => {
    const models = filmModels(snapshot.catalog.models, kind).filter((model) => filmRoom({ kind, model, references: PICTURES, seconds: OPENS_ON[kind], quality: model.quality, aspect: '16:9' }) !== null);
    expect(models.map(({ id }) => id)).toContain('happywan');
    const named = new Set<string>();
    for (const model of models) {
      const ask: FilmAsk = { kind, model, revision: snapshot.catalog.revision, words: `${WORDS} @hero turns.`, seconds: OPENS_ON[kind], quality: model.quality, aspect: '16:9', fromPicture: kind === 'next', references: PICTURES };
      const { shown, charged, legacy, sent } = await serve(ask);
      expect(charged, model.id).toBe(shown);
      const flat = JSON.stringify(legacy ?? sent);
      const going = filmReferencesOf(ask);
      expect(going.length, model.id).toBe(Math.min(PICTURES.length, filmRoom(ask)!.most - (filmNamesLast(ask) ? 1 : 0)));
      for (const { url } of going) expect(flat, `${model.id}: ${url}`).toContain(url);
      // What comes next begins on the last picture, one way or the other. A take from its own pictures does not.
      expect(flat.includes(START.url), `${model.id}: the last picture`).toBe(kind === 'next');
      expect(flat.includes('begins exactly on'), `${model.id}: said`).toBe(filmNamesLast(ask));
      if (filmNamesLast(ask)) named.add(model.id);
      if (legacy) expect(legacy, model.id).toMatchObject({ referenceMode: 'elements', startImageUrl: kind === 'next' && !filmNamesLast(ask) ? START.url : null, endImageUrl: null });
    }
    if (kind === 'next') {
      expect(named).toContain('happywan');
      expect(named).not.toContain('wan-2.7');
    }
  });
});
