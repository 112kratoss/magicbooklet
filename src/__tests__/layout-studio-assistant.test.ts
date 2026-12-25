// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { LAYOUT_ASSISTANT_PRICING, isLayoutAssistantPricing, type LayoutAssistantAnswer, type LayoutAssistantRequest } from '@/lib/layout-assistant';
import type { LayoutAssistantSendAnswer } from '@/lib/layout-assistant-client';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioAssistant, layoutAssistantIsOffered } from '@/lib/layout-studio-assistant';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutAssistantChange } from '@/lib/layout-studio-save-coordinator';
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
    takeAssistantChange: vi.fn(async (change: LayoutAssistantChange): Promise<'taken' | 'asked' | 'later' | 'elsewhere' | 'outdated'> => {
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

  it('opens the shot it was asked to make, and Undo goes back to the one that was open', async () => {
    const made = applyLayoutOps(buildSampleLayout(), [{ op: 'create_shot', sceneId: 'scene-1', shotId: 'closeup', copyCameraFrom: 'shot-1' }]);
    if (!made.ok) throw new Error('refused');
    const layout = { id: 'layout-1', title: 'Street crossing', docVersion: 6, doc: made.doc } as never;
    const { store, controller, assistant } = studio({ time: 3 }, [answer({ outcome: 'applied', reply: 'A close-up, as shot 1B.', docVersion: 6, layout })]);
    assistant.send('Add a close-up.');
    await settled();
    expect(store.getState()).toMatchObject({ shotId: 'closeup', time: 0 });
    controller.undo();
    expect(store.getState().shotId).toBe('shot-1');
  });

  it('S5: leaves a film in Deliver on the screen: the panel and the clip stay on it', async () => {
    const film = { op: 'set_film', filmId: 'f', name: 'Film', cuts: [{ shotId: 'shot-1' }] };
    const layoutWith = (...ops: object[]) => {
      const made = applyLayoutOps(buildSampleLayout(), ops);
      if (!made.ok) throw new Error('refused');
      return made.doc;
    };
    const layout = { id: 'layout-1', title: 'Street crossing', docVersion: 6, doc: layoutWith(film, { op: 'create_shot', sceneId: 'scene-1', shotId: 'closeup' }) } as never;
    const filmView = { id: 'f', time: 1, playing: false };
    const { store, assistant } = studio({ doc: layoutWith(film), mode: 'deliver', deliverFilmId: 'f', filmView }, [answer({ outcome: 'applied', reply: 'Added.', docVersion: 6, layout })]);
    assistant.send('Add a close-up.');
    await settled();
    expect(store.getState().doc!.scenes[0]!.shots).toHaveLength(2);
    expect(store.getState()).toMatchObject({ shotId: 'shot-1', deliverFilmId: 'f', filmView });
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
    expect(world.saves.takeAssistantChange).toHaveBeenCalledWith({ docVersion: 6, layoutId: 'layout-1', fromVersion: 5, title: 'Street crossing', doc });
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
    expect(saves.takeAssistantChange).toHaveBeenCalledWith({ docVersion: 6, layoutId: 'layout-1', fromVersion: 5 });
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

  // Page review of 1153: a pointer held down in the view as the answer lands makes the studio say
  // "later", and letting go changes nothing in its state, so nothing asked again: the change was
  // charged, promised, and never shown.
  it('shows a waiting change once the studio is free, also when nothing in its state says so', async () => {
    vi.useFakeTimers();
    try {
      const layout = { id: 'layout-1', title: 'Street crossing', docVersion: 6, doc: moved(buildSampleLayout()) } as unknown as LayoutAssistantAnswer['layout'];
      const held = studio({}, [answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout })]);
      let pointerDown = true;
      const take = held.saves.takeAssistantChange.getMockImplementation()!;
      held.saves.takeAssistantChange.mockImplementation(async (change) => (pointerDown ? 'later' : take(change)));
      held.assistant.send('Move Kenji.');
      await vi.advanceTimersByTimeAsync(0);
      expect(held.store.getState().docVersion).toBe(5);
      expect(held.assistant.getState().entries.at(-1)?.text).toBe('The change is made and will show here as soon as the studio is free.');
      // The pointer is let go. No state of the studio changes.
      pointerDown = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(held.store.getState().docVersion).toBe(6);
      // The promise is kept, so it is no longer made; and the change is the assistant's step of Undo.
      expect(held.assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Moved.']);
      expect(held.assistant.getState().entries[1].undoable).toBe(true);
      // And it ends: nothing is asked once it was taken.
      const asked = held.saves.takeAssistantChange.mock.calls.length;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(held.saves.takeAssistantChange).toHaveBeenCalledTimes(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  // A repeat's answer carries no document, so each offer of it reads the layout from the server:
  // it is offered a tenth as often, and a read that keeps failing is not asked for twice a second.
  it('offers a waiting change that has to be read from the server every five seconds, not twice a second', async () => {
    vi.useFakeTimers();
    try {
      const held = studio({}, [answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null })]);
      let pointerDown = true;
      const take = held.saves.takeAssistantChange.getMockImplementation()!;
      held.saves.takeAssistantChange.mockImplementation(async (change) => (pointerDown ? 'later' : take(change)));
      held.assistant.send('Move Kenji.');
      await vi.advanceTimersByTimeAsync(0);
      // Offered as the answer came, and once more as the studio's state changed at the message's end.
      const asked = held.saves.takeAssistantChange.mock.calls.length;
      await vi.advanceTimersByTimeAsync(4_900);
      expect(held.saves.takeAssistantChange).toHaveBeenCalledTimes(asked);
      pointerDown = false;
      await vi.advanceTimersByTimeAsync(200);
      expect(held.saves.takeAssistantChange).toHaveBeenCalledTimes(asked + 1);
      expect(held.store.getState().docVersion).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops asking after a while when the studio stays busy, and still takes the change at its next change of state', async () => {
    vi.useFakeTimers();
    try {
      const held = studio({}, [answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null })]);
      let busy = true;
      const take = held.saves.takeAssistantChange.getMockImplementation()!;
      held.saves.takeAssistantChange.mockImplementation(async (change) => (busy ? 'later' : take(change)));
      held.assistant.send('Move Kenji.');
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      const asked = held.saves.takeAssistantChange.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(held.saves.takeAssistantChange).toHaveBeenCalledTimes(asked);
      busy = false;
      held.store.setState({ time: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(held.store.getState().docVersion).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });

  // Page review of 1153: told "Send it again" while the page stayed a version behind, every
  // further try was refused the same way until a reload.
  it('opens the newer version when the layout had moved on, so that sending again can work', async () => {
    const { assistant, saves, sent, store } = studio({}, [{ ok: false, reason: 'moved', docVersion: 6 }, answer({ reply: 'Done.' })]);
    assistant.send('Move Kenji.');
    await settled();
    // Taken as a change made elsewhere is, by the layout and the version the message went from.
    expect(saves.takeAssistantChange).toHaveBeenCalledWith({ docVersion: 6, layoutId: 'layout-1', fromVersion: 5, by: 'elsewhere' });
    expect(store.getState().docVersion).toBe(6);
    assistant.retry();
    await settled();
    expect(sent.map((ask) => ask.request.docVersion)).toEqual([5, 6]);
    expect(assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Done.']);
  });

  it('says to try again in a moment when the newer version cannot be opened yet', async () => {
    const { assistant, saves, store } = studio({}, [{ ok: false, reason: 'moved', docVersion: 6 }]);
    saves.takeAssistantChange.mockResolvedValueOnce('later');
    assistant.send('Move Kenji.');
    await settled();
    expect(store.getState().docVersion).toBe(5);
    expect(assistant.getState().entries.at(-1)).toMatchObject({
      text: 'The layout was changed somewhere else while this was being worked on. This message changed nothing and no credits were charged. Try again in a moment.',
      retry: true,
    });
  });

  it('does not offer "Undo this" for a change the page already had: the newest step of Undo is then somebody else\'s', async () => {
    // An agent's later change was taken while the answer was on its way, and holds the assistant's.
    let land!: (answer: LayoutAssistantSendAnswer) => void;
    const onItsWay = new Promise<LayoutAssistantSendAnswer>((resolve) => {
      land = resolve;
    });
    const { assistant, store } = studio({}, [onItsWay]);
    assistant.send('Move Kenji.');
    await settled();
    store.setState({ docVersion: 7 });
    land(answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null }));
    await settled();
    await settled();
    expect(assistant.getState().entries.at(-1)).toMatchObject({ text: 'Moved.', undoable: false });
  });

  // Each waits for the other: a message would change the version an agent's clip is being made of.
  it('is not sent while an agent\'s clip is drawn or sent from this studio, and says why; one that only waits is not in the way', async () => {
    const clip = { askedBy: 'Claude', sceneId: 'scene-1', shotId: 'shot-1', shotName: '1A', done: 0, total: 0 };
    for (const phase of ['drawing', 'storing'] as const) {
      const { assistant, sent, saves } = studio({ agentExport: { ...clip, phase } });
      assistant.send('Move Kenji.');
      await settled();
      expect(sent, phase).toHaveLength(0);
      expect(saves.ensureSaved, phase).not.toHaveBeenCalled();
      expect(assistant.getState().entries.at(-1), phase).toMatchObject({ tone: 'refused', retry: true, text: 'A clip is being made for your agent. Send it when that is done.' });
    }
    const waiting = studio({ agentExport: { ...clip, phase: 'waiting' } }, [answer({ reply: 'Done.' })]);
    waiting.assistant.send('Move Kenji.');
    await settled();
    expect(waiting.sent).toHaveLength(1);
  });

  it('says it is at work while a message is answered and while its change waits to be shown, which is when an agent\'s clip does not begin', async () => {
    let land!: (answer: LayoutAssistantSendAnswer) => void;
    const onItsWay = new Promise<LayoutAssistantSendAnswer>((resolve) => {
      land = resolve;
    });
    const { assistant, store } = studio({}, [onItsWay]);
    expect(assistant.isAtWork()).toBe(false);
    assistant.send('Move Kenji.');
    await settled();
    expect(assistant.isAtWork()).toBe(true);
    // The answer comes while the studio cannot take its change.
    store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 1, total: 10 } });
    land(answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null }));
    await settled();
    await settled();
    expect(assistant.getState().pending).toBe(false);
    expect(assistant.isAtWork()).toBe(true);
    store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    await settled();
    await settled();
    expect(store.getState().docVersion).toBe(6);
    expect(assistant.isAtWork()).toBe(false);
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
      // The wait first, which costs nothing; then what sending it now would take, and why it is so much.
      text: 'Something of yours is still running. Send this when it finishes: it needs no more credits then. To send it now, your balance has to cover the most a message can cost, which takes 99 more credits.',
    });
    // It is not a lack of credits: the sheet opens on a press, not by itself.
    expect(onOutOfCredits).not.toHaveBeenCalled();
    assistant.topUp();
    expect(onOutOfCredits).toHaveBeenCalledTimes(1);
    expect(onOutOfCredits).toHaveBeenLastCalledWith({ cost: 99, balance: 0 });
    assistant.retry();
    await settled();
    expect(assistant.getState().entries[1].text).toContain('which takes 1 more credit.');
  });

  // Money review of 1153: the page dropped a message's key on every answer but "unreachable",
  // so a message that was applied and charged, and then refused for another reason on its retry,
  // was sent again under a new key and applied and charged twice.
  it('keeps a message\'s key for every retry of the same words, whatever the refusal: the server knows what the key did', async () => {
    const refusals: Array<Extract<LayoutAssistantSendAnswer, { ok: false }>> = [
      { ok: false, reason: 'unreachable' },
      { ok: false, reason: 'moved', docVersion: 9 },
      { ok: false, reason: 'coolingDown', retryAfterSeconds: 420, slow: false },
      { ok: false, reason: 'unknown' },
      { ok: false, reason: 'limited', retryAfterSeconds: 60 },
      { ok: false, reason: 'failed' },
      { ok: false, reason: 'busy' },
      { ok: false, reason: 'accountBusy', creditShortfall: null },
      { ok: false, reason: 'credits', requiredCredits: 1, remainingCredits: 0 },
    ];
    const { assistant, sent } = studio({}, [...refusals, answer({ reply: 'Done at last.' })]);
    assistant.send('Move Kenji.');
    await settled();
    for (const refusal of refusals) {
      expect(assistant.retry(), refusal.reason).toBe(true);
      await settled();
    }
    expect(new Set(sent.map((ask) => ask.key))).toEqual(new Set([KEYS[0]]));
    expect(sent).toHaveLength(refusals.length + 1);
  });

  it('sends a message again under a new key by itself when the server says its key is spent and nothing was charged', async () => {
    const { assistant, sent } = studio({}, [{ ok: false, reason: 'keyUsed' }, answer({ reply: 'Done.' })]);
    assistant.send('Move Kenji.');
    await settled();
    await settled();
    expect(sent.map((ask) => ask.key)).toEqual([KEYS[0], KEYS[1]]);
    expect(assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Done.']);
    // Once: a second spent key is said, and left to the creator.
    const twice = studio({}, [{ ok: false, reason: 'keyUsed' }, { ok: false, reason: 'keyUsed' }]);
    twice.assistant.send('Move Kenji.');
    await settled();
    await settled();
    expect(twice.sent).toHaveLength(2);
    expect(twice.assistant.getState().entries.at(-1)).toMatchObject({ tone: 'refused', retry: true });
  });

  // Round two of the money review: after one automatic resend the message kept saying so, and
  // every later failure cost a press that asked nobody.
  it('sends again by itself after each press that finds its key spent, so no press asks nobody', async () => {
    const { assistant, sent } = studio({}, [
      { ok: false, reason: 'keyUsed' },
      { ok: false, reason: 'failed' },
      // The creator presses "Try again": the key of the failed try is spent, and a new one goes by itself.
      { ok: false, reason: 'keyUsed' },
      answer({ reply: 'Done.' }),
    ]);
    assistant.send('Move Kenji.');
    await settled();
    await settled();
    expect(sent.map((ask) => ask.key)).toEqual([KEYS[0], KEYS[1]]);
    expect(assistant.retry()).toBe(true);
    await settled();
    await settled();
    expect(sent.map((ask) => ask.key)).toEqual([KEYS[0], KEYS[1], KEYS[1], KEYS[2]]);
    expect(assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Done.']);
  });

  // Round three of the reviews of 1153: the catch around a whole message also covers what comes
  // after an applied and charged answer. It said that nothing was changed or charged, and the key
  // was already let go, so "Try again" was a new message, applied and charged a second time.
  it('claims nothing, and keeps the key, when showing an applied change fails', async () => {
    const { assistant, saves, sent } = studio({}, [
      answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null, charge: { credits: 4, remainingCredits: 96 } }),
      answer({ outcome: 'applied', reply: 'Moved.', docVersion: 6, layout: null, charge: { credits: 4, remainingCredits: 96 } }),
    ]);
    saves.takeAssistantChange.mockRejectedValueOnce(new Error('the view failed on the new document'));
    assistant.send('Move Kenji.');
    await settled();
    expect(assistant.getState().entries.at(-1)).toMatchObject({
      tone: 'refused',
      text: 'We could not tell whether that went through. Try again: it will not be charged twice.',
      retry: true,
    });
    // The same key: the server answers it from the ledger, and nothing is applied or charged again.
    expect(assistant.retry()).toBe(true);
    await settled();
    expect(sent.map((ask) => ask.key)).toEqual([KEYS[0], KEYS[0]]);
    expect(assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Moved.']);
  });

  it('says of a failure before anything was sent that nothing was changed or charged', async () => {
    const { assistant, saves, sent } = studio({}, []);
    saves.ensureSaved.mockRejectedValueOnce(new Error('the save threw'));
    assistant.send('Move Kenji.');
    await settled();
    expect(sent).toHaveLength(0);
    expect(assistant.getState().entries.at(-1)?.text).toBe('The assistant could not answer. Nothing was changed and no credits were charged.');
  });

  it('can be sent again: under the same key when it was refused or nothing came back', async () => {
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
    expect(sent.map((ask) => ask.key)).toEqual([KEYS[0], KEYS[0], KEYS[0]]);
    expect(sent.every((ask) => ask.request.message === 'Move Kenji.' && ask.request.history.length === 0)).toBe(true);
    expect(assistant.getState().entries.map((entry) => entry.text)).toEqual(['Move Kenji.', 'Done at last.']);
    // Nothing is left to send again.
    expect(assistant.retry()).toBe(false);
  });

  it('says why, in the studio\'s words', async () => {
    const cases: Array<[LayoutAssistantSendAnswer, string, boolean]> = [
      [
        { ok: false, reason: 'moved', docVersion: 9 },
        'The layout was changed somewhere else while this was being worked on, and the newer version is open here now. This message changed nothing and no credits were charged. Send it again.',
        true,
      ],
      [{ ok: false, reason: 'limited', retryAfterSeconds: 150 }, 'That is a lot of messages. Try again in 3 minutes.', true],
      [{ ok: false, reason: 'limited', retryAfterSeconds: 20 }, 'That is a lot of messages. Try again in a minute.', true],
      [{ ok: false, reason: 'coolingDown', retryAfterSeconds: 420, slow: false }, 'The assistant could not answer several times running, so it is taking a break. Try again in 7 minutes.', true],
      [{ ok: false, reason: 'coolingDown', retryAfterSeconds: 420, slow: true }, 'The assistant has been slow to answer, so it is taking a break. Try again in 7 minutes.', true],
      // The day's allowance of given-up calls can be hours from its end.
      [{ ok: false, reason: 'coolingDown', retryAfterSeconds: 7 * 3600, slow: true }, 'The assistant has been slow to answer, so it is taking a break. Try again in about 7 hours.', true],
      [{ ok: false, reason: 'busy' }, 'This message is still being answered.', true],
      [{ ok: false, reason: 'accountBusy', creditShortfall: null }, 'Something of yours is still running. Send this when it finishes.', true],
      // Not "nothing was changed and no credits were charged": that may not be so.
      [{ ok: false, reason: 'unknown' }, 'We could not tell whether that went through. Try again: it will not be charged twice.', true],
      [{ ok: false, reason: 'notReady' }, 'The assistant is not available yet.', false],
      [{ ok: false, reason: 'tooLarge' }, 'This layout is too large for the assistant. Change it by hand, or work in a layout with fewer subjects.', false],
      [{ ok: false, reason: 'signedOut' }, 'You are signed out. Sign in again to use the assistant.', false],
      [{ ok: false, reason: 'unreachable' }, 'The assistant could not be reached. Check the connection and try again.', true],
      // A 4xx: this request did nothing, which is all that is said. (A repeat whose layout was deleted meanwhile did do something once.)
      [{ ok: false, reason: 'refused' }, 'That message could not be taken as it is.', false],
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
  it('does exactly when its price is set; the E2E server\'s studio does either way', () => {
    // It follows the one switch, so setting the price changes nothing here.
    expect(layoutAssistantIsOffered()).toBe(isLayoutAssistantPricing(LAYOUT_ASSISTANT_PRICING));
    expect(layoutAssistantIsOffered(true)).toBe(true);
  });
});
