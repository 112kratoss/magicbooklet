import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { moveShot } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';
import type { ProjectDraftShot } from '../../ugc-mobile/lib/post-project-policy/project-draft';
import ProjectShotList, { heldScroll, placeOfHeldRow } from '@/app/post/new/ProjectShotList';

/** Rows as the list draws them: each 74px high, 8px apart. */
const ROW = 74;
const PITCH = 82;
const rowsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ top: index * PITCH, height: ROW }));

describe('placeOfHeldRow', () => {
  const rows = rowsOf(5);

  it('keeps its own place until it is half-way to the next, and takes the next from there on', () => {
    expect(placeOfHeldRow(rows, 2, 2 * PITCH)).toBe(2);
    expect(placeOfHeldRow(rows, 2, 2 * PITCH + 40)).toBe(2);
    expect(placeOfHeldRow(rows, 2, 2 * PITCH + 46)).toBe(3);
    expect(placeOfHeldRow(rows, 2, 2 * PITCH - 40)).toBe(2);
    expect(placeOfHeldRow(rows, 2, 2 * PITCH - 46)).toBe(1);
  });

  // The list stops a held row at its ends, exactly over the first and the last place. The first
  // version wanted it past the middle of the row it covers, so neither end could be reached.
  it('reaches the first and the last place, where the list stops the row it holds', () => {
    expect(placeOfHeldRow(rows, 1, 0)).toBe(0);
    expect(placeOfHeldRow(rows, 3, 4 * PITCH)).toBe(4);
  });

  it('passes several rows in one move of a fast hand', () => {
    expect(placeOfHeldRow(rows, 0, 3 * PITCH)).toBe(3);
    expect(placeOfHeldRow(rows, 4, PITCH)).toBe(1);
  });

  it('does not go back and forth for a hand resting on the line between two places', () => {
    const line = 2 * PITCH + PITCH / 2;
    for (const jitter of [-3, 0, 3]) {
      expect(placeOfHeldRow(rows, 2, line + jitter)).toBe(2);
      expect(placeOfHeldRow(rows, 3, line + jitter)).toBe(3);
    }
  });
});

describe('heldScroll', () => {
  /** A window of 800 with 64 of bar over its head and a save bar from 700 down. */
  const open = { top: 64, bottom: 700 };
  const long = { top: -500, bottom: 2000 };
  const frame = 1000 / 60;

  it('stands still until the hand nears an edge, then goes that way, faster the nearer', () => {
    expect(heldScroll(400, 400, frame, long, open)).toBe(0);
    expect(heldScroll(600, 400, frame, long, open)).toBeGreaterThan(0);
    expect(heldScroll(660, 400, frame, long, open)).toBeGreaterThan(heldScroll(600, 400, frame, long, open));
    expect(heldScroll(790, 400, frame, long, open)).toBe(20);
    expect(heldScroll(80, 400, frame, long, open)).toBe(-5);
    // One that took hold inside an edge scrolls from there on.
    expect(heldScroll(640, 640, frame, long, open)).toBe(0);
    expect(heldScroll(80, 80, frame, long, open)).toBe(0);
  });

  // It went on to the page's own ends, and the shot, which stops with its list, left the hand and the window.
  it('goes on only while the end of the list on that side is out of sight', () => {
    expect(heldScroll(790, 400, frame, { top: -900, bottom: 700 }, open)).toBe(8);
    expect(heldScroll(790, 400, frame, { top: -900, bottom: 692 }, open)).toBe(0);
    expect(heldScroll(790, 400, frame, { top: -900, bottom: 300 }, open)).toBe(0);
    expect(heldScroll(0, 400, frame, { top: 66, bottom: 2000 }, open)).toBe(-6);
    expect(heldScroll(0, 400, frame, { top: 72, bottom: 2000 }, open)).toBe(0);
    expect(heldScroll(0, 400, frame, { top: 500, bottom: 2000 }, open)).toBe(0);
  });
});

const shot = (key: string, title = '', overrides: Partial<ProjectDraftShot> = {}): ProjectDraftShot => ({
  key,
  mediaId: null,
  generationId: `gen-${key}`,
  title,
  mediaKind: 'video',
  previewUrl: null,
  width: 1280,
  height: 720,
  creation: null,
  ...overrides,
});

