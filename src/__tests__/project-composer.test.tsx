import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDraftShot } from '../../ugc-mobile/lib/post-project-policy/project-draft';
import ProjectComposer, { type ProjectEditing } from '@/app/post/new/ProjectComposer';
import { readFeedbackSnapshot, resetFeedbackState } from '@/components/feedback-state';
import { FILM_DID_NOT_COME, handOverFilm } from '@/lib/post-film-handover';
import { TYPED_BEFORE_HYDRATION_CAPTURE } from '@/lib/typed-before-hydration';

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
const authMock = vi.hoisted(() => ({ session: null as { access_token: string; user: { id: string } } | null }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => authMock }));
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
const BASE = [
  { mediaId: 'row-cut', title: null },
  { mediaId: 'row-a', title: 'The arrival' },
  { mediaId: 'row-b', title: null },
  { mediaId: 'row-c', title: null },
];
const editingOf = (overrides: Partial<ProjectEditing> = {}): ProjectEditing => ({
  postId: POST,
  title: TITLE,
  story: '',
  visibility: 'public',
  isNsfw: false,
  finalCut: {
    mediaId: 'row-cut',
    view: { mediaKind: 'video', url: 'https://media.example/cut.mp4', posterUrl: null, name: 'part-1.mp4', durationSeconds: 177 },
  },
  base: BASE,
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
  authMock.session = { access_token: 'test-token', user: { id: 'user-1' } };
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

describe('a film from the video editor', () => {
  const film = { file: new File(['film'], 'Rooftop.mp4', { type: 'video/mp4' }), title: 'Rooftop' };
  const open = (name?: string) => act(async () => {
    draw(<ProjectComposer initialShots={[shot('a')]} film={name} returnTo="/creations" />);
  });
  beforeEach(() => {
    uploadMock.mockResolvedValue({ storagePath: 'user-1/film.mp4' });
  });

  it('is the final cut of the project it was made from, by its own name', async () => {
    await open(handOverFilm(film, 'user-1'));
    expect(uploadMock).toHaveBeenCalledExactlyOnceWith(film.file, expect.anything());
    expect(screen.getByRole('textbox', { name: /^Title$/ })).toHaveValue('Rooftop');
    expect(standing()).toBe('1 shot · Public');
    expect(screen.queryByText(FILM_DID_NOT_COME)).toBeNull();
  });

  it('is not put into a project that was opened for something else, nor given to somebody else', async () => {
    handOverFilm(film, 'user-1');
    await open();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(screen.queryByText(FILM_DID_NOT_COME)).toBeNull();
    authMock.session = { access_token: 'test-token', user: { id: 'user-2' } };
    await open(handOverFilm(film, 'user-1'));
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it('is said to be missing where it did not come along', async () => {
    await open('gone');
    expect(screen.getByText(FILM_DID_NOT_COME)).toBeInTheDocument();
  });
});

describe('changing a project', () => {
  const saved = (body: Record<string, unknown> = {}): Answer => ({
    body: { success: true, postId: POST, isNsfw: false, visibility: 'public', ...body },
  });
  const swapFirstTwo = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Move The arrival' }), { key: 'ArrowDown' });
  const WHOLE = {
    base: BASE,
    shots: [{ title: 'The arrival', mediaId: 'row-a' }, { title: null, mediaId: 'row-b' }, { title: null, mediaId: 'row-c' }],
    finalCut: { mediaId: 'row-cut' },
    title: TITLE,
    body: '',
    visibility: 'public',
    isNsfw: false,
  };

  it('has nothing to save until something is changed, and again once it is changed back', () => {
    edit();
    expect(saveButton()).toBeDisabled();
    swapFirstTwo();
    expect(saveButton()).toBeEnabled();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move The arrival' }), { key: 'ArrowUp' });
    expect(saveButton()).toBeDisabled();
  });

  // In two requests an explicit final cut was on show until the second covered it, and a save that
  // lost its second half was half a save (max review of PR 1165, findings 2, 11, 13, 21 and 26).
  it('sends the whole project in one request, and goes back to the page as it now is', async () => {
    answers(saved());
    edit();
    swapFirstTwo();
    type(/^Story/, ' Round one. ');
    fireEvent.click(screen.getByRole('checkbox'));
    await press(saveButton());
    expect(requests()).toMatchObject([{ url: `/api/posts/${POST}/project`, method: 'PUT', headers: { Authorization: 'Bearer test-token' } }]);
    expect(jsonOf(0)).toEqual({ ...WHOLE, shots: [WHOLE.shots[1], WHOLE.shots[0], WHOLE.shots[2]], body: 'Round one.', isNsfw: true });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith(`/showcase/${POST}`));
    expect(routerMock.refresh).toHaveBeenCalled();
  });

  it.each([
    ['its name', () => type(/^Title$/, 'KING OF ANIME · Part One'), { title: 'KING OF ANIME · Part One' }],
    ['who sees it', () => fireEvent.click(screen.getByRole('radio', { name: /^Anyone with the link/ })), { visibility: 'unlisted' }],
    ['its final cut taken off', () => fireEvent.click(screen.getByRole('button', { name: 'Remove final cut' })), { finalCut: null }],
  ])('saves %s with all the rest', async (_name, change, sent) => {
    answers(saved());
    edit();
    change();
    await press(saveButton());
    expect(jsonOf(0)).toEqual({ ...WHOLE, ...sent });
  });

  it('is published from its editor, and leaves for Studio once it is closed, since its page is gone', async () => {
    answers(saved());
    const opening = edit({ visibility: 'private' }, '/creations?view=posts');
    fireEvent.click(screen.getByRole('radio', { name: /^Public/ }));
    expect(saveButton()).toHaveTextContent('Publish project');
    await press(saveButton());
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/creations?view=posts'));
    opening.unmount();

    routerMock.replace.mockClear();
    answers(saved({ visibility: 'private' }));
    edit();
    fireEvent.click(screen.getByRole('radio', { name: /^Private/ }));
    await press(saveButton());
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/creations?view=posts'));
  });

  it('keeps everything after a save that failed, and sends the same again', async () => {
    answers({ status: 400, body: { error: 'That title is not allowed.' } }, saved());
    edit();
    fireEvent.click(screen.getByRole('button', { name: 'Remove The arrival' }));
    type(/^Title$/, 'Another name');
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('That title is not allowed.');
    expect(routerMock.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await press(saveButton());
    expect(jsonOf(1)).toEqual(jsonOf(0));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalled());
  });

  // Rows the page was drawn with later say what another tab saved, not what this one was made on.
  it('is saved on what it opened with, whatever the page is drawn with later', async () => {
    answers(saved());
    const view = edit();
    swapFirstTwo();
    view.rerender(inRouter(
      <ProjectComposer
        initialShots={[...STORED, shot('d', '', 'row-d')]}
        returnTo={`/showcase/${POST}`}
        editing={editingOf({ base: [...BASE, { mediaId: 'row-d', title: null }] })}
      />,
    ));
    await press(saveButton());
    expect(jsonOf(0)).toMatchObject({ base: WHOLE.base });
  });

  it('says so when the save covered it as mature, and nothing when its creator did', async () => {
    const said = () => readFeedbackSnapshot().toasts.map((toast) => toast.message);
    answers(saved({ isNsfw: true }));
    const first = edit();
    swapFirstTwo();
    await press(saveButton());
    expect(said()).toEqual(['Saved, and covered as mature because of what is in it.']);
    first.unmount();
    resetFeedbackState();

    answers(saved({ isNsfw: true }));
    edit({ isNsfw: true });
    swapFirstTwo();
    await press(saveButton());
    expect(said()).toEqual([]);
  });

  it('names the shot whose creation is refused', async () => {
    answers({ status: 400, body: { error: 'One of these creations has a paid recipe.', code: 'CREATION_ITEM_NEEDS_PAID_RECIPE', generationId: 'gen-a' } });
    edit();
    swapFirstTwo();
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('The arrival: its recipe is sold, and a project’s recipe is free.');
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

  // The first save copies a new cut for minutes. Pressed again meanwhile, the editor threw the cut
  // away and asked for it again (second review of PR 1165, finding 7).
  it('keeps its final cut while the last save is still going through, and saves when pressed again', async () => {
    uploadMock.mockResolvedValue({ storagePath: 'user-1/staged.mp4' });
    answers(
      { status: 409, body: { error: 'Your last save is still going through. Wait a moment, then save again.', code: 'PROJECT_SAVING' } },
      saved(),
    );
    edit();
    const input = screen.getByTestId('project-final-cut').querySelector<HTMLInputElement>('input[type=file]')!;
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['cut'], 'v24.mp4', { type: 'video/mp4' })] } }); });
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('still going through');
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    expect(saveButton()).toBeEnabled();
    await press(saveButton());
    expect(jsonOf(1)).toEqual(jsonOf(0));
    expect(jsonOf(1)).toMatchObject({ finalCut: { storagePath: 'user-1/staged.mp4' } });
    expect(uploadMock).toHaveBeenCalledTimes(1);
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

    // Finding 22: one of the fifty chosen turned the others away, and nothing said which.
    it('adds the ones it can, and names those it cannot until told to stop', async () => {
      const draft = { generationId: 'gen-d', mediaKind: 'image', previewUrl: null, width: 1024, height: 1024, creation: null };
      const sold = { generationId: 'gen-e', name: 'Kite over the bay', code: 'CREATION_ITEM_NEEDS_PAID_RECIPE', error: 'One of these…' };
      answers({ body: { items: [draft], leftOut: [sold] } }, { body: { items: [], leftOut: [sold] } });
      edit();
      fireEvent.click(screen.getByTestId('project-add-shots'));
      picked.ids = ['gen-d', 'gen-e'];
      await press(screen.getByRole('button', { name: 'Add the picked' }));
      expect(picked.answer).toBeNull();
      expect(order()).toEqual(['a', 'b', 'c', 'gen-d']);
      const note = screen.getByTestId('project-left-out');
      expect(note).toHaveTextContent('“Kite over the bay”: its recipe is sold, and a project’s recipe is free.');
      fireEvent.click(within(note).getByRole('button', { name: 'Close' }));
      expect(screen.queryByTestId('project-left-out')).toBeNull();

      // With none to add, it is said where they were chosen.
      fireEvent.click(screen.getByTestId('project-add-shots'));
      picked.ids = ['gen-e'];
      await press(screen.getByRole('button', { name: 'Add the picked' }));
      expect(picked.answer).toBe('“Kite over the bay”: its recipe is sold, and a project’s recipe is free.');
      expect(order()).toEqual(['a', 'b', 'c', 'gen-d']);
    });

    it('says which of the creations chosen in Studio it was opened without', () => {
      draw(<ProjectComposer
        initialShots={[]}
        initialLeftOut={[{ generationId: 'gen-e', name: null, code: 'CREATION_ITEM_NOT_FOUND', error: 'One of these…' }]}
        returnTo="/creations"
      />);
      expect(screen.getByRole('status')).toHaveTextContent('Not added to this project');
      expect(screen.getByRole('status')).toHaveTextContent('One creation: it could not be found, and may have been deleted.');
    });
  });
});

