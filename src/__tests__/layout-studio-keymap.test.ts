import { describe, expect, it } from 'vitest';

import { layoutStudioCommandFor, layoutStudioKeyTargetOf, type LayoutStudioKey } from '@/lib/layout-studio-keymap';

const press = (key: string, more: Partial<LayoutStudioKey> = {}): LayoutStudioKey => ({
  key,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
  ...more,
});
const onView = { editable: false, pressable: false, ownsArrows: false };
const onButton = { editable: false, pressable: true, ownsArrows: false };
const onScrubber = { editable: false, pressable: false, ownsArrows: true };
const inField = { editable: true, pressable: false, ownsArrows: false };

describe("Layout Studio's keys", () => {
  it('maps each key of the help table from the view', () => {
    expect(layoutStudioCommandFor(press(' '), onView)).toEqual({ kind: 'togglePlay' });
    expect(layoutStudioCommandFor(press('k'), onView)).toEqual({ kind: 'togglePlay' });
    expect(layoutStudioCommandFor(press('K', { shiftKey: true }), onView)).toEqual({ kind: 'togglePlay' });
    expect(layoutStudioCommandFor(press('ArrowLeft'), onView)).toEqual({ kind: 'stepFrames', frames: -1 });
    expect(layoutStudioCommandFor(press('ArrowRight'), onView)).toEqual({ kind: 'stepFrames', frames: 1 });
    expect(layoutStudioCommandFor(press('ArrowLeft', { shiftKey: true }), onView)).toEqual({ kind: 'stepSeconds', seconds: -1 });
    expect(layoutStudioCommandFor(press('ArrowRight', { shiftKey: true }), onView)).toEqual({ kind: 'stepSeconds', seconds: 1 });
    expect(layoutStudioCommandFor(press('Home'), onView)).toEqual({ kind: 'toStart' });
    expect(layoutStudioCommandFor(press('End'), onView)).toEqual({ kind: 'toEnd' });
    expect(layoutStudioCommandFor(press('c'), onView)).toEqual({ kind: 'toggleCameraView' });
    expect(layoutStudioCommandFor(press('?', { shiftKey: true }), onView)).toEqual({ kind: 'openHelp' });
  });

  it('maps the editing keys', () => {
    const command = (key: string, more: Partial<LayoutStudioKey> = {}) => layoutStudioCommandFor(press(key, more), onView);
    expect(command('g')).toEqual({ kind: 'gizmo', gizmo: 'translate' });
    expect(command('R', { shiftKey: true })).toEqual({ kind: 'gizmo', gizmo: 'rotate' });
    expect(command('m')).toEqual({ kind: 'toggleMarkTool' });
    expect(command('1')).toEqual({ kind: 'mode', mode: 'stage' });
    expect(command('2')).toEqual({ kind: 'mode', mode: 'shoot' });
    expect(command('3')).toEqual({ kind: 'mode', mode: 'deliver' });
    expect(command('Delete')).toEqual({ kind: 'remove' });
    expect(command('Backspace')).toEqual({ kind: 'remove' });
    expect(command('Escape')).toEqual({ kind: 'letGo' });
  });

  it('claims three chords, on Ctrl or on Cmd, and leaves the rest to the browser', () => {
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) {
      const command = (key: string, more: Partial<LayoutStudioKey> = {}) => layoutStudioCommandFor(press(key, { ...held, ...more }), onView);
      expect(command('z')).toEqual({ kind: 'undo' });
      expect(command('Z', { shiftKey: true })).toEqual({ kind: 'redo' });
      expect(command('y')).toEqual({ kind: 'redo' });
      expect(command('d')).toEqual({ kind: 'duplicate' });
      // Cmd+← goes back, Ctrl+R reloads, Cmd+G finds again: none is the studio's.
      for (const key of ['ArrowLeft', 'r', 'g', 'c', 'k', ' ', '1', 'Backspace']) expect(command(key)).toBeNull();
    }
    expect(layoutStudioCommandFor(press('z', { altKey: true, ctrlKey: true }), onView)).toBeNull();
  });

  it('leaves undo, delete and the rest to a field that is being typed in', () => {
    for (const key of ['g', 'r', 'm', '1', 'Delete', 'Backspace', 'Escape']) expect(layoutStudioCommandFor(press(key), inField)).toBeNull();
    expect(layoutStudioCommandFor(press('z', { metaKey: true }), inField)).toBeNull();
    expect(layoutStudioCommandFor(press('d', { ctrlKey: true }), inField)).toBeNull();
  });

  it('does nothing for a key it has no use for', () => {
    for (const key of ['a', 'Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'x', '4']) {
      expect(layoutStudioCommandFor(press(key), onView)).toBeNull();
    }
  });

  it('leaves every key to a field that is being typed in', () => {
    for (const key of [' ', 'k', 'c', '?', 'ArrowLeft', 'Home']) {
      expect(layoutStudioCommandFor(press(key), inField)).toBeNull();
    }
  });

  it('leaves a key alone while an input method is composing', () => {
    expect(layoutStudioCommandFor(press('k', { isComposing: true }), onView)).toBeNull();
  });

  it("leaves a chord with Alt, Ctrl or Cmd to the browser: Cmd+← goes back, Ctrl+C copies", () => {
    expect(layoutStudioCommandFor(press('ArrowLeft', { metaKey: true }), onView)).toBeNull();
    expect(layoutStudioCommandFor(press('ArrowLeft', { altKey: true }), onView)).toBeNull();
    expect(layoutStudioCommandFor(press('c', { ctrlKey: true }), onView)).toBeNull();
    expect(layoutStudioCommandFor(press('k', { metaKey: true }), onView)).toBeNull();
  });

  it('lets Space press the button that has the focus, while K still plays', () => {
    expect(layoutStudioCommandFor(press(' '), onButton)).toBeNull();
    expect(layoutStudioCommandFor(press('k'), onButton)).toEqual({ kind: 'togglePlay' });
    expect(layoutStudioCommandFor(press('ArrowRight'), onButton)).toEqual({ kind: 'stepFrames', frames: 1 });
  });

  it('leaves the arrows, Home, End and Space to a control that moves by them', () => {
    // The scrubber is a range input: the browser steps it, and the studio must not step it twice.
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End', ' ']) {
      expect(layoutStudioCommandFor(press(key), onScrubber)).toBeNull();
    }
    expect(layoutStudioCommandFor(press('k'), onScrubber)).toEqual({ kind: 'togglePlay' });
  });
});

