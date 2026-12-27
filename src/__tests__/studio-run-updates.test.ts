// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { DIRECTOR_SCHEMA } from '@/lib/anime-studio-director';
import { STUDIO_UPDATES_KEPT, scriptProgress, studioSteps, withStudioUpdate } from '@/lib/studio-run-updates';
import type { StudioUpdate } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

const at = Date.parse('2026-12-27T10:00:00Z');

describe('a run\'s messages', () => {
  it('are added in order with their time, not said twice running, and never more than the table holds', () => {
    const first = withStudioUpdate([], 'Got your idea.', at);
    expect(first).toEqual([{ at: '2026-12-27T10:00:00.000Z', text: 'Got your idea.' }]);
    expect(withStudioUpdate(first, 'Got your idea.', at + 1000)).toBe(first);
    // A step that happens again is told again: a film sent a third time is being filmed.
    expect(withStudioUpdate(first, { text: 'Got your idea.' }, at + 1000)).toHaveLength(2);
    let many: readonly StudioUpdate[] = first;
    for (let index = 0; index < STUDIO_UPDATES_KEPT + 5; index += 1) many = withStudioUpdate(many, `Step ${index}`, at);
    expect(many).toHaveLength(STUDIO_UPDATES_KEPT);
    expect(many.at(-1)?.text).toBe(`Step ${STUDIO_UPDATES_KEPT + 4}`);
  });

  it('say which model turned a try down, and what is done about it', () => {
    const row = { status: 'filming', write_try: 0, busy_since: null, pending_rewrite: null, duration_seconds: 15 } as const;
    const rewrite = { level: 1, refusal: 'content_filter', redrawFrame: false } as const;
    const said = (patch: object) => studioSteps(row, patch as never).map(({ text }) => text);
    expect(said({ pending_rewrite: { ...rewrite, refusedStep: 'video' }, status: 'writing' })).toEqual(['The video model turned this one down. We are changing the words and trying again.']);
    expect(said({ pending_rewrite: { ...rewrite, refusedStep: 'frame' }, status: 'writing' })[0]).toContain('The image model');
    // Refused by us, it was sent to nobody.
    expect(said({ pending_rewrite: { ...rewrite, refusal: 'prompt_gate', refusedStep: 'video' }, status: 'writing' })[0]).toMatch(/^Our own check turned this one down\./);
    expect(said({ video_generation_id: null, video_try: 2 })).toEqual(['The video model turned this one down. We are sending it again as it is.']);
    expect(said({ video_generation_id: null, video_try: 2, resends_used: 1 })).toEqual(['The video service lost this one. We are sending it again.']);
    expect(said({ frame_generation_id: null, frame_try: 2, resends_used: 1 })).toEqual(['The image service lost this one. We are sending it again.']);
    expect(said({ busy_since: '2026-12-27T10:00:00Z' })).toEqual(['The studio is busy. We are waiting for our turn.']);
    expect(studioSteps({ ...row, busy_since: '2026-12-27T10:00:00Z' }, { busy_since: '2026-12-27T10:00:00Z' })).toEqual([]);
    expect(studioSteps({ ...row, video_try: 2 }, { video_generation_id: 'b' })).toEqual([{ text: 'Asking for the film again.' }]);
    expect(studioSteps({ ...row, video_try: 1 }, { video_generation_id: 'a' })).toEqual([{ text: 'Filming all 15 seconds. This usually takes a few minutes.' }]);
    expect(studioSteps({ ...row, frame_try: 2 }, { frame_generation_id: 'b' })).toEqual([{ text: 'Asking for the first frame again.' }]);
    const unchecked = { unchecked_since: '2026-12-27T10:00:00Z' };
    expect(said(unchecked)).toEqual(['Our check of the picture did not go through. We are trying it again.']);
    expect(studioSteps({ ...row, ...unchecked }, unchecked)).toEqual([]);
    // Bookkeeping says nothing, and why a run ended is said by its failure.
    for (const quiet of [{ frame_try: 1 }, { write_try: 0 }, { writer_charge: null }, { status: 'failed' }]) expect(said(quiet)).toEqual([]);
  });
});

