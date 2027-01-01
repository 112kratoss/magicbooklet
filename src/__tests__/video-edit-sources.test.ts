import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cardSource, type VideoEditSource } from '@/lib/video-edit-doc';
import type { EditFiles } from '@/lib/video-edit-files';
import type { EditCreation, EditLibrary } from '@/lib/video-edit-library';
import { asSeen, createEditSources } from '@/lib/video-edit-sources';

import { creationId } from './video-edit-test-support';

// What an edit shows, brought to the page. A test's browser opens no film, so a file here says what it is
// in words: how many seconds, how wide and how high. One that says nothing cannot be opened.

const clip = (n: number): VideoEditSource => ({ kind: 'creation', id: creationId(n) });
const backwards = (n: number): VideoEditSource => ({ kind: 'creation', id: creationId(n), back: true });
const mine: VideoEditSource = { kind: 'file', id: creationId(90), name: 'Mine.mp4', type: 'video/mp4', bytes: 9 };
const creation = (n: number, over: Partial<EditCreation> = {}): EditCreation => ({ id: creationId(n), kind: 'clip', name: `clip ${n}`, state: 'ready', url: `https://a/${n}.mp4`, copy: null, poster: null, prompt: '', model: 'm', ...over });

const files = new Map<string, Blob>();
const letGo: string[] = [];

/** A page with this library, and the files at these addresses. */
function open(library: Map<string, EditCreation | null>, served: Record<string, string | Error> = {}) {
  const asked: string[][] = [];
  const fetched: string[] = [];
  const chase = vi.fn(async () => {});
  const find = vi.fn(async (ids: readonly string[]) => {
    asked.push([...ids]);
    return new Map(ids.map((id) => [id, library.get(id) ?? null]));
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    fetched.push(url);
    const file = served[url];
    if (file === undefined || file instanceof Error) throw file ?? new TypeError('Failed to fetch');
    return new Response(file, { headers: { 'content-type': 'video/mp4' } });
  }));
  const turnedFile = vi.fn(async (file: Blob) => file);
  const sources = createEditSources({
    library: { find, chase, page: vi.fn() } as unknown as EditLibrary,
    files: { read: async () => new Blob(['4 640 360'], { type: 'video/mp4' }) } as unknown as EditFiles,
    media: async () => ({ turnedFile, pitchedFile: vi.fn() }) as never,
    onFilming: vi.fn(),
  });
  return { sources, asked, fetched, chase, find, turnedFile };
}

beforeEach(() => {
  let made = 0;
  files.clear();
  letGo.length = 0;
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (file: Blob) => {
      const url = `blob:${++made}`;
      files.set(url, file);
      return url;
    },
    revokeObjectURL: (url: string) => void letGo.push(url),
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:,');
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function open(this: HTMLMediaElement, url: string) {
    void files.get(url)?.text().then((said) => {
      const [seconds, width, height] = said.split(' ').map(Number);
      Object.defineProperties(this, { duration: { configurable: true, value: seconds }, videoWidth: { configurable: true, value: width }, videoHeight: { configurable: true, value: height } });
      if (Number.isFinite(width)) this.onloadedmetadata?.(new Event('loadedmetadata'));
      else this.onerror?.('');
    });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a clip of the edit', () => {
  it('is here once it is downloaded, and gone where the library has none by its name', async () => {
    const { sources, asked } = open(new Map([[creationId(1), creation(1)]]), { 'https://a/1.mp4': '5.04 1280 720' });
    expect(sources.get(clip(1)).state).toBe('loading');
    await expect(sources.settled(clip(1))).resolves.toMatchObject({ state: 'ready', seconds: 5.04, width: 1280, height: 720, name: 'clip 1' });
    await expect(sources.settled(clip(2))).resolves.toMatchObject({ state: 'gone' });
    expect(asked).toEqual([[creationId(1)], [creationId(2)]]);
  });

  it('is downloaded once where it is chosen while the library is still answering for it', async () => {
    const { sources, fetched, find } = open(new Map([[creationId(1), creation(1)]]), { 'https://a/1.mp4': '5 1280 720' });
    let answer: () => void = () => {};
    find.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(new Map([[creationId(1), creation(1)]])))));
    expect(sources.listed(creationId(1))).toBeUndefined();
    await vi.waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    // A list that was just read says what it is before that answer comes.
    sources.know([creation(1)]);
    const here = sources.settled(clip(1));
    await vi.waitFor(() => expect(fetched).toHaveLength(1));
    answer();
    await here;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fetched).toEqual(['https://a/1.mp4']);
  });

  it('that this browser cannot show is played from the copy that every one can', async () => {
    const library = new Map([[creationId(1), creation(1, { copy: '/api/media?copy=1' })], [creationId(2), creation(2)], [creationId(3), creation(3, { copy: '/api/media?copy=3' })]]);
    const { sources, fetched } = open(library, { 'https://a/1.mp4': '5 0 0', '/api/media?copy=1': '5 1280 720', 'https://a/2.mp4': '5 0 0', 'https://a/3.mp4': '5 3840 2160' });
    await expect(sources.settled(clip(1))).resolves.toMatchObject({ state: 'ready', width: 1280 });
    // The address of what could not be shown is let go.
    expect(letGo).toHaveLength(1);
    // Heard and not seen, and without a copy: nothing to put in a picture, and said so.
    const heard = await sources.settled(clip(2));
    expect(heard).toMatchObject({ state: 'ready', width: 0 });
    expect(asSeen(heard).state).toBe('broken');
    // One that can be shown is never downloaded twice.
    expect(asSeen(await sources.settled(clip(3))).state).toBe('ready');
    expect(fetched.filter((url) => url.includes('copy'))).toEqual(['/api/media?copy=1']);
  });

  it('leaves no address behind where it finishes opening after the page was left', async () => {
    const { sources, fetched } = open(new Map([[creationId(1), creation(1)]]), { 'https://a/1.mp4': '5 1280 720' });
    sources.get(clip(1));
    await vi.waitFor(() => expect(fetched).toHaveLength(1));
    await vi.waitFor(() => expect(files.size).toBe(1));
    sources.dispose();
    await vi.waitFor(() => expect(letGo).toEqual(['blob:1']));
  });
});