describe('what the focused element means to the keys', () => {
  const element = (html: string): Element => {
    const holder = document.createElement('div');
    holder.innerHTML = html;
    return holder.firstElementChild!;
  };

  it('reads a text field, a textarea and a select as typing', () => {
    for (const html of ['<input>', '<input type="text">', '<input type="number">', '<input type="search">', '<textarea></textarea>', '<select></select>']) {
      expect(layoutStudioKeyTargetOf(element(html)).editable, html).toBe(true);
    }
  });

  it('reads a range as moving by the arrows, and not as typing', () => {
    expect(layoutStudioKeyTargetOf(element('<input type="range">'))).toEqual({ editable: false, pressable: false, ownsArrows: true });
  });

  it('reads a button, a link and a tab as pressed by Space', () => {
    for (const html of ['<button></button>', '<a href="#"></a>', '<div role="button"></div>', '<input type="checkbox">']) {
      expect(layoutStudioKeyTargetOf(element(html)).pressable, html).toBe(true);
    }
  });

  it("reads a segmented control's choice as moving by the arrows", () => {
    expect(layoutStudioKeyTargetOf(element('<button role="radio"></button>')).ownsArrows).toBe(true);
    expect(layoutStudioKeyTargetOf(element('<button role="tab"></button>')).ownsArrows).toBe(true);
  });

  it('reads the 3D canvas, and no focus at all, as the studio itself', () => {
    expect(layoutStudioKeyTargetOf(element('<canvas tabindex="0" role="application"></canvas>'))).toEqual(onView);
    expect(layoutStudioKeyTargetOf(null)).toEqual(onView);
  });
});
