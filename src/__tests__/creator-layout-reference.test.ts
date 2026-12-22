import { describe, expect, it } from 'vitest';

import {
  layoutClipOf,
  layoutLengthFollowed,
  layoutLengthOnSwitch,
  layoutLengthOutcome,
  layoutPromptOnModel,
  remixLayoutOutcome,
  remixOriginalClips,
  withLayoutClip,
  withoutLayoutClip,
  type LayoutRoleClip,
} from '@/lib/creator-layout-reference';
import { getVideoDurationRange, isValidVideoDuration, VIDEO_MODELS, videoLengthOptions, type VideoModelId } from '@/lib/client-generation-models';
import { LAYOUT_GRAMMAR_BY_MODEL, layoutRoleLines, withLayoutBlock } from '../../ugc-mobile/lib/layout-reference/layout-reference';

/**
 * The web video creator's layout role: what marking a reference video, taking the mark off,
 * removing the clip and switching models do to the clips and the prompt.
 */

const clip = (id: string, extra: Partial<LayoutRoleClip> = {}): LayoutRoleClip & { name: string } => ({ id, name: `Video reference ${id}`, ...extra });
const ids = (clips: readonly LayoutRoleClip[]) => clips.map((item) => `${item.id}${item.role === 'layout' ? '*' : ''}`).join(' ');

const BODY = 'A courier runs through a night market.';
const SEEDANCE = layoutRoleLines('numbered');
const WAN = layoutRoleLines('joined');
const onSeedance = `${SEEDANCE}\n\n${BODY}`;
const edited = `${SEEDANCE.replace('Follow', 'Loosely follow')}\n\n${BODY}`;

describe('marking a clip as the layout', () => {
  it('moves it first, where the model reads "Video 1", and keeps the rest in order', () => {
    const clips = [clip('1'), clip('2'), clip('3')];
    expect(ids(withLayoutClip(clips, '3'))).toBe('3* 1 2');
    expect(ids(withLayoutClip(clips, '1'))).toBe('1* 2 3');
    // The clip keeps everything else it had: only its place and its role change.
    expect(withLayoutClip(clips, '2')[0]).toEqual({ id: '2', name: 'Video reference 2', role: 'layout' });
  });

  it('holds one layout a run: marking another moves the mark', () => {
    const marked = withLayoutClip([clip('1'), clip('2'), clip('3')], '2');
    const moved = withLayoutClip(marked, '3');
    expect(ids(moved)).toBe('3* 2 1');
    expect(moved.filter((item) => item.role === 'layout')).toHaveLength(1);
  });

  it('changes nothing for a clip the form no longer holds', () => {
    const clips = [clip('1'), clip('2', { role: 'layout' })];
    expect(withLayoutClip(clips, 'gone')).toEqual(clips);
  });

  it('names the marked clip, or none', () => {
    expect(layoutClipOf([clip('1'), clip('2', { role: 'layout' })])?.id).toBe('2');
    expect(layoutClipOf([clip('1')])).toBeNull();
    expect(layoutClipOf([])).toBeNull();
  });

  it('takes the mark off and leaves every clip where it stands', () => {
    const marked = withLayoutClip([clip('1'), clip('2')], '2');
    expect(ids(withoutLayoutClip(marked))).toBe('2 1');
    const plain = [clip('1'), clip('2')];
    expect(withoutLayoutClip(plain)).toEqual(plain);
  });
});

