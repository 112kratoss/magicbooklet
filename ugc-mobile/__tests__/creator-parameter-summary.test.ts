import { describe, expect, it } from 'vitest';

import { APP_CREATOR_OPENINGS } from '@/lib/app-creator-opening/app-creator-opening';
import { creatorParameterSummary, creatorRunShortSummary } from '@/lib/creator-parameter-summary';
import type { CatalogChoiceControl } from '@/lib/generation-model-catalog';
import { createOpeningCreationDraft } from '@/lib/generation-model-draft';
import { createDefaultCreationDraft, type MediaDraft } from '@/lib/media-creation-view-model';

/**
 * The creator bar's summary reads the draft and its model into the words the web creators use
 * too; the words themselves are held by src/__tests__/creator-settings-summary.test.ts.
 */

const modeControl: CatalogChoiceControl = {
  key: 'mode',
  label: 'Quality mode',
  type: 'choice',
  presentation: 'chips',
  defaultValue: 'std',
  options: [
    { value: 'std', label: 'Standard' },
    { value: 'pro', label: 'Pro 1080p' },
  ],
};

function clip(durationSeconds: number | null): MediaDraft {
  return { id: 'clip-1', kind: 'video', url: 'https://cdn.example.com/moves.mp4', fileName: 'moves.mp4', displayName: 'moves', durationSeconds };
}

describe('the video bar summary', () => {
  it('reads the draft\'s resolution, ratio and length before its model is in', () => {
    expect(creatorParameterSummary(createDefaultCreationDraft('video'), null)).toBe('720P · 9:16 · 5s');
  });

  it('reads the resolution the chosen mode\'s label names over the resolution setting', () => {
    const model = { controls: [modeControl] };
    expect(creatorParameterSummary({ ...createDefaultCreationDraft('video'), mode: 'pro' }, model)).toBe('1080P · 9:16 · 5s');
    expect(creatorParameterSummary({ ...createDefaultCreationDraft('video'), mode: 'std' }, model)).toBe('720P · 9:16 · 5s');
  });

  it('reads the mode\'s own value where the model has no mode control', () => {
    const draft = { ...createDefaultCreationDraft('video'), mode: '1080p', aspectRatio: '16:9' };
    expect(creatorParameterSummary(draft, { controls: [] })).toBe('1080P · 16:9 · 5s');
  });

  it('reads the mode\'s own value where the mode control lists no such option, or is no choice', () => {
    const draft = { ...createDefaultCreationDraft('video'), mode: '1080p' };
    expect(creatorParameterSummary(draft, { controls: [modeControl] })).toBe('1080P · 9:16 · 5s');
    const toggle = { key: 'mode', label: 'Mode', type: 'boolean' as const, presentation: 'toggle' as const, defaultValue: true };
    expect(creatorParameterSummary(draft, { controls: [toggle] })).toBe('1080P · 9:16 · 5s');
  });

  it('says whether the run makes sound where its model has sound to switch, as the web chip does', () => {
    const sound = { key: 'sound', label: 'Sound', type: 'boolean' as const, presentation: 'toggle' as const, defaultValue: false };
    const draft = { ...createDefaultCreationDraft('video'), resolution: '480p', sound: true };
    expect(creatorParameterSummary(draft, { controls: [sound] })).toBe('480P · 9:16 · 5s · Sound on');
    expect(creatorParameterSummary({ ...draft, sound: false }, { controls: [sound] })).toBe('480P · 9:16 · 5s · Sound off');
    expect(creatorParameterSummary(draft, { controls: [] })).toBe('480P · 9:16 · 5s');
  });

  it('says the sound of an opening before its model is in, as the model then does', () => {
    const draft = { ...createOpeningCreationDraft('video'), sound: false };
    // The app's own opening has no sound to switch, so it says none.
    expect(creatorParameterSummary(draft, null, APP_CREATOR_OPENINGS.video)).toBe('360P · 16:9 · 5s');
    const withSound = { settings: { ...APP_CREATOR_OPENINGS.video.settings, sound: false } };
    expect(creatorParameterSummary(draft, null, withSound)).toBe('360P · 16:9 · 5s · Sound off');
    expect(creatorParameterSummary(draft, null)).toBe('360P · 16:9 · 5s');
    // Once the model is in, its controls decide.
    expect(creatorParameterSummary(draft, { controls: [] }, withSound)).toBe('360P · 16:9 · 5s');
  });

  it('gives a multi-shot run\'s length as its shots together, as the request sends them', () => {
    const draft = {
      ...createDefaultCreationDraft('video'),
      isMultiShot: true,
      multiPrompts: [{ id: 'shot-1', prompt: '', duration: 3 }, { id: 'shot-2', prompt: '', duration: 4.6 }],
    };
    expect(creatorParameterSummary(draft, null)).toBe('720P · 9:16 · 8s');
  });
});

describe('the motion bar summary', () => {
  it('reads the quality and the clip\'s length, rounded up', () => {
    const draft = { ...createDefaultCreationDraft('motion'), mode: '1080p' as const, referenceVideo: clip(7.2) };
    expect(creatorParameterSummary(draft, null)).toBe('1080P · 8s');
  });

  it('takes the draft\'s length for a clip whose own is unknown', () => {
    const draft = { ...createDefaultCreationDraft('motion'), referenceVideo: clip(null), duration: 10 };
    expect(creatorParameterSummary(draft, null)).toBe('720P · 10s');
  });

  it('asks for the motion while there is no clip, whatever length the draft holds', () => {
    const draft = { ...createDefaultCreationDraft('motion'), duration: 10 };
    expect(creatorParameterSummary(draft, null)).toBe('720P · Add motion');
  });
});

describe('what a model row says its price is for', () => {
  const model = { controls: [modeControl] };

  it('reads a video\'s resolution and length, by the mode\'s label where that names one', () => {
    const draft = { ...createDefaultCreationDraft('video'), resolution: '480p' };
    expect(creatorRunShortSummary(draft, { controls: [] })).toBe('480P · 5s');
    expect(creatorRunShortSummary({ ...draft, mode: 'pro' }, model)).toBe('1080P · 5s');
    expect(creatorRunShortSummary({
      ...draft,
      isMultiShot: true,
      multiPrompts: [{ id: 'shot-1', prompt: '', duration: 3 }, { id: 'shot-2', prompt: '', duration: 4.6 }],
    }, model)).toBe('480P · 8s');
  });

  it('reads a picture\'s resolution alone, and a motion run as its bar does', () => {
    expect(creatorRunShortSummary({ ...createDefaultCreationDraft('image'), resolution: '2K' }, { controls: [] })).toBe('2K');
    const motion = { ...createDefaultCreationDraft('motion'), mode: '1080p' as const, referenceVideo: clip(7.2) };
    expect(creatorRunShortSummary(motion, { controls: [] })).toBe('1080P · 8s');
  });
});
