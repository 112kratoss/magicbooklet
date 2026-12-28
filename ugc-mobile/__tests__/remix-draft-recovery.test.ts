import { describe, expect, it } from 'vitest';
import { applyCatalogModelDefaults } from '../lib/generation-model-draft';
import { createDefaultCreationDraft, hydrateCreationDraftFromRemixSource, renameMediaDraft, type CreationDraft, type MediaDraft, type MotionCreationDraft, type VideoCreationDraft } from '../lib/media-creation-view-model';
import { countDraftMedia, needsRemixReferenceRecovery, recoverRemixReferences, remixSourceMediaUrl, replaceDraftMediaUrl } from '../lib/remix-draft-recovery';
import type { RemixInputSlot } from '../lib/remix-input-slots/remix-input-slots';
import type { RemixSourceBundle } from '../lib/types';
import { klingVideoModel } from './generation-model-catalog-v2-fixtures';
const reference = { id: 'girl', kind: 'image' as const, url: 'https://example.com/girl.jpg', fileName: 'girl.jpg', displayName: 'Girl', handle: '@girl' };
function draft(overrides: Partial<VideoCreationDraft> = {}): VideoCreationDraft {
  return { ...createDefaultCreationDraft('video'), model: 'seedance-2', prompt: 'My edited scene with @girl', ...overrides };
}
describe('saved remix reference recovery', () => {
  it('adds only source images still mentioned while preserving every other saved field', () => {
    const current = draft({ aspectRatio: '9:16', duration: 8 });
    const restored = draft({ aspectRatio: '16:9', duration: 4, references: [reference, { ...reference, id: 'other', handle: '@other' }] });
    expect(needsRemixReferenceRecovery(current)).toBe(true);
    expect(recoverRemixReferences(current, restored)).toEqual({ ...current, references: [reference] });
  });
  it('does not undo removal, replacement inputs, or a model change during loading', () => {
    const restored = draft({ references: [reference] });
    for (const current of [draft({ prompt: 'My edited scene' }), draft({ references: [{ ...reference, handle: '@replacement' }] }), draft({ startFrame: reference }), draft({ model: 'different-model' })]) {
      expect(recoverRemixReferences(current, restored)).toBe(current);
    }
  });
  it('does not invent references for an unrelated unknown mention or an unavailable source', () => {
    const current = draft({ prompt: '@new_subject' });
    expect(recoverRemixReferences(current, draft({ references: [reference] }))).toBe(current);
    expect(recoverRemixReferences(draft(), draft())).toEqual(draft());
  });
});

