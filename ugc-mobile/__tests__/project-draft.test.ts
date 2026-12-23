import { describe, expect, it } from 'vitest';

import {
  isSameShots,
  projectSaveSteps,
  projectShotEdits,
  projectSubmitLabel,
  shotsAfterSave,
  type ProjectDraftShot,
} from '@/lib/post-project-policy/project-draft';

/** A project while its editor holds it (owner, 2026-12-23), the same rules in the web's and the app's. */

const shot = (key: string, extra: Partial<ProjectDraftShot> = {}): ProjectDraftShot => ({
  key, mediaId: null, generationId: `creation-${key}`, title: '', mediaKind: 'video', previewUrl: null, width: null, height: null, creation: null, ...extra,
});

describe('the shots of a save', () => {
  it('name the row a shot has, or the creation of one that is new, with its title', () => {
    expect(projectShotEdits([shot('a', { mediaId: 'row-a', title: ' The  gate ' }), shot('b')])).toEqual([
      { title: 'The gate', mediaId: 'row-a' },
      { title: null, generationId: 'creation-b' },
    ]);
  });

  it('are the same only in the same order and under the same titles', () => {
    const shots = [shot('a', { title: 'The gate' }), shot('b')];
    expect(isSameShots(shots, [shot('a', { title: 'The gate ' }), shot('b')])).toBe(true);
    expect(isSameShots(shots, [shots[1]!, shots[0]!])).toBe(false);
    expect(isSameShots(shots, [shots[0]!])).toBe(false);
    expect(isSameShots(shots, [shot('a', { title: 'The door' }), shot('b')])).toBe(false);
  });

  it('take the rows they were saved as, the final cut’s first where there is one', () => {
    const shots = [shot('a', { title: 'The gate' }), shot('b')];
    expect(shotsAfterSave(shots, ['row-a', 'row-b'])).toEqual([{ ...shots[0], mediaId: 'row-a' }, { ...shots[1], mediaId: 'row-b' }]);
    expect(shotsAfterSave(shots, ['cut', 'row-a', 'row-b'])?.map((saved) => saved.mediaId)).toEqual(['row-a', 'row-b']);
    // An answer that does not fit them is no answer.
    for (const answer of [undefined, [], ['row-a'], ['cut', 'extra', 'row-a', 'row-b'], ['row-a', 7], ['row-a', '']]) {
      expect(shotsAfterSave(shots, answer)).toBeNull();
    }
  });
});

describe('the two halves of an edit', () => {
  const both = { media: true, words: true };

  it('put the shots in place before a project opens up', () => {
    expect(projectSaveSteps({ ...both, from: 'private', to: 'public' })).toEqual(['media', 'words']);
    expect(projectSaveSteps({ ...both, from: 'public', to: 'public' })).toEqual(['media', 'words']);
  });

  it('close a project before anything is added to it', () => {
    expect(projectSaveSteps({ ...both, from: 'public', to: 'private' })).toEqual(['words', 'media']);
    expect(projectSaveSteps({ ...both, from: 'public', to: 'unlisted' })).toEqual(['words', 'media']);
  });

  it('are only what changed', () => {
    expect(projectSaveSteps({ media: false, words: true, from: 'private', to: 'private' })).toEqual(['words']);
    expect(projectSaveSteps({ media: true, words: false, from: 'public', to: 'public' })).toEqual(['media']);
    expect(projectSaveSteps({ media: false, words: false, from: 'public', to: 'public' })).toEqual([]);
  });
});

describe('the editor’s button', () => {
  it('says where a new project goes', () => {
    expect(['public', 'unlisted', 'private'].map((to) => projectSubmitLabel(null, to as 'public')))
      .toEqual(['Publish project', 'Share by link', 'Save project']);
  });

  it('says so of a change only where it opens the project up', () => {
    expect(projectSubmitLabel('private', 'public')).toBe('Publish project');
    expect(projectSubmitLabel('unlisted', 'public')).toBe('Publish project');
    expect(projectSubmitLabel('private', 'unlisted')).toBe('Share by link');
    expect(projectSubmitLabel('public', 'private')).toBe('Save changes');
    expect(projectSubmitLabel('public', 'public')).toBe('Save changes');
  });
});
