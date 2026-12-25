'use client';

import { useId } from 'react';
import { Box, Eye, EyeOff, Mountain, PersonStanding, Sparkles, Video } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import { EFFECT_FAMILIES, effectFamily } from '@/lib/layout-effects';
import { effectName } from '@/lib/layout-studio-effects';
import { selectionAfterPick } from '@/lib/layout-studio-store';
import { useLayoutStudioStore, useLayoutStudio } from '@/lib/use-layout-studio';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { isKitAsset, sceneOf, selectionIsCamera, selectionSubjectIds, type ViewSelection } from '@/lib/layout-view-host';

import { STUDIO_EYE_STYLE, STUDIO_HIDDEN_ROW_STYLE, STUDIO_SELECTED_ROW_STYLE } from './layout-studio-styles';
import { StudioSectionTitle } from './LayoutStudioFields';

export const STUDIO_ROW_CLASS =
  'ui-focus-ring flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-[var(--ui-surface-2)]';

// As a row is, less its width: the hover and the focus ring are the row's own.
const EYE_CLASS = 'ui-focus-ring flex items-center justify-center rounded-2xl hover:bg-[var(--ui-surface-2)]';

function OutlineRow({
  selected,
  onPress,
  icon,
  swatch,
  name,
  hidden,
  onToggleHidden,
}: {
  selected: boolean;
  /** `additive` is a press with Shift, Ctrl or Cmd: it adds the row to the selection or takes it out. */
  onPress: (additive: boolean) => void;
  icon: React.ReactNode;
  swatch?: string;
  name: string;
  /** Whether the subject is out of sight in the free view. Left out for a row with no eye: the set, the camera. */
  hidden?: boolean;
  onToggleHidden?: () => void;
}) {
  const nameId = useId();
  const words = LAYOUT_STUDIO_WORDS.outline;
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        aria-pressed={selected}
        onClick={(event) => onPress(event.shiftKey || event.ctrlKey || event.metaKey)}
        className={`${STUDIO_ROW_CLASS} min-w-0`}
        // A subject that is out of sight is not selected: it left the selection as it went.
        style={selected ? STUDIO_SELECTED_ROW_STYLE : hidden ? STUDIO_HIDDEN_ROW_STYLE : undefined}
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--ui-text-muted)]" aria-hidden>
          {icon}
        </span>
        <Text as="span" variant="label" id={nameId} className="min-w-0 flex-1 truncate">
          {name}
        </Text>
        {swatch ? <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: swatch }} aria-hidden /> : null}
      </button>
      {onToggleHidden ? (
        // Named for what it does and described by the row's name: a name of its own that held the
        // subject's would make two buttons answer to "KENJI".
        // Its name says what a press does, so it carries no pressed state beside it.
        <button
          type="button"
          aria-label={hidden ? words.show : words.hide}
          aria-describedby={nameId}
          title={hidden ? words.show : words.hide}
          onClick={onToggleHidden}
          className={EYE_CLASS}
          style={STUDIO_EYE_STYLE}
          data-layout-studio-eye={hidden ? 'hidden' : 'shown'}
        >
          {hidden ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      ) : null}
    </li>
  );
}

/**
 * Everything in the scene as a list: the way to select a subject or the camera without aiming a
 * pointer at a 3D canvas, and the way a screen reader learns what the scene holds.
 */
export default function LayoutSceneOutline() {
  const store = useLayoutStudioStore();
  const scene = useLayoutStudio(sceneOf);
  const entities = scene?.entities;
  const selection = useLayoutStudio((state) => state.selection);
  const hidden = useLayoutStudio((state) => state.hidden);
  const selectedIds = selectionSubjectIds(selection);
  const cameraSelected = selectionIsCamera(selection);

  /** A press on a subject's row: alone it selects the subject or lets it go; with Shift, Ctrl or Cmd it joins or leaves the selection. */
  const pressSubject = (entityId: string, isSelected: boolean, additive: boolean) => {
    const state = store.getState();
    // A subject picked from the list is one to work on: it comes back into sight.
    const shown = state.hidden.includes(entityId) ? { hidden: state.hidden.filter((id) => id !== entityId) } : {};
    if (additive) store.setState({ ...shown, selection: selectionAfterPick(state.selection, { kind: 'entity', entityId }, true) });
    else store.setState({ ...shown, selection: isSelected ? null : { kind: 'entity', entityId } });
  };
  const toggleHidden = (entityId: string) => {
    const state = store.getState();
    if (state.hidden.includes(entityId)) return store.setState({ hidden: state.hidden.filter((id) => id !== entityId) });
    // What goes out of sight leaves the selection: nothing can be done to what cannot be seen.
    const held = selectionSubjectIds(state.selection);
    const left = held.filter((id) => id !== entityId);
    const next: ViewSelection = !held.includes(entityId)
      ? state.selection
      : left.length === 0
        ? null
        : left.length === 1
          ? { kind: 'entity', entityId: left[0] }
          : { kind: 'entities', entityIds: left };
    store.setState({ hidden: [...state.hidden, entityId], selection: next });
  };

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
              onPress={(additive) => pressSubject(entity.id, selected, additive)}
              icon={icon}
              swatch={entity.label?.color}
              name={entity.label?.text || entity.name}
              // The set is the place: it is never put out of sight.
              {...(isKitAsset(entity.assetId) ? {} : { hidden: hidden.includes(entity.id), onToggleHidden: () => toggleHidden(entity.id) })}
            />
          );
        })}
        {(scene?.effects ?? []).map((effect) => {
          const selected = selection?.kind === 'effect' && selection.effectId === effect.id;
          return (
            <OutlineRow
              key={effect.id}
              selected={selected}
              onPress={() => select({ kind: 'effect', effectId: effect.id }, selected)}
              icon={<Sparkles className="h-4 w-4" />}
              swatch={EFFECT_FAMILIES[effectFamily(effect)].colour}
              name={effectName(scene, effect.id)}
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