// A remix's empty slots (owner, 2026-11-03) stand for inputs its source never gives: a mention of one is
// no lost reference, and a session saved before slots existed takes the ones its source names now.
describe('a saved remix with empty slots', () => {
  const productSlot: RemixInputSlot = { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' };
  const backdropSlot: RemixInputSlot = { id: 'slot-2', kind: 'image', role: 'reference_image', handle: null, name: 'Reference image 2' };
  const imageDraft = (prompt: string, inputSlots?: RemixInputSlot[]) => ({
    ...createDefaultCreationDraft('image'),
    prompt,
    ...(inputSlots ? { inputSlots } : {}),
  });

  it('reads no source again for a session whose prompt mentions only its empty slots', () => {
    expect(needsRemixReferenceRecovery(imageDraft('Place @product on a counter', [productSlot]))).toBe(false);
    // A mention no slot stands for is still a reference the restore lost.
    expect(needsRemixReferenceRecovery(imageDraft('Place @product beside @logo', [productSlot]))).toBe(true);
    // A clip without its own handle, beside a mention of an empty slot, has none to take back from the source.
    const clip = { id: 'spin', kind: 'video' as const, url: 'https://example.com/spin.mp4', fileName: 'spin.mp4', displayName: 'Spin' };
    const kling: VideoCreationDraft = {
      ...draft({ model: 'kling-3.0-video', prompt: 'Open on @dance' }),
      referenceVideos: [clip],
      inputSlots: [{ id: 'slot-1', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' }],
    };
    expect(needsRemixReferenceRecovery(kling)).toBe(false);
  });

  it('gives a session saved before slots the ones its source names, and keeps a session’s own', () => {
    const saved = imageDraft('Place @product on a counter');
    expect(needsRemixReferenceRecovery(saved)).toBe(true);
    const restored = imageDraft('Place @product on a counter', [productSlot, backdropSlot]);

    expect(recoverRemixReferences(saved, restored).inputSlots).toEqual([productSlot, backdropSlot]);
    // The remixer filled the first already: the session keeps what is left.
    expect(recoverRemixReferences(imageDraft('Place @product on a counter', [backdropSlot]), restored).inputSlots).toEqual([backdropSlot]);
    expect(recoverRemixReferences(imageDraft('Place @product on a counter', []), restored).inputSlots).toEqual([]);
  });

  // A remix that mentions nothing (a motion run, a frames run) read its source again only while its prompt
  // mentioned a handle (2026-11-03 re-review): it keeps the unread state, and every later visit reads.
  it('reads again a remix whose kept-back inputs could not be read on any later visit, and takes what the next read gives', () => {
    const motionSource = (overrides: Partial<RemixSourceBundle>): RemixSourceBundle => ({
      generation: { id: 'gen-2', title: 'Dance', prompt: '', category: 'video', model: 'kling-2.6' },
      result: null,
      inputs: {},
      workflowSettings: { model: 'kling-2.6' },
      restoreIssues: [],
      ...overrides,
    });
    const degraded = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('motion'), motionSource({ restoreIssues: ['withheld-inputs'] }));
    expect(degraded.draft).toMatchObject({ inputSlotsUnread: true });
    expect(degraded.draft).not.toHaveProperty('inputSlots');
    expect(needsRemixReferenceRecovery(degraded.draft)).toBe(true);

    // Still unread: the session keeps saying so.
    const again = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('motion'), motionSource({ restoreIssues: ['withheld-inputs'] }));
    expect(recoverRemixReferences(degraded.draft, again.draft)).toMatchObject({ inputSlotsUnread: true });

    // Read: the copy the recipe holds of the character comes back, and the clip is a box.
    const character = { kind: 'image' as const, label: 'Character', storagePath: 'post_resource_files/creator-1/generation-references/gen-2/00-character-image-row.png', sourceGenerationId: null, url: 'https://signed.example/character.png' };
    const clipBox: RemixInputSlot = { id: 'slot-1', kind: 'video', role: 'motion_reference_video', handle: null, name: 'Motion video' };
    const read = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('motion'), motionSource({ inputs: { motion: { characterImage: character, referenceVideo: null } }, inputSlots: [clipBox] }));
    const recovered = recoverRemixReferences(degraded.draft, read.draft);
    expect(recovered).not.toHaveProperty('inputSlotsUnread');
    expect(recovered.inputSlots).toEqual([clipBox]);
    expect(recovered.tool === 'motion' && recovered.characterImage?.url).toBe(character.url);
    expect(needsRemixReferenceRecovery(recovered)).toBe(false);

    // What the remixer put in a place meanwhile stays theirs.
    const mine = { ...degraded.draft, characterImage: { id: 'mine', kind: 'image' as const, url: 'https://cdn.example.com/mine.png', fileName: 'mine.png', displayName: 'Mine' } } as CreationDraft;
    const kept = recoverRemixReferences(mine, read.draft);
    expect(kept.tool === 'motion' && kept.characterImage?.url).toBe('https://cdn.example.com/mine.png');
  });

  // A failed read of a buyer's copies turned every input into an empty slot, with no word of it: its
  // mentions had boxes, so the source was never read again, and the copies never came back (2026-11-03
  // review). The source now names no slot and says the read failed (`withheld-inputs`), so the session
  // is a failed restore, read again on its Retry and on its next visit; then the copy comes back as a
  // reference, and only the input the source truly withholds is a slot.
  it('reads again a remix whose withheld inputs could not be read, and takes the slots and copies of the read that worked', () => {
    const source = (overrides: Partial<RemixSourceBundle>): RemixSourceBundle => ({
      generation: { id: 'gen-1', title: 'Counter', prompt: 'Place @product beside @backdrop', category: 'image', model: 'nano-banana-2' },
      result: null,
      inputs: {},
      workflowSettings: { model: 'nano-banana-2' },
      restoreIssues: [],
      ...overrides,
    });
    const degraded = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), source({ restoreIssues: ['withheld-inputs'] }));
    expect(degraded.warning).toBeTruthy();
    expect(degraded.draft).not.toHaveProperty('inputSlots');
    expect(needsRemixReferenceRecovery(degraded.draft)).toBe(true);

    const copy = {
      id: 'row-product',
      displayName: 'product',
      handle: '@product',
      storagePath: 'post_resource_files/creator-1/generation-references/gen-1/00-reference-image-row-product.png',
      sourceGenerationId: null,
      url: 'https://signed.example/recipe-copy.png',
    };
    const backdropBox: RemixInputSlot = { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@backdrop', name: 'Reference image 1' };
    const read = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), source({ inputs: { image: { elements: [copy] } }, inputSlots: [backdropBox] }));
    expect(read.warning).toBeNull();

    const recovered = recoverRemixReferences(degraded.draft, read.draft);
    expect(recovered.inputSlots).toEqual([backdropBox]);
    expect(recovered.tool === 'image' && recovered.references.map((media) => [media.handle, media.url])).toEqual([['@product', copy.url]]);
    // Recovered, the session holds the copy and the box: nothing is read again.
    expect(needsRemixReferenceRecovery(recovered)).toBe(false);
  });
});

