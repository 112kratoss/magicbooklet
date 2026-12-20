'use client';

import { Box, PersonStanding, Video } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import { useLayoutStudioStore, useLayoutStudio } from '@/lib/use-layout-studio';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { sceneOf, selectedEntityIds, type ViewSelection } from '@/lib/layout-view-host';

import { LAYOUT_STUDIO_SIDE_CLASS } from './layout-studio-frame';

const SELECTED_ROW_STYLE = { backgroundColor: 'var(--ui-primary-selected)' } as const;

const ROW_CLASS =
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
        className={ROW_CLASS}
        style={selected ? SELECTED_ROW_STYLE : undefined}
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
  const selectedIds = selectedEntityIds(selection);

  const select = (next: Exclude<ViewSelection, null>, isSelected: boolean) => {
    store.setState({ selection: isSelected ? null : next });
  };

  return (
    <Surface variant="panel" padding="sm" className={LAYOUT_STUDIO_SIDE_CLASS}>
      <Text as="h2" variant="label" className="px-3 pb-2 pt-1">
        {LAYOUT_STUDIO_WORDS.outline.title}
      </Text>
      <ul className="flex flex-col gap-1" data-layout-studio-outline>
        {(entities ?? []).map((entity) => {
          const selected = selectedIds.includes(entity.id);
          const isPerson = entity.assetId.startsWith('person.');
          return (
            <OutlineRow
              key={entity.id}
              selected={selected}
              onPress={() => select({ kind: 'entity', entityId: entity.id }, selected)}
              icon={isPerson ? <PersonStanding className="h-4 w-4" /> : <Box className="h-4 w-4" />}
              swatch={entity.label?.color}
              name={entity.label?.text || entity.name}
            />
          );
        })}
        <OutlineRow
          selected={selection?.kind === 'camera'}
          onPress={() => select({ kind: 'camera' }, selection?.kind === 'camera')}
          icon={<Video className="h-4 w-4" />}
          name={LAYOUT_STUDIO_WORDS.outline.camera}
        />
      </ul>
    </Surface>
  );
}