describe('the prompt, as the form changes', () => {
  const carried = { hasLayoutClip: true, carriesClips: true };

  it('opens with the model’s lines once a clip is marked', () => {
    expect(layoutPromptOnModel(BODY, { ...carried, modelId: 'seedance-2-5' })).toBe(onSeedance);
    expect(layoutPromptOnModel('', { ...carried, modelId: 'wan-3.0' })).toBe(`${WAN}\n\n`);
  });

  it('rewrites untouched lines in the grammar of the model switched to', () => {
    expect(layoutPromptOnModel(onSeedance, { ...carried, modelId: 'wan-3.0' })).toBe(`${WAN}\n\n${BODY}`);
    expect(layoutPromptOnModel(onSeedance, { ...carried, modelId: 'minimax-h3' })).toBe(`${layoutRoleLines('controls')}\n\n${BODY}`);
    expect(layoutPromptOnModel(onSeedance, { ...carried, modelId: 'gemini-omni-video' })).toBe(`${layoutRoleLines('role')}\n\n${BODY}`);
    // The same family keeps them as they are.
    expect(layoutPromptOnModel(onSeedance, { ...carried, modelId: 'seedance-2' })).toBe(onSeedance);
  });

  it('takes untouched lines off on a model with no clip slot, and puts them back on the way back', () => {
    const onKling = layoutPromptOnModel(onSeedance, { hasLayoutClip: true, carriesClips: false, modelId: 'kling-4.0' });
    expect(onKling).toBe(BODY);
    expect(layoutPromptOnModel(onKling, { ...carried, modelId: 'seedance-2-5' })).toBe(onSeedance);
    // A clip model whose run leaves the clip out (a published descriptor without the slot).
    expect(layoutPromptOnModel(onSeedance, { hasLayoutClip: true, carriesClips: false, modelId: 'seedance-2-5' })).toBe(BODY);
  });

  it('leaves lines the creator edited alone, whatever the model', () => {
    for (const modelId of ['seedance-2-5', 'wan-3.0', 'minimax-h3']) {
      expect(layoutPromptOnModel(edited, { ...carried, modelId })).toBe(edited);
    }
    expect(layoutPromptOnModel(edited, { hasLayoutClip: true, carriesClips: false, modelId: 'veo-3.1' })).toBe(edited);
  });

  it('leaves the prompt of a form with no layout clip alone', () => {
    for (const prompt of [BODY, onSeedance, edited, '']) {
      expect(layoutPromptOnModel(prompt, { hasLayoutClip: false, carriesClips: true, modelId: 'wan-3.0' })).toBe(prompt);
      expect(layoutPromptOnModel(prompt, { hasLayoutClip: false, carriesClips: false, modelId: 'veo-3.1' })).toBe(prompt);
    }
  });
});

