// Which key does what in Layout Studio. Pure: a key event's facts in, a command out, so every row
// of the table and every exclusion is tested without a page.
//
// The studio hears a key pressed inside it, or with nothing focused (`layoutStudioHearsKey`), so a
// shortcut cannot fire while the focus is in another part of the app (upstream's viewport acted on
// every key the window heard).

export type LayoutStudioCommand =
  | { kind: 'togglePlay' }
  | { kind: 'stepFrames'; frames: number }
  | { kind: 'stepSeconds'; seconds: number }
  | { kind: 'toStart' }
  | { kind: 'toEnd' }
  | { kind: 'toggleCameraView' }
  | { kind: 'openHelp' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'duplicate' }
  | { kind: 'remove' }
  /** G and R: the gizmo's mode, and with something selected in the free view the selection is held to the pointer. */
  | { kind: 'gizmo'; gizmo: 'translate' | 'rotate' }
  /** S: the selection is held to the pointer and sized. */
  | { kind: 'hold'; transform: 'size' }
  /** Shift+D: a copy where the selection stands, held to the pointer at once. */
  | { kind: 'duplicateAndHold' }
  | { kind: 'select'; what: 'all' | 'none' | 'invert' }
  /** Alt+G, Alt+R, Alt+S: back to the middle of the floor, to facing 0, to its own size. */
  | { kind: 'clear'; what: 'location' | 'rotation' | 'size' }
  /** I: a mark, or a camera key, for the selection at the playhead. */
  | { kind: 'insertKey' }
  /** ↑ and ↓: the playhead to the next or the last mark or key. */
  | { kind: 'jumpKey'; direction: 1 | -1 }
  /** The number pad's 1, 3 and 7, and with Ctrl the far side. */
  | { kind: 'view'; side: 'front' | 'back' | 'left' | 'right' | 'top' }
  /** Fits the selection, or everything, into the free view. */
  | { kind: 'frame' }
  /** The number pad's 4, 6, 8 and 2 turn the free view a step, in degrees, and 9 goes round to the other side. */
  | { kind: 'orbit'; azimuth: number; polar: number }
  /** + and −: the free view closer (a factor under 1) or farther. */
  | { kind: 'zoom'; factor: number }
  /** H, Shift+H and Alt+H: out of sight in the free view, the rest out of sight, everything back. */
  | { kind: 'hide'; what: 'selected' | 'others' | 'none' }
  | { kind: 'saveNow' }
  /** F2: the selected subject's name, ready to type over. */
  | { kind: 'rename' }
  /** Shift+A: the library's search, ready to type in. */
  | { kind: 'openAdd' }
  | { kind: 'toggleMarkTool' }
  | { kind: 'mode'; mode: 'stage' | 'shoot' | 'deliver' }
  /** Puts down what is held: the tool first, then the selection. */
  | { kind: 'letGo' };

/** A step of the number pad's 4, 6, 8 and 2, in degrees, as 3D tools have it. */
const VIEW_STEP_DEG = 15;
/** What + does to the view's distance from its centre; − does the opposite. */
const VIEW_ZOOM_IN = 0.8;

/**
 * Whether a key held down goes on doing this. Stepping, turning and undoing do. Nothing else does:
 * a held X would remove a mark and then its subject, and a held D would fill the scene with copies.
 */
export function layoutCommandRepeats(command: LayoutStudioCommand): boolean {
  return ['stepFrames', 'stepSeconds', 'jumpKey', 'orbit', 'zoom', 'undo', 'redo'].includes(command.kind);
}

export interface LayoutStudioKey {
  key: string;
  /** The physical key (`KeyboardEvent.code`): what tells the number pad from the top row, and a letter under Alt. */
  code?: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** True while an input method is composing text (also Safari's key code 229). */
  isComposing: boolean;
}

export interface LayoutStudioKeyTarget {
  /** The focused element takes typing: a text field, a select, anything editable. */
  editable: boolean;
  /** It is a list to choose from: it has nothing of its own to undo, so undo and redo are the studio's. */
  choice?: boolean;
  /** The focused element is pressed by Space or Enter itself: a button, a link, a tab. */
  pressable: boolean;
  /** The focused element moves by the arrow keys itself: a range, a radio group, a tab list. */
  ownsArrows: boolean;
  /** The focused element is a player, whose ↑ and ↓ are its volume. */
  media?: boolean;
}

/** What a number pad's keys are called with Num Lock off: the names a focused slider or radio group moves by. */
const PAD_AS_ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];

