import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

const getOwnerPostDetailMock = vi.hoisted(() => vi.fn());
const getServerAuthStateMock = vi.hoisted(() => vi.fn());
const getServerPublicIdentityMock = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-vercel-ip-country': 'US' })),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('@/lib/owner-posts', () => ({
  getOwnerPostDetail: getOwnerPostDetailMock,
}));

vi.mock('@/lib/supabase-server', () => ({
  getServerAuthState: getServerAuthStateMock,
  getServerPublicIdentity: getServerPublicIdentityMock,
}));

vi.mock('@/components/AuthProvider', () => ({
  AuthProvider: vi.fn(({ children }) => (
    <div data-testid="auth-provider">{children}</div>
  )),
}));

vi.mock('@/app/post/new/NewPostClient', () => ({
  default: vi.fn(() => <div data-testid="new-post-client" />),
}));

vi.mock('@/app/post/new/ProjectComposer', () => ({
  default: vi.fn(() => <div data-testid="project-composer" />),
}));

describe('EditPostPage', () => {
  it('wraps the editor in AuthProvider using the resolved server auth state', async () => {
    const session = {
      access_token: 'token-1',
      user: { id: 'user-1' },
    };

    getServerAuthStateMock.mockResolvedValue({
      session,
      credits: 12,
    });
    getServerPublicIdentityMock.mockReturnValue({ username: 'maya-k', displayName: 'Maya K' });
    getOwnerPostDetailMock.mockResolvedValue({
      id: 'post-1',
      generationId: 'generation-1',
      title: 'Paid unlock draft',
      description: null,
      prompt: null,
      body: 'A post with an unlock draft.',
      visibility: 'private',
      category: 'image',
      postFormat: 'media',
      sourceKind: 'generation',
      sourceTool: 'Minimax',
      sourceToolSlug: 'minimax',
      mediaUrl: 'https://example.com/image.png',
      mediaKind: 'image',
      archivedAt: null,
      resourceBundleInput: { accessMode: 'none' },
      hasPaidOrders: false,
    });

    const { default: EditPostPage } = await import('@/app/post/[id]/edit/page');
    const { AuthProvider } = await import('@/components/AuthProvider');

    const result = await EditPostPage({
      params: Promise.resolve({ id: 'post-1' }),
      searchParams: Promise.resolve({ from: 'creations', focus: 'price' }),
    });

    expect(getOwnerPostDetailMock).toHaveBeenCalledWith('post-1', 'user-1', {
      countryCode: 'US',
    });
    expect(isValidElement(result)).toBe(true);
    expect(result.type).toBe(AuthProvider);
    expect(result.props).toMatchObject({
      initialSession: session,
      initialCredits: 12,
      hasResolvedInitialState: true,
    });
    // The handle and name read with the session say whether a public save must ask for them.
    expect(getServerPublicIdentityMock).toHaveBeenCalledWith(expect.objectContaining({ session }));
    expect(result.props.children.props.initialPublicIdentity).toEqual({ username: 'maya-k', displayName: 'Maya K' });
  });

  // Owner, 2026-12-23: a project's shots and final cut change too, in an editor of its own.
  it('opens a project in the project editor, whole', async () => {
    getServerAuthStateMock.mockResolvedValue({ session: { access_token: 'token-1', user: { id: 'user-1' } }, credits: 12 });
    getServerPublicIdentityMock.mockReturnValue(null);
    const media = (id: string, extra: Record<string, unknown>) => ({
      id, mediaKind: 'video', url: `/api/media/${id}.mp4`, displayUrl: null, renditionUrl: null, previewUrl: `/api/media/${id}.webp`,
      originalName: `${id}.mp4`, durationSeconds: 8, ...extra,
    });
    const creation = { generationId: 'generation-1', model: 'kling-4.5', modelLabel: 'Kling 4.5' };
    const project = {
      id: 'post-1',
      generationId: null,
      title: 'The arrival',
      rawTitle: 'The arrival',
      description: null,
      body: 'How it was made.',
      visibility: 'unlisted',
      archivedAt: null,
      isNsfw: false,
      mediaItems: [media('cut', { projectRole: 'final_cut', renditionUrl: '/api/media/cut-720.mp4', durationSeconds: 177 })],
      projectShots: [
        media('shot-a', { projectRole: 'shot', shotTitle: 'The gate', creation }),
        // Its creation was deleted: the project keeps the clip.
        media('shot-b', { projectRole: 'shot', shotTitle: null, creationDeleted: true }),
      ],
    };
    getOwnerPostDetailMock.mockResolvedValue(project);

    const { default: EditPostPage } = await import('@/app/post/[id]/edit/page');
    const { default: ProjectComposer } = await import('@/app/post/new/ProjectComposer');
    const open = async () => (await EditPostPage({
      params: Promise.resolve({ id: 'post-1' }),
      searchParams: Promise.resolve({}),
    })).props.children;

    const editor = await open();
    expect(editor.type).toBe(ProjectComposer);
    expect(editor.props).toMatchObject({
      returnTo: '/showcase/post-1',
      initialShots: [
        { key: 'shot-a', mediaId: 'shot-a', generationId: 'generation-1', title: 'The gate', creation },
        { key: 'shot-b', mediaId: 'shot-b', generationId: null, title: '', creation: null, isDeleted: true },
      ],
      editing: {
        postId: 'post-1',
        title: 'The arrival',
        story: 'How it was made.',
        visibility: 'unlisted',
        // Drawn from its light copy, and named by its file.
        finalCut: {
          mediaId: 'cut',
          view: { mediaKind: 'video', url: '/api/media/cut-720.mp4', posterUrl: '/api/media/cut.webp', name: 'cut.mp4', durationSeconds: 177 },
        },
        // What a save is made on: every row it was drawn from, in order, as it was named.
        base: [{ mediaId: 'cut', title: null }, { mediaId: 'shot-a', title: 'The gate' }, { mediaId: 'shot-b', title: null }],
      },
    });

    // With no final cut its cover is its first shot, and its rows are the shots alone.
    getOwnerPostDetailMock.mockResolvedValue({ ...project, mediaItems: [project.projectShots[0]] });
    expect((await open()).props.editing).toMatchObject({
      finalCut: null,
      base: [{ mediaId: 'shot-a', title: 'The gate' }, { mediaId: 'shot-b', title: null }],
    });
  });
});
