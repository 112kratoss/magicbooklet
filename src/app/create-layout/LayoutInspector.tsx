'use client';

import { Button, SegmentedControl, Surface, Text, type SegmentedControlOption } from '@/components/DesignSystem';
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { hasFace } from '@/lib/layout-face';
import { isLayoutShape, layoutHeightRange, shapeSize } from '@/lib/layout-entity-size';
import { isLayoutCrowd } from '@/lib/layout-crowd';
import { isLayoutStage } from '@/lib/layout-stages';
import { layoutEntityPlace } from '@/lib/layout-ops';
import { degrees } from '@/lib/layout-studio-controller';
import { presenceFields, selectedEffect } from '@/lib/layout-studio-effects';
import { shotDuration } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { LAYOUT_SUBJECT_COLOURS } from '@/lib/layout-subject-colours';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { isKitAsset, sceneOf, selectionSubjectIds } from '@/lib/layout-view-host';
import { entityHeight } from '@/vendor/blockout/engine/assets';

import {
  STUDIO_PAIR_STYLE,
  STUDIO_SECTION_STYLE,
  STUDIO_SWATCH_GRID_STYLE,
  STUDIO_SWATCH_ON_STYLE,
  STUDIO_SWATCH_STYLE,
} from './layout-studio-styles';
import LayoutEffectInspector from './LayoutEffectInspector';
import LayoutFaceFields from './LayoutFaceFields';
import LayoutCrowdFields from './LayoutCrowdFields';
import LayoutStageFields from './LayoutStageFields';
import { StudioField, StudioNumberField, StudioSectionTitle, useHeldField } from './LayoutStudioFields';

type Gizmo = 'translate' | 'rotate';

const GIZMO_OPTIONS: readonly SegmentedControlOption<Gizmo>[] = [
  { value: 'translate', label: LAYOUT_STUDIO_WORDS.inspector.move },
  { value: 'rotate', label: LAYOUT_STUDIO_WORDS.inspector.turn },
];

const SLIDER_STYLE = { accentColor: 'var(--ui-primary)', width: '100%' } as const;

/**
 * The one selected subject, as fields: every change a drag in the view can make, and the name and
 * colour a drag cannot, made without aiming a pointer at a 3D canvas.
 */