export function layoutStudioCommandFor(key: LayoutStudioKey, target: LayoutStudioKeyTarget): LayoutStudioCommand | null {
  if (key.isComposing) return null;
  if (target.editable && !(target.choice && (key.ctrlKey || key.metaKey) && !key.altKey && ['z', 'y'].includes(key.key.toLowerCase()))) return null;
  // The number pad is the view's, as 3D tools have it: 1 front, 3 right, 7 top, with Ctrl the far
  // side, 0 the camera and the point the selection. Read by the physical key: its digits are the
  // top row's to `key`, which are the studio's steps.
  if (key.code?.startsWith('Numpad') && !key.altKey && !key.metaKey) {
    // With Num Lock off the pad is a second set of arrows, and a slider that has the focus moves by them.
    if (target.ownsArrows && PAD_AS_ARROWS.includes(key.key)) return null;
    const far = key.ctrlKey;
    switch (key.code) {
      case 'Numpad1':
        return { kind: 'view', side: far ? 'back' : 'front' };
      case 'Numpad3':
        return { kind: 'view', side: far ? 'left' : 'right' };
      case 'Numpad7':
        // There is no view from under the floor.
        return { kind: 'view', side: 'top' };
      case 'Numpad4':
        return far ? null : { kind: 'orbit', azimuth: -VIEW_STEP_DEG, polar: 0 };
      case 'Numpad6':
        return far ? null : { kind: 'orbit', azimuth: VIEW_STEP_DEG, polar: 0 };
      case 'Numpad8':
        return far ? null : { kind: 'orbit', azimuth: 0, polar: -VIEW_STEP_DEG };
      case 'Numpad2':
        return far ? null : { kind: 'orbit', azimuth: 0, polar: VIEW_STEP_DEG };
      case 'Numpad9':
        return far ? null : { kind: 'orbit', azimuth: 180, polar: 0 };
      case 'NumpadAdd':
        return far ? null : { kind: 'zoom', factor: VIEW_ZOOM_IN };
      case 'NumpadSubtract':
        return far ? null : { kind: 'zoom', factor: 1 / VIEW_ZOOM_IN };
      case 'Numpad0':
        return far ? null : { kind: 'toggleCameraView' };
      case 'NumpadDecimal':
        return far ? null : { kind: 'frame' };
      default:
        return null;
    }
  }
  // A chord with Alt, Ctrl or Cmd is the browser's (Cmd+← goes back), but for the few the studio
  // claims. In a text field they stay the field's own, by the first line above.
  if (key.altKey) {
    if (key.ctrlKey || key.metaKey || key.shiftKey) return null;
    // By the physical key: with Option held a Mac's `key` is the letter's symbol.
    switch (key.code) {
      case 'KeyA':
        return { kind: 'select', what: 'none' };
      case 'KeyG':
        return { kind: 'clear', what: 'location' };
      case 'KeyR':
        return { kind: 'clear', what: 'rotation' };
      case 'KeyS':
        return { kind: 'clear', what: 'size' };
      case 'KeyH':
        return { kind: 'hide', what: 'none' };
      default:
        return null;
    }
  }
  if (key.ctrlKey || key.metaKey) {
    switch (key.key.toLowerCase()) {
      case 'z':
        return key.shiftKey ? { kind: 'redo' } : { kind: 'undo' };
      case 'y':
        return key.shiftKey ? null : { kind: 'redo' };
      case 'd':
        return key.shiftKey ? null : { kind: 'duplicate' };
      case 's':
        // The layout saves itself; the key saves it now, and keeps the browser's own dialog away.
        return key.shiftKey ? null : { kind: 'saveNow' };
      case 'i':
        return key.shiftKey ? null : { kind: 'select', what: 'invert' };
      default:
        return null;
    }
  }

  switch (key.key) {
    case ' ':
      // Space presses the focused button; it plays only from the view or the page itself. On the
      // clip's player it is the player's: taken, the clip went on and the shot played behind it.
      return target.pressable || target.ownsArrows || target.media ? null : { kind: 'togglePlay' };
    case 'k':
    case 'K':
      return { kind: 'togglePlay' };
    case 'ArrowLeft':
    case 'ArrowRight': {
      // The clip's player seeks with them.
      if (target.ownsArrows || target.media) return null;
      const direction = key.key === 'ArrowLeft' ? -1 : 1;
      return key.shiftKey ? { kind: 'stepSeconds', seconds: direction } : { kind: 'stepFrames', frames: direction };
    }
    case 'ArrowUp':
    case 'ArrowDown':
      // From the view or the page alone. On a button they scroll the column it is in, and on the
      // clip's player they are its volume.
      return target.ownsArrows || target.pressable || target.media ? null : { kind: 'jumpKey', direction: key.key === 'ArrowUp' ? 1 : -1 };
    case 'Home':
      return target.ownsArrows || target.media ? null : { kind: 'toStart' };
    case 'End':
      return target.ownsArrows || target.media ? null : { kind: 'toEnd' };
    case 'c':
    case 'C':
      return { kind: 'toggleCameraView' };
    case '?':
      return { kind: 'openHelp' };
    case 'g':
    case 'G':
      return { kind: 'gizmo', gizmo: 'translate' };
    case 'r':
    case 'R':
      return { kind: 'gizmo', gizmo: 'rotate' };
    case 's':
    case 'S':
      return { kind: 'hold', transform: 'size' };
    case 'd':
    case 'D':
      return key.shiftKey ? { kind: 'duplicateAndHold' } : null;
    case 'a':
    case 'A':
      return key.shiftKey ? { kind: 'openAdd' } : { kind: 'select', what: 'all' };
    case 'x':
    case 'X':
      return { kind: 'remove' };
    case 'i':
    case 'I':
      return { kind: 'insertKey' };
    case 'h':
    case 'H':
      return { kind: 'hide', what: key.shiftKey ? 'others' : 'selected' };
    case '+':
    case '=':
      return { kind: 'zoom', factor: VIEW_ZOOM_IN };
    case '-':
    case '_':
      return { kind: 'zoom', factor: 1 / VIEW_ZOOM_IN };
    case '.':
      return { kind: 'frame' };
    case 'F2':
      return { kind: 'rename' };
    case 'm':
    case 'M':
      return { kind: 'toggleMarkTool' };
    case '1':
      return { kind: 'mode', mode: 'stage' };
    case '2':
      return { kind: 'mode', mode: 'shoot' };
    case '3':
      return { kind: 'mode', mode: 'deliver' };
    case 'Delete':
    case 'Backspace':
      return { kind: 'remove' };
    case 'Escape':
      return { kind: 'letGo' };
    default:
      return null;
  }
}

