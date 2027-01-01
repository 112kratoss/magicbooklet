import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import StudioOverflowMenu from '@/components/StudioOverflowMenu';

describe('StudioOverflowMenu', () => {
  it('keeps the secondary actions behind one named trigger and runs the chosen one', async () => {
    const onArchive = vi.fn();
    const onDelete = vi.fn();
    render(
      <StudioOverflowMenu
        label="More actions for Sunset"
        items={[
          { key: 'download', label: 'Download creation', href: 'https://example.com/sunset.jpg', download: 'sunset.jpg' },
          { key: 'archive', label: 'Archive creation', tone: 'warning', onSelect: onArchive },
          { key: 'delete', label: 'Delete creation', tone: 'danger', onSelect: onDelete },
        ]}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'More actions for Sunset' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    // Nothing destructive is in the document until asked for.
    expect(screen.queryByRole('menuitem', { name: 'Delete creation' })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const menu = await screen.findByRole('menu', { name: 'More actions for Sunset' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Download creation', 'Archive creation', 'Delete creation']);
    // A download is a real anchor that saves the file rather than navigating.
    expect(items[0]).toHaveAttribute('href', 'https://example.com/sunset.jpg');
    expect(items[0]).toHaveAttribute('download', 'sunset.jpg');

    fireEvent.click(items[2]);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onArchive).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('moves with the arrow keys, closes on Escape back to the trigger, and holds a pending item', async () => {
    render(
      <StudioOverflowMenu
        label="More actions"
        items={[
          { key: 'archive', label: 'Archive post', onSelect: vi.fn() },
          { key: 'delete', label: 'Delete post', onSelect: vi.fn(), pending: true },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'More actions' });

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(items[0]).toHaveFocus();
    expect(items[1]).toBeDisabled();

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'End' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('draws a one-of-many menu as radio items, the chosen one checked, each with its second line', () => {
    const onNewest = vi.fn();
    render(
      <StudioOverflowMenu
        label="Sort comments"
        trigger="quiet"
        triggerIcon={<span data-testid="sort-glyph" />}
        items={[
          { key: 'top', label: 'Top', description: 'Most liked first', checked: true, onSelect: vi.fn() },
          { key: 'newest', label: 'Newest', description: 'Latest comments first', checked: false, onSelect: onNewest },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Sort comments' });
    // The caller's glyph replaces the three dots, on a trigger with no outline.
    expect(within(trigger).getByTestId('sort-glyph')).toBeInTheDocument();
    expect(trigger.className).not.toMatch(/\bborder\b/);

    fireEvent.click(trigger);
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('menuitem')).not.toBeInTheDocument();
    const [top, newest] = within(menu).getAllByRole('menuitemradio');
    expect(top).toHaveAttribute('aria-checked', 'true');
    expect(top).toHaveTextContent('Most liked first');
    expect(newest).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(newest);
    expect(onNewest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('says what it is in words where its trigger is given some, as the design system’s own button', () => {
    render(<StudioOverflowMenu label="More" triggerText="More" items={[{ key: 'keys', label: 'Keyboard shortcuts', onSelect: vi.fn() }]} />);
    const trigger = screen.getByRole('button', { name: 'More' });
    expect(trigger).toHaveTextContent(/^More$/);
    expect(trigger).toHaveClass('ui-button', 'ui-button-ghost', 'ui-focus-ring');
    fireEvent.click(trigger);
    expect(screen.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('closes when its trigger is scrolled away, and not when something else on the page scrolls', () => {
    render(
      <>
        <div data-testid="list"><StudioOverflowMenu label="More" items={[{ key: 'keys', label: 'Keyboard shortcuts', onSelect: vi.fn() }]} /></div>
        <div data-testid="row" />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'More' });
    fireEvent.click(trigger);
    // The video editor's row follows its film, far from the bar this menu hangs from.
    fireEvent.scroll(screen.getByTestId('row'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId('list'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    for (const page of [document, window]) {
      fireEvent.click(trigger);
      expect(screen.getByRole('menu')).toBeInTheDocument();
      fireEvent.scroll(page);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    }
  });

  it('renders nothing without items', () => {
    const { container } = render(<StudioOverflowMenu label="More actions" items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
