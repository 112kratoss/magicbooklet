import { describe, expect, it } from 'vitest';

import { APP_CREATOR_OPENINGS } from '../lib/app-creator-opening/app-creator-opening';
import type { GenerationModelCatalog, GenerationModelDescriptor } from '../lib/generation-model-catalog';
import { createOpeningCreationDraft, normalizeCreationDraftForCatalog } from '../lib/generation-model-draft';
import { createDefaultCreationDraft, type CreationDraft, type MediaDraft, type VideoCreationDraft } from '../lib/media-creation-view-model';
import { createPublishedDefaultsCatalog, createRemixRestoreCatalog, seedance2MiniAtRelease } from './fixtures/generation-model-catalog';

describe('normalizeCreationDraftForCatalog', () => {
  const catalog = createRemixRestoreCatalog();

  it('gives an untouched draft the catalog default model and its published defaults', () => {
    const video = normalizeCreationDraftForCatalog(createDefaultCreationDraft('video'), catalog, { modelSelectionTouched: false });

    expect(video).toMatchObject({ warning: null, missingModel: false });
    expect(video.draft).toMatchObject({
      model: 'kling-3.0-video',
      aspectRatio: '16:9',
      catalogRevision: 'gpt-image-2-5-20260911',
      catalogSettings: { aspectRatio: '16:9', mode: 'std', duration: 5, sound: false, isMultiShot: false },
    });
    // The bundled motion draft names a model the catalog does not default to.
    expect(normalizeCreationDraftForCatalog(createDefaultCreationDraft('motion'), catalog, { modelSelectionTouched: false }).draft.model)
      .toBe('kling-2.6');
  });

  it('reconciles a started or model-chosen draft against its own model', () => {
    const started = {
      ...createDefaultCreationDraft('video'),
      model: 'seedance-2' as const,
      prompt: 'The girl is crying',
      catalogSettings: { aspectRatio: '16:9', mode: 'std', isMultiShot: false },
    };
    const reconciled = normalizeCreationDraftForCatalog(started, catalog, { modelSelectionTouched: false });

    expect(reconciled.draft.model).toBe('seedance-2');
    expect(reconciled.warning).toBe('Some saved settings are no longer supported and were reset: mode, isMultiShot.');

    const chosen = normalizeCreationDraftForCatalog(
      { ...createDefaultCreationDraft('video'), model: 'seedance-2' as const },
      catalog,
      { modelSelectionTouched: true },
    );
    expect(chosen.draft.model).toBe('seedance-2');
  });

  it('hands back a draft whose model the catalog does not carry untouched', () => {
    const draft = { ...createDefaultCreationDraft('image'), model: 'retired-image-model' as never, prompt: 'Keep me' };
    const result = normalizeCreationDraftForCatalog(draft, catalog, { modelSelectionTouched: false });

    expect(result).toEqual({ draft, warning: null, missingModel: true });
    expect(result.draft).toBe(draft);
  });

  it('keeps an untouched draft off its stand-in model until the default model\'s details arrive', () => {
    // The Create tab opens on Image, and the catalog has the video draft's stand-in (Kling 3.0)
    // before the video default's details. Reconciling against the stand-in stamped a revision,
    // and the draft then kept Kling 3.0 at 70 credits once Seedance 2 Mini's details came
    // (2026-10-28, when Mini became the default).
    const loading: GenerationModelCatalog = {
      ...catalog,
      defaults: { ...catalog.defaults, video: 'seedance-2-mini' },
    };
    const draft = createDefaultCreationDraft('video');

    const waiting = normalizeCreationDraftForCatalog(draft, loading, { modelSelectionTouched: false });
    expect(waiting).toEqual({ draft, warning: null, missingModel: false });

    const loaded: GenerationModelCatalog = { ...loading, models: [...loading.models, seedance2MiniAtRelease] };
    const settled = normalizeCreationDraftForCatalog(waiting.draft, loaded, { modelSelectionTouched: false });
    expect(settled.draft).toMatchObject({
      model: 'seedance-2-mini',
      catalogRevision: loaded.revision,
      catalogSettings: { aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false },
    });

    // A default the catalog says it dropped is not waited for: the draft keeps its own model.
    const dropped = normalizeCreationDraftForCatalog(draft, loading, { modelSelectionTouched: false, missingIds: ['seedance-2-mini'] });
    expect(dropped.draft.model).toBe('kling-3.0-video');
    expect(dropped.draft.catalogRevision).toBe(loading.revision);
  });

  it('changes nothing when a draft is normalized a second time', () => {
    const defaults = [createDefaultCreationDraft('image'), createDefaultCreationDraft('video'), createDefaultCreationDraft('motion')];
    for (const draft of defaults) {
      const once = normalizeCreationDraftForCatalog(draft, catalog, { modelSelectionTouched: false }).draft;
      const twice = normalizeCreationDraftForCatalog(once, catalog, { modelSelectionTouched: false });

      expect(twice.draft).toEqual(once);
      expect(twice.warning).toBeNull();
    }
  });
});