describe('a remix of a layout run', () => {
  /**
   * The page's restore, in its order: the clips the answer holds, each with its place in the run
   * (its place in the list unless said, and no seed where one cannot come back), none of them while a frame the creator added holds the Frames side, then
   * as many as the creator's own clips leave room for, the creator's own after them.
   */
  const remix = (input: {
    places: Array<LayoutRoleClip | null | { place: number | null; seed: LayoutRoleClip | null }>;
    prompt: string;
    own?: LayoutRoleClip[];
    room?: number;
    framesHold?: boolean;
    formTakesPrompt?: boolean;
    modelId?: string;
    carriesClips?: boolean;
  }) => {
    const own = input.own ?? [];
    const originals = remixOriginalClips(
      input.places.map((entry, place) => (entry && 'seed' in entry ? entry : { place, seed: entry })),
      input.prompt,
    );
    const besideFrames = input.framesHold ? [] : originals;
    const restoredClips = own.length === 0 ? besideFrames : besideFrames.slice(0, Math.max(0, (input.room ?? 9) - own.length));
    return remixLayoutOutcome({
      prompt: input.prompt,
      restoredClips,
      ownClips: own,
      formTakesPrompt: input.formTakesPrompt ?? true,
      modelId: input.modelId ?? 'seedance-2-5',
      carriesClips: input.carriesClips ?? true,
    });
  };
  const L = clip('L');
  const R = clip('R');

  it('marks the run’s first clip when it comes back and the prompt still opens with the app’s own lines', () => {
    const restored = remix({ places: [L, R], prompt: onSeedance });
    expect(ids(restored.clips)).toBe('L* R');
    expect(restored.prompt).toBe(onSeedance);
    expect(ids(remix({ places: [L], prompt: withLayoutBlock(BODY, 'role'), modelId: 'gemini-omni-video' }).clips)).toBe('L*');
  });

  it('marks no other clip when the run’s first clip cannot come back, and takes the lines off', () => {
    // The stored first clip has no usable link: the second moves up, and it is not the blocking.
    const restored = remix({ places: [null, R], prompt: onSeedance });
    expect(ids(restored.clips)).toBe('R');
    expect(restored.prompt).toBe(BODY);
  });

  it('marks no other clip when the answer leaves the run’s first clip out altogether, and takes the lines off', () => {
    // Never kept, held back, or no copy in the recipe: the second clip is first in the answer.
    const restored = remix({ places: [{ place: 1, seed: R }], prompt: onSeedance });
    expect(ids(restored.clips)).toBe('R');
    expect(restored.prompt).toBe(BODY);
    // An answer that cannot say which clip was first marks none.
    const unknown = remix({ places: [{ place: null, seed: R }], prompt: onSeedance });
    expect(ids(unknown.clips)).toBe('R');
    expect(unknown.prompt).toBe(BODY);
    // A later clip left out changes nothing for the first.
    expect(ids(remix({ places: [{ place: 0, seed: L }, { place: 2, seed: R }], prompt: onSeedance }).clips)).toBe('L* R');
  });

  it('takes the lines off when the creator’s own clips leave the run’s no room', () => {
    const own = [clip('o1'), clip('o2'), clip('o3')];
    const restored = remix({ places: [L, R], prompt: onSeedance, own, room: 3 });
    expect(ids(restored.clips)).toBe('o1 o2 o3');
    expect(restored.prompt).toBe(BODY);
    // Room for one: the first is the one kept, and it is the layout.
    const beside = remix({ places: [L, R], prompt: onSeedance, own: own.slice(0, 2), room: 3 });
    expect(ids(beside.clips)).toBe('L* o1 o2');
    expect(beside.prompt).toBe(onSeedance);
  });

  it('takes the lines off when a frame the creator added holds the side and no clip comes back', () => {
    const restored = remix({ places: [L, R], prompt: onSeedance, framesHold: true });
    expect(restored.clips).toEqual([]);
    expect(restored.prompt).toBe(BODY);
  });

  it('marks nothing for lines the creator edited or a plain prompt, and leaves such a prompt as it is', () => {
    expect(ids(remix({ places: [L, R], prompt: edited }).clips)).toBe('L R');
    expect(remix({ places: [L, R], prompt: edited }).prompt).toBe(edited);
    expect(remix({ places: [null, R], prompt: edited }).prompt).toBe(edited);
    expect(ids(remix({ places: [L, R], prompt: BODY }).clips)).toBe('L R');
    expect(remix({ places: [L, R], prompt: BODY }).prompt).toBe(BODY);
    expect(remix({ places: [], prompt: BODY })).toEqual({ clips: [], prompt: BODY });
  });

  it('marks nothing on a form that keeps the creator’s own words', () => {
    expect(ids(remix({ places: [L, R], prompt: onSeedance, formTakesPrompt: false }).clips)).toBe('L R');
  });

  it('keeps a clip the creator marked while the remix loaded as the layout, first, with the lines for it', () => {
    const own = [clip('o1', { role: 'layout' })];
    const restored = remix({ places: [L, R], prompt: onSeedance, own });
    expect(ids(restored.clips)).toBe('o1* L R');
    expect(restored.prompt).toBe(onSeedance);
    // The run it remixes had no layout: the creator's mark still gets its lines.
    expect(remix({ places: [L], prompt: BODY, own }).prompt).toBe(onSeedance);
  });

  it('writes the lines for the form’s model, and takes them off where its run carries no clip', () => {
    expect(remix({ places: [L, R], prompt: onSeedance, modelId: 'wan-3.0' }).prompt).toBe(`${WAN}\n\n${BODY}`);
    const noSlot = remix({ places: [L, R], prompt: onSeedance, carriesClips: false });
    expect(ids(noSlot.clips)).toBe('L* R');
    expect(noSlot.prompt).toBe(BODY);
  });
});

