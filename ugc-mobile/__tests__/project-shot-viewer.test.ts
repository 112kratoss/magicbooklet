import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import {
  forgetUncoveredProject,
  handOverUncoveredProject,
  projectShotHref,
  readUncoveredProject,
  shotGrid,
  shotSharePath,
  shotsShownFirst,
  shotStageHeight,
} from '@/lib/project-shot-viewer';

vi.mock('@/lib/auth', () => ({ useAuth: () => ({}) }));

import { projectQueryKey, readProject, seedProject } from '@/lib/use-project-shots';

/** A project's shots in the app (owner, 2026-12-23), apart from what draws them. */

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const project = (over: Partial<ImmersivePreviewItem> = {}) => ({ id: POST, showcasePostId: POST, sourceType: 'showcase', ...over }) as ImmersivePreviewItem;

describe('the address of a shot', () => {
  it('counts from one, and says whose read it takes', () => {
    expect(projectShotHref(project(), 2)).toBe(`/post/shots/${POST}?shot=3`);
    expect(projectShotHref(project({ sourceType: 'owner-post' }), 0)).toBe(`/post/shots/${POST}?shot=1&own=1`);
    expect(projectShotHref(project({ isNsfw: true }), 0)).toBe(`/post/shots/${POST}?shot=1&uncovered=1`);
    expect(shotSharePath(POST, 2)).toBe(`/showcase/${POST}?shot=3`);
  });
});

describe('a mature project uncovered on its page', () => {
  afterEach(forgetUncoveredProject);

  it('goes to its shots by hand, for that post alone, until they are closed', () => {
    const uncovered = project({ isNsfw: true });
    handOverUncoveredProject(uncovered);
    expect(readUncoveredProject(POST)).toBe(uncovered);
    expect(readUncoveredProject('another')).toBeNull();
    forgetUncoveredProject();
    expect(readUncoveredProject(POST)).toBeNull();
  });
});

describe('the grid', () => {
  it('stands two widescreen shots beside each other on a phone, and three upright ones', () => {
    expect(shotGrid('wide', 358)).toEqual({ columns: 2, gap: 10, tileWidth: 174, tileHeight: 98 });
    expect(shotGrid('tall', 358).columns).toBe(3);
    // The narrowest phone still has two, and a tablet no more than four.
    expect(shotGrid('wide', 280).columns).toBe(2);
    expect(shotGrid('wide', 1000).columns).toBe(4);
  });

  it('draws four rows first, and no "Show all" for one row more', () => {
    expect(shotsShownFirst(30, 2)).toBe(8);
    expect(shotsShownFirst(10, 2)).toBe(10);
    expect(shotsShownFirst(11, 2)).toBe(8);
    expect(shotsShownFirst(3, 2)).toBe(3);
  });

  it('gives a shot a stage as tall as it is, with room for its words', () => {
    expect(shotStageHeight('wide', 390, 700)).toBe(Math.round(700 * 0.36));
    expect(shotStageHeight('tall', 390, 700)).toBe(Math.round(700 * 0.64));
  });
});

describe('the read of a project', () => {
  const answered = (over: Record<string, unknown> = {}) => ({
    id: POST, title: 'King of Anime', prompt: '', body: '', category: 'video', postFormat: 'media', mediaUrl: 'u', mediaKind: 'video',
    saveCount: 0, remixCount: 0, commentCount: 0, createdAt: '2026-12-23T00:00:00Z', creator: { id: 'creator-1', username: 'film', name: null, avatar: null },
    sourceKind: 'magicbooklet', sourceTool: null, generationId: null, asset: null, canRemix: true, model: 'manual',
    mediaItems: [{ id: 'cut', url: 'u', mediaKind: 'video', project: { shotCount: 1, hasFinalCut: true } }],
    projectShots: [{ id: 'shot-1', url: 's', mediaKind: 'video', projectRole: 'shot' }],
    ...over,
  });
  const options = { own: false, viewerId: 'viewer-1', owner: { creatorLabel: '@film' } };

  it('is not done without its shots: a list’s answer is not taken for one', async () => {
    const getShowcasePost = vi.fn().mockResolvedValue({ success: true, item: answered() });
    const read = await readProject({ getShowcasePost, getOwnerPost: vi.fn() } as never, POST, options);
    expect(read.projectShots?.map((shot) => shot.id)).toEqual(['shot-1']);
    getShowcasePost.mockResolvedValue({ success: true, item: answered({ projectShots: undefined }) });
    await expect(readProject({ getShowcasePost, getOwnerPost: vi.fn() } as never, POST, options)).rejects.toThrow('without its shots');
  });

  it('is kept for the shot it opens, never a mature one, and never over one already read', () => {
    const cache = new Map<string, unknown>();
    const queryClient = {
      getQueryData: (key: readonly unknown[]) => cache.get(JSON.stringify(key)),
      setQueryData: (key: readonly unknown[], value: unknown) => void cache.set(JSON.stringify(key), value),
    } as never;
    const shots = [{ id: 'shot-1' }] as never;
    seedProject(queryClient, project({ projectShots: shots, isNsfw: true }), 'viewer-1');
    seedProject(queryClient, project(), 'viewer-1');
    expect(cache.size).toBe(0);
    const first = project({ projectShots: shots });
    seedProject(queryClient, first, 'viewer-1');
    seedProject(queryClient, project({ projectShots: shots }), 'viewer-1');
    expect(cache.get(JSON.stringify(projectQueryKey(POST, 'viewer-1', false)))).toBe(first);
  });
});