export default function LayoutInspector() {
  const store = useLayoutStudioStore();
  const { controller } = useLayoutStudioActions();
  const count = useLayoutStudio((state) => selectionSubjectIds(state.selection).length);
  const entity = useLayoutStudio((state) => {
    const ids = selectionSubjectIds(state.selection);
    return ids.length === 1 ? (sceneOf(state)?.entities.find((candidate) => candidate.id === ids[0]) ?? null) : null;
  });
  const scene = useLayoutStudio(sceneOf);
  const effect = useLayoutStudio(selectedEffect);
  const duration = useLayoutStudio(shotDuration);
  const gizmo = useLayoutStudio((state) => state.gizmo);
  const words = LAYOUT_STUDIO_WORDS.inspector;
  const held = useHeldField();

  let body: React.ReactNode;
  if (effect) {
    body = <LayoutEffectInspector effect={effect} />;
  } else if (!entity) {
    body = <Text variant="bodySm">{count > 1 ? words.several(count) : words.nothing}</Text>;
  } else if (isKitAsset(entity.assetId)) {
    body = isLayoutStage(entity.assetId) ? <LayoutStageFields /> : <Text variant="bodySm">{words.set}</Text>;
  } else {
    const id = entity.id;
    const labelText = entity.label?.text ?? '';
    // Where it is placed, which for what rides something is its seat: the place the view draws
    // it at and a typed number moves it from, whatever an older layout stored for it.
    const place = scene ? layoutEntityPlace(scene, entity) : { position: entity.transform.position, rotationY: entity.transform.rotationY };
    const facing = Math.round(degrees(place.rotationY));
    const there = presenceFields(entity.presence, duration);
    body = (
      <>
        <StudioField label={words.name}>
          {(fieldId) => (
            <input
              // Keyed by what it shows: an undo, or a name given elsewhere, puts the new words in it.
              key={`${id}:${labelText}`}
              id={fieldId}
              type="text"
              defaultValue={labelText}
              placeholder={words.namePlaceholder}
              maxLength={40}
              className="ui-focus-ring"
              {...held}
              data-layout-studio-field="name"
              onKeyDown={(event) => {
                // Not the Enter that accepts an input method's conversion: that one belongs to the
                // name being typed, and leaving the field then saved half of it and gave the next
                // letters to the studio's keys.
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) event.currentTarget.blur();
              }}
              onBlur={(event) => {
                const field = event.currentTarget;
                const typed = field.value.trim();
                if (typed !== labelText) controller.setLabel(id, typed || null);
                // As a number field does: back to what the layout holds, in case it was turned down.
                field.value = labelText;
              }}
            />
          )}
        </StudioField>
        <div role="radiogroup" aria-label={words.colour} style={STUDIO_SWATCH_GRID_STYLE} data-layout-studio-colours>
          {LAYOUT_SUBJECT_COLOURS.map((colour) => {
            const on = entity.label?.color?.toLowerCase() === colour.hex.toLowerCase();
            return (
              <button
                key={colour.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={words.colours[colour.id] ?? colour.id}
                title={words.colours[colour.id] ?? colour.id}
                className="ui-focus-ring flex items-center justify-center"
                style={on ? STUDIO_SWATCH_ON_STYLE : STUDIO_SWATCH_STYLE}
                data-colour={colour.id}
                onClick={() => controller.setColour(id, colour.hex)}
              >
                <span className="h-5 w-5 rounded-full" style={{ backgroundColor: colour.hex }} aria-hidden />
              </button>
            );
          })}
        </div>
        {/* Keyed by whose it is: an expression chosen for one is not left chosen for the next. */}
        {entity.assetId.startsWith('person.') ? <LayoutFaceFields key={id} entityId={id} given={hasFace(entity.assetId)} /> : null}
        {/* One under the other: side by side their labels wrap in a column this narrow. */}
        <>
          <StudioNumberField
            label={words.x}
            value={place.position.x}
            step={0.1}
            onCommit={(x) => controller.moveEntity(id, { x })}
            dataName="x"
          />
          <StudioNumberField
            label={words.z}
            value={place.position.z}
            step={0.1}
            onCommit={(z) => controller.moveEntity(id, { z })}
            dataName="z"
          />
          <StudioNumberField
            label={words.y}
            value={place.position.y}
            min={0}
            step={0.1}
            onCommit={(y) => controller.moveEntity(id, { y: Math.max(0, y) })}
            dataName="y"
          />
        </>
        <StudioField label={words.facing}>
          {(fieldId) => (
            <input
              id={fieldId}
              type="range"
              min={-180}
              max={180}
              // One degree a step, so a heading set by a drag in the view is shown as it is.
              step={1}
              value={facing}
              aria-valuetext={words.facingValue(facing)}
              className="ui-focus-ring h-12 cursor-pointer rounded-full"
              style={SLIDER_STYLE}
              data-layout-studio-field="facing"
              // Every step of a drag is drawn, and the whole drag is one undo.
              onChange={(event) => controller.moveEntity(id, { headingDeg: Number(event.currentTarget.value) }, true)}
              // A drag let go outside the slider sends the slider no pointerup, so its end is heard
              // on the window: the next drag is then a step of its own, not more of this one.
              onPointerDown={() => {
                const end = () => {
                  controller.endLive();
                  window.removeEventListener('pointerup', end);
                  window.removeEventListener('pointercancel', end);
                };
                window.addEventListener('pointerup', end);
                window.addEventListener('pointercancel', end);
              }}
              onPointerUp={() => controller.endLive()}
              onKeyUp={() => controller.endLive()}
              onBlur={() => controller.endLive()}
            />
          )}
        </StudioField>
        <StudioNumberField
          label={words.facingDegrees}
          value={facing}
          min={-180}
          max={180}
          step={1}
          onCommit={(headingDeg) => controller.moveEntity(id, { headingDeg: Math.min(180, Math.max(-180, headingDeg)) })}
          dataName="facing-degrees"
        />
        {isLayoutCrowd(entity) ? (
          <LayoutCrowdFields entity={entity} />
        ) : (
          <>
            <StudioNumberField
              label={words.size}
              value={entity.transform.scale}
              min={LAYOUT_LIMITS.scaleMin}
              max={LAYOUT_LIMITS.scaleMax}
              step={0.1}
              onCommit={(scale) => controller.moveEntity(id, { scale })}
              dataName="size"
            />
            {isLayoutShape(entity.assetId) ? (
              <div style={STUDIO_PAIR_STYLE}>
                {(['x', 'y', 'z'] as const).map((side) => (
                  <StudioNumberField
                    key={side}
                    label={{ x: words.widthM, y: words.heightM, z: words.lengthM }[side]}
                    value={shapeSize(entity)[side]}
                    min={LAYOUT_LIMITS.sizeMinM}
                    max={side === 'y' ? LAYOUT_LIMITS.sizeMaxTallM : LAYOUT_LIMITS.sizeMaxM}
                    step={0.1}
                    onCommit={(metres) => controller.moveEntity(id, { size: { [side]: metres } })}
                    dataName={`size-${side}`}
                  />
                ))}
              </div>
            ) : (
              <StudioNumberField
                label={words.heightM}
                value={Math.round(entityHeight(entity.assetId, entity.transform.scale, entity.params) * 1000) / 1000}
                min={layoutHeightRange(entity).least}
                max={layoutHeightRange(entity).most}
                step={0.1}
                onCommit={(heightM) => controller.moveEntity(id, { heightM })}
                dataName="height-m"
              />
            )}
          </>
        )}
        {there ? (
          <>
            <StudioNumberField
              label={words.appears}
              value={there.appears}
              min={0}
              max={duration}
              step={0.1}
              onCommit={(appears) => controller.setPresence(id, { appears })}
              dataName="appears"
            />
            <StudioNumberField
              label={words.goes}
              value={there.goes}
              min={0}
              max={duration}
              step={0.1}
              onCommit={(goes) => controller.setPresence(id, { goes })}
              dataName="goes"
            />
            {there.fadeIn !== null ? (
              <StudioNumberField label={words.fadeIn} value={there.fadeIn} min={0} step={0.1} onCommit={(fadeIn) => controller.setPresence(id, { fadeIn })} dataName="fade-in" />
            ) : null}
            {there.fadeOut !== null ? (
              <StudioNumberField label={words.fadeOut} value={there.fadeOut} min={0} step={0.1} onCommit={(fadeOut) => controller.setPresence(id, { fadeOut })} dataName="fade-out" />
            ) : null}
          </>
        ) : (
          <>
            <Text variant="bodySm">{words.comesAndGoes(entity.presence?.length ?? 0)}</Text>
            <Button variant="secondary" onClick={() => controller.setPresence(id, null)}>
              {words.alwaysThere}
            </Button>
          </>
        )}
        <SegmentedControl<Gizmo>
          options={GIZMO_OPTIONS}
          value={gizmo}
          onChange={(value) => store.setState({ gizmo: value })}
          ariaLabel={words.gizmo}
          size="compact"
        />
        <Button variant="secondary" onClick={() => controller.snapToGround()}>
          {words.toGround}
        </Button>
        <div style={STUDIO_PAIR_STYLE}>
          <Button variant="secondary" onClick={() => controller.duplicateSelected()}>
            {words.duplicate}
          </Button>
          <Button variant="ghost" onClick={() => controller.removeSelected()}>
            {words.remove}
          </Button>
        </div>
      </>
    );
  }

  return (
    <Surface variant="panel" padding="sm" className="rounded-3xl">
      <StudioSectionTitle>{words.title}</StudioSectionTitle>
      <div style={STUDIO_SECTION_STYLE} data-layout-studio-inspector>
        {body}
      </div>
    </Surface>
  );
}