describe('the run’s length', () => {
  const lengths = [4, 5, 6, 7, 8, 9, 10, 11, 12];

  it('follows the clip, with the line that says so', () => {
    expect(layoutLengthOutcome({ clipSeconds: 8, lengths, modelName: 'Seedance 2.5' }))
      .toEqual({ duration: 8, note: 'Duration set to 8s, the clip’s length.' });
    expect(layoutLengthOutcome({ clipSeconds: 2, lengths, modelName: 'Seedance 2.5' }))
      .toEqual({ duration: 4, note: 'Duration set to 4s: the clip is 2.0s and Seedance 2.5’s shortest run is 4s.' });
    expect(layoutLengthOutcome({ clipSeconds: 7.6, lengths: [6, 10], modelName: 'Hailuo' }))
      .toEqual({ duration: 6, note: 'Duration set to 6s, the nearest to the clip’s 7.6s.' });
  });

  it('is left alone for a clip whose length was not read', () => {
    expect(layoutLengthOutcome({ clipSeconds: null, lengths, modelName: 'Seedance 2.5' }))
      .toEqual({ duration: null, note: 'The clip’s length could not be read, so the duration is unchanged.' });
  });

  // The lengths the page offers on a model, as its length control lists them.
  const pageLengths = (modelId: VideoModelId) => videoLengthOptions(getVideoDurationRange(modelId), VIDEO_MODELS[modelId].durations);

  it('is a length the model takes, on every model a clip can be marked on', () => {
    for (const modelId of Object.keys(LAYOUT_GRAMMAR_BY_MODEL) as VideoModelId[]) {
      const offered = pageLengths(modelId);
      expect(offered.length, modelId).toBeGreaterThan(0);
      for (const clipSeconds of [1, 3.4, 5, 7.6, 12.4, 26.6, 41]) {
        const fitted = layoutLengthOutcome({ clipSeconds, lengths: offered, modelName: VIDEO_MODELS[modelId].displayName }).duration;
        expect(fitted === null ? false : isValidVideoDuration(modelId, fitted), `${modelId} at ${clipSeconds}s gave ${fitted}`).toBe(true);
      }
    }
  });

  it('follows a clip on Seedance 2.6, each second from 4 to 30', () => {
    const offered = pageLengths('seedance-2-6');
    expect([offered[0], offered.at(-1), offered.length]).toEqual([4, 30, 27]);
    expect(layoutLengthOutcome({ clipSeconds: 26.6, lengths: offered, modelName: 'Seedance 2.6' }))
      .toEqual({ duration: 27, note: 'Duration set to 27s, the nearest to the clip’s 26.6s.' });
    expect(layoutLengthOutcome({ clipSeconds: 41, lengths: offered, modelName: 'Seedance 2.6' }))
      .toEqual({ duration: 30, note: 'Duration set to 30s: the clip is 41.0s and Seedance 2.6’s longest run is 30s.' });
  });

  describe('after a model switch', () => {
    const marked = { followed: true, carried: true, clipSeconds: 12.4, lengths, modelName: 'Seedance 2.5', formDuration: 12, note: 'Duration set to 12s, the nearest to the clip’s 12.4s.' };

    it('is fitted to the clip again on a model that carries it, with that model’s line', () => {
      // The form's own fit would keep 10s here; the clip's nearest of 6 and 10 is said and set.
      expect(layoutLengthOnSwitch({ ...marked, lengths: [6, 10], modelName: 'Hailuo', formDuration: 10 }))
        .toEqual({ duration: 10, note: 'Duration set to 10s: the clip is 12.4s and Hailuo’s longest run is 10s.' });
      expect(layoutLengthOnSwitch({ ...marked, clipSeconds: 7.6, lengths: [6, 10], modelName: 'Hailuo', formDuration: 10 }))
        .toEqual({ duration: 6, note: 'Duration set to 6s, the nearest to the clip’s 7.6s.' });
    });

    it('stays the form’s on a model that leaves the clip out, and still follows the clip on the way back', () => {
      const away = layoutLengthOnSwitch({ ...marked, carried: false, lengths: [5, 8], modelName: 'Veo 3.1', formDuration: 8 });
      expect(away).toEqual({ duration: 8, note: marked.note });
      expect(layoutLengthOnSwitch({ ...marked, formDuration: 8, note: away?.note ?? '' }))
        .toEqual({ duration: 12, note: 'Duration set to 12s, the nearest to the clip’s 12.4s.' });
    });

    it('is the form’s once the creator set another length, and says nothing', () => {
      expect(layoutLengthOnSwitch({ ...marked, followed: false, lengths: [6, 10], formDuration: 6 })).toBeNull();
    });

    it('still follows a marked clip a draft or a remix brought back, while it is the length the clip gives', () => {
      const back = { said: null, clip: clip('L', { role: 'layout', durationSeconds: 7.6 }), lengths };
      expect(layoutLengthFollowed({ ...back, duration: 8 })).toBe(true);
      expect(layoutLengthFollowed({ ...back, duration: 5 })).toBe(false);
      expect(layoutLengthFollowed({ ...back, clip: clip('L', { role: 'layout', durationSeconds: null }), duration: 8 })).toBe(false);
    });

    it('is the creator’s own from the switch they changed it before, even where it meets the clip’s', () => {
      const L = clip('L', { role: 'layout', durationSeconds: 7.6 });
      expect(layoutLengthFollowed({ said: { clipId: 'L', duration: 8 }, clip: L, duration: 8, lengths })).toBe(true);
      expect(layoutLengthFollowed({ said: { clipId: 'L', duration: 8 }, clip: L, duration: 6, lengths })).toBe(false);
      expect(layoutLengthFollowed({ said: { clipId: 'L', duration: null }, clip: L, duration: 8, lengths })).toBe(false);
    });

    it('is the form’s for a clip whose length was not read, and says so', () => {
      expect(layoutLengthOnSwitch({ ...marked, clipSeconds: null, lengths: [6, 10], formDuration: 10 }))
        .toEqual({ duration: 10, note: 'The clip’s length could not be read, so the duration is unchanged.' });
    });
  });
});