// A project's save copies its files first, which can take minutes.
describe('while a save runs', () => {
  let answer: (body: Record<string, unknown>, status?: number) => Promise<void>;
  const held = () => {
    let settle: (response: Response) => void = () => {};
    fetchMock.mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
    answer = (body, status = 200) => act(async () => { settle(new Response(JSON.stringify(body), { status })); });
  };
  const renamed = () => type(/^Title$/, 'KING OF ANIME · Part One');
  const cancel = () => fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
  const said = () => readFeedbackSnapshot().toasts.map(({ tone, message }) => [tone, message]);
  const confirm = vi.fn(() => false);

  beforeEach(() => {
    held();
    confirm.mockReset().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
  });

  // Finding 13: Private chosen meanwhile was ignored and the project went out public.
  it.each([
    ['making a project', () => { make(); }],
    ['changing one', () => { edit(); }],
  ])('takes no change to what is being saved, %s', async (_name, open) => {
    open();
    renamed();
    await press(saveButton());
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /^Story/ })).toBeDisabled();
    for (const choice of screen.getAllByRole('radio')) expect(choice).toBeDisabled();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByTestId('project-add-shots')).toBeDisabled();
    await answer({ error: 'Not today.' }, 400);
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeEnabled();
    for (const choice of screen.getAllByRole('radio')) expect(choice).toBeEnabled();
  });

  // Finding 3: "Leave without saving" was offered, and the project was published all the same.
  it('asks another question of someone who leaves: the save goes on without them', async () => {
    edit();
    cancel();
    expect(confirm).not.toHaveBeenCalled();
    renamed();
    cancel();
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/^Leave this project\?[\s\S]*will be lost/));
    await press(saveButton());
    cancel();
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/^Leave while it saves\?[\s\S]*won’t stop that/));
  });

  it.each([
    ['is saved', {}, 200, ['success', 'Your project is saved.']],
    ['is refused', { success: undefined, error: 'That title is not allowed.' }, 400, ['error', 'Your project was not saved. That title is not allowed.']],
  ])('tells its creator where they are now that it %s, and moves them nowhere', async (_name, body, status, toast) => {
    const { unmount } = edit();
    renamed();
    await press(saveButton());
    unmount();
    await answer({ success: true, visibility: 'public', isNsfw: false, ...body }, status);
    expect(said()).toEqual([toast]);
    expect(routerMock.replace).not.toHaveBeenCalled();
  });
});

