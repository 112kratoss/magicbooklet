import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  getItem: vi.fn(async (_key: string): Promise<string | null> => null),
  setItem: vi.fn(async (_key: string, _value: string) => undefined),
  removeItem: vi.fn(async (_key: string) => undefined),
}));

const dialog = vi.hoisted(() => ({
  showConfirmDialog: vi.fn(async (_request: unknown) => false),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => storage.getItem(key),
    setItem: (key: string, value: string) => storage.setItem(key, value),
    removeItem: (key: string) => storage.removeItem(key),
  },
}));

vi.mock('@/lib/dialog', () => dialog);

import {
  AI_DATA_CONSENT_MESSAGE,
  AI_DATA_CONSENT_STORAGE_KEY,
  AI_DATA_CONSENT_TITLE,
  AI_DATA_CONSENT_VERSION,
  aiDataConsentMessage,
  aiMakerOfModel,
  AI_DATA_RECIPIENTS,
  AI_DATA_SHARED_ITEMS,
  AI_MODEL_MAKERS,
  askAiDataConsentOnOpen,
  ensureAiDataConsent,
  formatAiDataConsentDate,
  getAiDataConsentSnapshot,
  grantAiDataConsent,
  hasAiDataConsent,
  hydrateAiDataConsent,
  laterMakerConsentMessage,
  laterMakerConsentTitle,
  parseStoredAiDataConsent,
  resetAiDataConsentForTests,
  subscribeAiDataConsent,
  withAiDataConsent,
  withdrawAiDataConsent,
} from '../lib/ai-data-consent';

const STORED = JSON.stringify({ version: AI_DATA_CONSENT_VERSION, grantedAt: '2026-09-25T08:00:00.000Z' });
// What a phone holds whose person allowed sharing before Meta and Sand AI joined (0.2.3, 2026-12-20).
const BEFORE_META = JSON.stringify({ version: 4, grantedAt: '2026-12-21T08:00:00.000Z' });

/** What the app last wrote to the phone. */
function lastStored() {
  return JSON.parse(storage.setItem.mock.calls.at(-1)?.[1] ?? 'null') as unknown;
}

beforeEach(() => {
  resetAiDataConsentForTests();
  storage.getItem.mockReset().mockResolvedValue(null);
  storage.setItem.mockReset().mockResolvedValue(undefined);
  storage.removeItem.mockReset().mockResolvedValue(undefined);
  dialog.showConfirmDialog.mockReset().mockResolvedValue(false);
});

describe('what the question says', () => {
  // Guideline 5.1.2(i): say what is sent, name who receives it, and ask first.
  it('says what is sent: the prompt, and any photos, videos or audio', () => {
    expect(AI_DATA_CONSENT_MESSAGE).toContain('your prompt and any photos, videos or audio you add');
  });

  it('names Kie.ai and every company whose model can receive it', () => {
    expect(AI_DATA_CONSENT_MESSAGE).toContain('Kie.ai');
    expect(AI_DATA_RECIPIENTS).toContain('Kie.ai');
    for (const maker of AI_MODEL_MAKERS) {
      expect(AI_DATA_CONSENT_MESSAGE).toContain(maker);
      expect(AI_DATA_RECIPIENTS).toContain(maker);
    }
  });

  // Settings' "What is sent" names every action that passes the gate.
  it('says when it is sent: generating, enhancing, a template, and preparing a Seedance reference', () => {
    for (const action of ['generate', 'enhance a prompt', 'start a template', 'prepare a Seedance reference']) {
      expect(AI_DATA_SHARED_ITEMS).toContain(action);
    }
  });

  it('says why, what never goes, and where to change the answer', () => {
    expect(AI_DATA_CONSENT_MESSAGE).toContain('only to make your result');
    expect(AI_DATA_CONSENT_MESSAGE).toContain('never with your name or email');
    expect(AI_DATA_CONSENT_MESSAGE).toContain('Settings → AI data sharing');
  });

  it('asks a question short enough for the dialog title', () => {
    expect(AI_DATA_CONSENT_TITLE.endsWith('?')).toBe(true);
    expect(AI_DATA_CONSENT_TITLE.length).toBeLessThanOrEqual(60);
  });
});

