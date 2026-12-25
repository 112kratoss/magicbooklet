import { describe, expect, it } from 'vitest';

import { layoutCommandRepeats, layoutStudioCommandFor, layoutStudioKeyTargetOf, type LayoutStudioKey } from '@/lib/layout-studio-keymap';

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

  it('maps the keys 3D tools have taught hands: hold, select, clear, keys and the view', () => {
    const command = (key: string, more: Partial<LayoutStudioKey> = {}) => layoutStudioCommandFor(press(key, more), onView);
    expect(command('s')).toEqual({ kind: 'hold', transform: 'size' });
    expect(command('D', { shiftKey: true })).toEqual({ kind: 'duplicateAndHold' });
    // D alone is nothing: a copy is made on purpose.
    expect(command('d')).toBeNull();
    expect(command('a')).toEqual({ kind: 'select', what: 'all' });
    expect(command('A', { shiftKey: true })).toEqual({ kind: 'openAdd' });
    expect(command('x')).toEqual({ kind: 'remove' });
    expect(command('i')).toEqual({ kind: 'insertKey' });
    expect(command('ArrowUp')).toEqual({ kind: 'jumpKey', direction: 1 });
    expect(command('ArrowDown')).toEqual({ kind: 'jumpKey', direction: -1 });
    expect(command('.')).toEqual({ kind: 'frame' });
    expect(command('F2')).toEqual({ kind: 'rename' });
    expect(command('h')).toEqual({ kind: 'hide', what: 'selected' });
    expect(command('H', { shiftKey: true })).toEqual({ kind: 'hide', what: 'others' });
    expect(command('=')).toEqual({ kind: 'zoom', factor: 0.8 });
    expect(command('+', { shiftKey: true })).toEqual({ kind: 'zoom', factor: 0.8 });
    expect(command('-')).toEqual({ kind: 'zoom', factor: 1.25 });
    expect(layoutStudioCommandFor(press('ArrowUp'), onScrubber)).toBeNull();
    // On a button ↑ and ↓ scroll the column it is in, and on the clip's player they are its volume.
    expect(layoutStudioCommandFor(press('ArrowUp'), onButton)).toBeNull();
    expect(layoutStudioCommandFor(press('ArrowDown'), onButton)).toBeNull();
    expect(layoutStudioCommandFor(press('ArrowDown'), { ...onView, media: true })).toBeNull();
    // The clip's player plays, pauses and seeks with its own keys: taken, the clip went on and
    // the shot played behind it.
    for (const key of [' ', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      expect(layoutStudioCommandFor(press(key), { ...onView, media: true }), key).toBeNull();
      expect(layoutStudioCommandFor(press(key), onView), key).not.toBeNull();
    }
    // ← and → stay the playhead's from a button, as they were.
    expect(layoutStudioCommandFor(press('ArrowLeft'), onButton)).toEqual({ kind: 'stepFrames', frames: -1 });
  });

  it("reads Alt's chords by the physical key, which a Mac's Option does not change", () => {
    const alt = (code: string, key = 'å') => layoutStudioCommandFor(press(key, { altKey: true, code }), onView);
    expect(alt('KeyA')).toEqual({ kind: 'select', what: 'none' });
    expect(alt('KeyG', '©')).toEqual({ kind: 'clear', what: 'location' });
    expect(alt('KeyR', '®')).toEqual({ kind: 'clear', what: 'rotation' });
    expect(alt('KeyS', 'ß')).toEqual({ kind: 'clear', what: 'size' });
    expect(alt('KeyH', '˙')).toEqual({ kind: 'hide', what: 'none' });
    expect(alt('ArrowLeft', 'ArrowLeft')).toBeNull();
    expect(layoutStudioCommandFor(press('a', { altKey: true, ctrlKey: true, code: 'KeyA' }), onView)).toBeNull();
    // With no physical key told, an Alt chord is the browser's, as it was.
    expect(layoutStudioCommandFor(press('a', { altKey: true }), onView)).toBeNull();
  });

  it("gives the number pad to the view and leaves the top row's digits to the steps", () => {
    const pad = (code: string, key: string, more: Partial<LayoutStudioKey> = {}) => layoutStudioCommandFor(press(key, { code, ...more }), onView);
    expect(pad('Numpad1', '1')).toEqual({ kind: 'view', side: 'front' });
    expect(pad('Numpad3', '3')).toEqual({ kind: 'view', side: 'right' });
    expect(pad('Numpad7', '7')).toEqual({ kind: 'view', side: 'top' });
    expect(pad('Numpad1', '1', { ctrlKey: true })).toEqual({ kind: 'view', side: 'back' });
    expect(pad('Numpad3', '3', { ctrlKey: true })).toEqual({ kind: 'view', side: 'left' });
    expect(pad('Numpad0', '0')).toEqual({ kind: 'toggleCameraView' });
    expect(pad('NumpadDecimal', '.')).toEqual({ kind: 'frame' });
    // With Num Lock off the pad's keys carry other names; the physical key is what is read.
    expect(pad('Numpad1', 'End')).toEqual({ kind: 'view', side: 'front' });
    expect(pad('Numpad5', '5')).toBeNull();
    // 4, 6, 8 and 2 turn the view a step, 9 goes round to the other side, + and − come closer and go farther.
    expect(pad('Numpad4', '4')).toEqual({ kind: 'orbit', azimuth: -15, polar: 0 });
    expect(pad('Numpad6', '6')).toEqual({ kind: 'orbit', azimuth: 15, polar: 0 });
    expect(pad('Numpad8', '8')).toEqual({ kind: 'orbit', azimuth: 0, polar: -15 });
    expect(pad('Numpad2', '2')).toEqual({ kind: 'orbit', azimuth: 0, polar: 15 });
    expect(pad('Numpad9', '9')).toEqual({ kind: 'orbit', azimuth: 180, polar: 0 });
    expect(pad('NumpadAdd', '+')).toEqual({ kind: 'zoom', factor: 0.8 });
    expect(pad('NumpadSubtract', '-')).toEqual({ kind: 'zoom', factor: 1.25 });
    // The pad's 2 is not the top row's, which is the Shoot step.
    expect(pad('Digit2', '2')).toEqual({ kind: 'mode', mode: 'shoot' });
    expect(pad('Digit1', '1')).toEqual({ kind: 'mode', mode: 'stage' });
    expect(pad('Digit3', '3')).toEqual({ kind: 'mode', mode: 'deliver' });
    // Typing a number into a field on the pad stays typing.
    expect(layoutStudioCommandFor(press('1', { code: 'Numpad1' }), inField)).toBeNull();
    // With Num Lock off the pad is arrows, and a slider that has the focus moves by them.
    expect(layoutStudioCommandFor(press('ArrowLeft', { code: 'Numpad4' }), onScrubber)).toBeNull();
    expect(layoutStudioCommandFor(press('Home', { code: 'Numpad7' }), onScrubber)).toBeNull();
    // With it on, the slider has no use for a digit and the view takes it.
    expect(layoutStudioCommandFor(press('4', { code: 'Numpad4' }), onScrubber)).toEqual({ kind: 'orbit', azimuth: -15, polar: 0 });
  });

  it('claims five chords, on Ctrl or on Cmd, and leaves the rest to the browser', () => {
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) {
      const command = (key: string, more: Partial<LayoutStudioKey> = {}) => layoutStudioCommandFor(press(key, { ...held, ...more }), onView);
      expect(command('z')).toEqual({ kind: 'undo' });
      expect(command('Z', { shiftKey: true })).toEqual({ kind: 'redo' });
      expect(command('y')).toEqual({ kind: 'redo' });
      expect(command('d')).toEqual({ kind: 'duplicate' });
      expect(command('s')).toEqual({ kind: 'saveNow' });
      expect(command('i')).toEqual({ kind: 'select', what: 'invert' });
      // With Shift they are the browser's: save as, and its tools.
      expect(command('S', { shiftKey: true })).toBeNull();
      expect(command('I', { shiftKey: true })).toBeNull();
      // Cmd+← goes back, Ctrl+R reloads, Cmd+G finds again: none is the studio's.
      for (const key of ['ArrowLeft', 'r', 'g', 'c', 'k', ' ', '1', 'Backspace']) expect(command(key)).toBeNull();
    }
    expect(layoutStudioCommandFor(press('z', { altKey: true, ctrlKey: true }), onView)).toBeNull();
  });

  it('leaves undo, delete and the rest to a field that is being typed in', () => {
    for (const key of ['g', 'r', 'm', '1', 'Delete', 'Backspace', 'Escape']) expect(layoutStudioCommandFor(press(key), inField)).toBeNull();
    expect(layoutStudioCommandFor(press('z', { metaKey: true }), inField)).toBeNull();
    // A list to choose from has nothing of its own to undo; its letters and Delete are still its own.
    const inList = layoutStudioKeyTargetOf(document.createElement('select'));
    expect(layoutStudioCommandFor(press('z', { metaKey: true }), inList)).toEqual({ kind: 'undo' });
    expect(layoutStudioCommandFor(press('z', { metaKey: true, shiftKey: true }), inList)).toEqual({ kind: 'redo' });
    for (const key of ['z', 'x', 'Delete', 's']) expect(layoutStudioCommandFor(press(key), inList), key).toBeNull();
    expect(layoutStudioCommandFor(press('d', { ctrlKey: true }), inList)).toBeNull();
    expect(layoutStudioCommandFor(press('d', { ctrlKey: true }), inField)).toBeNull();
  });

  it('lets a held key step, turn and undo on, and remove, copy or hide once', () => {
    const repeats = (key: string, more: Partial<LayoutStudioKey> = {}) => layoutCommandRepeats(layoutStudioCommandFor(press(key, more), onView)!);
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', '=', '-']) expect(repeats(key), key).toBe(true);
    expect(repeats('ArrowRight', { shiftKey: true })).toBe(true);
    expect(repeats('4', { code: 'Numpad4' })).toBe(true);
    expect(repeats('z', { metaKey: true })).toBe(true);
    // A held X would take a mark and then its subject; a held D would fill the scene.
    for (const key of ['x', 'Delete', 'Backspace', 'h', 'a', 'i', 'g', 's', 'm', ' ', '1', 'c', '.']) expect(repeats(key), key).toBe(false);
    expect(repeats('d', { ctrlKey: true })).toBe(false);
    expect(repeats('D', { shiftKey: true })).toBe(false);
  });

  it('does nothing for a key it has no use for', () => {
    for (const key of ['Enter', 'Tab', 'PageUp', 'PageDown', 'q', 'w', 'e', 'd', '4', '0', 'F1']) {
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
    // The clip's player: its ↑ and ↓ are its volume.
    expect(layoutStudioKeyTargetOf(element('<video controls></video>')).media).toBe(true);
    expect(layoutStudioKeyTargetOf(element('<button></button>')).media).toBeUndefined();
  });
});
