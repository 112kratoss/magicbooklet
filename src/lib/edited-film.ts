import { EDITED_FILM_MODEL } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * A film made in the video editor (`/create-edit`) and saved to Studio
 * (`video-edit-film-service.ts`). It is a creation like any other, listed, posted, used in a run and
 * deleted as one, but no model made it: its row names this id where a model's would be, cost
 * nothing, and holds no prompt and no settings. So it has no recipe to share and nothing a remix
 * could start from, as a one-tap template's result has none (`preset-result.ts`), and is posted on
 * its own, never among other creations, whose post shares each one's prompt. What the film was
 * made of goes with a post through the editor's own "Post it", which posts it as a project.
 */
export { EDITED_FILM_MODEL };

/** What Studio and Home call it, where they name a creation's model. */
export const EDITED_FILM_NAME = 'Edit';

export function isEditedFilm(generation: { model?: string | null } | null | undefined): boolean {
  return generation?.model === EDITED_FILM_MODEL;
}

/** Remix asked of one: installed apps offer it on every video, and show these words. */
export const EDITED_FILM_REMIX_MESSAGE = 'This film was cut in Edit, so it has no prompt to start from.';

/** A recipe sent with one, as a publish and an edit refuse it. */
export const EDITED_FILM_RECIPE_ERROR = 'A film saved from Edit is posted with a caption and no recipe. To share how it was made, use Post it in the editor.';
