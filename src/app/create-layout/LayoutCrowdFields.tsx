'use client';

import { CROWD_ARRANGEMENTS, CROWD_COUNT, CROWD_DOINGS, CROWD_SIDE_M, crowdOf, type CrowdArrangement, type CrowdDoing } from '@/lib/layout-crowd';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudioActions } from '@/lib/use-layout-studio';
import type { Entity } from '@/vendor/blockout/engine/types';

import { STUDIO_PAIR_STYLE } from './layout-studio-styles';
import { StudioNumberField, StudioSelect } from './LayoutStudioFields';

const WORDS = LAYOUT_STUDIO_WORDS.crowd;
const ARRANGEMENT_OPTIONS = CROWD_ARRANGEMENTS.map((value) => ({ value, label: WORDS.arrangements[value] }));
const DOING_OPTIONS = CROWD_DOINGS.map((value) => ({ value, label: WORDS.doings[value] }));

/** How many people a crowd is, how they stand, the room they take and what they do. */
export default function LayoutCrowdFields({ entity }: { entity: Entity }) {
  const { controller } = useLayoutStudioActions();
  const crowd = crowdOf(entity);
  if (!crowd) return null;
  const { id } = entity;
  return (
    <>
      <StudioNumberField
        label={WORDS.count}
        value={crowd.count}
        min={CROWD_COUNT.least}
        max={CROWD_COUNT.most}
        step={1}
        onCommit={(count) => controller.setCrowd(id, { count: Math.round(count) })}
        dataName="crowd-count"
      />
      <StudioSelect label={WORDS.arrangement} value={crowd.arrangement} options={ARRANGEMENT_OPTIONS} onChange={(value) => controller.setCrowd(id, { arrangement: value as CrowdArrangement })} dataName="crowd-arrangement" />
      <StudioSelect label={WORDS.doing} value={crowd.doing} options={DOING_OPTIONS} onChange={(value) => controller.setCrowd(id, { doing: value as CrowdDoing })} dataName="crowd-doing" />
      <div style={STUDIO_PAIR_STYLE}>
        <StudioNumberField label={WORDS.widthM} value={crowd.widthM} min={CROWD_SIDE_M.least} max={CROWD_SIDE_M.most} step={0.5} onCommit={(widthM) => controller.setCrowd(id, { widthM })} dataName="crowd-width" />
        <StudioNumberField label={WORDS.depthM} value={crowd.depthM} min={CROWD_SIDE_M.least} max={CROWD_SIDE_M.most} step={0.5} onCommit={(depthM) => controller.setCrowd(id, { depthM })} dataName="crowd-depth" />
      </div>
    </>
  );
}
