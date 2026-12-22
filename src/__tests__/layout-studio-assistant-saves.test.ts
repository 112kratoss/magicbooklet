// @vitest-environment node
// The assistant over the studio's real save coordinator and controller: the cases a stand-in for
// either cannot show, since it has no layout id of its own and no Undo (page review of 1153, round
// two, findings 1 and 2).
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LayoutAssistantAnswer, LayoutAssistantRequest } from '@/lib/layout-assistant';
import type { LayoutAssistantSendAnswer } from '@/lib/layout-assistant-client';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import type { LayoutStudioApi } from '@/lib/layout-studio-api';
import { createLayoutStudioAssistant } from '@/lib/layout-studio-assistant';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutSaveCoordinator, LAYOUT_SAVE_DEBOUNCE_MS } from '@/lib/layout-studio-save-coordinator';
import { IDLE_LAYOUT_DELIVER, type LayoutStudioState } from '@/lib/layout-studio-store';

import { sampleStudioStore } from './layout-studio-test-support';

const KEYS = ['5e500000-0000-4000-8000-000000000001', '5e500000-0000-4000-8000-000000000002'];

function held<Value>() {
  let settle!: (value: Value) => void;
  const promise = new Promise<Value>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const withOps = (doc: LayoutDoc, ops: Parameters<typeof applyLayoutOps>[1]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
/** What the assistant did: Kenji moved. */
const assistants = (doc: LayoutDoc): LayoutDoc => withOps(doc, [{ op: 'move_entity', entityId: 'kenji', x: 1, z: 1 }]);
/** What an agent did: one more person. */
const agents = (doc: LayoutDoc): LayoutDoc => withOps(doc, [{ op: 'add_entity', sceneId: doc.scenes[0]!.id, entityId: 'agents-own', assetId: 'person.man', x: 4, z: 4 }]);

const applied = (docVersion: number, doc: LayoutDoc): LayoutAssistantSendAnswer => ({
  ok: true,
  answer: {
    outcome: 'applied',
    reply: 'Moved.',
    applied: ['Moved Kenji'],
    docVersion,
    layout: { id: 'layout-1', title: 'Street crossing', docVersion, doc } as unknown as LayoutAssistantAnswer['layout'],
    problems: [],
    charge: { credits: 4, remainingCredits: 96 },
  },
});

const said: LayoutAssistantSendAnswer = {
  ok: true,
  answer: { outcome: 'answered', reply: 'Ok.', applied: [], docVersion: 6, layout: null, problems: [], charge: { credits: 1, remainingCredits: 99 } },
};

function studio(more: Partial<LayoutStudioState>, answers: Array<LayoutAssistantSendAnswer | Promise<LayoutAssistantSendAnswer>>) {
  vi.useFakeTimers();
  const store = sampleStudioStore({ layoutId: 'layout-1', docVersion: 4, saveState: 'saved', ...more });
  const controller = createLayoutStudioController(store);
  const api = {
    create: vi.fn<LayoutStudioApi['create']>(async () => ({ ok: true, id: 'layout-2', docVersion: 1, replayed: false })),
    save: vi.fn<LayoutStudioApi['save']>(async (_id, input) => ({ ok: true, id: 'layout-1', docVersion: input.docVersion + 1, replayed: false })),
    load: vi.fn<LayoutStudioApi['load']>(async () => ({ ok: false, reason: 'failed' })),
  };
  /** Something held in the hand (a drag in the view): the studio takes nothing then. */
  const busy = { now: false };
  const saves = createLayoutSaveCoordinator({
    store,
    api,
    replaceDocument: controller.replaceDocument,
    takeDocument: (doc, patch, by) =>
      controller.takeDocument(doc, by === 'assistant' ? 'Changed by the assistant' : by === 'agent' ? 'Updated by your agent' : 'Changed somewhere else', patch),
    isBusy: () => busy.now,
    copyTitle: (title) => `${title} (copy)`,
    newKey: () => 'a-create-key',
  });
  saves.start();
  const sent: Array<{ layoutId: string; request: LayoutAssistantRequest; key: string }> = [];
  const send = vi.fn(async (layoutId: string, request: LayoutAssistantRequest, key: string) => {
    sent.push({ layoutId, request, key });
    const next = answers.shift();
    if (!next) throw new Error('an ask the test did not expect');
    return next;
  });
  const keys = [...KEYS];
  const assistant = createLayoutStudioAssistant({ store, saves, send, newKey: () => keys.shift()! });
  assistant.start();
  const settled = () => vi.advanceTimersByTimeAsync(0);
  const autosave = () => vi.advanceTimersByTimeAsync(LAYOUT_SAVE_DEBOUNCE_MS);
  const texts = () => assistant.getState().entries.map((entry) => entry.text);
  return { store, controller, api, saves, assistant, sent, settled, autosave, texts, busy };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a change of the assistant's that waits to be shown", () => {
  // The answer came while the creator's own clip was being sent up; they edited, the autosave was
  // refused, and they chose "Keep mine as a copy". The waiting change then went over the copy.
  it('is never put over another layout: a copy kept meanwhile stays as the creator made it, and the panel says where the change is', async () => {
    const answer = held<LayoutAssistantSendAnswer>();
    const { store, controller, api, saves, assistant, settled, autosave, texts } = studio({}, [answer.promise]);
    const before = store.getState().doc!;
    assistant.send('Move Kenji.');
    await settled();
    // The creator's own export is being sent up as the answer arrives: the change waits.
    store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, storing: 'storing' } });
    answer.settle(applied(5, assistants(before)));
    await settled();
    expect(store.getState().docVersion).toBe(4);
    expect(assistant.isAtWork()).toBe(true);
    expect(texts().at(-1)).toBe('The change is made and will show here as soon as the studio is free.');

    // They edit while the clip is still being sent; the save is refused, the server being at 5.
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 5 });
    controller.setLabel('kenji', 'MINE');
    await autosave();
    expect(store.getState().saveState).toBe('conflict');
    expect(await saves.keepMineAsCopy()).toBe(true);
    const mine = store.getState().doc;
    expect(store.getState()).toMatchObject({ layoutId: 'layout-2', docVersion: 1, saveState: 'saved' });

    // The clip is sent and the studio is free: the copy is what is open, and it stays.
    store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(store.getState()).toMatchObject({ layoutId: 'layout-2', docVersion: 1, saveState: 'saved' });
    expect(store.getState().doc).toBe(mine);
    // Said, not dropped in silence, and no longer promised to this layout.
    expect(assistant.isAtWork()).toBe(false);
    expect(texts()).not.toContain('The change is made and will show here as soon as the studio is free.');
    expect(texts().at(-1)).toBe('That change was made to the layout that was open when you asked, and is stored there. A different layout is open now, so it is not shown here.');
    expect(assistant.getState().entries.some((entry) => entry.undoable || entry.retry)).toBe(false);
  });

  it('is not sent to the model as a turn of the conversation', async () => {
    const first = held<LayoutAssistantSendAnswer>();
    const { store, assistant, sent, settled, busy, texts } = studio({}, [first.promise, { ok: false, reason: 'failed' }]);
    assistant.send('Move Kenji.');
    await settled();
    busy.now = true;
    first.settle(applied(5, assistants(store.getState().doc!)));
    await settled();
    expect(texts().at(-1)).toBe('The change is made and will show here as soon as the studio is free.');
    assistant.send('And June.');
    await settled();
    expect(sent[1].request.history).toEqual([
      { role: 'user', text: 'Move Kenji.' },
      { role: 'assistant', text: 'Moved.' },
    ]);
  });

  it('is taken out of the log once it is here by the creator\'s own choice of the newer version', async () => {
    const first = held<LayoutAssistantSendAnswer>();
    const { store, controller, api, saves, assistant, settled, autosave, texts } = studio({}, [first.promise]);
    assistant.send('Move Kenji.');
    await settled();
    store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, storing: 'storing' } });
    const changed = assistants(store.getState().doc!);
    first.settle(applied(5, changed));
    await settled();
    expect(texts().at(-1)).toBe('The change is made and will show here as soon as the studio is free.');
    // An edit of the creator's own meets the change, and they choose the newer version.
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 5 });
    controller.setLabel('kenji', 'MINE');
    await autosave();
    store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.getState().saveState).toBe('conflict');
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Street crossing', docVersion: 5, doc: changed });
    expect(await saves.loadNewer()).toBe('loaded');
    await settled();
    expect(texts()).toEqual(['Move Kenji.', 'Moved.']);
    expect(assistant.isAtWork()).toBe(false);
  });
});