// Audit A6. Source media come back as signed links that last an hour, and a
// saved remix keeps them. A rail that still had its references was never
// re-read, so once the links ran out they showed as missing for good.
describe('saved remix references whose links have run out', () => {
  const STORAGE = 'https://project.supabase.co';
  const NOW = Date.parse('2026-09-16T10:00:00.000Z');
  const signed = (path: string, expiresAtMs: number) => (
    `${STORAGE}/storage/v1/object/sign/${path}?token=head.${Buffer.from(JSON.stringify({ exp: Math.floor(expiresAtMs / 1000) })).toString('base64url')}.signature`
  );
  const clock = { now: NOW, storageBaseUrl: STORAGE };
  const girlPath = 'uploads/owner/girl.png';
  const girl = { ...reference, storagePath: girlPath, url: signed(girlPath, NOW - 60_000) };

  // Diagnostic counterexample 6: a nonempty persisted reference list containing
  // an expired signed URL did not trigger source recovery.
  it('asks for the source again when a saved reference link has expired', () => {
    expect(needsRemixReferenceRecovery(draft({ references: [girl] }), clock)).toBe(true);
    // A frame counts as much as a reference; the prompt's mention is already covered.
    expect(needsRemixReferenceRecovery(draft({ startFrame: { ...girl, id: 'start' } }), clock)).toBe(true);
    const motion: MotionCreationDraft = { ...createDefaultCreationDraft('motion'), characterImage: { ...girl, id: 'hero' } };
    expect(needsRemixReferenceRecovery(motion, clock)).toBe(true);
  });

  it('leaves links alone that are still good, or that it cannot date', () => {
    expect(needsRemixReferenceRecovery(draft({ references: [{ ...girl, url: signed(girlPath, NOW + 3_600_000) }] }), clock)).toBe(false);
    expect(needsRemixReferenceRecovery(draft({ references: [reference] }), clock)).toBe(false);
    expect(needsRemixReferenceRecovery(draft({ references: [{ ...girl, url: girl.url.replace(STORAGE, 'https://elsewhere.example') }] }), clock)).toBe(false);
    // Without a clock only the empty-rail case is checked, as before.
    expect(needsRemixReferenceRecovery(draft({ references: [girl] }))).toBe(false);
  });

  it('renews only the links of media still in the draft, keeping every edit', () => {
    const freshGirl = signed(girlPath, NOW + 3_600_000);
    const otherPath = 'uploads/owner/other.png';
    // Renamed while saved, the other reference removed, the framing changed.
    const current = draft({ aspectRatio: '9:16', references: [{ ...girl, displayName: 'My girl' }] });
    const restored = draft({
      aspectRatio: '16:9',
      references: [
        { ...girl, url: freshGirl },
        { ...reference, id: 'other', handle: '@other', storagePath: otherPath, url: signed(otherPath, NOW + 3_600_000) },
      ],
    });

    expect(recoverRemixReferences(current, restored)).toEqual({
      ...current,
      references: [{ ...current.references[0], url: freshGirl }],
    });
  });

  it('matches renewed media by where it is stored, since restored frames get new ids', () => {
    const framePath = 'uploads/owner/start.png';
    const freshFrame = signed(framePath, NOW + 3_600_000);
    const current = draft({ prompt: 'A slow push in', startFrame: { ...girl, id: 'image-start-1', handle: undefined, storagePath: framePath, url: signed(framePath, NOW - 1) } });
    const restored = draft({ prompt: 'Source prompt', startFrame: { ...girl, id: 'image-start-2', handle: undefined, storagePath: framePath, url: freshFrame } });

    expect(recoverRemixReferences(current, restored)).toEqual({ ...current, startFrame: { ...current.startFrame!, url: freshFrame } });
  });

  it('renews a motion draft’s inputs too', () => {
    const heroPath = 'uploads/owner/hero.png';
    const freshHero = signed(heroPath, NOW + 3_600_000);
    const current: MotionCreationDraft = { ...createDefaultCreationDraft('motion'), prompt: 'Dance', characterImage: { ...girl, id: 'hero-1', storagePath: heroPath, url: signed(heroPath, NOW - 1) } };
    const restored: MotionCreationDraft = { ...current, prompt: 'Source prompt', characterImage: { ...current.characterImage!, id: 'hero-2', url: freshHero } };

    expect(recoverRemixReferences(current, restored)).toEqual({ ...current, characterImage: { ...current.characterImage!, url: freshHero } });
  });
});

