import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDraftShot } from '../../ugc-mobile/lib/post-project-policy/project-draft';
import ProjectComposer, { type ProjectEditing } from '@/app/post/new/ProjectComposer';
import { resetFeedbackState } from '@/components/feedback-state';
import { TYPED_BEFORE_HYDRATION_CAPTURE } from '@/lib/typed-before-hydration';

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ session: { access_token: 'test-token', user: { id: 'user-1' } } }),
}));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const uploadMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/temporary-media-upload', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/temporary-media-upload')>(),
  uploadMediaToTemporaryStorage: uploadMock,
}));
const lengthMock = vi.hoisted(() => vi.fn(async (): Promise<number | null> => 177.2));
vi.mock('@/lib/video-metadata-probe', () => ({ readVideoDurationSeconds: lengthMock }));
vi.mock('@/lib/public-identity', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/public-identity')>(),
  loadOwnProfile: vi.fn(async () => null),
}));
// The picker has a suite of its own: here it is the button that adds what a test names.
const picked = vi.hoisted(() => ({ ids: [] as string[], answer: undefined as string | null | undefined }));
vi.mock('next/dynamic', () => ({
  default: () => function PickerStandIn({ inProject, room, onAdd }: {
    inProject: ReadonlySet<string>; room: number; onAdd: (ids: string[]) => Promise<string | null>;
  }) {
    return (
      <button type="button" data-room={room} data-in={[...inProject].join(' ')} onClick={async () => { picked.answer = await onAdd(picked.ids); }}>
        Add the picked
      </button>
    );
  },
}));

const POST = 'post-1';
const TITLE = 'KING OF ANIME · Part 1';
const fetchMock = vi.fn();

const shot = (key: string, title = '', mediaId: string | null = null): ProjectDraftShot => ({
  key, mediaId, generationId: `gen-${key}`, title, mediaKind: 'video', previewUrl: null, width: 1280, height: 720, creation: null,
});
const STORED = [shot('a', 'The arrival', 'row-a'), shot('b', '', 'row-b'), shot('c', '', 'row-c')];
const editingOf = (overrides: Partial<ProjectEditing> = {}): ProjectEditing => ({
  postId: POST,
  title: TITLE,
  story: '',
  visibility: 'public',
  isNsfw: false,
  finalCut: { mediaKind: 'video', url: 'https://media.example/cut.mp4', posterUrl: null, name: 'part-1.mp4', durationSeconds: 177 },
  mediaIds: ['row-cut', 'row-a', 'row-b', 'row-c'],
  ...overrides,
});

type Answer = { status?: number; body: Record<string, unknown> };
/** Every request a test's composer makes, answered in turn; one more than was planned for fails the test. */
function answers(...planned: Answer[]) {
  fetchMock.mockImplementation(async () => {
    const next = planned.shift();
    if (!next) throw new Error('a request nobody planned for');
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  });
}
const requests = () => fetchMock.mock.calls.map(([url, init]) => ({
  url: String(url),
  method: (init as RequestInit | undefined)?.method ?? 'GET',
  headers: ((init as RequestInit | undefined)?.headers ?? {}) as Record<string, string>,
  body: (init as RequestInit | undefined)?.body,
}));
const jsonOf = (index: number) => JSON.parse(String(requests()[index]!.body)) as Record<string, unknown>;

const PAGES_ROUTER = { push: vi.fn(), prefetch: vi.fn(async () => undefined) } as unknown as NextRouter;
const inRouter = (ui: React.ReactElement) => <RouterContext.Provider value={PAGES_ROUTER}>{ui}</RouterContext.Provider>;
const draw = (ui: React.ReactElement) => render(inRouter(ui));
const edit = (overrides: Partial<ProjectEditing> = {}, returnTo = `/showcase/${POST}`) => draw(
  <ProjectComposer initialShots={STORED} returnTo={returnTo} editing={editingOf(overrides)} />,
);
const make = (initialShots = [shot('a'), shot('b')]) => draw(
  <ProjectComposer initialShots={initialShots} returnTo="/creations" />,
);