describe('"Try again" after the creator kept their work as a copy', () => {
  // The opening's review: a message was applied to the first layout and charged, and its answer
  // lost. The panel said "Try again: it will not be charged twice". An edit, the refused save and
  // "Keep mine as a copy" later, that press sent the old key to the copy, the server said the key
  // was spent, and the page sent the message again under a new key by itself: a second charge.
  it('sends nothing by itself: it says where the message went, with a way there, and leaves the copy to a message sent knowingly', async () => {
    const { store, controller, api, saves, assistant, sent, settled, autosave } = studio({}, [
      { ok: false, reason: 'unknown' },
      // Before the fix two more were asked for here by the press alone: the copy refusing the first
      // layout's key, and then a second, charged, answer under a new one.
      said,
    ]);
    assistant.send('Move Kenji.');
    await settled();
    expect(assistant.getState().entries.at(-1)).toMatchObject({ text: 'We could not tell whether that went through. Try again: it will not be charged twice.', retry: true });

    // The server did apply it: the creator's next edit is refused, and they keep theirs as a copy.
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 5 });
    controller.setLabel('kenji', 'MINE');
    await autosave();
    expect(await saves.keepMineAsCopy()).toBe(true);
    expect(store.getState()).toMatchObject({ layoutId: 'layout-2', title: 'Street crossing (copy)' });

    expect(assistant.retry()).toBe(true);
    await settled();
    await settled();
    // Nothing went to the copy, under the old key or a new one.
    expect(sent).toHaveLength(1);
    expect(assistant.getState().pending).toBe(false);
    const told = assistant.getState().entries.at(-1)!;
    expect(told).toMatchObject({
      tone: 'refused',
      text: 'That message was sent to “Street crossing”, the layout that was open then, and may already have gone through there. Nothing was sent to this layout. To make the change here too, send the message again: it is then a new message, charged as one.',
      link: { href: '/create-layout?id=layout-1', label: 'Open “Street crossing”' },
    });
    expect(told.text).not.toContain('twice');
    expect(told.retry).toBeFalsy();
    expect(assistant.retry()).toBe(false);

    // Sent again by the creator's own hand, it is a new message to the copy, under a key of its own.
    assistant.send('Move Kenji.');
    await settled();
    expect(sent.map((ask) => [ask.layoutId, ask.key])).toEqual([
      ['layout-1', KEYS[0]],
      ['layout-2', KEYS[1]],
    ]);
  });
});

