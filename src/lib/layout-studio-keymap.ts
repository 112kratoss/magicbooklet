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
  | { kind: 'gizmo'; gizmo: 'translate' | 'rotate' }
  | { kind: 'toggleMarkTool' }
  | { kind: 'mode'; mode: 'stage' | 'shoot' | 'deliver' }
  /** Puts down what is held: the tool first, then the selection. */
  | { kind: 'letGo' };

export interface LayoutStudioKey {
  key: string;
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
  /** The focused element is pressed by Space or Enter itself: a button, a link, a tab. */
  pressable: boolean;
  /** The focused element moves by the arrow keys itself: a range, a radio group, a tab list. */
  ownsArrows: boolean;
}

export function layoutStudioCommandFor(key: LayoutStudioKey, target: LayoutStudioKeyTarget): LayoutStudioCommand | null {
  if (key.isComposing || target.editable) return null;
  // A chord with Alt, Ctrl or Cmd is the browser's (Cmd+← goes back), but for the three the studio
  // claims: undo, redo and duplicate. In a text field they stay the field's own, by the line above.
  if (key.altKey) return null;
  if (key.ctrlKey || key.metaKey) {
    switch (key.key.toLowerCase()) {
      case 'z':
        return key.shiftKey ? { kind: 'redo' } : { kind: 'undo' };
      case 'y':
        return key.shiftKey ? null : { kind: 'redo' };
      case 'd':
        return key.shiftKey ? null : { kind: 'duplicate' };
      default:
        return null;
    }
  }

  switch (key.key) {
    case ' ':
      // Space presses the focused button; it plays only from the view or the page itself.
      return target.pressable || target.ownsArrows ? null : { kind: 'togglePlay' };
    case 'k':
    case 'K':
      return { kind: 'togglePlay' };
    case 'ArrowLeft':
    case 'ArrowRight': {
      if (target.ownsArrows) return null;
      const direction = key.key === 'ArrowLeft' ? -1 : 1;
      return key.shiftKey ? { kind: 'stepSeconds', seconds: direction } : { kind: 'stepFrames', frames: direction };
    }
    case 'Home':
      return target.ownsArrows ? null : { kind: 'toStart' };
    case 'End':
      return target.ownsArrows ? null : { kind: 'toEnd' };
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
  return { editable, pressable, ownsArrows };
}

/**
 * Whether the field that has the focus is one the creator may be typing something for the layout
 * into: a text, a number or a search of the studio's. The assistant's box is not one. It is the
 * studio's only text area, and it takes the focus when its panel opens and after every message, so
 * an empty box nobody types in would hold an agent's clip back for as long as the panel is open.
 * What is typed there is kept in any case: the box is read-only while the frames are drawn.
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