const moved = vi.fn();
const removed = vi.fn();

function Editor({ initial, disabled = false, reveal = null }: { initial: ProjectDraftShot[]; disabled?: boolean; reveal?: string | null }) {
  const [shots, setShots] = useState(initial);
  return (
    <ProjectShotList
      shots={shots}
      disabled={disabled}
      reveal={reveal}
      onMove={(key, to) => {
        moved(key, to);
        setShots((current) => moveShot(current, current.findIndex((candidate) => candidate.key === key), to));
      }}
      onTitle={(key, title) => setShots((current) => current.map((candidate) => (candidate.key === key ? { ...candidate, title } : candidate)))}
      onRemove={(key) => {
        removed(key);
        setShots((current) => current.filter((candidate) => candidate.key !== key));
      }}
    />
  );
}

const order = () => screen.getAllByRole('listitem').map((row) => row.dataset.shotRow);
const handleOf = (key: string) => document.querySelector<HTMLElement>(`[data-shot-row="${key}"] [data-shot-handle]`)!;

beforeEach(() => {
  moved.mockClear();
  removed.mockClear();
});

describe('a project’s shots in its editor', () => {
  it('numbers them in play order, and names each control after its shot or its place', () => {
    render(<Editor initial={[shot('a', 'The arrival'), shot('b')]} />);
    expect(screen.getByRole('button', { name: 'Move The arrival' })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Move Shot 2' })).toHaveTextContent('2');
    expect(screen.getByRole('textbox', { name: 'Title of shot 1 of 2' })).toHaveValue('The arrival');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Shot 2' }));
    expect(removed).toHaveBeenCalledWith('b');
  });

  it('moves a shot with the arrow keys, Home and End on its handle, keeps the focus on it and says its place', () => {
    render(<Editor initial={[shot('a'), shot('b'), shot('c'), shot('d')]} />);
    handleOf('b').focus();
    fireEvent.keyDown(handleOf('b'), { key: 'ArrowDown' });
    expect(order()).toEqual(['a', 'c', 'b', 'd']);
    expect(handleOf('b')).toHaveFocus();
    expect(screen.getByText('Shot 3 of 4')).toBeInTheDocument();
    fireEvent.keyDown(handleOf('b'), { key: 'Home' });
    expect(order()).toEqual(['b', 'a', 'c', 'd']);
    fireEvent.keyDown(handleOf('b'), { key: 'End' });
    expect(order()).toEqual(['a', 'c', 'd', 'b']);
    fireEvent.keyDown(handleOf('b'), { key: 'ArrowUp' });
    expect(order()).toEqual(['a', 'c', 'b', 'd']);
    moved.mockClear();
    // Alt and the arrow are the browser's; the first shot has nowhere further to go.
    fireEvent.keyDown(handleOf('b'), { key: 'ArrowUp', altKey: true });
    fireEvent.keyDown(handleOf('a'), { key: 'ArrowUp' });
    expect(moved).not.toHaveBeenCalled();
  });

  it('keeps the focus in the list when a shot is taken out: on the next one’s button, or the last one’s', () => {
    render(<Editor initial={[shot('a', 'One'), shot('b', 'Two'), shot('c', 'Three')]} />);
    const takeOut = (name: string) => {
      const button = screen.getByRole('button', { name: `Remove ${name}` });
      button.focus();
      fireEvent.click(button);
    };
    takeOut('Two');
    expect(order()).toEqual(['a', 'c']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Three' }));
    takeOut('Three');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove One' }));
  });

  it('goes on to the next title with Enter', () => {
    render(<Editor initial={[shot('a'), shot('b')]} />);
    const [first, second] = screen.getAllByRole('textbox');
    first!.focus();
    fireEvent.keyDown(first!, { key: 'Enter' });
    expect(second).toHaveFocus();
  });

  it('says what a shot without its creation is', () => {
    const { unmount } = render(<Editor initial={[shot('a', 'Kept', { generationId: null, isDeleted: true })]} />);
    expect(within(screen.getByRole('listitem')).getByText('Deleted creation')).toBeInTheDocument();
    unmount();
    // One that is archived is not named, and is not deleted.
    render(<Editor initial={[shot('a', 'Kept', { generationId: null })]} />);
    expect(screen.queryByText('Deleted creation')).toBeNull();
  });

  it('brings a shot just added into view, and leaves the page alone for one already in it', () => {
    const scrolled = vi.fn();
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    HTMLElement.prototype.scrollIntoView = scrolled;
    rect.mockReturnValue({ top: 3000, bottom: 3074 } as DOMRect);
    const { unmount } = render(<Editor initial={[shot('a'), shot('b')]} reveal="b" />);
    expect(scrolled).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
    unmount();
    scrolled.mockClear();
    rect.mockReturnValue({ top: 300, bottom: 374 } as DOMRect);
    render(<Editor initial={[shot('a'), shot('b')]} reveal="b" />);
    expect(scrolled).not.toHaveBeenCalled();
    rect.mockRestore();
  });
});

// jsdom lays nothing out: the rows' places are read from their order, as the list draws them, and
// the list stands at the top of the window. The feel is filmed in a browser
// (`archive/projects-2026-12-23/work/film-drag.mjs`).
describe('a shot held by its handle', () => {
  const place = (element: Element) => Array.from(element.parentElement?.children ?? []).indexOf(element);
  const isRow = (element: HTMLElement) => 'shotRow' in element.dataset;
  const real = {
    offsetTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')!,
    offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!,
  };

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) { return isRow(this) ? place(this) * PITCH : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) { return isRow(this) ? ROW : this.children.length * PITCH - 8; },
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
      const top = isRow(this) ? place(this) * PITCH : 0;
      return { top, bottom: top + ROW, height: ROW } as DOMRect;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', real.offsetTop);
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', real.offsetHeight);
  });

  const take = (key: string, y: number, pointerId = 1) => fireEvent.pointerDown(handleOf(key), { button: 0, clientY: y, pointerId });
  const goTo = (y: number, pointerId = 1) => act(() => { window.dispatchEvent(new PointerEvent('pointermove', { clientY: y, pointerId })); });
  const letGo = (pointerId = 1) => act(() => { window.dispatchEvent(new PointerEvent('pointerup', { pointerId })); });

  it('takes the first place and the last one', () => {
    render(<Editor initial={['a', 'b', 'c', 'd'].map((key) => shot(key))} />);
    take('b', PITCH + 30);
    goTo(-200);
    expect(order()).toEqual(['b', 'a', 'c', 'd']);
    goTo(2000);
    expect(order()).toEqual(['a', 'c', 'd', 'b']);
    letGo();
    expect(order()).toEqual(['a', 'c', 'd', 'b']);
    expect(screen.getByText('Shot 4 of 4')).toBeInTheDocument();
    moved.mockClear();
    goTo(0);
    expect(moved).not.toHaveBeenCalled();
  });

  // Max review of PR 1165, finding 29: a second finger scrolling the list took the row with it.
  it('is the finger’s that took it, whatever another does meanwhile', () => {
    render(<Editor initial={['a', 'b', 'c', 'd'].map((key) => shot(key))} />);
    take('b', PITCH + 30);
    goTo(2000, 2);
    take('d', 3 * PITCH + 30, 2);
    goTo(0, 2);
    letGo(2);
    expect(moved).not.toHaveBeenCalled();
    goTo(3 * PITCH + 30);
    expect(order()).toEqual(['a', 'c', 'd', 'b']);
    letGo();
    moved.mockClear();
    goTo(0);
    expect(moved).not.toHaveBeenCalled();
  });

  it('goes back to where it was taken from on Escape', () => {
    render(<Editor initial={['a', 'b', 'c', 'd'].map((key) => shot(key))} />);
    take('b', PITCH + 30);
    goTo(3 * PITCH + 30);
    expect(order()).toEqual(['a', 'c', 'd', 'b']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(order()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('is not taken by another button, nor while the project is being saved', () => {
    const { unmount } = render(<Editor initial={[shot('a'), shot('b')]} />);
    fireEvent.pointerDown(handleOf('a'), { button: 2, clientY: 20 });
    goTo(400);
    expect(moved).not.toHaveBeenCalled();
    unmount();
    render(<Editor initial={[shot('a'), shot('b')]} disabled />);
    take('a', 20);
    goTo(400);
    expect(moved).not.toHaveBeenCalled();
  });
});