// Until 2026-10-30 a restore gave every clip no handle, though a Kling 3.0 run keeps the one its
// prompt mentions each clip by, and the session was saved so: resumed as saved while its links were
// good, given only fresh links once they ran out, and held for good on "Unknown element mentions".
describe('saved remix clips without the handles their words mention', () => {
  const clip = (place: number, handle?: string): MediaDraft => ({
    id: `video-${place}`,
    kind: 'video',
    url: `https://cdn.example.com/clip-${place}.mp4`,
    storagePath: `generation_inputs/owner/source-generation/0${place}-reference_video.mp4`,
    fileName: `0${place}-reference_video.mp4`,
    displayName: 'Reference Video',
    ...(handle ? { handle } : {}),
  });
  const kling = (overrides: Partial<VideoCreationDraft> = {}) => draft({
    model: 'kling-3.0-video',
    prompt: 'Open on @reference_video_2, then @reference_video_3',
    ...overrides,
  });
  const keptHandles = () => kling({ referenceVideos: [clip(2, '@reference_video_2'), clip(3, '@reference_video_3')] });

  it('reads the source again while a clip has no handle and the words mention one nothing answers to', () => {
    expect(needsRemixReferenceRecovery(kling({ referenceVideos: [clip(2), clip(3)] }))).toBe(true);
    // A story's shots are words too.
    expect(needsRemixReferenceRecovery(kling({
      prompt: '',
      isMultiShot: true,
      multiPrompts: [{ id: 'shot-1', prompt: '@reference_video_3 jumps', duration: 5 }],
      referenceVideos: [clip(3)],
    }))).toBe(true);
    // Not once the clips answer to the mentions, nor while the words mention nothing unknown.
    expect(needsRemixReferenceRecovery(keptHandles())).toBe(false);
    expect(needsRemixReferenceRecovery(kling({ prompt: 'Two moves', referenceVideos: [clip(2), clip(3)] }))).toBe(false);
  });

  it('gives each clip back the handle its source kept, keeping every other edit', () => {
    const saved = kling({ aspectRatio: '9:16', referenceVideos: [clip(2), clip(3)] });

    const recovered = recoverRemixReferences(saved, { ...keptHandles(), aspectRatio: '16:9' });

    expect(recovered).toEqual({ ...saved, referenceVideos: [clip(2, '@reference_video_2'), clip(3, '@reference_video_3')] });
    expect(needsRemixReferenceRecovery(recovered)).toBe(false);
  });

  it('keeps the handle a creator gave a clip, and gives none that another clip already answers to', () => {
    // The first clip renamed while saved, and a clip uploaded since under @reference_video_3.
    const upload = { ...clip(9, '@reference_video_3'), storagePath: 'uploads/user/clip-9.mp4' };
    const saved = kling({ referenceVideos: [clip(2, '@spin'), clip(3), upload] });

    expect((recoverRemixReferences(saved, keptHandles()) as VideoCreationDraft).referenceVideos.map((item) => item.handle))
      .toEqual(['@spin', undefined, '@reference_video_3']);
  });

  it('brings back no pictures the creator replaced while it repairs the clips', () => {
    const mine = { ...reference, id: 'mine', handle: '@mine' };
    const saved = kling({ prompt: 'Open on @reference_video_2 with @mine and @girl', references: [mine], referenceVideos: [clip(2)] });

    const recovered = recoverRemixReferences(saved, { ...keptHandles(), references: [reference] }) as VideoCreationDraft;

    expect(recovered.references).toEqual([mine]);
    expect(recovered.referenceVideos).toEqual([clip(2, '@reference_video_2')]);
  });

  // Kling 3.0 takes a clip only under a handle, so the screen's catalog reconcile names each clip as the
  // saved draft lands on it, before the source is back. Each such handle is marked a stand-in, and the
  // mark is saved with the draft, so the recovery tells it from a handle the creator gave on any visit.
  const landOnKling = (saved: VideoCreationDraft) => applyCatalogModelDefaults(saved, klingVideoModel()) as VideoCreationDraft;
  const handles = (draft: CreationDraft) => (draft as VideoCreationDraft).referenceVideos.map((item) => item.handle);
  const withSource = (...places: number[]) => kling({ referenceVideos: places.map((place) => clip(place, `@reference_video_${place}`)) });

  it('gives a clip its source’s handle over the stand-in the catalog named it with', () => {
    // Read back as saved: the mark is part of the draft a later visit loads.
    const landed = JSON.parse(JSON.stringify(landOnKling(kling({ referenceVideos: [clip(2), clip(3)] })))) as VideoCreationDraft;
    // Past the handles the words mention, and marked, so the session still reads its source again.
    expect(landed.referenceVideos.map((item) => [item.handle, item.handleStandIn])).toEqual([['@reference_video', true], ['@reference_video_4', true]]);
    expect(needsRemixReferenceRecovery(landed)).toBe(true);

    const recovered = recoverRemixReferences(landed, keptHandles()) as VideoCreationDraft;

    expect(recovered.referenceVideos).toEqual([clip(2, '@reference_video_2'), clip(3, '@reference_video_3')]);
    expect(needsRemixReferenceRecovery(recovered)).toBe(false);
  });

  // A source read that cannot sign one of the clips this time leaves it out. That clip keeps its mark,
  // so the next read can still give it its handle.
  it('leaves the mark on a clip the source did not answer for', () => {
    const landed = landOnKling(kling({ referenceVideos: [clip(2), clip(3)] }));

    const partly = recoverRemixReferences(landed, withSource(2)) as VideoCreationDraft;
    expect(partly.referenceVideos.map((item) => [item.handle, item.handleStandIn])).toEqual([['@reference_video_2', undefined], ['@reference_video_4', true]]);
    expect(needsRemixReferenceRecovery(partly)).toBe(true);

    expect(handles(recoverRemixReferences(partly, keptHandles()))).toEqual(['@reference_video_2', '@reference_video_3']);
  });

  it('keeps a stand-in no words mention its source by, and settles it', () => {
    // The words mention only the second clip's handle. The first clip's stand-in stays, as the second's
    // is the handle the source gave the first: taken back unmentioned, two clips could meet on it.
    const landed = landOnKling(kling({ prompt: 'Cut to @reference_video_4', referenceVideos: [clip(2), clip(4)] }));
    expect(handles(landed)).toEqual(['@reference_video', '@reference_video_2']);

    const recovered = recoverRemixReferences(landed, withSource(2, 4)) as VideoCreationDraft;

    expect(recovered.referenceVideos.map((item) => [item.handle, item.handleStandIn])).toEqual([['@reference_video', undefined], ['@reference_video_4', undefined]]);
    // Settled: a later visit does not read the source again for the clip left as it was.
    expect(needsRemixReferenceRecovery({ ...recovered, prompt: 'Cut to @reference_video_4 and @nobody' })).toBe(false);
  });

  it('keeps a handle the creator gave or mentioned while the source loaded, and gives no clip one another holds', () => {
    // Source handles @reference_video to _3; the words mention the first. Named on landing: _2, _3, _4.
    const source = kling({ referenceVideos: [clip(1, '@reference_video'), clip(2, '@reference_video_2'), clip(3, '@reference_video_3')] });
    const landed = landOnKling(kling({ prompt: 'Start on @reference_video', referenceVideos: [clip(1), clip(2), clip(3)] }));
    expect(handles(landed)).toEqual(['@reference_video_2', '@reference_video_3', '@reference_video_4']);
    // Meanwhile the creator mentions the second clip's stand-in, then renames the first.
    const edited = {
      ...landed,
      prompt: 'Start on @reference_video, then @reference_video_3',
      referenceVideos: [renameMediaDraft(landed.referenceVideos[0], 'Spin', true), ...landed.referenceVideos.slice(1)],
    };

    // The renamed clip keeps @spin; the second keeps the stand-in its words now name; the third would
    // take @reference_video_3 back, which the second holds, and keeps its own.
    expect(handles(recoverRemixReferences(edited, source))).toEqual(['@spin', '@reference_video_3', '@reference_video_4']);
  });

  // Each rule on its own: a stand-in gives way only to a source handle the words mention, and never once
  // the words mention the stand-in itself.
  it('takes a source handle back only while the words mention it and not the stand-in', () => {
    // The source's @reference_video_2 is free, but no words name it.
    const unmentioned = landOnKling(kling({ prompt: 'Open on @someone', referenceVideos: [clip(2)] }));
    expect(handles(recoverRemixReferences(unmentioned, withSource(2)))).toEqual(['@reference_video']);

    // Both are named, the stand-in by the creator while the source loaded.
    const landed = landOnKling(kling({ prompt: 'Open on @reference_video_2', referenceVideos: [clip(2)] }));
    const mentioned = { ...landed, prompt: 'Open on @reference_video_2 with @reference_video' };
    expect(handles(recoverRemixReferences(mentioned, withSource(2)))).toEqual(['@reference_video']);
    expect(handles(recoverRemixReferences(landed, withSource(2)))).toEqual(['@reference_video_2']);
  });

  // A clip the source kept no handle for comes back from the restore under one the restore made up for
  // it (withClipHandles), marked so. That one is no handle of the source's to give back.
  it('gives back only a handle the source kept, never one the restore made up', () => {
    const current = draft({ prompt: 'Open on @reference_video', referenceVideos: [clip(2)] });
    const restored = draft({ referenceVideos: [{ ...clip(2, '@reference_video'), handleStandIn: true }] });

    expect(handles(recoverRemixReferences(current, restored))).toEqual([undefined]);
  });

  // An app from before tracks had handles restored a run's track with none, and held the remix on the
  // mention: "Unknown element mention: @drop". Opened again, the track takes the handle its source kept.
  it('gives a track its handle back as it gives a clip its own', () => {
    const track = (handle?: string): MediaDraft => ({
      id: 'track-1', kind: 'audio', url: 'https://cdn.example.com/drop.mp3', storagePath: 'inputs/drop.mp3', fileName: 'drop.mp3', displayName: 'Audio reference 1', ...(handle ? { handle } : {}),
    });
    const saved = draft({ prompt: 'Cut on @drop', referenceAudios: [track()] });
    expect(needsRemixReferenceRecovery(saved)).toBe(true);

    const recovered = recoverRemixReferences(saved, draft({ referenceAudios: [track('@drop')] })) as VideoCreationDraft;

    expect(recovered.referenceAudios.map((item) => item.handle)).toEqual(['@drop']);
    expect(needsRemixReferenceRecovery(recovered)).toBe(false);
    // Under a stand-in the catalog made as the draft landed, it takes its own back all the same.
    const landed = { ...saved, referenceAudios: [{ ...track('@audio_reference_1'), handleStandIn: true }] };
    expect((recoverRemixReferences(landed, draft({ referenceAudios: [track('@drop')] })) as VideoCreationDraft).referenceAudios)
      .toEqual([track('@drop')]);
  });
});

