/**
 * How a list of models is split and searched, on the web and in the app (owner, 2026-12-25): the
 * few a newcomer can choose between, every other current model newest first, and the ones a newer
 * model replaced, folded away. The order, and which part a model is in, are published with the
 * catalog (`src/lib/model-list-order.ts` on the server), so a release changes both on every
 * client; price, balance and usage never do. The web bundle compiles this file too: keep it
 * free of React Native, Expo and Node imports.
 */

/** The published `sortOrder` the second part counts up from; the recommended models are below it. */
export const MORE_MODELS_FROM = 10_000;
/** The published `sortOrder` the older versions count up from. */
export const OLDER_MODELS_FROM = 20_000;

/** What a list row says of its place: the catalog summary's own fields. */
export type ListedModel = { id: string; recommended: boolean; sortOrder: number };

export type ModelListPart = 'recommended' | 'more' | 'older';

export type ModelListSection<T> = {
  /** `all` is a list with no parts: two motion models, or a catalog published before the parts. */
  part: ModelListPart | 'all';
  /** The heading over it; null draws none. */
  title: string | null;
  models: T[];
};

export const MODEL_LIST_TITLES = {
  recommended: 'Recommended',
  more: 'More models, newest first',
  older: 'Older versions',
} as const satisfies Record<ModelListPart, string>;

/**
 * Whether a release has given these models places. One that has counts each part newest first, so
 * the newest model has the lowest number of its part; before that, a tool's models counted up as
 * they launched and the newest had the highest.
 */
export function isArrangedList(models: ReadonlyArray<Pick<ListedModel, 'sortOrder'>>): boolean {
  return models.some((model) => model.sortOrder >= MORE_MODELS_FROM);
}

/**
 * The part a model is in. A model below `MORE_MODELS_FROM` that is not marked recommended was
 * published without a place, and reads as a current one.
 */
export function modelListPart(model: ListedModel): ModelListPart {
  if (model.sortOrder >= OLDER_MODELS_FROM) return 'older';
  return model.recommended && model.sortOrder < MORE_MODELS_FROM ? 'recommended' : 'more';
}

/**
 * One tool's models under their headings, each part in the order the models came in (the
 * catalog's). A list no release has arranged, or too short to need it, is one part with no
 * heading. A search shows its results without parts: this is for the whole list.
 */
export function modelListSections<T extends ListedModel>(models: readonly T[]): ModelListSection<T>[] {
  if (!isArrangedList(models)) {
    return models.length > 0 ? [{ part: 'all', title: null, models: [...models] }] : [];
  }
  return (['recommended', 'more', 'older'] as const).flatMap((part) => {
    const held = models.filter((model) => modelListPart(model) === part);
    return held.length > 0 ? [{ part, title: MODEL_LIST_TITLES[part], models: held }] : [];
  });
}

/**
 * What a search of the list reads of a model, in lower case: what its row says, and the sentence
 * the server sends with it. The row's line is short, so "audio" or "Google" is often only there.
 */
export function modelSearchText(model: { displayName: string; description: string; badge?: string | null; about?: string }): string {
  return [model.displayName, model.badge, model.description, model.about].filter(Boolean).join(' ').toLowerCase();
}

/** The fold's own words: "Older versions (10)". */
export function olderVersionsLabel(count: number): string {
  return `${MODEL_LIST_TITLES.older} (${count})`;
}

/** Whether the older versions open unfolded: when the model in use is one of them, so it is never hidden. */
export function olderVersionsOpenFor(models: readonly ListedModel[], selectedId: string | null | undefined): boolean {
  return models.some((model) => model.id === selectedId && modelListPart(model) === 'older');
}
