// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { LayoutAssistantAnswer, LayoutAssistantRequest } from '@/lib/layout-assistant';
import type { LayoutAssistantSendAnswer } from '@/lib/layout-assistant-client';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioAssistant, layoutAssistantIsOffered } from '@/lib/layout-studio-assistant';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { IDLE_LAYOUT_DELIVER, type LayoutStudioState } from '@/lib/layout-studio-store';

import { sampleStudioStore } from './layout-studio-test-support';

const KEYS = ['5e500000-0000-4000-8000-000000000001', '5e500000-0000-4000-8000-000000000002', '5e500000-0000-4000-8000-000000000003'];

/** A promise the test settles by hand, to hold a message in flight. */
function held<Value>() {
  let settle!: (value: Value) => void;
  const promise = new Promise<Value>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const moved = (doc: LayoutDoc): LayoutDoc => {
  const result = applyLayoutOps(doc, [{ op: 'move_entity', entityId: 'kenji', x: 1, z: 1 }]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const answer = (more: Partial<LayoutAssistantAnswer>): LayoutAssistantSendAnswer => ({
  ok: true,
  answer: { outcome: 'answered', reply: 'Ok.', applied: [], docVersion: 5, layout: null, problems: [], charge: { credits: 1, remainingCredits: 499 }, ...more },
});

function studio(more: Partial<LayoutStudioState> = {}, answers: Array<LayoutAssistantSendAnswer | Promise<LayoutAssistantSendAnswer>> = []) {
  const store = sampleStudioStore({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved', ...more });
  const controller = createLayoutStudioController(store);
  const sent: Array<{ layoutId: string; request: LayoutAssistantRequest; key: string }> = [];
  const send = vi.fn(async (layoutId: string, request: LayoutAssistantRequest, key: string) => {
    sent.push({ layoutId, request, key });
    const next = answers.shift();
    if (!next) throw new Error('an ask the test did not expect');
    return next;
  });
  const saves = {
    ensureSaved: vi.fn(async () => store.getState().saveState === 'saved' && store.getState().layoutId !== null),
    // As the save coordinator takes it, when nothing is in the way.
    takeAssistantChange: vi.fn(async (change: { docVersion: number; title?: string; doc?: LayoutDoc }): Promise<'taken' | 'asked' | 'later'> => {
      if (store.getState().deliver.phase === 'drawing') return 'later';
      controller.takeDocument(change.doc ?? moved(store.getState().doc!), 'Changed by the assistant', { docVersion: change.docVersion, saveState: 'saved' });
      return 'taken';
    }),
  };
  const keys = [...KEYS];
  const onOutOfCredits = vi.fn();
  const balance = vi.fn();
  const assistant = createLayoutStudioAssistant({ store, saves, send, newKey: () => keys.shift()!, onOutOfCredits });
  const stop = assistant.start({ balance });
  return { store, controller, assistant, saves, send, sent, onOutOfCredits, balance, stop };
}

describe('a message to the assistant, from the studio', () => {
  it('saves first, names the version saved and the open shot, and holds the layout until it is answered', async () => {
    const wait = held<LayoutAssistantSendAnswer>();
    const { store, controller, assistant, saves, sent } = studio({}, [wait.promise]);
    expect(assistant.send('  Move Kenji to the kerb.  ')).toBe(true);
    expect(assistant.getState()).toMatchObject({ pending: true, entries: [{ role: 'user', text: 'Move Kenji to the kerb.' }] });
    expect(store.getState().assistantBusy).toBe(true);
    await settled();
    expect(saves.ensureSaved).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ layoutId: 'layout-1', key: KEYS[0], request: { message: 'Move Kenji to the kerb.', docVersion: 5, shotId: 'shot-1', history: [] } }]);

    // Nothing is edited meanwhile, and the bar says why; another message is not taken.
    const before = store.getState().doc;
    controller.setLabel('kenji', 'K');
    controller.undo();
    expect(store.getState().doc).toBe(before);
    expect(store.getState().notice).toMatchObject({ text: 'The assistant is working. Wait for its answer to change the layout.', tone: 'refused' });
    expect(assistant.send('And Amara too.')).toBe(false);
    // The step can still be changed: that edits nothing.
    expect(controller.enterMode('shoot')).toBe(true);

    wait.settle(answer({ reply: 'Kenji walks 6 m.' }));
    await settled();
    expect(store.getState().assistantBusy).toBe(false);
    expect(assistant.getState()).toMatchObject({ pending: false, entries: [{ role: 'user' }, { role: 'assistant', text: 'Kenji walks 6 m.', credits: 1 }] });
    controller.setLabel('kenji', 'K');
    expect(store.getState().doc).not.toBe(before);
  });

  it('is not taken when it is empty or longer than a message may be', () => {
    const { assistant, send } = studio();
    expect(assistant.send('   ')).toBe(false);
    expect(assistant.send('x'.repeat(2_001))).toBe(false);
    expect(assistant.getState().entries).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('takes the changed layout as one step of Undo, said as the assistant\'s, and offers that step back', async () => {
    const doc = moved(buildSampleLayout());
    const layout = { id: 'layout-1', title: 'Street crossing', docVersion: 6, doc } as never;
    const world = studio({}, [
      answer({
        outcome: 'applied',
        reply: 'Kenji is at the kerb.',
        applied: ['Moved KENJI'],
        docVersion: 6,
        layout,
        problems: [{ shotId: 'shot-1', severity: 'warning', message: 'KENJI leaves the frame at 3 s' }],
        charge: { credits: 3, remainingCredits: 497 },
      }),
    ]);
    const before = world.store.getState().doc;

    world.assistant.send('Move Kenji to the kerb.');
    await settled();
    expect(world.saves.takeAssistantChange).toHaveBeenCalledWith({ docVersion: 6, title: 'Street crossing', doc });
    expect(world.store.getState()).toMatchObject({ doc, docVersion: 6, canUndo: true, notice: { text: 'Changed by the assistant' } });
    expect(world.assistant.getState().entries[1]).toMatchObject({
      role: 'assistant',
      text: 'Kenji is at the kerb.',
      applied: ['Moved KENJI'],
      problems: ['KENJI leaves the frame at 3 s'],
      credits: 3,
      undoable: true,
    });
    expect(world.balance).toHaveBeenCalledWith(497);
    world.controller.undo();
    expect(world.store.getState().doc).toBe(before);
    world.controller.redo();

    // Once the creator changes something else, "Undo this" would undo that: it is no longer offered.
    world.controller.setLabel('amara', 'A');
    expect(world.assistant.getState().entries[1].undoable).toBe(false);
  });

  it('reads the layout itself for a repeated answer, which carries no document', async () => {
    const { assistant, saves } = studio({}, [answer({ outcome: 'applied', reply: '', docVersion: 6, layout: null, replayed: true, charge: { credits: 2, remainingCredits: 498 } })]);
    assistant.send('Move Kenji.');
    await settled();
    expect(saves.takeAssistantChange).toHaveBeenCalledWith({ docVersion: 6 });
    // A change with no words from the model still says that it was made.
    expect(assistant.getState().entries[1]).toMatchObject({ text: 'Done.', credits: 2 });
  });

  it('shows a change the studio cannot take yet as soon as it can, and says that it will', async () => {
    const late = studio({}, [answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null })]);
    late.assistant.send('Move Kenji.');
    // A clip began to be drawn while the assistant worked.
    late.store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 1, total: 10 } });
    await settled();
    expect(late.store.getState().docVersion).toBe(5);
    expect(late.assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Moved.', 'The change is made and will show here as soon as the studio is free.']);
    expect(late.assistant.getState().entries[1].undoable).toBe(false);
    late.store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    await settled();
    expect(late.store.getState().docVersion).toBe(6);
    // Asked again at each change of the studio's state until it could be taken, and not after.
    const asked = late.saves.takeAssistantChange.mock.calls.length;
    expect(asked).toBeGreaterThanOrEqual(2);
    late.store.setState({ time: 1 });
    await settled();
    expect(late.saves.takeAssistantChange).toHaveBeenCalledTimes(asked);
  });

  it('sends the conversation so far, without what was refused, the newest eight turns at most', async () => {
    const answers = Array.from({ length: 6 }, (_, index) => answer({ reply: `Answer ${index}` }));
    const { assistant, sent } = studio({}, [{ ok: false, reason: 'failed' }, ...answers]);
    assistant.send('First, which fails.');
    await settled();
    for (let index = 0; index < 6; index++) {
      assistant.send(`Question ${index}`);
      await settled();
    }
    const last = sent[sent.length - 1].request;
    expect(last.message).toBe('Question 5');
    // The message itself is not in its own history; a refusal is nobody's turn.
    expect(last.history.map((turn) => turn.text)).toEqual(['Answer 1', 'Question 2', 'Answer 2', 'Question 3', 'Answer 3', 'Question 4', 'Answer 4']);
    expect(last.history.every((turn) => turn.role === 'user' || turn.role === 'assistant')).toBe(true);
    expect(sent[1].request.history.map((turn) => turn.text)).toEqual(['First, which fails.']);
  });
});

