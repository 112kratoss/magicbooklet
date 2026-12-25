'use client';

import { useState } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { assetName, subjectName } from '@/lib/layout-studio-controller';
import { LAYOUT_LIBRARY_GROUPS, libraryItems, type LayoutLibraryGroup } from '@/lib/layout-studio-library';
import { libraryEffect } from '@/lib/layout-studio-effects';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { isKitAsset, sceneOf, selectionSubjectIds } from '@/lib/layout-view-host';

import { STUDIO_FIELD_STYLE, STUDIO_LIST_STYLE, STUDIO_SECTION_STYLE, STUDIO_SELECTED_ROW_STYLE } from './layout-studio-styles';
import LayoutInspector from './LayoutInspector';
import LayoutLightCard from './LayoutLightCard';
import LayoutLookCard from './LayoutLookCard';
import { STUDIO_ROW_CLASS } from './LayoutSceneOutline';
import LayoutStageFields from './LayoutStageFields';
import { StudioField, StudioSectionTitle, StudioSelect } from './LayoutStudioFields';

const GROUP_OPTIONS = LAYOUT_LIBRARY_GROUPS.map((group) => ({ value: group, label: LAYOUT_STUDIO_WORDS.library.groups[group] }));

/**
 * What can be put in the scene. A set is chosen and replaces the scene's set. Anything else is
 * picked up as a tool and put down by a click on the ground, or, for someone not aiming a pointer
 * at a 3D canvas, by the button that adds it in the middle of the view.
 */
function LayoutLibrary() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const [group, setGroup] = useState<LayoutLibraryGroup>('people');
  const [search, setSearch] = useState('');
  const armed = useLayoutStudio((state) => (state.tool?.kind === 'place' ? state.tool.assetId : null));
  const kit = useLayoutStudio((state) => sceneOf(state)?.entities.find((entity) => isKitAsset(entity.assetId))?.assetId ?? 'none');
  const words = LAYOUT_STUDIO_WORDS.library;
  const effect = armed === null ? null : libraryEffect(armed);
  // An effect can go on the one subject that is selected, and follows them.
  const host = useLayoutStudio((state) => {
    const ids = selectionSubjectIds(state.selection);
    return ids.length === 1 && !isKitAsset(sceneOf(state)?.entities.find((entity) => entity.id === ids[0])?.assetId) ? ids[0]! : null;
  });
  const hostName = useLayoutStudio((state) => (host === null ? '' : subjectName(sceneOf(state), host)));
  const items = libraryItems(group, search);
  const sets = group === 'sets';

  const press = (assetId: string) => {
    if (sets) controller.setSet(assetId);
    // Weather is all round the camera, and an aura is somebody's: there is no ground to press for either.
    else if (libraryEffect(assetId)?.weather || libraryEffect(assetId)?.onSomebody) controller.place(assetId);
    else store.setState({ tool: armed === assetId ? null : { kind: 'place', assetId } });
  };

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{words.title}</StudioSectionTitle>
      <div style={STUDIO_SECTION_STYLE}>
        <StudioSelect
          label={words.group}
          value={group}
          options={GROUP_OPTIONS}
          onChange={(value) => setGroup(value as LayoutLibraryGroup)}
          dataName="library-group"
        />
        <StudioField label={words.search}>
          {(id) => (
            <input
              id={id}
              type="search"
              value={search}
              className="ui-focus-ring"
              style={STUDIO_FIELD_STYLE}
              data-layout-studio-field="library-search"
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          )}
        </StudioField>
      </div>
      <ul className="flex flex-col gap-1" style={STUDIO_LIST_STYLE} data-layout-studio-library>
        {sets && search === '' ? (
          <li>
            <button
              type="button"
              className={STUDIO_ROW_CLASS}
              aria-pressed={kit === 'none'}
              style={kit === 'none' ? STUDIO_SELECTED_ROW_STYLE : undefined}
              onClick={() => press('none')}
            >
              <Text as="span" variant="label" className="min-w-0 flex-1 truncate">
                {words.noSet}
              </Text>
            </button>
          </li>
        ) : null}
        {items.map((item) => {
          const on = sets ? kit === item.assetId : armed === item.assetId;
          return (
            <li key={item.assetId}>
              <button
                type="button"
                className={STUDIO_ROW_CLASS}
                aria-pressed={on}
                style={on ? STUDIO_SELECTED_ROW_STYLE : undefined}
                data-asset={item.assetId}
                onClick={() => press(item.assetId)}
              >
                <Text as="span" variant="label" className="min-w-0 flex-1 truncate">
                  {item.name}
                </Text>
              </button>
            </li>
          );
        })}
      </ul>
      {sets ? <LayoutStageFields /> : null}
      {/* Always there, so a screen reader hears it when a search comes to nothing. */}
      <div role="status" data-layout-studio-library-empty>
        {items.length === 0 ? (
          <Text variant="bodySm" className="px-3 pb-2 pt-1">
            {words.none}
          </Text>
        ) : null}
      </div>
      {armed ? (
        <div style={STUDIO_SECTION_STYLE} data-layout-studio-armed>
          <Text variant="bodySm">{words.armed(assetName(armed))}</Text>
          {effect && host !== null ? (
            <Button
              variant="secondary"
              onClick={() => {
                controller.placeEffect(effect.id, { entityId: host });
                store.setState({ tool: null });
              }}
            >
              {words.putOn(hostName)}
            </Button>
          ) : null}
          <Button
            variant="primary"
            onClick={() => {
              controller.place(armed);
              store.setState({ tool: null });
            }}
          >
            {words.placeInView}
          </Button>
          <Button variant="ghost" onClick={() => store.setState({ tool: null })}>
            {words.cancel}
          </Button>
        </div>
      ) : null}
    </Surface>
  );
}

/** The Stage step: what is in the scene, where, in what light, and how it is to look when finished. */
export default function LayoutStagePanel() {
  return (
    <>
      <LayoutInspector />
      <LayoutLibrary />
      <LayoutLightCard />
      <LayoutLookCard />
    </>
  );
}