describe('what a step made', () => {
  const row = { status: 'drawing', write_try: 0, busy_since: null, pending_rewrite: null, duration_seconds: 15 } as const;

  it('is shown with it, with what it cost, what made it and how long that took', () => {
    const frame = { generationId: 'frame-1', credits: 10, model: 'GPT Image 2', took: '0:52' };
    expect(studioSteps(row, { status: 'filming' }, { frame })).toEqual([{
      text: 'The first frame is ready.',
      credits: 10,
      details: [{ label: 'Made with', text: 'GPT Image 2' }, { label: 'Took', text: '0:52' }],
      media: { kind: 'image', generationId: 'frame-1', url: null },
    }]);
    // Nothing is made up of what is not known, and a free one names no price.
    expect(studioSteps({ ...row, status: 'filming' }, { status: 'succeeded' }, { film: { generationId: 'film-1', credits: 0, model: null, took: null } }))
      .toEqual([{ text: 'Your clip is ready.', media: { kind: 'video', generationId: 'film-1', url: null } }]);
    expect(studioSteps(row, { status: 'filming' })).toEqual([{ text: 'The first frame is ready.' }]);
  });

  it('is never taken for a repeat: a run that makes two clips shows both', () => {
    const clip = (id: string) => ({ text: 'A clip is ready.', media: { kind: 'video' as const, generationId: id, url: null } });
    const both = withStudioUpdate(withStudioUpdate([], clip('a'), at), clip('b'), at + 1000);
    expect(both.map(({ media }) => media?.generationId)).toEqual(['a', 'b']);
  });

  it('is, of a script, its story and every line with its meaning, once where that is the line itself', () => {
    const script = { story: 'He bets his sword. ', lines: [{ speaker: 'THE REAPER', words: 'くらえ！', meaning: 'Take this!' }, { speaker: 'THE SHINOBI', words: 'Catch!', meaning: 'catch!' }] };
    const [step] = studioSteps({ ...row, status: 'writing' }, { scene: { title: 'Roof' } as never, writer_charge: { cost: 2 } as never }, { script });
    expect(step).toEqual({
      text: 'The script is ready: “Roof”.',
      credits: 2,
      details: [{ label: 'The story', text: 'He bets his sword.' }, { label: 'What they say', text: 'THE REAPER: くらえ！ (Take this!)\nTHE SHINOBI: Catch!' }],
    });
    expect(studioSteps({ ...row, status: 'writing' }, { scene: { title: 'Roof' } as never }, { script: { story: '', lines: [] } })).toEqual([{ text: 'The script is ready: “Roof”.' }]);
  });
});

describe('how far a script is', () => {
  it('is told as each part of it is done, each once, from what has come so far', () => {
    const tell = vi.fn();
    const hear = scriptProgress(tell);
    const script = JSON.stringify({
      step1Story: { question: 'Who falls?' }, step2Cast: [{ screenName: 'A' }], step3Look: {}, step4Language: 'Japanese',
      step4Script: [{ line: { words: 'かかってこい！' }, seconds: 1 }, { line: { words: '' }, seconds: 2 }, { line: { words: 'まて！' }, seconds: 0.5 }],
      step5Sound: 'Cracks.', step6FramePrompt: 'A roof.', step7Title: 'Roof',
    });
    const heard: string[][] = [];
    for (let length = 1; length <= script.length; length += 1) {
      const before = tell.mock.calls.length;
      hear(script.slice(0, length));
      if (tell.mock.calls.length > before) heard.push([script.slice(0, length).match(/"(step\d\w+)"$/)?.[1] ?? '', tell.mock.calls.at(-1)![0]]);
    }
    expect(heard).toEqual([
      ['step2Cast', 'The story is worked out.'],
      ['step3Look', 'The characters are set.'],
      ['step4Script', 'Planning the shots, one by one.'],
      ['step5Sound', '3 shots planned, with 2 spoken lines.'],
    ]);
    // They are the fields the writer is asked for.
    expect(Object.keys((DIRECTOR_SCHEMA as { properties: object }).properties)).toEqual(expect.arrayContaining(heard.map(([field]) => field)));
  });
});