// The thumbnail's own retry, after a link fails to load: one piece of media is
// renewed, from the source when it came from one.
describe('renewing one reference link', () => {
  const bundle = {
    generation: { id: 'gen-girl', title: 'Original', prompt: 'The girl from @girl', category: 'video', model: 'seedance-2' },
    result: null,
    inputs: {
      video: {
        referenceMode: 'elements',
        startFrame: { kind: 'image', url: 'https://cdn.example.com/start-fresh.png', storagePath: 'uploads/owner/start.png' },
        endFrame: null,
        elements: [{ id: 'girl', displayName: 'Girl', handle: '@girl', url: 'https://cdn.example.com/girl-fresh.png', storagePath: null }],
        referenceVideos: [{ kind: 'video', url: null, storagePath: 'uploads/owner/gone.mp4' }],
      },
    },
    workflowSettings: {},
    restoreIssues: [],
  } satisfies RemixSourceBundle;

  it('finds the fresh link by storage path, or by id for an element stored nowhere', () => {
    const start = { ...reference, id: 'image-start-9', handle: undefined, storagePath: 'uploads/owner/start.png' };
    expect(remixSourceMediaUrl(bundle, start)).toBe('https://cdn.example.com/start-fresh.png');
    expect(remixSourceMediaUrl(bundle, reference)).toBe('https://cdn.example.com/girl-fresh.png');
    // The source could not sign it, or no longer has it.
    expect(remixSourceMediaUrl(bundle, { ...reference, kind: 'video', id: 'clip', storagePath: 'uploads/owner/gone.mp4' })).toBeNull();
    expect(remixSourceMediaUrl(bundle, { ...reference, id: 'mine', storagePath: 'uploads/me/mine.png' })).toBeNull();
  });

  it('changes that one link and nothing else', () => {
    const other = { ...reference, id: 'other', handle: '@other', url: 'https://cdn.example.com/other.png' };
    const current = draft({ references: [reference, other], startFrame: { ...reference, id: 'start' } });

    expect(replaceDraftMediaUrl(current, 'girl', 'https://cdn.example.com/girl-fresh.png')).toEqual({
      ...current,
      references: [{ ...reference, url: 'https://cdn.example.com/girl-fresh.png' }, other],
    });
    expect(replaceDraftMediaUrl(current, 'start', 'https://cdn.example.com/start-fresh.png').startFrame?.url).toBe('https://cdn.example.com/start-fresh.png');
    expect(replaceDraftMediaUrl(current, 'missing', 'https://cdn.example.com/x.png')).toBe(current);
  });
});

