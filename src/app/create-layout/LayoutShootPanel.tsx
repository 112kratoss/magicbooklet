'use client';

import { useState } from 'react';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { LAYOUT_ASPECT_IDS, LAYOUT_GAIT_IDS, LAYOUT_SHOT_SIZE_IDS, LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { subjectName } from '@/lib/layout-studio-controller';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import {
  CAMERA_LANE_ID,
  isKitAsset,
  sceneOf,
  selectionIsCamera,
  selectionSubjectIds,
  shotOf,
  takeOf,
} from '@/lib/layout-view-host';
import { LENS_SET, SHOT_SIZES } from '@/vendor/blockout/engine/camera';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';
import type { AspectId, GaitId, ShotSizeId } from '@/vendor/blockout/engine/types';

import { STUDIO_FIELD_WITH_BUTTON_STYLE, STUDIO_PAIR_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSectionTitle, StudioSelect } from './LayoutStudioFields';

const ASPECT_OPTIONS = LAYOUT_ASPECT_IDS.map((aspect) => ({ value: aspect, label: aspect }));
const LENS_OPTIONS = LENS_SET.map((mm) => ({ value: String(mm), label: LAYOUT_STUDIO_WORDS.shoot.lensValue(mm) }));
const SIZE_OPTIONS = LAYOUT_SHOT_SIZE_IDS.map((size) => ({ value: size, label: SHOT_SIZES[size].name }));
const MOVE_OPTIONS = CAMERA_MOVE_PRESETS.map((move) => ({ value: move.id, label: move.name, group: move.category }));
const MOTION_OPTIONS = MOTION_PRESETS.map((motion) => ({ value: motion.id, label: motion.name, group: motion.category }));
const GAIT_OPTIONS = LAYOUT_GAIT_IDS.map((gait) => ({ value: gait, label: GAITS[gait].name }));

/** A choice and the button that applies it: a list that acted on every arrow key would fill the undo list. */
function ChooseAndApply({
  label,
  options,
  onApply,
  dataName,
}: {
  label: string;
  options: readonly { value: string; label: string; group?: string }[];
  onApply: (value: string, label: string) => void;
  dataName: string;
}) {
  const [value, setValue] = useState('');
  const words = LAYOUT_STUDIO_WORDS.shoot;
  return (
    <div style={STUDIO_FIELD_WITH_BUTTON_STYLE}>
      <StudioSelect label={label} value={value} options={options} placeholder={words.choose} onChange={setValue} dataName={dataName} />
      <Button
        variant="secondary"
        disabled={value === ''}
        onClick={() => {
          const chosen = options.find((option) => option.value === value);
          if (chosen) onApply(chosen.value, chosen.label);
        }}
      >
        {words.apply}
      </Button>
    </div>
  );
}

/** The Shoot step: how long the shot is, where the camera is and how it moves, and who moves when. */
export default function LayoutShootPanel() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const words = LAYOUT_STUDIO_WORDS.shoot;
  const duration = useLayoutStudio((state) => shotOf(state)?.duration ?? 0);
  const aspect = useLayoutStudio((state) => shotOf(state)?.aspect ?? '16:9');
  const lens = useLayoutStudio((state) => shotOf(state)?.camera.marks[0]?.focalLength ?? 0);
  // A move that zooms gives its keys different lenses, and choosing one lens sets them all.
  const lensVaries = useLayoutStudio((state) => new Set(shotOf(state)?.camera.marks.map((key) => key.focalLength)).size > 1);
  const markTool = useLayoutStudio((state) => state.tool?.kind === 'mark');
  const selection = useLayoutStudio((state) => state.selection);
  const cameraSelected = selectionIsCamera(selection);
  // The one subject the movement controls are about, by id and by name: two strings, so the panel
  // is not drawn again by an edit that changes neither.
  const subjectId = useLayoutStudio((state) => {
    const scene = sceneOf(state);
    return selectionSubjectIds(state.selection).find((id) => !isKitAsset(scene?.entities.find((entity) => entity.id === id)?.assetId)) ?? null;
  });
  const subjectLabel = useLayoutStudio((state) => {
    const scene = sceneOf(state);
    const id = selectionSubjectIds(state.selection).find((candidate) => !isKitAsset(scene?.entities.find((entity) => entity.id === candidate)?.assetId));
    return id ? subjectName(scene, id) : null;
  });
  const isPerson = useLayoutStudio((state) => {
    const scene = sceneOf(state);
    return selectionSubjectIds(state.selection).some((id) => scene?.entities.find((entity) => entity.id === id)?.assetId.startsWith('person.'));
  });
  const framed = useLayoutStudio((state) => {
    const scene = sceneOf(state);
    const subjects = (scene?.entities ?? []).filter((entity) => !isKitAsset(entity.assetId));
    const chosen = selectionSubjectIds(state.selection).find((id) => subjects.some((entity) => entity.id === id));
    const id = chosen ?? (subjects.find((entity) => entity.label) ?? subjects[0])?.id;
    return id ? subjectName(scene, id) : null;
  });
  // The selected mark, as the few values its fields show.
  const markTime = useLayoutStudio((state) => {
    if (state.selection?.kind !== 'mark') return null;
    const { entityId, markId } = state.selection;
    const marks =
      entityId === CAMERA_LANE_ID ? shotOf(state)?.camera.marks : takeOf(state)?.tracks.find((track) => track.entityId === entityId)?.marks;
    return marks?.find((mark) => mark.id === markId)?.time ?? null;
  });
  const markGait = useLayoutStudio((state) => {
    if (state.selection?.kind !== 'mark' || state.selection.entityId === CAMERA_LANE_ID) return null;
    const { entityId, markId } = state.selection;
    return takeOf(state)?.tracks.find((track) => track.entityId === entityId)?.marks.find((mark) => mark.id === markId)?.gait ?? null;
  });
  const mark = selection?.kind === 'mark' && markTime !== null ? selection : null;

  return (
    <>
      {/* First, under the outline: it is what the press on the lane was for. */}
      {mark ? (
        <Surface variant="panel" padding="sm" className="rounded-3xl">
          <StudioSectionTitle>{mark.entityId === CAMERA_LANE_ID ? words.keyTitle : words.markTitle}</StudioSectionTitle>
          <div style={STUDIO_SECTION_STYLE} data-layout-studio-mark>
            <StudioNumberField
              label={words.markTime}
              value={markTime ?? 0}
              min={0}
              max={duration}
              step={0.1}
              onCommit={(time) => controller.updateMark(mark.entityId, mark.markId, { time })}
              dataName="mark-time"
            />
            {markGait ? (
              <StudioSelect
                label={words.markGait}
                value={markGait}
                options={GAIT_OPTIONS}
                onChange={(value) => controller.updateMark(mark.entityId, mark.markId, { gait: value as GaitId })}
                dataName="mark-gait"
              />
            ) : null}
            <Button variant="ghost" onClick={() => controller.removeMark(mark.entityId, mark.markId)}>
              {mark.entityId === CAMERA_LANE_ID ? words.removeKey : words.removeMark}
            </Button>
          </div>
        </Surface>
      ) : null}
      <Surface variant="panel" padding="sm" className="rounded-3xl">
        <StudioSectionTitle>{words.shotTitle}</StudioSectionTitle>
        <div style={STUDIO_SECTION_STYLE} data-layout-studio-shot>
          <div style={STUDIO_PAIR_STYLE}>
            <StudioNumberField
              label={words.length}
              value={duration}
              min={LAYOUT_LIMITS.shotDurationMinS}
              max={LAYOUT_LIMITS.shotDurationMaxS}
              step={0.5}
              onCommit={(durationS) => controller.setShot({ durationS })}
              dataName="length"
            />
            <StudioSelect
              label={words.shape}
              value={aspect}
              options={ASPECT_OPTIONS}
              onChange={(value) => controller.setShot({ aspect: value as AspectId })}
              dataName="shape"
            />
          </div>
        </div>
      </Surface>

      <Surface variant="panel" padding="sm" className="rounded-3xl">
        <StudioSectionTitle>{words.cameraTitle}</StudioSectionTitle>
        <div style={STUDIO_SECTION_STYLE} data-layout-studio-camera>
          <StudioSelect
            label={words.lens}
            value={LENS_SET.includes(lens) ? String(lens) : ''}
            options={LENS_OPTIONS}
            // A shot with no camera key has no lens yet, and a lens outside the set is named as it is:
            // either way the list says so, and does not show its first lens as if it were set.
            placeholder={LENS_SET.includes(lens) ? undefined : lens > 0 ? words.lensValue(Math.round(lens)) : words.lensNone}
            onChange={(value) => {
              if (value !== '') controller.setLens(Number(value));
            }}
            dataName="lens"
          />
          {lensVaries ? <Text variant="bodySm">{words.lensSetsAll}</Text> : null}
          {framed ? <Text variant="bodySm">{words.frameOf(framed)}</Text> : null}
          <ChooseAndApply label={words.frame} options={SIZE_OPTIONS} onApply={(value) => controller.frameSubject(value as ShotSizeId)} dataName="frame" />
          <ChooseAndApply label={words.cameraMove} options={MOVE_OPTIONS} onApply={(value, label) => controller.applyCameraMove(value, label)} dataName="camera-move" />
          <Button variant="secondary" onClick={() => controller.setCameraHere()}>
            {words.cameraHere}
          </Button>
        </div>
      </Surface>

      <Surface variant="panel" padding="sm" className="rounded-3xl">
        <StudioSectionTitle>{words.subjectTitle}</StudioSectionTitle>
        <div style={STUDIO_SECTION_STYLE} data-layout-studio-movement>
          {subjectId || cameraSelected ? (
            <>
              <Text variant="bodySm">{cameraSelected ? LAYOUT_STUDIO_WORDS.outline.camera : subjectLabel}</Text>
              <Button variant="primary" onClick={() => controller.addMarkHere()}>
                {cameraSelected ? words.addKey : words.addMark}
              </Button>
              {/* The tool reads the selection as the view does: a subject or the camera, not a mark. */}
              <Button
                variant={markTool ? 'accent' : 'secondary'}
                ariaLabel={words.markTool}
                onClick={() => {
                  const state = store.getState();
                  const held = state.selection;
                  store.setState({
                    tool: markTool ? null : { kind: 'mark' },
                    selection:
                      held?.kind === 'mark'
                        ? held.entityId === CAMERA_LANE_ID
                          ? { kind: 'camera' }
                          : { kind: 'entity', entityId: held.entityId }
                        : held,
                  });
                }}
              >
                {words.markTool}
              </Button>
              {isPerson ? (
                <ChooseAndApply label={words.motion} options={MOTION_OPTIONS} onApply={(value, label) => controller.applyMotion(value, label)} dataName="motion" />
              ) : null}
            </>
          ) : (
            <Text variant="bodySm">{words.needsSubject}</Text>
          )}
        </div>
      </Surface>

    </>
  );
}