describe('a message that is not asked', () => {
  it('is one whose layout could not be saved: the server would change something else', async () => {
    const { assistant, send, store } = studio({ saveState: 'failed', saveProblem: { kind: 'failed' } });
    assistant.send('Move Kenji.');
    await settled();
    expect(send).not.toHaveBeenCalled();
    expect(assistant.getState().entries[1]).toMatchObject({ tone: 'refused', retry: true, text: 'The layout could not be saved, so nothing was asked. Sort out the save, then send it again.' });
    expect(store.getState().assistantBusy).toBe(false);

    const conflict = studio({ saveState: 'conflict' });
    conflict.assistant.send('Move Kenji.');
    await settled();
    expect(conflict.assistant.getState().entries[1].text).toBe('This layout was changed somewhere else. Choose which version to keep, then send it again.');
  });

  it('is one sent while a clip is being made, or to a layout that cannot be changed', async () => {
    const drawing = studio({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 1, total: 10 } });
    drawing.assistant.send('Move Kenji.');
    await settled();
    expect(drawing.send).not.toHaveBeenCalled();
    expect(drawing.assistant.getState().entries[1]).toMatchObject({ tone: 'refused', text: 'A clip is being made. Send it when the export is done.' });

    const readOnly = studio({ readOnly: true });
    readOnly.assistant.send('Move Kenji.');
    await settled();
    expect(readOnly.send).not.toHaveBeenCalled();
    expect(readOnly.assistant.getState().entries[1]).toMatchObject({ tone: 'refused', retry: false });
  });
});