describe('what the library does not know', () => {
  it('stays here whatever is asked of it: a file of the creator’s own, and a plain colour', async () => {
    const { sources } = open(new Map());
    const colour = cardSource('#1a1a1a');
    await expect(sources.settled(mine)).resolves.toMatchObject({ state: 'ready', seconds: 4 });
    expect(sources.get(colour).state).toBe('ready');
    const told = vi.fn();
    sources.subscribe(told);
    // As the form to film between two shots does, with whatever stands on either side.
    for (const { id } of [mine, colour]) expect(sources.listed(id)).toBeUndefined();
    await vi.waitFor(() => expect(told).toHaveBeenCalledWith(mine.id));
    expect(sources.listed(mine.id)).toBeNull();
    expect(sources.get(mine).state).toBe('ready');
    expect(sources.get(colour).state).toBe('ready');
  });

  it('does not take a clip away that is here, when it is asked and does not answer', async () => {
    const { sources, find } = open(new Map(), {});
    await sources.settled(mine);
    find.mockRejectedValueOnce(new Error('offline'));
    sources.listed(mine.id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(sources.get(mine).state).toBe('ready');
  });
});

describe('a clip that is played backwards', () => {
  it('stands as the clip does while that is being filmed, and is never asked after by a name of its own', async () => {
    vi.useFakeTimers();
    const library = new Map([[creationId(1), creation(1, { state: 'filming', url: null })]]);
    const { sources, asked } = open(library, { 'https://a/1.mp4': '5 1280 720' });
    sources.get(backwards(1));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sources.get(backwards(1)).state).toBe('filming');
    expect(asked.length).toBeGreaterThan(2);
    expect(new Set(asked.flat())).toEqual(new Set([creationId(1)]));
    library.set(creationId(1), creation(1));
    await vi.advanceTimersByTimeAsync(25_000);
    vi.useRealTimers();
    await expect(sources.settled(backwards(1))).resolves.toMatchObject({ state: 'ready', seconds: 5 });
  });

  it('is fetched and turned again where the clip did not load the first time', async () => {
    const served: Record<string, string | Error> = { 'https://a/1.mp4': new TypeError('Failed to fetch') };
    const { sources, turnedFile } = open(new Map([[creationId(1), creation(1)]]), served);
    await expect(sources.settled(backwards(1))).resolves.toMatchObject({ state: 'offline' });
    served['https://a/1.mp4'] = '5 1280 720';
    sources.retry(backwards(1));
    await expect(sources.settled(backwards(1))).resolves.toMatchObject({ state: 'ready' });
    expect(turnedFile).toHaveBeenCalledTimes(1);
    expect(sources.get(clip(1)).state).toBe('ready');
  });
});

describe('a clip that is still being filmed', () => {
  it('is asked about where it is made when the library goes on saying so: the message that it is done can be lost', async () => {
    vi.useFakeTimers();
    const { sources, chase, asked } = open(new Map([[creationId(1), creation(1, { state: 'filming', url: null })], [creationId(2), creation(2, { state: 'filming', kind: 'sound', url: null })]]));
    sources.get(clip(1));
    sources.get(clip(2));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(asked.length).toBeGreaterThan(3);
    expect(chase).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    // Not at every look, and not for a sound, which has no such door.
    expect(chase.mock.calls.length).toBeGreaterThan(0);
    expect(chase.mock.calls.length).toBeLessThan(4);
    expect(new Set((chase.mock.calls as unknown as string[][]).flat())).toEqual(new Set([creationId(1)]));
    sources.dispose();
  });
});