// Finding 27: Save went to sign-in without a question, and the unsaved project was gone.
describe('without a session', () => {
  const signIn = () => screen.getByRole('link', { name: 'Sign in' });

  it('keeps the project on the page and offers to sign in beside it', async () => {
    authMock.session = null;
    const view = make();
    type(/^Title$/, TITLE);
    await press(saveButton());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(routerMock.push).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Your session has ended.');
    // Another tab: this one keeps what is on it, and is asked nothing.
    expect(signIn()).toHaveAttribute('target', '_blank');
    fireEvent.click(screen.getByTestId('project-add-shots'));
    expect(screen.queryByRole('button', { name: 'Add the picked' })).toBeNull();

    // Signed in there, it goes on from here.
    authMock.session = { access_token: 'new-token', user: { id: 'user-1' } };
    view.rerender(inRouter(<ProjectComposer initialShots={[shot('a'), shot('b')]} returnTo="/creations" />));
    answers({ body: { success: true, postId: 'post-9', showcasePath: '/showcase/post-9' } });
    await press(saveButton());
    expect(requests()[0]!.headers.Authorization).toBe('Bearer new-token');
    expect((requests()[0]!.body as FormData).get('title')).toBe(TITLE);
  });

  it('says so where the server no longer takes the session', async () => {
    answers({ status: 401, body: { error: 'Unauthorized' } });
    edit();
    type(/^Title$/, 'Another name');
    await press(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('Your session has ended.');
    expect(signIn()).toBeInTheDocument();
  });
});
