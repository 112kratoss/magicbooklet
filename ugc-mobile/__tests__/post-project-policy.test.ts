import { describe, expect, it } from 'vitest';

import {
  clipLengthLabel,
  moveShot,
  normalizeShotTitle,
  PROJECT_MAX_SHOTS,
  projectChipLabel,
  isProjectRecipe,
  projectCreateFields,
  projectOfMedia,
  projectPromptTitle,
  projectSelectionState,
  readProjectSummary,
  shotName,
  shotPlaceLabel,
} from '@/lib/post-project-policy/post-project-policy';

describe('what a card reads of a project', () => {
  it('is on the cover, and on nothing else', () => {
    expect(projectOfMedia([{ project: { shotCount: 28, hasFinalCut: true } }])).toEqual({ shotCount: 28, hasFinalCut: true });
    expect(projectOfMedia([{}, { project: { shotCount: 28, hasFinalCut: true } }])).toBeNull();
    expect(projectOfMedia([])).toBeNull();
    expect(projectOfMedia(undefined)).toBeNull();
  });

  it('reads a malformed answer as an ordinary post', () => {
    for (const value of [null, 'project', {}, { shotCount: 0 }, { shotCount: '3' }, { shotCount: 2.5 }]) {
      expect(readProjectSummary(value)).toBeNull();
    }
    expect(readProjectSummary({ shotCount: 1 })).toEqual({ shotCount: 1, hasFinalCut: false });
  });

  it('says its size, in words for a screen reader', () => {
    expect(projectChipLabel({ shotCount: 28, hasFinalCut: true })).toEqual({ text: 'Project · 28 shots', spoken: 'Project with 28 shots' });
    expect(projectChipLabel({ shotCount: 1, hasFinalCut: false }).text).toBe('Project · 1 shot');
  });
});

describe('a shot', () => {
  it('is called by its title, or by its place', () => {
    expect(shotName('The arrival', 2)).toBe('The arrival');
    expect(shotName('  ', 2)).toBe('Shot 3');
    expect(shotName(null, 0)).toBe('Shot 1');
    expect(shotPlaceLabel(2, 28)).toBe('Shot 3 of 28');
  });

  it('keeps its title on one line', () => {
    expect(normalizeShotTitle('  The\n arrival  ')).toBe('The arrival');
    expect(normalizeShotTitle(' \n ')).toBeNull();
    // Pasted with nothing in it to see, it would draw as a shot with an empty name; a joined emoji keeps its joiner.
    expect(normalizeShotTitle('\u200b\u2060 \ufeff')).toBeNull();
    expect(normalizeShotTitle(' \u{1f468}\u200d\u{1f680} ')).toBe('\u{1f468}\u200d\u{1f680}');
    expect(normalizeShotTitle(12)).toBeNull();
  });

  it('says how long it runs', () => {
    expect([8, 8.4, 0.3, 177, 3723].map(clipLengthLabel)).toEqual(['0:08', '0:08', '0:01', '2:57', '1:02:03']);
    expect([null, undefined, 0, -4, Number.NaN].map(clipLengthLabel)).toEqual(['', '', '', '', '']);
  });

  it('moves to another place, the rest keeping their order', () => {
    expect(moveShot(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveShot(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveShot(['a', 'b'], 0, 9)).toEqual(['b', 'a']);
    expect(moveShot(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });
});

describe('the name of a prompt in the recipe', () => {
  it('is its shot, or every shot that shares it', () => {
    expect(projectPromptTitle([{ index: 2, title: 'The arrival' }], ['Kling 4.5'])).toBe('Shot 3 · The arrival · Kling 4.5');
    expect(projectPromptTitle([{ index: 2, title: null }], ['Kling 4.5'])).toBe('Shot 3 · Kling 4.5');
    expect(projectPromptTitle([{ index: 2, title: 'The arrival' }], [])).toBe('Shot 3 · The arrival');
    expect(projectPromptTitle([2, 3, 8].map((index) => ({ index, title: 'x' })), ['Kling 4.5'])).toBe('Shots 3, 4 and 9 · Kling 4.5');
    expect(projectPromptTitle(Array.from({ length: 12 }, (_, index) => ({ index, title: null })), ['Kling 4.5']))
      .toBe('Shots 1, 2, 3, 4, 5 and 7 more · Kling 4.5');
  });

  it('says of the recipe that it is a project’s', () => {
    const media = { kind: 'media', mediaKeys: ['a'] };
    const prompts = [[0], [1, 2]].map((places) => ({ type: 'prompt', scope: media, title: projectPromptTitle(places.map((index) => ({ index, title: null })), ['Kling 4.5']) }));
    expect(isProjectRecipe(prompts)).toBe(true);
    // Its creator's own notes beside them change nothing.
    expect(isProjectRecipe([...prompts, { type: 'note', scope: null, title: 'How it was cut' }])).toBe(true);
    // A post of several names its prompts by their model, and an ordinary recipe is for no media.
    expect(isProjectRecipe([{ type: 'prompt', scope: media, title: 'Exact prompt · Kling 4.5' }])).toBe(false);
    expect(isProjectRecipe([{ type: 'prompt', scope: null, title: 'Shot 1' }])).toBe(false);
    expect(isProjectRecipe([])).toBe(false);
    expect(isProjectRecipe(undefined)).toBe(false);
  });
});

describe('making one', () => {
  it('takes one creation to fifty', () => {
    expect(projectSelectionState(0)).toMatchObject({ canMake: false, canAdd: true });
    expect(projectSelectionState(1)).toMatchObject({ canMake: true, canAdd: true });
    expect(projectSelectionState(PROJECT_MAX_SHOTS)).toMatchObject({ canMake: true, canAdd: false });
  });

  it('sends the shots in order, their titles beside them, and a final cut only where there is one', () => {
    const draft = {
      shots: [{ generationId: 'b', title: ' The arrival ' }, { generationId: 'a', title: '' }],
      finalCut: null,
      title: ' Part 1 ',
      story: ' How it was made. ',
      visibility: 'private' as const,
      isNsfw: false,
    };
    expect(projectCreateFields(draft)).toEqual({
      project: 'true',
      generationIds: '["b","a"]',
      shotTitles: '["The arrival",null]',
      title: 'Part 1',
      body: 'How it was made.',
      visibility: 'private',
      isNsfw: 'false',
      postFormat: 'mixed',
    });
    const finalCut = { storagePath: 'uploads/user/cut.mp4', originalName: 'cut.mp4', contentType: 'video/mp4', durationSeconds: 177 };
    const withCut = projectCreateFields({ ...draft, story: ' ', finalCut });
    expect(JSON.parse(withCut.finalCut!)).toEqual(finalCut);
    expect(withCut).toMatchObject({ postFormat: 'media' });
    expect(withCut).not.toHaveProperty('body');
  });
});
