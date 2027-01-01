import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  PRESET_CHECK_UNANSWERED_WORDS,
  presetBoxAction,
  presetQuoteBody,
  presetStartBody,
  readPresetList,
  readPresetQuote,
  readPresetStartResponse,
  readPresetSummary,
  type PresetSummary,
} from '../lib/preset-policy/preset-policy';
import {
  emptyPresetBoxes,
  PRESET_FOLLOW_MAX_MISSES,
  presetFollowRetryDelayMs,
  presetGenerateState,
  presetPickedFileProblem,
  presetQuoteRequest,
  presetStartFailureOutcome,
  presetStatusMethod,
  presetWantsQuote,
  withPresetPick,
  type PresetPickedFile,
  type PresetRunPhase,
} from '../lib/preset-run-view-model';

const endpoints = mobileApiContract.endpoints;
const flat = readPresetSummary(endpoints.getPreset.response.preset) as PresetSummary;
const byLength = readPresetSummary(endpoints.getPreset.responseVariants.priceFollowsLength.preset) as PresetSummary;
const [photoBox, clipBox] = flat.boxes;

// The page asks a person about this company by name and names it on the run; without it every start
// of such a template is refused.
it('keeps the maker the server asks the app to name, and only a name a question can carry', () => {
  const { preset } = endpoints.getPreset.responseVariants.makerAskedAbout;
  expect(readPresetSummary(preset)?.aiMaker).toBe('Future Labs');
  expect(readPresetList({ presets: [preset] })[0].aiMaker).toBe('Future Labs');
  expect(readPresetSummary({ ...preset, aiMaker: 'Two\nlines' })).not.toHaveProperty('aiMaker');
  expect(flat).not.toHaveProperty('aiMaker');
});

const photo: PresetPickedFile = { uri: 'file:///me.jpg', kind: 'image', mimeType: 'image/jpeg', fileName: 'me.jpg', sizeBytes: 1000, durationSeconds: null };
const clip = (durationSeconds: number | null): PresetPickedFile => ({
  uri: 'file:///clip.mp4', kind: 'video', mimeType: 'video/mp4', fileName: 'clip.mp4', sizeBytes: 5000, durationSeconds,
});

