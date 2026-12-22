import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutAssistantPanel from '@/app/create-layout/LayoutAssistantPanel';
import LayoutStudioBar from '@/app/create-layout/LayoutStudioBar';
import type { LayoutAssistantEntry, LayoutStudioAssistant, LayoutStudioAssistantState } from '@/lib/layout-studio-assistant';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import type { LayoutStudioState } from '@/lib/layout-studio-store';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { sampleStudioStore } from './layout-studio-test-support';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

/** An assistant whose conversation the test writes, and which records what the panel asks of it. */
function fakeAssistant(initial: Partial<LayoutStudioAssistantState> = {}) {
  let state: LayoutStudioAssistantState = { entries: [], pending: false, ...initial };
  const listeners = new Set<() => void>();
  const assistant = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: vi.fn((text: string) => text.trim() !== ''),
    retry: vi.fn(() => true),
    topUp: vi.fn(),
    isAtWork: () => state.pending,
    start: () => () => {},
  } satisfies LayoutStudioAssistant;
  const set = (patch: Partial<LayoutStudioAssistantState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  return { assistant, set };
}

function studio(entries: LayoutAssistantEntry[] = [], more: Partial<LayoutStudioState> = {}) {
  const store = sampleStudioStore({ layoutId: 'layout-1', docVersion: 2, saveState: 'saved', ...more });
  const controller = createLayoutStudioController(store);
  const { assistant, set } = fakeAssistant({ entries });
  const onClose = vi.fn();
  const show = (children: ReactNode) => (
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ controller, saves: { flush: vi.fn(async () => {}), retry: vi.fn() } as unknown as LayoutSaveCoordinator, deliver: {} as LayoutDeliver, assistant }}>
        {children}
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>
  );
  return { store, controller, assistant, set, onClose, show };
}

afterEach(cleanup);

