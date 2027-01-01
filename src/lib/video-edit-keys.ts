/** What a key does in the editor. Pure: the page asks, then acts. */

export type EditCommand =
  | 'toggle' | 'back' | 'on' | 'back-second' | 'on-second' | 'start' | 'end' | 'split' | 'hold' | 'loop' | 'beat' | 'words' | 'mute' | 'remove' | 'copy' | 'undo' | 'redo' | 'closer' | 'further' | 'keys' | 'none';

export interface EditKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** `null`: the key is not the editor's, and is left to the page. */
export function editCommandFor({ key, metaKey, ctrlKey, shiftKey, altKey }: EditKey): EditCommand | null {
  const held = metaKey || ctrlKey;
  const letter = key.length === 1 ? key.toLowerCase() : key;
  if (held) {
    if (altKey) return null;
    if (letter === 'z') return shiftKey ? 'redo' : 'undo';
    if (letter === 'y' && !shiftKey) return 'redo';
    if (letter === 'd' && !shiftKey) return 'copy';
    return null;
  }
  if (altKey) return null;
  switch (letter) {
    case ' ': return shiftKey ? null : 'toggle';
    case 'k': return 'toggle';
    case 'ArrowLeft': return shiftKey ? 'back-second' : 'back';
    case 'ArrowRight': return shiftKey ? 'on-second' : 'on';
    case 'Home': return 'start';
    case 'End': return 'end';
    case 's': return 'split';
    case 'f': return 'hold';
    case 'l': return 'loop';
    case 'b': return 'beat';
    case 't': return 'words';
    case 'm': return 'mute';
    case 'Delete':
    case 'Backspace': return 'remove';
    case '+':
    case '=': return 'closer';
    case '-':
    case '_': return 'further';
    case '?': return 'keys';
    case 'Escape': return 'none';
    default: return null;
  }
}

/**
 * Whether the hand on the mouse is what moved last. A button that was just pressed with it keeps the
 * focus, and the space bar after it is meant for the film, not for that button again.
 */
let byHand = false;
export const handLed = (): boolean => byHand;
export function watchHand(): () => void {
  const hand = () => {
    byHand = true;
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Tab') byHand = false;
  };
  window.addEventListener('pointerdown', hand, true);
  window.addEventListener('keydown', keys, true);
  return () => {
    window.removeEventListener('pointerdown', hand, true);
    window.removeEventListener('keydown', keys, true);
    byHand = false;
  };
}

/** Where a key belongs to what has the focus and not to the editor: a field takes its letters, a button its space bar. */
export function keyIsTheFields(target: EventTarget | null, key: string, hand = false): boolean {
  // An icon inside a button is an element and not an HTML one.
  if (!(target instanceof Element)) return false;
  if ((target as Partial<HTMLElement>).isContentEditable || target.closest('[role="dialog"], [role="menu"]')) return true;
  const field = target.closest('input, textarea, select');
  if (field instanceof HTMLInputElement && field.type === 'range') return !hand && /^(Arrow|Home|End|Page)/u.test(key);
  if (field instanceof HTMLInputElement && field.type === 'color') return false;
  if (field) return true;
  if (hand) return false;
  // A group of choices is moved through with the arrows (SegmentedControl).
  if (/^(Arrow|Home|End)/u.test(key) && target.closest('[role="radiogroup"], [role="tablist"], [data-edit-own-keys]')) return true;
  // A clip with controls of its own keeps the keys that work them (EditReference).
  if (/^(?: |Enter|Arrow|Home|End)/u.test(key) && target.closest('video[controls]')) return true;
  return key === ' ' && target.closest('button, a, summary, [role="button"]') !== null;
}