describe('the stored answer', () => {
  it('reads only an answer of the current version with a real date', () => {
    expect(parseStoredAiDataConsent(STORED)).toEqual({ version: AI_DATA_CONSENT_VERSION, grantedAt: '2026-09-25T08:00:00.000Z' });
    expect(parseStoredAiDataConsent(JSON.stringify({ version: AI_DATA_CONSENT_VERSION + 1, grantedAt: '2026-09-25T08:00:00.000Z' }))).toBeNull();
    expect(parseStoredAiDataConsent(JSON.stringify({ version: AI_DATA_CONSENT_VERSION, grantedAt: 'soon' }))).toBeNull();
    expect(parseStoredAiDataConsent('{not json')).toBeNull();
    expect(parseStoredAiDataConsent('null')).toBeNull();
    expect(parseStoredAiDataConsent(null)).toBeNull();
  });

  it('drops an answer older than the last time everyone was asked, and any it cannot read', () => {
    const grantedAt = '2026-12-13T08:00:00.000Z';
    for (const version of [1, 2, 3, 4.5, '4', null]) {
      expect(parseStoredAiDataConsent(JSON.stringify({ version, grantedAt })), String(version)).toBeNull();
    }
    expect(parseStoredAiDataConsent(BEFORE_META)).toEqual({ version: 4, grantedAt: '2026-12-21T08:00:00.000Z' });
    // A company this build does not list was allowed by name all the same; anything that is no name is dropped.
    expect(parseStoredAiDataConsent(JSON.stringify({ version: 4, grantedAt, also: ['Meta', 'NewCo', 'NewCo', 7, '', 'Two\nlines'] })))
      .toEqual({ version: 4, grantedAt, also: ['Meta', 'NewCo'] });
    expect(parseStoredAiDataConsent(JSON.stringify({ version: 4, grantedAt, also: 'Meta' }))).toEqual({ version: 4, grantedAt });
  });

  it('restores an answer given before', async () => {
    storage.getItem.mockResolvedValue(STORED);
    await hydrateAiDataConsent();

    expect(storage.getItem).toHaveBeenCalledWith(AI_DATA_CONSENT_STORAGE_KEY);
    expect(getAiDataConsentSnapshot()).toEqual({ hydrated: true, grantedAt: '2026-09-25T08:00:00.000Z', stillToAsk: [], alsoAllowed: [] });
  });

  it('treats a failed read as no permission, so the person is asked', async () => {
    storage.getItem.mockRejectedValue(new Error('disk'));
    await hydrateAiDataConsent();

    expect(getAiDataConsentSnapshot()).toEqual({ hydrated: true, grantedAt: null, stillToAsk: [], alsoAllowed: [] });
  });

  it('keeps an answer given while the first read was still in flight', async () => {
    let finishRead!: (raw: string | null) => void;
    storage.getItem.mockReturnValue(new Promise((resolve) => { finishRead = resolve; }));
    const reading = hydrateAiDataConsent();

    await withdrawAiDataConsent();
    finishRead(STORED);
    await reading;

    expect(hasAiDataConsent()).toBe(false);
    expect(getAiDataConsentSnapshot().hydrated).toBe(true);
  });

  it('tells subscribers when the answer changes', async () => {
    const listener = vi.fn();
    subscribeAiDataConsent(listener);

    await grantAiDataConsent(new Date('2026-09-25T09:30:00.000Z'));
    await withdrawAiDataConsent();

    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('ensureAiDataConsent', () => {
  it('lets a request through without asking once permission is stored', async () => {
    storage.getItem.mockResolvedValue(STORED);

    await expect(ensureAiDataConsent()).resolves.toBe(true);
    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
  });

  it('asks with the disclosure and the Allow pair iOS uses for permissions', async () => {
    await ensureAiDataConsent();

    expect(dialog.showConfirmDialog).toHaveBeenCalledWith({
      title: AI_DATA_CONSENT_TITLE,
      message: AI_DATA_CONSENT_MESSAGE,
      confirmLabel: 'Allow',
      cancelLabel: 'Don’t Allow',
    });
  });

  it('stores an Allow with its version and date, and does not ask again', async () => {
    dialog.showConfirmDialog.mockResolvedValue(true);

    await expect(ensureAiDataConsent()).resolves.toBe(true);
    expect(hasAiDataConsent()).toBe(true);
    const [key, value] = storage.setItem.mock.calls[0] ?? [];
    expect(key).toBe(AI_DATA_CONSENT_STORAGE_KEY);
    expect(parseStoredAiDataConsent(value ?? null)?.version).toBe(AI_DATA_CONSENT_VERSION);

    await expect(ensureAiDataConsent()).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('sends nothing and stores nothing on Don’t Allow, and asks again next time', async () => {
    await expect(ensureAiDataConsent()).resolves.toBe(false);
    expect(hasAiDataConsent()).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();

    await ensureAiDataConsent();
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(2);
  });

  it('asks once for a double tap, and only the tap that asked goes ahead', async () => {
    let answer!: (allowed: boolean) => void;
    dialog.showConfirmDialog.mockReturnValue(new Promise((resolve) => { answer = resolve; }));

    const first = ensureAiDataConsent();
    const second = ensureAiDataConsent();
    await vi.waitFor(() => expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1));
    answer(true);

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('asks again after permission is withdrawn', async () => {
    storage.getItem.mockResolvedValue(STORED);
    await hydrateAiDataConsent();

    await withdrawAiDataConsent();
    expect(storage.removeItem).toHaveBeenCalledWith(AI_DATA_CONSENT_STORAGE_KEY);
    await ensureAiDataConsent();

    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('keeps an Allow for this session even when it cannot be saved', async () => {
    dialog.showConfirmDialog.mockResolvedValue(true);
    storage.setItem.mockRejectedValue(new Error('disk full'));

    await expect(ensureAiDataConsent()).resolves.toBe(true);
    expect(hasAiDataConsent()).toBe(true);
  });
});

// Owner, 2026-12-25: a new maker is not a reason to ask everyone again. Up to version 4 it was.
describe('a maker that joined after someone allowed sharing', () => {
  /** The question on opening is put without being awaited, so let it settle. */
  async function settle() {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  }

  it('is who the server says makes the model, or who its id says when the server has not', () => {
    expect(aiMakerOfModel({ id: 'newco-video-1', maker: 'NewCo' })).toBe('NewCo');
    expect(aiMakerOfModel({ id: 'seedance-2-mini', maker: 'ByteDance' })).toBe('ByteDance');
    // A run saved to be checked again, or a model kept from before the server said its maker.
    expect(aiMakerOfModel({ id: 'muse-video-2.0' })).toBe('Meta');
    expect(aiMakerOfModel({ id: 'magi-2' })).toBe('Sand AI');
    expect(aiMakerOfModel({ id: 'seedance-2-mini' })).toBeNull();
    expect(aiMakerOfModel(null)).toBeNull();
  });

  it('asks nothing of them on opening a creation screen, or for any other maker’s model', async () => {
    storage.getItem.mockResolvedValue(BEFORE_META);

    askAiDataConsentOnOpen();
    await settle();
    await expect(ensureAiDataConsent('ByteDance')).resolves.toBe(true);
    // An enhance, a Seedance reference and a studio template name no maker.
    await expect(ensureAiDataConsent()).resolves.toBe(true);

    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
    expect(getAiDataConsentSnapshot()).toEqual({
      hydrated: true,
      grantedAt: '2026-12-21T08:00:00.000Z',
      stillToAsk: ['Meta', 'Sand AI'],
      alsoAllowed: [],
    });
  });

  it('asks about that maker alone at the first run on its model, then not again', async () => {
    storage.getItem.mockResolvedValue(BEFORE_META);
    dialog.showConfirmDialog.mockResolvedValue(true);

    await expect(ensureAiDataConsent('Meta')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith({
      title: laterMakerConsentTitle('Meta'),
      message: laterMakerConsentMessage('Meta'),
      confirmLabel: 'Allow',
      cancelLabel: 'Don’t Allow',
    });
    // The first answer keeps its version and date: it never covered Sand AI.
    expect(lastStored()).toEqual({ version: 4, grantedAt: '2026-12-21T08:00:00.000Z', also: ['Meta'] });

    await expect(ensureAiDataConsent('Meta')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);

    await expect(ensureAiDataConsent('Sand AI')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({ title: laterMakerConsentTitle('Sand AI') }));
    expect(lastStored()).toMatchObject({ also: ['Meta', 'Sand AI'] });
    expect(getAiDataConsentSnapshot().stillToAsk).toEqual([]);
  });

  it('remembers that answer after a restart', async () => {
    storage.getItem.mockResolvedValue(JSON.stringify({ version: 4, grantedAt: '2026-12-21T08:00:00.000Z', also: ['Meta'] }));

    await expect(ensureAiDataConsent('Meta')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
    await expect(ensureAiDataConsent('Sand AI')).resolves.toBe(false);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('sends nothing there on Don’t Allow, keeps every other maker allowed, and asks again next time', async () => {
    storage.getItem.mockResolvedValue(BEFORE_META);

    await expect(ensureAiDataConsent('Meta')).resolves.toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(hasAiDataConsent()).toBe(true);
    await expect(ensureAiDataConsent('ByteDance')).resolves.toBe(true);

    await expect(ensureAiDataConsent('Meta')).resolves.toBe(false);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(2);
  });

  it('puts one question, naming everyone, to someone who has not allowed sharing', async () => {
    dialog.showConfirmDialog.mockResolvedValue(true);

    await expect(ensureAiDataConsent('Meta')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: AI_DATA_CONSENT_TITLE }));
    expect(AI_DATA_CONSENT_MESSAGE).toContain('Meta');
    expect(getAiDataConsentSnapshot().stillToAsk).toEqual([]);
  });

  it('sends nothing when sharing is withdrawn while the question is up', async () => {
    storage.getItem.mockResolvedValue(BEFORE_META);
    let answerDialog!: (allowed: boolean) => void;
    dialog.showConfirmDialog.mockReturnValue(new Promise((resolve) => { answerDialog = resolve; }));

    const run = ensureAiDataConsent('Meta');
    await vi.waitFor(() => expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1));
    await withdrawAiDataConsent();
    answerDialog(true);

    await expect(run).resolves.toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('says what is sent, to whom, why, what never goes, and where to change it', () => {
    for (const maker of ['Meta', 'Sand AI', 'NewCo']) {
      const message = laterMakerConsentMessage(maker);
      for (const part of [
        `${maker} makes this model`,
        'your prompt and any photos, videos or audio you add',
        'Kie.ai',
        `and to ${maker}`,
        'only to make your result',
        'never with your name or email',
        'Settings → AI data sharing',
      ]) {
        expect(message).toContain(part);
      }
      expect(laterMakerConsentTitle(maker).endsWith('?')).toBe(true);
      expect(laterMakerConsentTitle(maker).length).toBeLessThanOrEqual(60);
    }
  });
});

// Owner, 2026-12-25: "we have to change it . it should be visible". A model from a company this
// build has never heard of runs with no app update: the server says who makes it.
describe('a company this build does not list', () => {
  it('is asked about by the name the server gives, once, by someone who answered before', async () => {
    storage.getItem.mockResolvedValue(STORED);
    dialog.showConfirmDialog.mockResolvedValue(true);

    await expect(ensureAiDataConsent('NewCo')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Share your prompts and media with NewCo?',
      message: laterMakerConsentMessage('NewCo'),
    }));
    expect(lastStored()).toEqual({ version: AI_DATA_CONSENT_VERSION, grantedAt: '2026-09-25T08:00:00.000Z', also: ['NewCo'] });
    expect(getAiDataConsentSnapshot()).toMatchObject({ stillToAsk: [], alsoAllowed: ['NewCo'] });

    await expect(ensureAiDataConsent('NewCo')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('is named in the one question of someone who has not answered, and another such company still is asked about', async () => {
    dialog.showConfirmDialog.mockResolvedValue(true);

    await expect(ensureAiDataConsent('NewCo')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: AI_DATA_CONSENT_TITLE,
      message: aiDataConsentMessage(['NewCo']),
    }));
    expect(aiDataConsentMessage(['NewCo'])).toContain('Meta, Sand AI or NewCo.');
    expect(lastStored()).toMatchObject({ also: ['NewCo'] });

    await expect(ensureAiDataConsent('OtherCo')).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({ title: laterMakerConsentTitle('OtherCo') }));
    expect(lastStored()).toMatchObject({ also: ['NewCo', 'OtherCo'] });
  });

  it('gets nothing on Don’t Allow, and is forgotten when sharing is withdrawn', async () => {
    storage.getItem.mockResolvedValue(STORED);
    await expect(ensureAiDataConsent('NewCo')).resolves.toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();

    dialog.showConfirmDialog.mockResolvedValue(true);
    await ensureAiDataConsent('NewCo');
    await withdrawAiDataConsent();
    expect(getAiDataConsentSnapshot()).toEqual({ hydrated: true, grantedAt: null, stillToAsk: [], alsoAllowed: [] });
  });
});

// App Review rejected 0.1.8 (58) on 2026-10-05: with no credits Generate is
// disabled, so a question asked only at Generate could never be seen.
describe('askAiDataConsentOnOpen', () => {
  /** The question is put without being awaited, so let the stored answer's read and the dialog settle. */
  async function settle() {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  }

  it('asks when a creation screen opens, before anything is pressed', async () => {
    askAiDataConsentOnOpen();
    await settle();

    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith({
      title: AI_DATA_CONSENT_TITLE,
      message: AI_DATA_CONSENT_MESSAGE,
      confirmLabel: 'Allow',
      cancelLabel: 'Don’t Allow',
    });
  });

  it('stores an Allow given there, so Generate does not ask again', async () => {
    dialog.showConfirmDialog.mockResolvedValue(true);

    askAiDataConsentOnOpen();
    await settle();

    expect(hasAiDataConsent()).toBe(true);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    await expect(ensureAiDataConsent()).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('asks nothing of someone who has already allowed it', async () => {
    storage.getItem.mockResolvedValue(STORED);

    askAiDataConsentOnOpen();
    await settle();

    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
  });

  it('asks once in a run of the app, however often a creation screen opens', async () => {
    askAiDataConsentOnOpen();
    await settle();
    askAiDataConsentOnOpen();
    askAiDataConsentOnOpen();
    await settle();

    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('still asks at Generate after a Don’t Allow on opening', async () => {
    askAiDataConsentOnOpen();
    await settle();
    expect(hasAiDataConsent()).toBe(false);

    dialog.showConfirmDialog.mockResolvedValue(true);
    await expect(ensureAiDataConsent()).resolves.toBe(true);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(2);
  });

  it('asks again on opening once permission has been withdrawn', async () => {
    dialog.showConfirmDialog.mockResolvedValue(true);
    askAiDataConsentOnOpen();
    await settle();
    await withdrawAiDataConsent();

    askAiDataConsentOnOpen();
    await settle();

    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(2);
  });
});

describe('withAiDataConsent', () => {
  it('runs the request only when permission is in hand', async () => {
    const send = vi.fn();

    await withAiDataConsent(send);
    expect(send).not.toHaveBeenCalled();

    dialog.showConfirmDialog.mockResolvedValue(true);
    await withAiDataConsent(send);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('formatAiDataConsentDate', () => {
  it('prints the day permission was given, and nothing for an unreadable value', () => {
    expect(formatAiDataConsentDate('2026-09-25T08:00:00.000Z')).toMatch(/2026/);
    expect(formatAiDataConsentDate('whenever')).toBe('');
  });
});
