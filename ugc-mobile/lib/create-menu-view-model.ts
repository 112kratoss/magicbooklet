import { ANIME_STUDIO_NAME } from './anime-studio-policy/anime-studio-policy';

export type CreateMenuActionId = 'create' | 'post' | 'templates';

export interface CreateMenuAction {
  id: CreateMenuActionId;
  label: string;
  body: string;
  href: '/(tabs)/creator' | '/post/new' | '/templates';
}

export const CREATE_MENU_ACTIONS: CreateMenuAction[] = [
  {
    id: 'create',
    label: 'Generate',
    body: 'Image, Video, and Motion',
    href: '/(tabs)/creator',
  },
  {
    id: 'post',
    label: 'Post',
    body: 'Share finished media',
    href: '/post/new',
  },
];

/**
 * Templates, under the two actions: a place to choose from rather than a
 * verb, so it is drawn as a row of its own rather than a third tile. It opens
 * the Templates screen, where Anime Studio leads the one-tap templates and the
 * community formats follow (owner, 2026-12-22: the menu's row is Templates,
 * with Anime Studio one of the choices it opens on).
 */
export const CREATE_MENU_TEMPLATES: CreateMenuAction = {
  id: 'templates',
  label: 'Templates',
  body: `${ANIME_STUDIO_NAME} and more`,
  href: '/templates',
};

/** Everything the menu offers, in the order it draws them. */
export const CREATE_MENU_ENTRIES: CreateMenuAction[] = [...CREATE_MENU_ACTIONS, CREATE_MENU_TEMPLATES];

export function getCreateMenuActionHref(id: CreateMenuActionId) {
  return CREATE_MENU_ENTRIES.find((action) => action.id === id)?.href ?? '/post/new';
}

/** The widest the dock's Create menu sheet is drawn. */
export const CREATE_MENU_SHEET_MAX_WIDTH = 520;

/** The Create menu sheet's panel across the window (`createMenuSheetFrame`), as style it takes. */
export type CreateMenuSheetFrame = { width: number } | { width: number; marginLeft: number; marginRight: number };

/**
 * Where the dock's Create menu sheet stands across the window: up to 520pt
 * wide, 12pt (or the dock's own side padding, `horizontalInset`) clear of each
 * side of the room, centred in it. The room is the window less its side
 * safe-area insets (W8, as `sheetPanelFrame` holds every other sheet), and the
 * margins centre the panel in it rather than in the window. On a phone held
 * upright, with no insets, the width it has always had and nothing more.
 */
export function createMenuSheetFrame(
  windowWidth: number,
  sides: { left: number; right: number },
  horizontalInset: number,
): CreateMenuSheetFrame {
  const panelInset = Math.max(12, horizontalInset);
  const room = Math.max(0, windowWidth - sides.left - sides.right);
  const width = Math.min(CREATE_MENU_SHEET_MAX_WIDTH, Math.max(0, room - panelInset * 2));
  return sides.left === 0 && sides.right === 0
    ? { width }
    : { width, marginLeft: sides.left, marginRight: sides.right };
}
