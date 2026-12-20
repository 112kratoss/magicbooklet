import { describe, expect, it } from 'vitest';

import {
  layoutClipOf,
  layoutLengthOutcome,
  layoutPromptOnModel,
  withLayoutClip,
  withoutLayoutClip,
  withRestoredLayoutClip,
  type LayoutRoleClip,
} from '@/lib/creator-layout-reference';
import { layoutRoleLines, withLayoutBlock } from '../../ugc-mobile/lib/layout-reference/layout-reference';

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
  it('marks the first clip when the prompt still opens with the app’s own lines', () => {
    expect(ids(withRestoredLayoutClip([clip('a'), clip('b')], onSeedance))).toBe('a* b');
    expect(ids(withRestoredLayoutClip([clip('a')], withLayoutBlock(BODY, 'role')))).toBe('a*');
  });

  it('marks nothing for a prompt the creator edited, a plain prompt, or a run with no clip', () => {
    expect(ids(withRestoredLayoutClip([clip('a'), clip('b')], edited))).toBe('a b');
    expect(ids(withRestoredLayoutClip([clip('a'), clip('b')], BODY))).toBe('a b');
    expect(withRestoredLayoutClip([], onSeedance)).toEqual([]);
  });

  it('keeps a mark the clips already carry', () => {
    expect(ids(withRestoredLayoutClip([clip('a', { role: 'layout' }), clip('b')], onSeedance))).toBe('a* b');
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
});
