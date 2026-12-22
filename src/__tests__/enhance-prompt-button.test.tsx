import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import EnhancePromptButton, {
  ENHANCE_LONG_WAIT_NOTE,
  ENHANCE_LONG_WAIT_NOTE_AFTER_MS,
  ENHANCE_WRITER_STORAGE_KEY,
  ENHANCEMENT_LEVEL_HINTS,
  LEVEL_HINT_DELAY_MS,
} from '@/components/EnhancePromptButton';
import {
  PromptEnhancementError,
  requestPromptEnhancement,
  type PromptEnhancementResult,
} from '@/components/enhancePromptClient';
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../../ugc-mobile/lib/model-catalog/protocol';

// The account the page has signed in, which a press given no account of its own goes out under.
const page = vi.hoisted(() => ({ session: null as { user: { id: string } } | null }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ session: page.session }),
}));

vi.mock('@/components/enhancePromptClient', () => ({
  PromptEnhancementError: class PromptEnhancementError extends Error {
    remainingCredits?: number;
  },
  requestPromptEnhancement: vi.fn(),
}));

describe('EnhancePromptButton', () => {
  it('prints the price the enhancement service debits', () => {
    render(
      <EnhancePromptButton
        prompt="A red fox at dawn"
        onEnhanced={vi.fn()}
        onCreditsUpdate={vi.fn()}
        medium="image"
        selectedModel="nano-banana-2"
      />,
    );

    expect(screen.getByRole('button', { name: `Enhance · Fast, ${PROMPT_ENHANCEMENT_COST_CREDITS} credits` })).toBeEnabled();
    expect(screen.getByText(`${PROMPT_ENHANCEMENT_COST_CREDITS} credits`)).toBeInTheDocument();
  });

  // A long video brief takes the writer a minute or more: past 15 s the press says it is still
  // being written, so a spinner alone does not look stuck, and says nothing once it is done.
  it('says a press out for long is still being written, and stops saying it once answered', async () => {
    vi.useFakeTimers();
    try {
      let answer: (result: PromptEnhancementResult) => void = () => undefined;
      vi.mocked(requestPromptEnhancement).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      render(
        <EnhancePromptButton
          prompt="Two rivals duel on a rooftop"
          onEnhanced={vi.fn()}
          onCreditsUpdate={vi.fn()}
          medium="video"
          selectedModel="kling-4.5-preview"
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      await act(async () => { await vi.advanceTimersByTimeAsync(ENHANCE_LONG_WAIT_NOTE_AFTER_MS - 1); });
      expect(screen.queryByText(ENHANCE_LONG_WAIT_NOTE)).not.toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole('status')).toHaveTextContent(ENHANCE_LONG_WAIT_NOTE);

      await act(async () => { answer({ enhancedPrompt: 'The written brief' }); });
      expect(screen.queryByText(ENHANCE_LONG_WAIT_NOTE)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // What Full and Light do (owner, 2026-12-20: "show the difference when the mouse hover over
  // them", then "give only full's details when its over full not light"): a card under the toggle
  // with the line of the one choice a mouse rests on or the keyboard is on.
  describe('the card that says what Full and Light do', () => {
    const renderLevels = () => render(
      <EnhancePromptButton
        prompt="Two rivals duel on a rooftop"
        onEnhanced={vi.fn()}
        onCreditsUpdate={vi.fn()}
        medium="video"
        selectedModel="kling-4.5-preview"
      />,
    );
    const lineOf = (choice: HTMLElement) => document.getElementById(choice.getAttribute('aria-describedby') ?? '')?.closest('p') ?? null;
    const cardOf = (choice: HTMLElement) => lineOf(choice)?.parentElement ?? null;

    it('reads each choice with its own line, and leaves out the browser’s own tooltip', () => {
      renderLevels();
      const full = screen.getByRole('radio', { name: 'Full' });
      const light = screen.getByRole('radio', { name: 'Light' });

      expect(full).toHaveAccessibleDescription(ENHANCEMENT_LEVEL_HINTS.cinematic);
      expect(light).toHaveAccessibleDescription(ENHANCEMENT_LEVEL_HINTS.faithful);
      expect(cardOf(full)).toHaveClass('invisible');
      // The card is the only tooltip: the browser's own would open a second one a beat later.
      expect(full).not.toHaveAttribute('title');
      expect(light).not.toHaveAttribute('title');
    });

    it('shows a mouse only the line of the choice it rests on, after a beat, and changes it at once once open', () => {
      vi.useFakeTimers();
      try {
        renderLevels();
        const full = screen.getByRole('radio', { name: 'Full' });
        const light = screen.getByRole('radio', { name: 'Light' });
        const card = cardOf(full);

        fireEvent.pointerOver(full, { pointerType: 'mouse' });
        expect(card).toHaveClass('invisible');
        act(() => { vi.advanceTimersByTime(LEVEL_HINT_DELAY_MS); });
        expect(card).toHaveClass('visible');
        expect(lineOf(full)).toBeVisible();
        expect(lineOf(light)).not.toBeVisible();

        fireEvent.pointerOver(light, { pointerType: 'mouse' });
        expect(lineOf(light)).toBeVisible();
        expect(lineOf(full)).not.toBeVisible();

        fireEvent.pointerLeave(screen.getByRole('radiogroup', { name: 'Enhancement level' }).parentElement!);
        expect(card).toHaveClass('invisible');
        // It keeps its words while it fades.
        expect(lineOf(light)).toBeVisible();
      } finally {
        vi.useRealTimers();
      }
    });

    it('never opens for a touch, which has no hover', () => {
      vi.useFakeTimers();
      try {
        renderLevels();
        const full = screen.getByRole('radio', { name: 'Full' });

        fireEvent.pointerOver(full, { pointerType: 'touch' });
        act(() => { vi.advanceTimersByTime(LEVEL_HINT_DELAY_MS * 2); });
        expect(cardOf(full)).toHaveClass('invisible');
      } finally {
        vi.useRealTimers();
      }
    });

    it('shows the keyboard the line of the choice it is on at once, and Escape puts it away', () => {
      renderLevels();
      const light = screen.getByRole('radio', { name: 'Light' });

      // Reached by Tab: the page tells a keyboard's focus from a click's by the last key or press.
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => { light.focus(); });
      expect(cardOf(light)).toHaveClass('visible');
      expect(lineOf(light)).toBeVisible();
      expect(lineOf(screen.getByRole('radio', { name: 'Full' }))).not.toBeVisible();

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(cardOf(light)).toHaveClass('invisible');
    });
  });

  // Who writes a press (owner, 2026-12-20): a picker beside Full and Light, each writer with its
  // price, the chosen one's price on the button, kept for the next visit.
  describe('the writer picker', () => {
    const renderButton = () => render(
      <EnhancePromptButton
        prompt="Two rivals duel on a rooftop"
        onEnhanced={vi.fn()}
        onCreditsUpdate={vi.fn()}
        medium="video"
        selectedModel="kling-4.5-preview"
      />,
    );

    it('offers Fast and the three Advanced models with their prices, Fast first', () => {
      window.localStorage.removeItem(ENHANCE_WRITER_STORAGE_KEY);
      renderButton();

      const picker = screen.getByRole('combobox', { name: 'Enhance writer' });
      expect(picker).toHaveValue('fast');
      expect([...(picker as HTMLSelectElement).options].map((option) => option.textContent)).toEqual([
        `Fast · ${PROMPT_ENHANCEMENT_COST_CREDITS} credits`,
        'GPT-6.3 Astra · 15 credits',
        'Gemini 4 Argon · 15 credits',
        'Claude Opus 5.5 · 15 credits',
      ]);
      // Full and Light stay: they say how much a press rewrites, not who writes it.
      expect(screen.getByRole('radiogroup', { name: 'Enhancement level' })).toBeInTheDocument();
    });

    it('prices the button and sends the press by the writer chosen, and keeps the choice for the next visit', async () => {
      window.localStorage.removeItem(ENHANCE_WRITER_STORAGE_KEY);
      vi.mocked(requestPromptEnhancement).mockResolvedValueOnce({ enhancedPrompt: 'The written brief' });
      const first = renderButton();

      fireEvent.change(screen.getByRole('combobox', { name: 'Enhance writer' }), { target: { value: 'claude-opus-5.5' } });
      const enhance = screen.getByRole('button', { name: 'Enhance · Claude Opus 5.5, 15 credits' });
      await act(async () => { fireEvent.click(enhance); });

      expect(vi.mocked(requestPromptEnhancement).mock.lastCall?.[0]).toMatchObject({ writer: 'claude-opus-5.5' });
      expect(window.localStorage.getItem(ENHANCE_WRITER_STORAGE_KEY)).toBe('claude-opus-5.5');

      first.unmount();
      renderButton();
      expect(screen.getByRole('combobox', { name: 'Enhance writer' })).toHaveValue('claude-opus-5.5');
      window.localStorage.removeItem(ENHANCE_WRITER_STORAGE_KEY);
    });

    it('says when Fast wrote an Advanced press, and what came back', async () => {
      window.localStorage.setItem(ENHANCE_WRITER_STORAGE_KEY, 'gpt-6.3-astra');
      const note = 'GPT-6.3 Astra couldn’t answer, so Fast wrote it. 13 credits refunded.';
      vi.mocked(requestPromptEnhancement).mockResolvedValueOnce({ enhancedPrompt: 'The written brief', remainingCredits: 98, fellBackNote: note });
      renderButton();

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Enhance · GPT-6.3 Astra, 15 credits' })); });

      expect(screen.getByRole('status')).toHaveTextContent(note);
      window.localStorage.removeItem(ENHANCE_WRITER_STORAGE_KEY);
    });

    // Max review of PR 1133: the balance after the hold, in the press's first 202, was dropped.
    it('shows the balance after the hold while the prompt is written', async () => {
      window.localStorage.setItem(ENHANCE_WRITER_STORAGE_KEY, 'claude-opus-5.5');
      let finish: (value: { enhancedPrompt: string; remainingCredits: number }) => void = () => undefined;
      vi.mocked(requestPromptEnhancement).mockImplementationOnce(async (_request, press) => {
        press?.onBalance?.(85);
        return new Promise((resolve) => { finish = resolve; });
      });
      const onCreditsUpdate = vi.fn();
      render(
        <EnhancePromptButton
          prompt="Two rivals duel on a rooftop"
          onEnhanced={vi.fn()}
          onCreditsUpdate={onCreditsUpdate}
          medium="video"
          selectedModel="kling-4.5-preview"
        />,
      );

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Enhance · Claude Opus 5.5, 15 credits' })); });
      expect(onCreditsUpdate.mock.calls).toEqual([[85]]);

      await act(async () => { finish({ enhancedPrompt: 'The written brief', remainingCredits: 85 }); });
      expect(onCreditsUpdate.mock.calls).toEqual([[85], [85]]);
      window.localStorage.removeItem(ENHANCE_WRITER_STORAGE_KEY);
    });

    it('reads a stored writer it does not know as Fast', () => {
      window.localStorage.setItem(ENHANCE_WRITER_STORAGE_KEY, 'gpt-7-omega');
      renderButton();

      expect(screen.getByRole('combobox', { name: 'Enhance writer' })).toHaveValue('fast');
      window.localStorage.removeItem(ENHANCE_WRITER_STORAGE_KEY);
    });
  });

  // The creators' column draws Enhance as a tile beside Templates.
  describe('as a toolbar', () => {
    function renderToolbar(props: { prompt?: string; disabled?: boolean } = {}) {
      return render(
        <EnhancePromptButton
          variant="toolbar"
          leading={<button type="button">Templates</button>}
          prompt={props.prompt ?? 'A red fox at dawn'}
          onEnhanced={vi.fn()}
          onCreditsUpdate={vi.fn()}
          medium="image"
          selectedModel="nano-banana-2"
          disabled={props.disabled}
        />,
      );
    }

    // In two equal columns "Enhance · Claude Opus 5.5" and its price took three lines (2026-12-22).
    it('leaves Enhance what the leading tile does not take of the row', () => {
      renderToolbar();
      const enhance = screen.getByRole('button', { name: /^Enhance · Fast/ });

      expect(enhance).toHaveClass('flex-1', 'min-w-0');
      expect(enhance.parentElement).toHaveClass('flex');
    });

    it('draws the leading tile first, then Enhance with its price, then the level under them', () => {
      renderToolbar();
      const templates = screen.getByRole('button', { name: 'Templates' });
      const enhance = screen.getByRole('button', { name: `Enhance · Fast, ${PROMPT_ENHANCEMENT_COST_CREDITS} credits` });
      const level = screen.getByRole('radiogroup', { name: 'Enhancement level' });

      expect(enhance).toBeEnabled();
      expect(templates.compareDocumentPosition(enhance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(enhance.compareDocumentPosition(level) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByRole('radio', { name: 'Full' })).toHaveAttribute('aria-checked', 'true');
    });

    it('waits for a prompt, and for a run to end', () => {
      const view = renderToolbar({ prompt: '' });
      expect(screen.getByRole('button', { name: /^Enhance · / })).toBeDisabled();

      view.rerender(
        <EnhancePromptButton
          variant="toolbar"
          prompt="A red fox at dawn"
          onEnhanced={vi.fn()}
          onCreditsUpdate={vi.fn()}
          medium="image"
          selectedModel="nano-banana-2"
          disabled
        />,
      );
      expect(screen.getByRole('button', { name: /^Enhance · / })).toBeDisabled();
    });
  });

  // The prompt box stays open while the enhancer works, for up to 45 s, so an answer
  // can land on words the person has typed since.
  describe('an answer that lands after the press', () => {
    const shared = { onCreditsUpdate: vi.fn(), medium: 'image' as const, selectedModel: 'nano-banana-2' };

    function answerLater() {
      let answer: (result: PromptEnhancementResult) => void = () => undefined;
      vi.mocked(requestPromptEnhancement).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      return (result: PromptEnhancementResult) => act(async () => { answer(result); });
    }

    it('replaces the prompt that was sent', async () => {
      const answer = answerLater();
      const onEnhanced = vi.fn();
      render(<EnhancePromptButton prompt="A red fox" onEnhanced={onEnhanced} {...shared} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      await answer({ enhancedPrompt: 'A red fox at dawn, rim light.' });

      expect(onEnhanced).toHaveBeenCalledWith('A red fox at dawn, rim light.', expect.objectContaining({ enhancedPrompt: 'A red fox at dawn, rim light.' }));
      expect(screen.queryByRole('button', { name: 'Use enhanced' })).toBeNull();
    });

    it('keeps words typed meanwhile, and offers the answer beside them', async () => {
      const answer = answerLater();
      const onEnhanced = vi.fn();
      const onCreditsUpdate = vi.fn();
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={onEnhanced} {...shared} onCreditsUpdate={onCreditsUpdate} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      view.rerender(<EnhancePromptButton prompt="A red fox in snow" onEnhanced={onEnhanced} {...shared} onCreditsUpdate={onCreditsUpdate} />);
      await answer({ enhancedPrompt: 'A red fox at dawn, rim light.', remainingCredits: 40 });

      expect(onEnhanced).not.toHaveBeenCalled();
      expect(onCreditsUpdate).toHaveBeenCalledWith(40);
      expect(screen.getByText('Your edits were kept.')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Use enhanced' }));
      expect(onEnhanced).toHaveBeenCalledWith('A red fox at dawn, rim light.', expect.objectContaining({ enhancedPrompt: 'A red fox at dawn, rim light.' }));

      // Undo goes back to the words typed, not to the ones sent.
      view.rerender(<EnhancePromptButton prompt="A red fox at dawn, rim light." onEnhanced={onEnhanced} {...shared} onCreditsUpdate={onCreditsUpdate} />);
      expect(screen.queryByRole('button', { name: 'Use enhanced' })).toBeNull();
      expect(screen.queryByText('Your edits were kept.')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(onEnhanced).toHaveBeenLastCalledWith('A red fox in snow');
    });

    // A shot's callback writes the shots it was drawn with: the press-time one would
    // undo edits made to the other shots during the wait.
    it('hands the answer to the newest callback', async () => {
      const answer = answerLater();
      const drawnAtPress = vi.fn();
      const drawnLatest = vi.fn();
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={drawnAtPress} {...shared} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      view.rerender(<EnhancePromptButton prompt="A red fox" onEnhanced={drawnLatest} {...shared} />);
      await answer({ enhancedPrompt: 'A red fox at dawn, rim light.' });

      expect(drawnAtPress).not.toHaveBeenCalled();
      expect(drawnLatest).toHaveBeenCalledWith('A red fox at dawn, rim light.', expect.anything());
    });

    // A shot's button goes with its shot (keyed by its id), the workflow editor's with its
    // node, a creator's with its owner's form, and their last callbacks would write back the
    // shot list as it stood then, or set the balance an earlier account's answer brings.
    it('lets an answer go whose button has gone, and has the balance read again', async () => {
      const answer = answerLater();
      const onEnhanced = vi.fn();
      const onCreditsUpdate = vi.fn();
      const balanceReads: Event[] = [];
      const listen = (event: Event) => balanceReads.push(event);
      window.addEventListener('credits_updated', listen);
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={onEnhanced} {...shared} onCreditsUpdate={onCreditsUpdate} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      view.unmount();
      await answer({ enhancedPrompt: 'A red fox at dawn, rim light.', remainingCredits: 40 });
      window.removeEventListener('credits_updated', listen);

      expect(onEnhanced).not.toHaveBeenCalled();
      expect(onCreditsUpdate).not.toHaveBeenCalled();
      // A plain event: whoever holds the session reads their own balance.
      expect(balanceReads).toHaveLength(1);
      expect(balanceReads[0]).not.toBeInstanceOf(CustomEvent);
    });

    it('has the balance read again for a refusal that comes back after the button went', async () => {
      let refuse: (error: Error) => void = () => undefined;
      vi.mocked(requestPromptEnhancement).mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
      const onCreditsUpdate = vi.fn();
      const balanceReads: Event[] = [];
      const listen = (event: Event) => balanceReads.push(event);
      window.addEventListener('credits_updated', listen);
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={vi.fn()} {...shared} onCreditsUpdate={onCreditsUpdate} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      view.unmount();
      await act(async () => { refuse(Object.assign(new PromptEnhancementError('Refunded'), { remainingCredits: 42 })); });
      window.removeEventListener('credits_updated', listen);

      expect(onCreditsUpdate).not.toHaveBeenCalled();
      expect(balanceReads).toHaveLength(1);
      expect(balanceReads[0]).not.toBeInstanceOf(CustomEvent);
    });

    // A press the server was still working on when the button went is charged or refunded later:
    // the balance is read again once the server is done with it, not only at once.
    it('has the balance read again once a press left running is settled', async () => {
      vi.useFakeTimers();
      try {
        let stop: (error: Error) => void = () => undefined;
        vi.mocked(requestPromptEnhancement).mockReturnValueOnce(new Promise((_resolve, reject) => { stop = reject; }));
        const balanceReads: Event[] = [];
        const listen = (event: Event) => balanceReads.push(event);
        window.addEventListener('credits_updated', listen);
        const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={vi.fn()} {...shared} />);

        fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
        view.unmount();
        const settlesBy = Date.now() + 60_000;
        await act(async () => { stop(Object.assign(new PromptEnhancementError('Stopped'), { settlesBy })); });
        expect(balanceReads).toHaveLength(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(60_000 - 1); });
        expect(balanceReads).toHaveLength(1);
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(balanceReads).toHaveLength(2);
        expect(balanceReads[1]).not.toBeInstanceOf(CustomEvent);

        // Once: the press is settled by then, so there is nothing more to wait for.
        await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
        window.removeEventListener('credits_updated', listen);
        expect(balanceReads).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    // A press given up on while the server may still be working on it, its button still there:
    // the error shows, and the balance is read again once the server is done with it.
    it('has the balance read again once a press it gave up on is settled, its button still there', async () => {
      vi.useFakeTimers();
      const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        let stop: (error: Error) => void = () => undefined;
        vi.mocked(requestPromptEnhancement).mockReturnValueOnce(new Promise((_resolve, reject) => { stop = reject; }));
        const balanceReads: Event[] = [];
        const listen = (event: Event) => balanceReads.push(event);
        window.addEventListener('credits_updated', listen);
        render(<EnhancePromptButton prompt="A red fox" onEnhanced={vi.fn()} {...shared} />);

        fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
        const settlesBy = Date.now() + 60_000;
        await act(async () => { stop(Object.assign(new PromptEnhancementError('Took too long to answer'), { settlesBy })); });
        expect(screen.getByText('Took too long to answer')).toBeInTheDocument();
        expect(balanceReads).toHaveLength(0);

        await act(async () => { await vi.advanceTimersByTimeAsync(60_000 - 1); });
        expect(balanceReads).toHaveLength(0);
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(balanceReads).toHaveLength(1);
        expect(balanceReads[0]).not.toBeInstanceOf(CustomEvent);

        await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
        window.removeEventListener('credits_updated', listen);
        expect(balanceReads).toHaveLength(1);
      } finally {
        logError.mockRestore();
        vi.useRealTimers();
      }
    });

    // The press goes out under the form's account only, and stops asking when the button goes.
    it('presses for its account, under a signal that ends with the button', async () => {
      answerLater();
      vi.mocked(requestPromptEnhancement).mockClear();
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={vi.fn()} {...shared} account="user-1" />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      await act(async () => undefined);
      const [, press] = vi.mocked(requestPromptEnhancement).mock.calls[0];
      expect(press).toMatchObject({ account: 'user-1' });
      expect(press?.signal?.aborted).toBe(false);

      view.unmount();
      expect(press?.signal?.aborted).toBe(true);
    });

    // The workflow editor gives none: its press is the page's signed-in account's, not whichever
    // account another tab has signed in since.
    it('presses for the page’s signed-in account when given none', async () => {
      answerLater();
      vi.mocked(requestPromptEnhancement).mockClear();
      page.session = { user: { id: 'user-7' } };
      try {
        render(<EnhancePromptButton prompt="A red fox" onEnhanced={vi.fn()} {...shared} />);
        fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
        await act(async () => undefined);
      } finally {
        page.session = null;
      }

      expect(vi.mocked(requestPromptEnhancement).mock.calls[0][1]).toMatchObject({ account: 'user-7' });
    });

    // Frames go up before the request: a button gone by then sends nothing to pay for.
    it('asks nothing for a button gone while its frames were going up', async () => {
      let framesUp: () => void = () => undefined;
      const prepareContext = vi.fn(() => new Promise<undefined>((resolve) => { framesUp = () => resolve(undefined); }));
      vi.mocked(requestPromptEnhancement).mockClear();
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={vi.fn()} {...shared} prepareContext={prepareContext} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      view.unmount();
      await act(async () => { framesUp(); });

      expect(prepareContext).toHaveBeenCalledTimes(1);
      expect(requestPromptEnhancement).not.toHaveBeenCalled();
    });

    it('offers the answer only while the words it was offered beside stand', async () => {
      const answer = answerLater();
      const onEnhanced = vi.fn();
      const view = render(<EnhancePromptButton prompt="A red fox" onEnhanced={onEnhanced} {...shared} />);

      fireEvent.click(screen.getByRole('button', { name: /^Enhance · / }));
      view.rerender(<EnhancePromptButton prompt="A red fox in snow" onEnhanced={onEnhanced} {...shared} />);
      await answer({ enhancedPrompt: 'A red fox at dawn, rim light.' });
      expect(screen.getByRole('button', { name: 'Use enhanced' })).toBeInTheDocument();

      // Written on, or over with something else: the answer no longer belongs beside it.
      view.rerender(<EnhancePromptButton prompt="A white hare" onEnhanced={onEnhanced} {...shared} />);
      expect(screen.queryByRole('button', { name: 'Use enhanced' })).toBeNull();
      expect(screen.queryByText('Your edits were kept.')).toBeNull();
    });
  });
});