// A named subject's pictures go with a subjects run (Kling O3's) as much as a reference does, and a
// remix restores them with links that last an hour. The walks over a draft's media left them out:
// their links were never renewed, and a swept one was never found.
describe('the pictures of named subjects', () => {
  const STORAGE = 'https://project.supabase.co';
  const NOW = Date.parse('2026-09-16T10:00:00.000Z');
  const signed = (path: string, expiresAtMs: number) => (
    `${STORAGE}/storage/v1/object/sign/${path}?token=head.${Buffer.from(JSON.stringify({ exp: Math.floor(expiresAtMs / 1000) })).toString('base64url')}.signature`
  );
  const clock = { now: NOW, storageBaseUrl: STORAGE };
  const picture = (id: string, url: string) => ({
    id, kind: 'image' as const, url, storagePath: `uploads/owner/${id}.png`, fileName: `${id}.png`, displayName: id, handle: '@hero',
  });
  const withHero = (images: ReturnType<typeof picture>[]) => draft({
    model: 'kling-o3',
    prompt: '@hero walks in',
    subjects: [{ id: 'subject-hero', displayName: 'Hero', handle: '@hero', images }],
  });
  const fresh = signed('uploads/owner/side.png', NOW + 3_600_000);
  const current = withHero([picture('front', signed('uploads/owner/front.png', NOW + 3_600_000)), picture('side', signed('uploads/owner/side.png', NOW - 60_000))]);

  it('counts them, and reads the source again when one of their links has run out', () => {
    expect(countDraftMedia(current)).toBe(2);
    expect(needsRemixReferenceRecovery(current, clock)).toBe(true);
    // A subject is an input the draft holds, as a frame or a clip is: a prompt naming it has its reference.
    expect(needsRemixReferenceRecovery(withHero([picture('front', 'https://example.com/front.png')]))).toBe(false);
  });

  it('renews them from the source read again, matched by where each is stored', () => {
    const restored = withHero([
      { ...picture('front-restored', signed('uploads/owner/front.png', NOW + 3_600_000)), storagePath: 'uploads/owner/front.png' },
      { ...picture('side-restored', fresh), storagePath: 'uploads/owner/side.png' },
    ]);
    const recovered = recoverRemixReferences(current, restored);

    expect(recovered.tool === 'video' && recovered.subjects?.[0].images.map((image) => [image.id, image.url])).toEqual([
      ['front', current.subjects![0].images[0].url],
      ['side', fresh],
    ]);
  });

  it('renews one picture’s link, from the source’s subjects or by signing it again', () => {
    const bundle = {
      generation: { id: 'gen-hero', title: 'Original', prompt: '@hero walks in', category: 'video', model: 'kling-o3' },
      result: null,
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [],
          subjects: [{ handle: '@hero', displayName: 'Hero', images: [{ kind: 'image', url: fresh, storagePath: 'uploads/owner/side.png' }] }],
        },
      },
      workflowSettings: {},
      restoreIssues: [],
    } satisfies RemixSourceBundle;
    const side = current.subjects![0].images[1];

    expect(remixSourceMediaUrl(bundle, side)).toBe(fresh);
    const renewed = replaceDraftMediaUrl(current, 'side', 'https://example.com/renewed.png');
    expect(renewed.subjects?.[0].images.map((image) => image.url)).toEqual([current.subjects![0].images[0].url, 'https://example.com/renewed.png']);
    expect(replaceDraftMediaUrl(current, 'missing', 'https://example.com/x.png')).toBe(current);
  });
});