/** Reads what the keymap needs to know about the element that has the focus. */
export function layoutStudioKeyTargetOf(element: Element | null): LayoutStudioKeyTarget {
  if (!element) return { editable: false, pressable: false, ownsArrows: false };
  const tag = element.tagName;
  const role = element.getAttribute('role');
  const type = tag === 'INPUT' ? (element.getAttribute('type') ?? 'text').toLowerCase() : '';
  const isRange = type === 'range';
  const isChoiceInput = type === 'checkbox' || type === 'radio' || type === 'button' || type === 'submit';
  const editable =
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (tag === 'INPUT' && !isRange && !isChoiceInput) ||
    (element as HTMLElement).isContentEditable === true;
  const pressable = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || isChoiceInput || role === 'button' || role === 'tab';
  const ownsArrows = isRange || type === 'radio' || role === 'radio' || role === 'tab' || role === 'slider' || role === 'option';
  return { editable, pressable, ownsArrows, ...(tag === 'SELECT' ? { choice: true } : {}), ...(tag === 'VIDEO' || tag === 'AUDIO' ? { media: true } : {}) };
}

/**
 * Whether the field that has the focus is one the creator may be typing something for the layout
 * into: a text, a number or a search of the studio's. The assistant's box is not one. It takes the
 * focus when its panel opens and after every message, so an empty box nobody types in would hold an
 * agent's clip back for as long as the panel is open. What is typed there is kept in any case: the
 * box is read-only while the frames are drawn.
 */
export function layoutFieldTakesTyping(field: Element | null): boolean {
  if (field === null || field.closest('[data-layout-studio-assistant]') !== null) return false;
  return field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && ['text', 'search', 'number'].includes(field.type));
}

/**
 * Whether a key is the studio's to act on, by where it was pressed: on the studio's root or
 * anything in it, or on the page's body, which is where a key goes when nothing has the focus (the
 * page has just opened, or the last press was on a gap between two panels). A key pressed in the
 * app's own bars, or in a dialog drawn outside the root, is not.
 */
export function layoutStudioHearsKey(target: EventTarget | null, root: Element): boolean {
  if (target === null || !(target instanceof Node)) return false;
  // The chat is drawn inside the root and is not the shot: Space in its log scrolls it and does
  // not play, and Backspace there removes nobody.
  if (target instanceof Element && target.closest('[data-layout-studio-assistant]') !== null) return false;
  return target === root.ownerDocument.body || root.contains(target);
}