describe('a message the server refused because the layout had moved on', () => {
  // An agent edited while the message was answered, and the studio followed it as one step of
  // Undo. The refusal then loaded that same version again and emptied Undo.
  it('opens nothing where the page already has the newer version: Undo keeps every step, and the same key goes again', async () => {
    const refusal = held<LayoutAssistantSendAnswer>();
    const { store, controller, api, saves, assistant, sent, settled, autosave, texts } = studio({}, [refusal.promise, said]);
    controller.setLabel('kenji', 'K');
    await autosave();
    expect(store.getState()).toMatchObject({ docVersion: 5, saveState: 'saved', canUndo: true });
    const mine = store.getState().doc!;

    assistant.send('Move Kenji.');
    await settled();
    // The agent's change is followed while the message is answered.
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Street crossing', docVersion: 6, doc: agents(mine) });
    expect(await saves.takeAgentChange(6)).toBe('taken');
    refusal.settle({ ok: false, reason: 'moved', docVersion: 6 });
    await settled();

    expect(api.load).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ docVersion: 6, saveState: 'saved', canUndo: true });
    expect(texts().at(-1)).toBe(
      'The layout was changed somewhere else while this was being worked on, and that change is already here. This message changed nothing and no credits were charged. Send it again.',
    );
    // Both steps are still Undo's: the agent's, then the creator's own.
    controller.undo();
    expect(store.getState().doc).toBe(mine);
    controller.undo();
    expect(store.getState().canUndo).toBe(false);
    controller.redo();
    controller.redo();

    // Sent again, it goes under its own key (nothing was held or charged for it), from what is
    // stored now: the steps just undone and redone were saved first.
    expect(assistant.retry()).toBe(true);
    await settled();
    expect(sent.map((ask) => [ask.request.docVersion, ask.key])).toEqual([
      [5, KEYS[0]],
      [7, KEYS[0]],
    ]);
  });

  it('takes the newer version as one step of Undo where the page is behind, and never under an export', async () => {
    const { store, controller, api, assistant, settled, autosave, texts } = studio({}, [
      { ok: false, reason: 'moved', docVersion: 6 },
      { ok: false, reason: 'moved', docVersion: 7 },
    ]);
    controller.setLabel('kenji', 'K');
    await autosave();
    const mine = store.getState().doc!;
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Street crossing', docVersion: 6, doc: agents(mine) });
    assistant.send('Move Kenji.');
    await settled();
    expect(store.getState()).toMatchObject({ docVersion: 6, saveState: 'saved', canUndo: true });
    expect(texts().at(-1)).toBe(
      'The layout was changed somewhere else while this was being worked on, and the newer version is open here now. This message changed nothing and no credits were charged. Send it again.',
    );
    // The creator's own clip is being drawn when the next refusal comes: nothing is put under it.
    assistant.retry();
    store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 3, total: 168 } });
    api.load.mockClear();
    await settled();
    expect(api.load).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ docVersion: 6, deliver: { phase: 'drawing', done: 3 } });
    expect(texts().at(-1)).toBe(
      'The layout was changed somewhere else while this was being worked on. This message changed nothing and no credits were charged. Try again in a moment.',
    );
    // What was taken is one step of Undo, named as what it is; one step back is the creator's own work.
    store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    controller.undo();
    expect(store.getState().doc).toBe(mine);
    expect(store.getState().notice?.text).toContain('Changed somewhere else');
  });
});
