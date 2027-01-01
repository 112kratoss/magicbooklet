/**
 * How someone, something or the place is to look in the finished shot: a few words, one of the
 * creator's own pictures, or both. The stand-ins stay plain, so a look is never drawn: it reaches a
 * model in the prompt and as a reference picture (layout-handoff-looks.ts).
 *
 * A picture is kept as the id of a creation, never as an address, and the document says nothing of
 * whose it is: whoever needs the picture asks for the id as the creator, so an id that is somebody
 * else's finds nothing, as one that was never made does (layout-look-pictures.ts).
 *
 * The words are the creator's: whoever shows them to a model says so. One line of plain text.
 */

export interface LayoutFinishedLook {
  /** "red raincoat, black bag". */
  words?: string;
  /** The creation whose picture shows it. */
  generationId?: string;
}

// Beside the engine's own fields, whose type file stays as it came. Optional and never added on
// load, so a layout with no looks is stored as it was.
// LAYOUT FEATURE DECLARATION: "look" is used where an entity.look or a scene.look is set.
declare module '@/vendor/blockout/engine/types' {
  interface Entity {
    look?: LayoutFinishedLook;
  }
  interface Scene {
    look?: LayoutFinishedLook;
  }
}

export const LAYOUT_LOOK_WORDS_LENGTH = 200;

/** A creation's id as the database writes it. An address, or a path to a file, is not one. */
export const LAYOUT_PICTURE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export const LAYOUT_PICTURE_ID_WORDS = 'the generation_id of one of the creator\'s pictures, never an address';