/**
 * The app's creators open on APP_CREATOR_OPENINGS from the first frame, before the catalog arrives;
 * src/__tests__/app-creator-opening.test.ts holds it to the code catalog's defaults.
 */
describe('the opening draft', () => {
  const published = createPublishedDefaultsCatalog();
  // What the screen tells this step about a new draft (screenCatalogOptions): the opening's model is its own choice.
  const asTheScreen = (tool: CreationDraft['tool'], more: Partial<Parameters<typeof normalizeCreationDraftForCatalog>[2]> = {}) => ({
    modelSelectionTouched: false,
    seededModelIds: [APP_CREATOR_OPENINGS[tool].modelId],
    ...more,
  });
  // A release after this build, which made Seedance 2 the default video.
  const later = createPublishedDefaultsCatalog({
    revision: 'later-release',
    defaults: { image: 'nano-banana-2', video: 'seedance-2', motion: 'kling-2.6' },
  });

  it('writes the opening\'s settings where the draft keeps them', () => {
    expect(createOpeningCreationDraft('video')).toMatchObject({
      model: 'gemini-omni-1.2-flash', resolution: '360p', aspectRatio: '16:9', duration: 5, referenceMode: 'frames', catalogRevision: null,
    });
    // A motion run's resolution is the draft's `mode`; a motion draft has no `resolution`.
    const motion = createOpeningCreationDraft('motion');
    expect(motion).toMatchObject({ model: 'kling-2.6', mode: APP_CREATOR_OPENINGS.motion.settings.resolution, characterOrientation: 'video', duration: 10 });
    expect(motion).not.toHaveProperty('resolution');
    expect(createOpeningCreationDraft('image')).toMatchObject({ model: 'nano-banana-2', resolution: '1K', aspectRatio: 'auto', outputFormat: 'jpg' });
  });

  it.each(['image', 'video', 'motion'] as const)('settles on the %s default with nothing changed but its revision', (tool) => {
    const opening = createOpeningCreationDraft(tool);
    const { draft, warning } = normalizeCreationDraftForCatalog(opening, published, asTheScreen(tool));

    expect(warning).toBeNull();
    expect(draft.catalogRevision).toBe('kie-catalog-inputs-20261029');
    expect({ ...draft, catalogRevision: null, catalogSettings: {} }).toEqual(opening);
  });

  it('keeps words typed before the catalog arrives on the default, where the stand-in kept Kling 3.0', () => {
    const typed = { ...createOpeningCreationDraft('video'), prompt: 'A lighthouse in a storm' };

    expect(normalizeCreationDraftForCatalog(typed, published, asTheScreen('video')).draft).toMatchObject({
      model: 'gemini-omni-1.2-flash', prompt: 'A lighthouse in a storm', resolution: '360p', catalogRevision: 'kie-catalog-inputs-20261029',
    });
    const stoodIn = { ...createDefaultCreationDraft('video'), prompt: 'A lighthouse in a storm' };
    expect(normalizeCreationDraftForCatalog(stoodIn, published, asTheScreen('video')).draft.model).toBe('kling-3.0-video');
  });

  it('moves words typed early to the default a later release names, keeping them', () => {
    const typed = { ...createOpeningCreationDraft('video'), prompt: 'A lighthouse in a storm' };
    const { draft, warning } = normalizeCreationDraftForCatalog(typed, later, asTheScreen('video'));

    expect(warning).toBeNull();
    expect(draft).toMatchObject({ model: 'seedance-2', prompt: 'A lighthouse in a storm', duration: 15, catalogRevision: 'later-release' });
    // A draft the catalog already settled, or whose model the creator picked, keeps its model.
    const settled = { ...typed, catalogRevision: 'kie-catalog-inputs-20261029' };
    expect(normalizeCreationDraftForCatalog(settled, later, asTheScreen('video')).draft.model).toBe('gemini-omni-1.2-flash');
    expect(normalizeCreationDraftForCatalog(typed, later, asTheScreen('video', { modelSelectionTouched: true })).draft.model).toBe('gemini-omni-1.2-flash');
  });

  it('waits for the revision the network confirms before settling a new draft, and reads a saved one meanwhile', () => {
    // What a phone that last opened the creator before 2026-10-28 has stored: Kling 3.0 Cinematic the default video.
    const stored = createPublishedDefaultsCatalog({
      revision: 'kie-checkup-20261020',
      defaults: { image: 'nano-banana-2', video: 'kling-3.0-video', motion: 'kling-2.6' },
    });
    const opening = createOpeningCreationDraft('video');

    expect(normalizeCreationDraftForCatalog(opening, stored, asTheScreen('video', { revisionUnconfirmed: true })).draft).toBe(opening);
    expect(normalizeCreationDraftForCatalog(opening, stored, asTheScreen('video')).draft.model).toBe('kling-3.0-video');
    const saved = { ...opening, prompt: 'A lighthouse in a storm', catalogRevision: 'kie-checkup-20261020' };
    expect(normalizeCreationDraftForCatalog(saved, stored, asTheScreen('video', { revisionUnconfirmed: true })).draft).not.toBe(saved);
  });
});

