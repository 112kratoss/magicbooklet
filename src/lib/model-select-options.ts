import { modelListSections, type ListedModel } from '../../ugc-mobile/lib/model-list-sections/model-list-sections';

export type ModelSelectOption = { value: string; label: string; group?: string };

/**
 * One tool's models for a native menu, each grouped under its part of the list. A menu cannot fold
 * a group away, so the older versions are drawn last.
 */
export function modelSelectOptions(models: ReadonlyArray<ListedModel & { displayName: string }>): ModelSelectOption[] {
  return modelListSections(models).flatMap(({ title, models: listed }) => (
    listed.map(({ id, displayName }) => ({ value: id, label: displayName, ...(title ? { group: title } : {}) }))
  ));
}