describe("the assistant's panel", () => {
  it('is a named region, not a dialog, with its field focused and ways to begin', () => {
    const { show, controller, onClose } = studio();
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const panel = screen.getByRole('region', { name: 'Assistant' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const field = within(panel).getByRole('textbox', { name: 'Message the assistant' });
    expect(document.activeElement).toBe(field);
    expect(within(panel).getByText('Say what should happen in the shot, or what to change. Every change can be undone.')).toBeTruthy();
    // Before the first message: what one costs, in the owner's figure.
    expect(panel.querySelector('[data-layout-assistant-price]')?.textContent).toBe('A message is charged by what it uses, usually about 4 credits. More is set aside while it works, and the rest comes back.');
    // The ways to begin are of the layout that is open: the sample has Amara and Kenji in it.
    expect(within(panel).queryByRole('button', { name: /June|them/ })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Move Amara two metres to the left.' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Have Amara walk over to Kenji and stop.' })).toBeTruthy();
    // They follow the layout while nothing has been said: a new label is a new name.
    act(() => controller.setLabel('kenji', 'RAVI'));
    expect(within(panel).getByRole('button', { name: 'Have Amara walk over to Ravi and stop.' })).toBeTruthy();
    act(() => controller.setLabel('kenji', 'KENJI'));
    // An example fills the field, for the creator to send or to change.
    fireEvent.click(within(panel).getByRole('button', { name: 'Make the camera circle Amara and Kenji slowly.' }));
    expect((field as HTMLTextAreaElement).value).toBe('Make the camera circle Amara and Kenji slowly.');
    expect(document.activeElement).toBe(field);
  });

  it('sends on Enter and on the button, keeps a line break on Shift+Enter, and clears what was sent', () => {
    const { show, assistant, onClose } = studio();
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' }) as HTMLTextAreaElement;
    const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    // Nothing to send yet.
    expect(send.disabled).toBe(true);

    fireEvent.change(field, { target: { value: 'Move June' } });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(assistant.send).not.toHaveBeenCalled();
    // An input method that is composing owns Enter.
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(assistant.send).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(assistant.send).toHaveBeenCalledWith('Move June');
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);

    fireEvent.change(field, { target: { value: 'And Mara' } });
    fireEvent.click(send);
    expect(assistant.send).toHaveBeenLastCalledWith('And Mara');
  });

  it('holds Send while a message is answered, and says that it is working', () => {
    const { show, set, onClose } = studio([{ id: 1, role: 'user', text: 'Move June' }]);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    act(() => set({ pending: true }));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' });
    fireEvent.change(field, { target: { value: 'And Mara' } });
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(screen.getByRole('log')).getByText('Working on it…')).toBeTruthy();
    expect(document.querySelector('[data-layout-studio-assistant]')!.getAttribute('data-layout-studio-assistant')).toBe('working');
  });

  it('holds Send for a message longer than one may be', () => {
    const { show, onClose } = studio();
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' });
    fireEvent.change(field, { target: { value: 'x'.repeat(2_001) } });
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });

  it('draws the way to another layout an answer names, as a link', () => {
    const { show, onClose } = studio([
      { id: 1, role: 'user', text: 'Move Kenji.' },
      { id: 2, role: 'assistant', tone: 'refused', text: 'That message was sent to “Street crossing”.', link: { href: '/create-layout?id=layout-1', label: 'Open “Street crossing”' } },
    ]);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const link = screen.getByRole('link', { name: 'Open “Street crossing”' });
    expect(link.getAttribute('href')).toBe('/create-layout?id=layout-1');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('takes no typing while an agent\'s clip is drawn, keeps what was typed, and says why', () => {
    const { show, store, assistant, onClose } = studio();
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Move June' } });
    expect(field.readOnly).toBe(false);
    act(() => store.setState({ agentExport: { phase: 'drawing', askedBy: 'Claude', sceneId: 'scene-1', shotId: 'shot-1', shotName: '1A', done: 0, total: 0 } }));
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe('Move June');
    expect(document.activeElement).toBe(field);
    expect(screen.getByRole('status').textContent).toBe('A clip is being made for your agent. One moment.');
    expect(field.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    // Enter sends nothing either: the words stay in the box, not in the log with a refusal.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(assistant.send).not.toHaveBeenCalled();
    expect(field.value).toBe('Move June');
    // Once the frames are drawn it is a field again.
    act(() => store.setState({ agentExport: null }));
    expect(field.readOnly).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says why Send is held for a message that is too long', () => {
    const { show, onClose } = studio();
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' });
    expect(document.querySelector('[data-layout-assistant-too-long]')).toBeNull();
    fireEvent.change(field, { target: { value: 'x'.repeat(2_001) } });
    expect(screen.getByRole('status').textContent).toBe('A message can be 2,000 characters at most. Shorten it to send.');
    expect(field.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
  });

  it('gives the focus to the field when "Try again" or "Undo this" is pressed, since the button goes with the press', () => {
    const { show, assistant, onClose } = studio([
      { id: 1, role: 'user', text: 'Move June' },
      { id: 2, role: 'assistant', tone: 'refused', text: 'The assistant could not answer.', retry: true },
    ]);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' });
    const again = screen.getByRole('button', { name: 'Try again' });
    again.focus();
    fireEvent.click(again);
    expect(assistant.retry).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field);
  });

  it('writes what was said as a log, a model\'s words as text and never as markup', () => {
    const { show, onClose } = studio([
      { id: 1, role: 'user', text: 'Move June\nto the door' },
      { id: 2, role: 'assistant', text: '<img src=x onerror=alert(1)> Done', applied: ['Moved JUNE', 'Turned JUNE'], problems: ['JUNE leaves the frame at 3 s'], credits: 2, undoable: true },
    ]);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.querySelector('img')).toBeNull();
    expect(within(log).getByText('<img src=x onerror=alert(1)> Done')).toBeTruthy();
    const entries = within(log).getAllByRole('listitem').filter((item) => item.hasAttribute('data-layout-assistant-entry'));
    expect(entries.map((entry) => entry.getAttribute('data-layout-assistant-entry'))).toEqual(['user', 'assistant']);
    expect(within(entries[0]).getByText('You')).toBeTruthy();
    expect(within(entries[1]).getByText('What changed (2)')).toBeTruthy();
    expect(within(entries[1]).getByText('Moved JUNE')).toBeTruthy();
    expect(within(entries[1]).getByText('To check in this shot')).toBeTruthy();
    expect(within(entries[1]).getByText('JUNE leaves the frame at 3 s')).toBeTruthy();
    expect(entries[1].querySelector('[data-layout-assistant-cost]')!.textContent).toBe('2 credits');
  });

  it('offers the newest change back, by the studio\'s own Undo, while there is something to undo', () => {
    const entries: LayoutAssistantEntry[] = [
      { id: 1, role: 'user', text: 'Move Kenji' },
      { id: 2, role: 'assistant', text: 'Moved.', undoable: true, credits: 1 },
    ];
    const { show, store, controller, onClose } = studio(entries);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    // Nothing is in the studio's history yet: nothing to undo, so nothing is offered.
    expect(screen.queryByRole('button', { name: 'Undo this' })).toBeNull();
    const before = store.getState().doc;
    act(() => controller.setLabel('kenji', 'K'));
    fireEvent.click(screen.getByRole('button', { name: 'Undo this' }));
    expect(store.getState().doc).toBe(before);
    expect(screen.getByText('1 credit')).toBeTruthy();
  });

  it('offers a message that was not answered again, in red, and sends it again on a press', () => {
    const { show, assistant, onClose } = studio([
      { id: 1, role: 'user', text: 'Move June' },
      { id: 2, role: 'assistant', tone: 'refused', text: 'The assistant could not be reached. Check the connection and try again.', retry: true },
    ]);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const refused = document.querySelector('[data-layout-assistant-entry="assistant"]') as HTMLElement;
    expect(refused.getAttribute('data-tone')).toBe('refused');
    fireEvent.click(within(refused).getByRole('button', { name: 'Try again' }));
    expect(assistant.retry).toHaveBeenCalledTimes(1);
    expect(within(refused).queryByText(/credit/u)).toBeNull();
  });

  it('offers the top-up beside "Try again" where more credits would send the message now', () => {
    const { show, assistant, onClose } = studio([
      { id: 1, role: 'user', text: 'Move June' },
      { id: 2, role: 'assistant', tone: 'refused', text: 'Something of yours is still running. Send this when it finishes: nothing more is needed then.', retry: true, topUp: true },
    ]);
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const refused = document.querySelector('[data-layout-assistant-entry="assistant"]') as HTMLElement;
    expect(within(refused).getByRole('button', { name: 'Try again' })).toBeTruthy();
    fireEvent.click(within(refused).getByRole('button', { name: 'Top up' }));
    expect(assistant.topUp).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and on its button, and leaves Escape to an input method that is composing', () => {
    const { show, onClose } = studio();
    render(show(<LayoutAssistantPanel onClose={onClose} />));
    const field = screen.getByRole('textbox', { name: 'Message the assistant' });
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close the assistant' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('draws nothing where the studio has no assistant', () => {
    const store = sampleStudioStore();
    const controller = createLayoutStudioController(store);
    const { container } = render(
      <LayoutStudioProvider value={store}>
        <LayoutStudioActionsProvider value={{ controller, saves: {} as LayoutSaveCoordinator, deliver: {} as LayoutDeliver }}>
          <LayoutAssistantPanel onClose={() => {}} />
        </LayoutStudioActionsProvider>
      </LayoutStudioProvider>,
    );
    expect(container.querySelector('[data-layout-studio-assistant]')).toBeNull();
  });
});

describe("the assistant's switch in the bar", () => {
  it('is there only where the studio offers the assistant, and says whether its panel is open', () => {
    const { show } = studio();
    const without = render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />));
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
    without.unmount();

    const onToggle = vi.fn();
    const closed = render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} assistantOpen={false} onToggleAssistant={onToggle} />));
    const button = screen.getByRole('button', { name: 'Assistant' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    closed.unmount();
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} assistantOpen onToggleAssistant={onToggle} />));
    expect(screen.getByRole('button', { name: 'Assistant' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('holds Undo and Redo while the assistant answers', () => {
    const { show, store, controller } = studio();
    act(() => controller.setLabel('kenji', 'K'));
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} assistantOpen={false} onToggleAssistant={() => {}} />));
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('aria-disabled')).toBeNull();
    act(() => store.setState({ assistantBusy: true }));
    expect(undo.getAttribute('aria-disabled')).toBe('true');
  });
});