const saveButton = () => screen.getByTestId('project-save');
const press = async (element: HTMLElement) => { await act(async () => { fireEvent.click(element); }); };
const order = () => Array.from(document.querySelectorAll<HTMLElement>('[data-shot-row]')).map((row) => row.dataset.shotRow);
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const standing = () => screen.getByTestId('project-standing').textContent;

beforeEach(() => {
  fetchMock.mockReset();
  uploadMock.mockReset();
  Object.values(routerMock).forEach((mock) => mock.mockReset());
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = vi.fn(() => 'blob:cut');
  URL.revokeObjectURL = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  window.history.replaceState(null, '', '/post/new?project=1');
  resetFeedbackState();
});

describe('making a project', () => {
  it('says what is missing, then where it will go, and sends the shots, their titles and the words', async () => {
    answers({ body: { success: true, postId: 'post-9', showcasePath: '/showcase/post-9' } });
    make();
    expect(standing()).toBe('Give it a title');
    expect(saveButton()).toBeDisabled();
    type(/^Title$/, TITLE);
    type(/^Title of shot 2/, '  Gojo   at the festival ');
    type(/^Story/, 'The first round.');
    expect(standing()).toBe('2 shots · Public');
    expect(saveButton()).toHaveTextContent('Publish project');
    await press(saveButton());
    const [sent] = requests();
    expect(sent).toMatchObject({ url: '/api/posts', method: 'POST', headers: { Authorization: 'Bearer test-token' } });
    expect(sent!.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.fromEntries(sent!.body as FormData)).toEqual({
      project: 'true',
      generationIds: '["gen-a","gen-b"]',
      shotTitles: '[null,"Gojo at the festival"]',
      title: TITLE,
      body: 'The first round.',
      visibility: 'public',
      isNsfw: 'false',
      postFormat: 'mixed',
    });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/showcase/post-9'));
  });

  // On a slow connection the page is there to write in before its script is.
  it('keeps what was typed before the page’s script ran, a shot’s title too', () => {
    new Function(TYPED_BEFORE_HYDRATION_CAPTURE)();
    const editor = inRouter(<ProjectComposer initialShots={[shot('a'), shot('b')]} returnTo="/creations" />);
    const container = document.body.appendChild(document.createElement('div'));
    container.innerHTML = renderToString(editor);
    for (const [field, text] of [['#project-title', TITLE], ['#project-story', 'The first round.'], ['[data-shot-title]', 'The arrival']]) {
      const drawn = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(field!)!;
      drawn.value = text!;
      drawn.dispatchEvent(new Event('input', { bubbles: true }));
    }
    render(editor, { container, hydrate: true });
    // A render later, which would write the page's own words over them.
    fireEvent.click(screen.getByRole('radio', { name: /^Private/ }));
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(TITLE);
    expect(screen.getByRole('textbox', { name: /^Story/ })).toHaveValue('The first round.');
    expect(screen.getByRole('textbox', { name: 'Title of shot 1 of 2' })).toHaveValue('The arrival');
    expect(standing()).toBe('2 shots · Private');
  });

  // A retry of a create whose answer was lost must not make the project twice.
  it('keeps its key for a retry of the same project, and says why a try failed', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    make();
    type(/^Title$/, TITLE);
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the server');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, postId: 'post-9', showcasePath: '/showcase/post-9' }), { status: 200 }));
    await press(saveButton());
    const [first, second] = requests();
    expect(second!.headers['Idempotency-Key']).toBe(first!.headers['Idempotency-Key']);
  });

  it('is covered when one of its shots is, whatever the box said', async () => {
    answers({ body: { success: true, postId: 'post-9', showcasePath: '/showcase/post-9' } });
    make([{ ...shot('a'), isMature: true }]);
    type(/^Title$/, TITLE);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByText(/marked mature on its own post/)).toBeInTheDocument();
    await press(saveButton());
    expect((requests()[0]!.body as FormData).get('isNsfw')).toBe('true');
  });

  it('is its creator’s to mark again once the shot that covered it is out', async () => {
    const mature = { generationId: 'gen-d', mediaKind: 'image', previewUrl: null, width: 1024, height: 1024, isNsfw: true, creation: null };
    answers({ body: { items: [mature] } }, { body: { success: true, postId: 'post-9', showcasePath: '/showcase/post-9' } });
    make();
    type(/^Title$/, TITLE);
    expect(screen.getByRole('checkbox')).toBeEnabled();
    fireEvent.click(screen.getByTestId('project-add-shots'));
    picked.ids = ['gen-d'];
    await press(screen.getByRole('button', { name: 'Add the picked' }));
    expect(screen.getByRole('checkbox')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Shot 3' }));
    expect(screen.getByRole('checkbox')).toBeEnabled();
    await press(saveButton());
    expect((requests()[1]!.body as FormData).get('isNsfw')).toBe('false');
  });

  it('waits for the final cut to be up, and sends the file it staged', async () => {
    let finish: (value: { storagePath: string }) => void = () => {};
    let report: (progress: { fraction: number }) => void = () => {};
    uploadMock.mockImplementation((_file: File, options: { onProgress: typeof report }) => {
      report = options.onProgress;
      return new Promise((resolve) => { finish = resolve; });
    });
    answers({ body: { success: true, postId: 'post-9', showcasePath: '/showcase/post-9' } });
    make();
    type(/^Title$/, TITLE);
    const input = screen.getByTestId('project-final-cut').querySelector<HTMLInputElement>('input[type=file]')!;
    let read: (seconds: number) => void = () => {};
    lengthMock.mockImplementationOnce(() => new Promise((resolve) => { read = resolve; }));
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['cut'], 'part-1.mp4', { type: 'video/mp4' })] } }); });
    // Its length is still being read: a save now would make the project without it.
    expect(standing()).toBe('Uploading the final cut · 0%');
    expect(saveButton()).toBeDisabled();
    await act(async () => read(177.2));
    act(() => report({ fraction: 0.42 }));
    expect(standing()).toBe('Uploading the final cut · 42%');
    expect(saveButton()).toBeDisabled();
    await act(async () => { finish({ storagePath: 'user-1/staged.mp4' }); });
    expect(standing()).toBe('2 shots · Public');
    await press(saveButton());
    expect(JSON.parse(String((requests()[0]!.body as FormData).get('finalCut')))).toEqual({
      storagePath: 'user-1/staged.mp4', originalName: 'part-1.mp4', contentType: 'video/mp4', durationSeconds: 177.2,
    });
  });
});

