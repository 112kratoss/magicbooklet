'use client';

import { LAYOUT_BACKDROPS, LAYOUT_CEILING_M, LAYOUT_STAGES, LAYOUT_SURFACES, stageOf, type LayoutBackdrop, type LayoutSurface } from '@/lib/layout-stages';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { isKitAsset, sceneOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_PAIR_STYLE, STUDIO_SECTION_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSelect } from './LayoutStudioFields';

const WORDS = LAYOUT_STUDIO_WORDS.stage;
const SURFACE_OPTIONS = LAYOUT_SURFACES.map((value) => ({ value, label: WORDS.surfaces[value] }));
const BACKDROP_OPTIONS = LAYOUT_BACKDROPS.map((value) => ({ value, label: WORDS.backdrops[value] }));

/** How large the scene's stage is, what it is made of and what stands beyond it. Nothing where the scene has a set of a fixed size, or none. */
export default function LayoutStageFields() {
  const { controller } = useLayoutStudioActions();
  const kit = useLayoutStudio((state) => sceneOf(state)?.entities.find((entity) => isKitAsset(entity.assetId)) ?? null);
  const stage = kit ? stageOf(kit) : null;
  if (!kit || !stage) return null;
  const { least, most } = LAYOUT_STAGES[kit.assetId]!;
  return (
    <div style={STUDIO_SECTION_STYLE} data-layout-studio-stage={kit.assetId}>
      <div style={STUDIO_PAIR_STYLE}>
        <StudioNumberField label={WORDS.widthM} value={stage.widthM} min={least} max={most} step={1} onCommit={(widthM) => controller.setStage({ widthM })} dataName="stage-width" />
        <StudioNumberField label={WORDS.depthM} value={stage.depthM} min={least} max={most} step={1} onCommit={(depthM) => controller.setStage({ depthM })} dataName="stage-depth" />
        {stage.heightM !== undefined ? (
          <StudioNumberField
            label={WORDS.heightM}
            value={stage.heightM}
            min={LAYOUT_CEILING_M.least}
            max={LAYOUT_CEILING_M.most}
            step={0.1}
            onCommit={(heightM) => controller.setStage({ heightM })}
            dataName="stage-height"
          />
        ) : null}
      </div>
      <StudioSelect label={WORDS.surface} value={stage.surface} options={SURFACE_OPTIONS} onChange={(value) => controller.setStage({ surface: value as LayoutSurface })} dataName="stage-surface" />
      {stage.backdrop !== undefined ? (
        <StudioSelect label={WORDS.backdrop} value={stage.backdrop} options={BACKDROP_OPTIONS} onChange={(value) => controller.setStage({ backdrop: value as LayoutBackdrop })} dataName="stage-backdrop" />
      ) : null}
    </div>
  );
}
