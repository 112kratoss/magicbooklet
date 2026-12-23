import { describe, expect, it } from 'vitest';

import { MULTI_CREATION_REFUSALS } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  creationRefusalLine,
  isSameShots,
  leftOutLines,
  projectEditBody,
  projectShotEdits,
  projectSubmitLabel,
  type LeftOutCreation,
  type ProjectDraftShot,
} from '@/lib/post-project-policy/project-draft';

import mobileApiContract from '../../contracts/mobile-api-v1.json';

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
});

// The server's suite answers the same request with the real service (`post-project-service.test.ts`).
it('a save sends the whole project, as the contract has it', () => {
  const { request } = mobileApiContract.endpoints.createPost.project.edit;
  expect(projectEditBody({
    base: request.base,
    shots: [
      shot('a', { mediaId: 'media-row-2', title: ' The  arrival ' }),
      shot('b', { generationId: 'gen-3', title: 'The crowd' }),
      shot('c', { mediaId: 'media-row-3' }),
    ],
    finalCut: { mediaId: 'media-row-1' },
    title: ' Part 1 ',
    story: 'How it was made.\n',
    visibility: 'public',
    isNsfw: false,
  })).toEqual(request);
});

// The server's words speak of "one of these creations", which names none of twelve.
describe('a creation a project cannot hold', () => {
  it('is named with its reason', () => {
    const leftOut = mobileApiContract.endpoints.getPostCreationDraft.project.leftOut as LeftOutCreation[];
    expect(leftOutLines(leftOut)).toEqual([
      '“The bell before the ring”: a remix of someone else’s post is published on its own, so that its original is credited.',
    ]);
    expect(leftOutLines([{ generationId: 'gone', name: null, code: 'CREATION_ITEM_NOT_FOUND', error: '' }]))
      .toEqual(['One creation: it could not be found, and may have been deleted.']);
  });

  it('has a reason of its own for every refusal of one, and the server’s words for one this app does not know', () => {
    for (const [code, error] of Object.entries(MULTI_CREATION_REFUSALS)) {
      if (code === 'CREATION_ITEMS_COUNT') continue;
      expect(creationRefusalLine('Shot 3', { code, error })).toMatch(/^Shot 3: [ai]/);
      expect(creationRefusalLine('Shot 3', { code, error })).not.toContain(error);
    }
    expect(creationRefusalLine('Shot 3', { code: 'NEW', error: 'It is too long.' })).toBe('Shot 3: It is too long.');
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