describe('a message that is not answered', () => {
  it('for want of credits offers a top-up, with what is needed and what there is', async () => {
    const { assistant, onOutOfCredits, balance } = studio({}, [{ ok: false, reason: 'credits', requiredCredits: 1, remainingCredits: 0 }]);
    assistant.send('Move Kenji.');
    await settled();
    expect(onOutOfCredits).toHaveBeenCalledWith({ cost: 1, balance: 0 });
    expect(balance).toHaveBeenCalledWith(0);
    expect(assistant.getState().entries[1]).toMatchObject({ tone: 'refused', retry: true, text: 'You are out of credits. Top up, then send it again.' });
  });

  it('held up by something else that is running says how many credits would send it now, and offers the top-up without opening it', async () => {
    const { assistant, onOutOfCredits } = studio({}, [{ ok: false, reason: 'accountBusy', creditShortfall: 99 }, { ok: false, reason: 'accountBusy', creditShortfall: 1 }]);
    assistant.send('Move Kenji.');
    await settled();
    expect(assistant.getState().entries[1]).toMatchObject({
      tone: 'refused',
      retry: true,
      topUp: true,
      text: 'Something of yours is still running. Try again when it finishes, or top up 99 credits to send this now.',
    });
    // It is not a lack of credits: the sheet opens on a press, not by itself.
    expect(onOutOfCredits).not.toHaveBeenCalled();
    assistant.topUp();
    expect(onOutOfCredits).toHaveBeenCalledTimes(1);
    expect(onOutOfCredits).toHaveBeenLastCalledWith({ cost: 99, balance: 0 });
    assistant.retry();
    await settled();
    expect(assistant.getState().entries[1].text).toBe('Something of yours is still running. Try again when it finishes, or top up 1 credit to send this now.');
  });

  it('can be sent again: under a new key when it was answered no, under the same key when nothing came back', async () => {
    const { assistant, sent } = studio({}, [{ ok: false, reason: 'failed' }, { ok: false, reason: 'unreachable' }, answer({ reply: 'Done at last.' })]);
    assistant.send('Move Kenji.');
    await settled();
    expect(assistant.getState().entries).toHaveLength(2);
    // The refusal gives way to the new try: the message is not said twice.
    expect(assistant.retry()).toBe(true);
    expect(assistant.getState().entries).toHaveLength(1);
    await settled();
    expect(assistant.retry()).toBe(true);
    await settled();
    expect(sent.map((ask) => ask.key)).toEqual([KEYS[0], KEYS[1], KEYS[1]]);
    expect(sent.every((ask) => ask.request.message === 'Move Kenji.' && ask.request.history.length === 0)).toBe(true);
    expect(assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Done at last.']);
    // Nothing is left to send again.
    expect(assistant.retry()).toBe(false);
  });

  it('says why, in the studio\'s words', async () => {
    const cases: Array<[LayoutAssistantSendAnswer, string, boolean]> = [
      [{ ok: false, reason: 'moved', docVersion: 9 }, 'The layout changed while this was being worked on. Nothing was changed and no credits were charged. Send it again.', true],
      [{ ok: false, reason: 'limited', retryAfterSeconds: 150 }, 'That is a lot of messages. Try again in 3 minutes.', true],
      [{ ok: false, reason: 'limited', retryAfterSeconds: 20 }, 'That is a lot of messages. Try again in a minute.', true],
      [{ ok: false, reason: 'coolingDown', retryAfterSeconds: 420 }, 'The assistant could not answer several times running, so it is taking a break. Try again in 7 minutes.', true],
      [{ ok: false, reason: 'busy' }, 'This message is still being answered.', true],
      [{ ok: false, reason: 'accountBusy', creditShortfall: null }, 'Something of yours is still running. Try again when it finishes.', true],
      [{ ok: false, reason: 'notReady' }, 'The assistant is not available yet.', false],
      [{ ok: false, reason: 'tooLarge' }, 'This layout is too large for the assistant. Change it by hand, or work in a layout with fewer subjects.', false],
      [{ ok: false, reason: 'signedOut' }, 'You are signed out. Sign in again to use the assistant.', false],
      [{ ok: false, reason: 'unreachable' }, 'The assistant could not be reached. Check the connection and try again.', true],
      [{ ok: false, reason: 'refused' }, 'The assistant could not answer. Nothing was changed and no credits were charged.', false],
    ];
    for (const [result, text, retry] of cases) {
      const { assistant } = studio({}, [result]);
      assistant.send('Move Kenji.');
      await settled();
      expect(assistant.getState().entries[1], text).toMatchObject({ role: 'assistant', tone: 'refused', text, retry });
    }
  });

  it('shows a batch refused twice as the assistant\'s own no, to be said another way', async () => {
    const { assistant } = studio({}, [answer({ outcome: 'not_applied', reply: 'I could not make that change.', charge: { credits: 0, remainingCredits: null } })]);
    assistant.send('Move June.');
    await settled();
    const entry = assistant.getState().entries[1];
    expect(entry).toMatchObject({ tone: 'refused', retry: true, text: 'I could not make that change.' });
    expect(entry.credits).toBeUndefined();
  });

  it('lets the layout go when the studio is taken down mid-answer', async () => {
    const wait = held<LayoutAssistantSendAnswer>();
    const { store, assistant, stop } = studio({}, [wait.promise]);
    assistant.send('Move Kenji.');
    await settled();
    stop();
    expect(store.getState().assistantBusy).toBe(false);
    expect(assistant.getState().pending).toBe(false);
    wait.settle(answer({ reply: 'Too late.' }));
    await settled();
    expect(assistant.getState().entries).toHaveLength(1);
  });
});

describe('whether the studio offers the assistant', () => {
  it('does not, until its price is set; the E2E server\'s studio does', () => {
    expect(layoutAssistantIsOffered()).toBe(false);
    expect(layoutAssistantIsOffered(true)).toBe(true);
  });
});
