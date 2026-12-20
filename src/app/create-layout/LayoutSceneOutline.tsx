'use client';

import { Box, Mountain, PersonStanding, Video } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import { useLayoutStudioStore, useLayoutStudio } from '@/lib/use-layout-studio';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { isKitAsset, sceneOf, selectionIsCamera, selectionSubjectIds, type ViewSelection } from '@/lib/layout-view-host';

import { STUDIO_SELECTED_ROW_STYLE } from './layout-studio-styles';
import { StudioSectionTitle } from './LayoutStudioFields';

export const STUDIO_ROW_CLASS =
  'ui-focus-ring flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-[var(--ui-surface-2)]';

function OutlineRow({
  selected,
  onPress,
  icon,
  swatch,
  name,
}: {
  selected: boolean;
  onPress: () => void;
  icon: React.ReactNode;
  swatch?: string;
  name: string;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onPress}
        className={STUDIO_ROW_CLASS}
        style={selected ? STUDIO_SELECTED_ROW_STYLE : undefined}
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--ui-text-muted)]" aria-hidden>
          {icon}
        </span>
        <Text as="span" variant="label" className="min-w-0 flex-1 truncate">
          {name}
        </Text>
        {swatch ? <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: swatch }} aria-hidden /> : null}
      </button>
    </li>
  );
}

/**
 * Everything in the scene as a list: the way to select a subject or the camera without aiming a
 * pointer at a 3D canvas, and the way a screen reader learns what the scene holds.
 */
export default function LayoutSceneOutline() {
  const store = useLayoutStudioStore();
  const entities = useLayoutStudio((state) => sceneOf(state)?.entities);
  const selection = useLayoutStudio((state) => state.selection);
  const selectedIds = selectionSubjectIds(selection);
  const cameraSelected = selectionIsCamera(selection);

  const select = (next: Exclude<ViewSelection, null>, isSelected: boolean) => {
    store.setState({ selection: isSelected ? null : next });
  };

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{LAYOUT_STUDIO_WORDS.outline.title}</StudioSectionTitle>
      <ul className="flex flex-col gap-1" data-layout-studio-outline>
        {(entities ?? []).map((entity) => {
          const selected = selectedIds.includes(entity.id);
          const icon = isKitAsset(entity.assetId) ? (
            <Mountain className="h-4 w-4" />
          ) : entity.assetId.startsWith('person.') ? (
            <PersonStanding className="h-4 w-4" />
          ) : (
            <Box className="h-4 w-4" />
          );
          return (
            <OutlineRow
              key={entity.id}
              selected={selected}
              onPress={() => select({ kind: 'entity', entityId: entity.id }, selected)}
              icon={icon}
              swatch={entity.label?.color}
              name={entity.label?.text || entity.name}
            />
          );
        })}
        <OutlineRow
          selected={cameraSelected}
          onPress={() => select({ kind: 'camera' }, cameraSelected)}
          icon={<Video className="h-4 w-4" />}
          name={LAYOUT_STUDIO_WORDS.outline.camera}
        />
      </ul>
    </Surface>
  );
}