/**
 * A saved draft the creator never touched follows the catalog default, as a new draft does.
 *
 * On 2026-10-28 Seedance 2 Mini at 480p for 5 s without sound (19 credits) became the default video.
 * Every app build since the catalog arrived saved an untouched draft with the default it settled on
 * and a revision, and a draft with a revision kept its model: anyone who had once opened the video
 * creator still opened on Kling 3.0, 70 credits, against 25 welcome credits. So did a phone whose
 * stored catalog predated the release, for a new identity: its first draft settled on the stored
 * default before the network brought the new one.
 */
describe('normalizeCreationDraftForCatalog with a saved draft the creator never touched', () => {
  // What the phone held before the release, with Kling 3.0 the default video, and the release.
  const before: GenerationModelCatalog = { ...createRemixRestoreCatalog(), revision: 'kie-checkup-20261020' };
  const release: GenerationModelCatalog = {
    ...createRemixRestoreCatalog(),
    revision: 'mini-default-video-20261028',
    defaults: { ...createRemixRestoreCatalog().defaults, video: 'seedance-2-mini' },
    models: [...createRemixRestoreCatalog().models, seedance2MiniAtRelease],
  };
  const untouched = { modelSelectionTouched: false };
  /** An untouched video draft as the app saved it before the release: Kling 3.0 at its published defaults, with a revision. */
  const savedOnKling = () => normalizeCreationDraftForCatalog(createDefaultCreationDraft('video'), before, untouched).draft as VideoCreationDraft;
  const picture: MediaDraft = { id: 'picture-1', kind: 'image', url: 'https://storage.example.com/picture-1.png', fileName: 'picture-1.png', displayName: 'Picture 1' };

  it('moves a saved untouched draft to the current default, on the default\'s published settings', () => {
    const saved = savedOnKling();
    expect(saved).toMatchObject({ model: 'kling-3.0-video', catalogRevision: 'kie-checkup-20261020', aspectRatio: '16:9', mode: 'std' });

    const result = normalizeCreationDraftForCatalog(saved, release, untouched);
    expect(result).toMatchObject({ warning: null, missingModel: false });
    expect(result.draft).toMatchObject({
      model: 'seedance-2-mini',
      catalogRevision: 'mini-default-video-20261028',
      aspectRatio: '16:9',
      resolution: '480p',
      duration: 5,
      sound: false,
      catalogSettings: { aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false },
    });
    // Settled on the default, it stays as it is.
    expect(normalizeCreationDraftForCatalog(result.draft, release, untouched)).toEqual(result);
  });

  it('moves a draft that settled on a stored catalog\'s default once the network brings the release', () => {
    // A new identity on a phone whose stored catalog predates the release: its first draft settles on the
    // stored default and gets that revision. The network's revision comes a moment later.
    const settledOnStored = normalizeCreationDraftForCatalog(createDefaultCreationDraft('video'), before, untouched).draft;
    expect(settledOnStored.model).toBe('kling-3.0-video');

    // The network's revision before any detail of it is in: nothing to read the draft against yet.
    const noDetails: GenerationModelCatalog = { ...release, models: [] };
    expect(normalizeCreationDraftForCatalog(settledOnStored, noDetails, untouched).draft).toBe(settledOnStored);
    // Its own model's details in, the default's not yet: it waits for them rather than settle again.
    const withoutDefault: GenerationModelCatalog = { ...release, models: release.models.filter((model) => model.id !== 'seedance-2-mini') };
    expect(normalizeCreationDraftForCatalog(settledOnStored, withoutDefault, untouched))
      .toEqual({ draft: settledOnStored, warning: null, missingModel: false });

    expect(normalizeCreationDraftForCatalog(settledOnStored, release, untouched).draft)
      .toMatchObject({ model: 'seedance-2-mini', catalogRevision: release.revision, resolution: '480p', duration: 5 });
  });

  it('keeps the model of a draft that holds anything, or a setting away from its model\'s defaults', () => {
    const saved = savedOnKling();
    // As saved, the draft moves: each change below is what keeps it.
    expect(normalizeCreationDraftForCatalog(saved, release, untouched).draft.model).toBe('seedance-2-mini');

    const kept: Array<[string, VideoCreationDraft]> = [
      ['a prompt', { ...saved, prompt: 'A lighthouse in a storm' }],
      ['a shot\'s words', { ...saved, multiPrompts: [{ id: 'shot-1', prompt: 'Waves break', duration: 5 }, saved.multiPrompts[1]] }],
      ['a start frame', { ...saved, startFrame: picture }],
      ['an end frame', { ...saved, endFrame: picture }],
      ['a reference picture', { ...saved, references: [picture] }],
      ['a reference clip', { ...saved, referenceVideos: [{ ...picture, kind: 'video' }] }],
      ['a reference track', { ...saved, referenceAudios: [{ ...picture, kind: 'audio' }] }],
      ['a named subject', { ...saved, subjects: [{ id: 'subject-1', displayName: 'Ava', handle: '@ava', images: [picture] }] }],
      ['a prepared voice', { ...saved, preparedAudioIds: ['voice-1'] }],
      ['a character', { ...saved, characterIds: ['character-1'] }],
      ['an input in a slot', { ...saved, catalogInputSlots: { imageReferences: [{ id: 'asset-1', kind: 'image', url: picture.url }] } }],
      ['another ratio', { ...saved, aspectRatio: '9:16' }],
      // Chosen when the model offered it: a release that drops a value does not make it the default.
      ['a ratio the model no longer offers', { ...saved, aspectRatio: '4:3' }],
      ['another quality', { ...saved, mode: 'pro' }],
      ['another length', { ...saved, duration: 10 }],
      ['sound', { ...saved, sound: true }],
      ['multi-shot', { ...saved, isMultiShot: true }],
      ['a remix\'s source', { ...saved, sourceGenerationId: 'generation-1' }],
    ];
    for (const [change, draft] of kept) {
      expect(normalizeCreationDraftForCatalog(draft, release, untouched).draft.model, change).toBe('kling-3.0-video');
    }
    // A model picked in this session is the creator's, however empty the draft.
    expect(normalizeCreationDraftForCatalog(saved, release, { modelSelectionTouched: true }).draft.model).toBe('kling-3.0-video');
  });

  it('does not count the words an entry link put in the draft as the creator\'s', () => {
    // A prompt-only Recreate opens the creator with the post's words in its tool's draft.
    const words = 'A lighthouse in a storm';
    const linked = { modelSelectionTouched: false, seededPrompt: words };

    // A new identity's draft, until now settled on the stand-in Kling 3.0 because the words read as started.
    expect(normalizeCreationDraftForCatalog({ ...createDefaultCreationDraft('video'), prompt: words }, release, linked).draft)
      .toMatchObject({ model: 'seedance-2-mini', prompt: words, resolution: '480p', duration: 5 });
    // A saved untouched draft with the link's words put in it.
    expect(normalizeCreationDraftForCatalog({ ...savedOnKling(), prompt: words }, release, linked).draft)
      .toMatchObject({ model: 'seedance-2-mini', prompt: words });
    // Words of the creator's own still keep the model.
    expect(normalizeCreationDraftForCatalog({ ...savedOnKling(), prompt: `${words}, at night` }, release, linked).draft.model)
      .toBe('kling-3.0-video');
    expect(normalizeCreationDraftForCatalog({ ...savedOnKling(), prompt: words }, release, untouched).draft.model)
      .toBe('kling-3.0-video');
  });

  it('moves untouched image and motion drafts to their defaults too', () => {
    // An image draft that settled on an earlier default.
    const imageBefore: GenerationModelCatalog = { ...before, defaults: { ...before.defaults, image: 'gpt-image-2' } };
    const imageDraft = normalizeCreationDraftForCatalog(createDefaultCreationDraft('image'), imageBefore, untouched).draft;
    expect(imageDraft).toMatchObject({ model: 'gpt-image-2', aspectRatio: 'auto', catalogRevision: before.revision });
    expect(normalizeCreationDraftForCatalog(imageDraft, release, untouched).draft)
      .toMatchObject({ model: 'nano-banana-2', aspectRatio: 'auto', resolution: '1K', outputFormat: 'jpg', googleSearch: false });

    // The motion draft older builds settled on the app's stand-in model (kling-3.0) when the default's
    // details (kling-2.6) were not there to wait for.
    const klingMotion: GenerationModelDescriptor = {
      ...createRemixRestoreCatalog().models.find((model) => model.id === 'kling-2.6')!,
      id: 'kling-3.0',
      displayName: 'Kling 3.0',
    };
    const withoutDefault: GenerationModelCatalog = { ...before, models: [...before.models.filter((model) => model.id !== 'kling-2.6'), klingMotion] };
    const motionDraft = normalizeCreationDraftForCatalog(createDefaultCreationDraft('motion'), withoutDefault, { ...untouched, missingIds: ['kling-2.6'] }).draft;
    expect(motionDraft).toMatchObject({ model: 'kling-3.0', catalogRevision: before.revision });
    const motionRelease: GenerationModelCatalog = { ...release, models: [...release.models, klingMotion] };
    expect(normalizeCreationDraftForCatalog(motionDraft, motionRelease, untouched).draft)
      .toMatchObject({ model: 'kling-2.6', mode: '720p', characterOrientation: 'video', duration: 10 });

    // With a character picture in it, the motion draft keeps its model.
    expect(normalizeCreationDraftForCatalog({ ...motionDraft, characterImage: picture } as CreationDraft, motionRelease, untouched).draft.model)
      .toBe('kling-3.0');
  });
});