describe('changing a project', () => {
  const saved = (body: Record<string, unknown> = {}): Answer => ({
    body: { success: true, mediaIds: ['row-cut', 'row-b', 'row-a', 'row-c'], isNsfw: false, visibility: 'public', ...body },
  });
  const wordsSaved: Answer = { body: { success: true } };
  const ARROW = { key: 'ArrowDown' };
  const swapFirstTwo = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Move The arrival' }), ARROW);

  it('has nothing to save until something is changed, and again once it is changed back', () => {
    edit();
    expect(saveButton()).toBeDisabled();
    swapFirstTwo();
    expect(saveButton()).toBeEnabled();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move The arrival' }), { key: 'ArrowUp' });
    expect(saveButton()).toBeDisabled();
  });

  it('sends the shots by their rows with what it read, keeps the final cut, and goes back to the page as it now is', async () => {
    answers(saved());
    edit();
    swapFirstTwo();
    await press(saveButton());
    expect(requests()).toMatchObject([{ url: `/api/posts/${POST}/project`, method: 'PUT' }]);
    expect(jsonOf(0)).toEqual({
      baseMediaIds: ['row-cut', 'row-a', 'row-b', 'row-c'],
      shots: [{ title: null, mediaId: 'row-b' }, { title: 'The arrival', mediaId: 'row-a' }, { title: null, mediaId: 'row-c' }],
      finalCut: 'keep',
    });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith(`/showcase/${POST}`));
    expect(routerMock.refresh).toHaveBeenCalled();
  });

  it('sends the words alone when only they changed', async () => {
    answers(wordsSaved);
    edit();
    type(/^Title$/, 'KING OF ANIME · Part One');
    await press(saveButton());
    expect(requests()).toMatchObject([{ url: `/api/posts/${POST}`, method: 'PUT' }]);
    expect(jsonOf(0)).toMatchObject({ title: 'KING OF ANIME · Part One', visibility: 'public', isNsfw: false });
  });

  it('puts the shots in before it opens the project, and closes it before it changes them', async () => {
    answers(saved({ visibility: 'private' }), wordsSaved);
    const opening = edit({ visibility: 'private' }, '/creations?view=posts');
    swapFirstTwo();
    fireEvent.click(screen.getByRole('radio', { name: /^Public/ }));
    expect(saveButton()).toHaveTextContent('Publish project');
    await press(saveButton());
    expect(requests().map(({ url }) => url)).toEqual([`/api/posts/${POST}/project`, `/api/posts/${POST}`]);
    // The guard steps off its history entry first, so the way out comes a moment later.
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledTimes(1));
    opening.unmount();

    fetchMock.mockReset();
    routerMock.replace.mockClear();
    answers(wordsSaved, saved({ visibility: 'private' }));
    edit();
    swapFirstTwo();
    fireEvent.click(screen.getByRole('radio', { name: /^Private/ }));
    await press(saveButton());
    expect(requests().map(({ url }) => url)).toEqual([`/api/posts/${POST}`, `/api/posts/${POST}/project`]);
    // Its page is gone: Studio's posts hold it.
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/creations?view=posts'));
  });

  it('goes on from the half that was saved when the other half fails', async () => {
    answers(saved(), { status: 400, body: { error: 'That title is not allowed.' } }, wordsSaved);
    edit();
    swapFirstTwo();
    type(/^Title$/, 'Another name');
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('That title is not allowed.');
    expect(routerMock.replace).not.toHaveBeenCalled();
    await press(saveButton());
    // The shots are in already: the second try is the words' alone.
    expect(requests().map(({ url }) => url)).toEqual([`/api/posts/${POST}/project`, `/api/posts/${POST}`, `/api/posts/${POST}`]);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalled());
  });

  // The words' save says who is covered too: sent as the box had stood, it would take off the cover
  // a new shot had just put on.
  it('keeps the cover its new shots put on when it saves the words after them', async () => {
    answers(saved({ isNsfw: true }), wordsSaved);
    edit();
    swapFirstTwo();
    type(/^Title$/, 'Another name');
    await press(saveButton());
    expect(jsonOf(1)).toMatchObject({ title: 'Another name', isNsfw: true });
  });

  it('offers to reload a project that was changed somewhere else', async () => {
    answers({ status: 409, body: { error: 'This project was changed somewhere else. Reload it to go on from there.', code: 'PROJECT_CHANGED' } });
    edit();
    swapFirstTwo();
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('changed somewhere else');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('says so when the final cut cannot be used, and holds the save until it is up again or gone', async () => {
    uploadMock.mockResolvedValue({ storagePath: 'user-1/staged.mp4' });
    answers({ status: 400, body: { error: 'The final cut must be one picture or clip you uploaded.', code: 'PROJECT_FINAL_CUT', field: 'finalCut' } });
    edit();
    const input = screen.getByTestId('project-final-cut').querySelector<HTMLInputElement>('input[type=file]')!;
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['cut'], 'v24.mp4', { type: 'video/mp4' })] } }); });
    await press(saveButton());
    expect(jsonOf(0)).toMatchObject({ finalCut: { storagePath: 'user-1/staged.mp4' } });
    expect(standing()).toBe('The final cut did not upload');
    expect(saveButton()).toBeDisabled();
  });

  describe('its list', () => {
    const lastChange = () => screen.queryByTestId('project-last-change');
    const undo = () => fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    it('puts a shot taken out back in its place, with its title', () => {
      edit();
      fireEvent.click(screen.getByRole('button', { name: 'Remove The arrival' }));
      expect(order()).toEqual(['b', 'c']);
      expect(lastChange()).toHaveTextContent('Removed The arrival.');
      undo();
      expect(order()).toEqual(['a', 'b', 'c']);
      expect(screen.getByRole('textbox', { name: 'Title of shot 1 of 3' })).toHaveValue('The arrival');
      expect(lastChange()).toBeNull();
      expect(saveButton()).toBeDisabled();
    });

    it('turns the order round and back, and keeps a title written in between', () => {
      edit();
      fireEvent.click(screen.getByTestId('project-reverse'));
      expect(order()).toEqual(['c', 'b', 'a']);
      expect(lastChange()).toHaveTextContent('Order reversed.');
      type(/^Title of shot 1/, 'The bell');
      undo();
      expect(order()).toEqual(['a', 'b', 'c']);
      expect(screen.getByRole('textbox', { name: 'Title of shot 3 of 3' })).toHaveValue('The bell');
    });

    it('adds what is chosen at the end, can take it back, and brings one that had been in it back with its title', async () => {
      const draft = (id: string) => ({ generationId: id, mediaKind: 'image', previewUrl: null, width: 1024, height: 1024, creation: null });
      answers({ body: { items: [draft('gen-d'), draft('gen-a')] } });
      edit();
      fireEvent.click(screen.getByRole('button', { name: 'Remove The arrival' }));
      fireEvent.click(screen.getByTestId('project-add-shots'));
      const picker = screen.getByRole('button', { name: 'Add the picked' });
      expect(picker.dataset).toMatchObject({ room: '48', in: 'gen-b gen-c' });
      picked.ids = ['gen-d', 'gen-a'];
      await press(picker);
      expect(picked.answer).toBeNull();
      expect(requests()[0]).toMatchObject({ url: '/api/posts/creation-draft?project=1&generationIds=gen-d%2Cgen-a', method: 'GET' });
      expect(order()).toEqual(['b', 'c', 'gen-d', 'a']);
      expect(screen.getByRole('textbox', { name: 'Title of shot 4 of 4' })).toHaveValue('The arrival');
      expect(lastChange()).toHaveTextContent('2 shots added.');
      undo();
      expect(order()).toEqual(['b', 'c']);
    });

    it('tells the picker why the creations could not be added, and keeps the list', async () => {
      answers({ status: 409, body: { error: 'One of these creations is no longer available.' } });
      edit();
      fireEvent.click(screen.getByTestId('project-add-shots'));
      picked.ids = ['gen-d'];
      await press(screen.getByRole('button', { name: 'Add the picked' }));
      expect(picked.answer).toBe('One of these creations is no longer available.');
      expect(order()).toEqual(['a', 'b', 'c']);
    });

    // The shot's row and file went with the save: put back, it would name a row that is gone.
    it('offers no Undo of what a save has already taken out', async () => {
      answers(
        { body: { success: true, mediaIds: ['row-cut', 'row-b', 'row-c'], isNsfw: false, visibility: 'public' } },
        { status: 500, body: { error: 'Failed to update post.' } },
      );
      edit();
      type(/^Title$/, 'Another name');
      fireEvent.click(screen.getByRole('button', { name: 'Remove The arrival' }));
      await press(saveButton());
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(lastChange()).toBeNull();
    });
  });
});
