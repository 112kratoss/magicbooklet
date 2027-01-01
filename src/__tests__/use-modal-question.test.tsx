import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useModalQuestion } from '@/components/useModalQuestion';

/** A sheet with two buttons, as every question over the page has. */
function Sheet({ name, onCancel }: { name: string; onCancel: () => void }) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const buttons = () => Array.from(dialogRef.current?.querySelectorAll('button') ?? []);
  useModalQuestion({ questionId: 1, dialogRef, initialFocus: () => buttons()[0], focusables: buttons, onCancel });
  return (
    <div ref={dialogRef} role="dialog" aria-label={name}>
      <button type="button">{name}, first</button>
      <button type="button">{name}, last</button>
    </div>
  );
}
const button = (name: string) => screen.getByRole('button', { name });
const press = (key: string, shiftKey = false) => act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key, shiftKey }));

// The top-up sheet comes up over a sheet of the editor, and so does a question about leaving.
describe('two questions, one over the other', () => {
  it('leave the keys to the upper one, and give them back when it is gone', () => {
    const [below, above] = [vi.fn(), vi.fn()];
    const both = render(<><Sheet key="below" name="Sound" onCancel={below} /><Sheet key="above" name="Credits" onCancel={above} /></>);
    press('Escape');
    expect([below.mock.calls.length, above.mock.calls.length]).toEqual([0, 1]);

    button('Credits, last').focus();
    press('Tab');
    expect(button('Credits, first')).toHaveFocus();
    press('Tab', true);
    expect(button('Credits, last')).toHaveFocus();

    both.rerender(<Sheet key="below" name="Sound" onCancel={below} />);
    press('Escape');
    expect([below.mock.calls.length, above.mock.calls.length]).toEqual([1, 1]);
    button('Sound, last').focus();
    press('Tab');
    expect(button('Sound, first')).toHaveFocus();
  });

  it('keep every key from the page beneath them, also one that neither of them uses', () => {
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    render(<Sheet name="Sound" onCancel={() => {}} />);
    press('s');
    expect(heard).not.toHaveBeenCalled();
    document.removeEventListener('keydown', heard);
  });
});