describe('a one-tap template in the app', () => {
  it('reads the contract\'s answers as the web does', () => {
    expect(readPresetList(endpoints.listPresets.response).map((preset) => preset.slug)).toEqual(['cosplay-transition', 'dance-swap']);
    expect(flat).toMatchObject({ version: 3, price: { credits: 168, followsLength: false } });
    expect(readPresetQuote(endpoints.quotePreset.response)).toEqual({ version: 3, costCredits: 168 });
    expect(readPresetStartResponse(endpoints.startPresetRun.responseVariants.queued)).toMatchObject({ status: 'waiting', queued: true, statusPath: '/api/generate-video' });
    expect(presetQuoteBody(3, [{ box: 'clip', durationSeconds: 12.4 }])).toEqual(endpoints.quotePreset.request);
    const [photoInput, clipInput] = endpoints.startPresetRun.request.inputs;
    expect(presetStartBody(3, [
      { box: 'photo', url: photoInput.url, storagePath: photoInput.storagePath },
      { box: 'clip', url: clipInput.url, storagePath: clipInput.storagePath, durationSeconds: 12.4 },
    ], 168)).toEqual(endpoints.startPresetRun.request);
  });

  it('calls each empty box in the remix boxes\' words, and holds a picked file to its box', () => {
    expect(presetBoxAction(photoBox)).toBe('Add your image');
    expect(presetBoxAction(clipBox)).toBe('Add your video');
    expect(presetPickedFileProblem(photoBox, clip(10))).toBe('Choose a picture here.');
    expect(presetPickedFileProblem(clipBox, photo)).toBe('Choose a video here.');
    expect(presetPickedFileProblem(clipBox, clip(2))).toBe('Use a clip of at least 4 seconds.');
    expect(presetPickedFileProblem(clipBox, clip(45))).toBe('Use a clip of 30 seconds or less.');
    expect(presetPickedFileProblem(clipBox, clip(null))).toBe('This clip\'s length could not be read. Try another clip.');
    expect(presetPickedFileProblem(clipBox, clip(12))).toBeNull();
  });

  const idle: PresetRunPhase = { phase: 'idle' };
  const state = (
    preset: PresetSummary,
    boxes: ReturnType<typeof emptyPresetBoxes>,
    { quotedCredits = null, repriceKey = null, run = idle, pending = false }: {
      quotedCredits?: number | null;
      repriceKey?: string | null;
      run?: PresetRunPhase;
      pending?: boolean;
    } = {},
  ) => {
    const request = presetQuoteRequest(preset, boxes);
    const wantsQuote = presetWantsQuote(preset, boxes, request?.key ?? null, repriceKey);
    return { request, wantsQuote, ...presetGenerateState(preset, boxes, { quotedCredits, wantsQuote, run, pending }) };
  };

  it('starts a flat-priced template once both boxes hold a file that fits', () => {
    let boxes = emptyPresetBoxes(flat);
    expect(state(flat, boxes)).toMatchObject({ enabled: false, held: false, label: 'Generate · 168 credits', price: '168 credits', startPrice: 168 });
    boxes = withPresetPick(boxes, photoBox, photo);
    boxes = withPresetPick(boxes, clipBox, clip(2));
    expect(state(flat, boxes).enabled).toBe(false);
    boxes = withPresetPick(boxes, clipBox, clip(12));
    expect(state(flat, boxes)).toMatchObject({ enabled: true, wantsQuote: false });
    const running: PresetRunPhase = { phase: 'running', queued: false, cost: 168, generationId: null, statusPath: '/api/generate-video', predictionId: 'p' };
    expect(state(flat, boxes, { run: running }).enabled).toBe(false);
  });

  it('waits for a length-priced template\'s quote of the person\'s clip, kept by the version too', () => {
    let boxes = withPresetPick(emptyPresetBoxes(byLength), byLength.boxes[0], photo);
    boxes = withPresetPick(boxes, byLength.boxes[1], clip(12));
    const waiting = state(byLength, boxes);
    expect(waiting.request).toEqual({ key: '3|[{"box":"clip","durationSeconds":12}]', lengths: [{ box: 'clip', durationSeconds: 12 }] });
    expect(waiting).toMatchObject({ wantsQuote: true, enabled: false, label: 'Generate', price: 'About 230 credits for a 10-second clip' });
    expect(state(byLength, boxes, { quotedCredits: 276 })).toMatchObject({ enabled: true, label: 'Generate · 276 credits', price: '276 credits' });
    // Another version's quote of the same clip is another key.
    expect(presetQuoteRequest({ ...byLength, version: 4 }, boxes)?.key).toBe('4|[{"box":"clip","durationSeconds":12}]');
  });

  // #990's review: after cost_changed every press sent the old price again.
  it('prices a flat template\'s files again once a refusal said the price moved, and never starts at the old price meanwhile', () => {
    let boxes = withPresetPick(emptyPresetBoxes(flat), photoBox, photo);
    boxes = withPresetPick(boxes, clipBox, clip(12));
    const key = presetQuoteRequest(flat, boxes)?.key ?? null;
    expect(state(flat, boxes, { repriceKey: key })).toMatchObject({ wantsQuote: true, startPrice: null, enabled: false });
    expect(state(flat, boxes, { repriceKey: key, quotedCredits: 190 })).toMatchObject({ startPrice: 190, label: 'Generate · 190 credits', enabled: true });
  });

  // #990's review: Generate came back after a lost answer, and a press was a second paid run.
  it('holds Generate while a start may have begun, or a run goes on unseen: the button asks again', () => {
    let boxes = withPresetPick(emptyPresetBoxes(flat), photoBox, photo);
    boxes = withPresetPick(boxes, clipBox, clip(12));
    expect(state(flat, boxes, { pending: true })).toMatchObject({ held: true, enabled: true, label: 'Check again' });
    const unseen: PresetRunPhase = { phase: 'background', generationId: 'gen-1', statusPath: '/api/generate-video', predictionId: 'p' };
    expect(state(flat, boxes, { run: unseen })).toMatchObject({ held: true, label: 'Check again' });
    expect(state(flat, boxes, { run: { phase: 'starting' }, pending: true })).toMatchObject({ held: false, enabled: false });
  });

  it('asks a missed status read again a few times before it stops following', () => {
    expect(PRESET_FOLLOW_MAX_MISSES).toBe(4);
    expect([1, 2, 3, 4].map(presetFollowRetryDelayMs)).toEqual([2_000, 5_000, 10_000, 10_000]);
  });

  it('follows a run on the creators\' status route the start names, and on no other', () => {
    expect(presetStatusMethod('/api/generate-video')).toBe('getVideoGeneration');
    expect(presetStatusMethod('/api/generate-image')).toBe('getImageGeneration');
    expect(presetStatusMethod('/api/generate')).toBe('getMotionGeneration');
    expect(presetStatusMethod('/api/elsewhere')).toBeNull();
  });

  it('reads each failure of the start by the shared rule, as the creators read theirs', () => {
    const errors = endpoints.startPresetRun.errors;
    const thrown = (status: number, details: unknown, sent = true) => presetStartFailureOutcome({ status, details, code: null, message: null, sent });
    expect(thrown(errors.changed.status, errors.changed.body)).toMatchObject({ kind: 'reload' });
    expect(thrown(errors.invalidInputs.status, errors.invalidInputs.body)).toMatchObject({ kind: 'boxes', problems: { clip: 'Use a clip of 30 seconds or less.' } });
    expect(thrown(errors.referenceDurationChanged.status, errors.referenceDurationChanged.body))
      .toEqual({ kind: 'price', credits: 299, lengths: [{ box: 'clip', durationSeconds: 13.1 }] });
    expect(thrown(409, { code: 'cost_changed', error: 'The price of this run changed.' })).toEqual({ kind: 'price', credits: null, lengths: [] });
    expect(thrown(402, { code: 'insufficient_credits', error: 'Insufficient credits.' })).toEqual({ kind: 'short' });
    // No answer, a 502, the start's own catch-all, a start under way: the run may exist.
    expect(thrown(0, { timedOut: true })).toEqual({ kind: 'unconfirmed' });
    expect(thrown(502, null)).toEqual({ kind: 'unconfirmed' });
    expect(thrown(500, { code: 'GENERATION_START_FAILED', error: 'Failed to start generation.' })).toEqual({ kind: 'unconfirmed' });
    expect(thrown(409, { code: 'submission_pending', error: 'Sending.' })).toEqual({ kind: 'unconfirmed' });
    // A deadline that passed before the request left: nothing began.
    expect(thrown(0, { timedOut: true, sent: false }, false)).toEqual({ kind: 'unsent' });
    // A Check again refused before the server looks its key up keeps the start (#988's recheck).
    expect(presetStartFailureOutcome({ status: errors.changed.status, details: errors.changed.body, code: null, message: null, sent: true, replay: true }))
      .toEqual({ kind: 'unconfirmed', message: PRESET_CHECK_UNANSWERED_WORDS });
    expect(presetStartFailureOutcome({ status: 409, details: { code: 'IDEMPOTENCY_KEY_REUSED', error: 'Key reused.' }, code: null, message: null, sent: true, replay: true }))
      .toEqual({ kind: 'unconfirmed', message: PRESET_CHECK_UNANSWERED_WORDS });
    // A refusal with no body read is taken from the error's own code and words.
    expect(presetStartFailureOutcome({ status: 429, details: null, code: 'RATE_LIMITED', message: 'Slow down.', sent: true }))
      .toEqual({ kind: 'refused', message: 'Slow down.' });
  });
});
