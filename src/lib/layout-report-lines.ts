/**
 * What the shot report says of a feature beyond its subjects: `EFFECTS: smoke behind Ana, 2 to 5 s`.
 *
 * A shot's text has 1,500 characters for everything (`renderLayoutShot`), so a feature gives whole
 * lines, each of which can be left out: the report then names it, and an agent asks for it by that
 * name in `report_on`, as it asks for a subject by its id. The lines of what an edit has just
 * changed are the last to go. What is wrong with a feature is not a line but a problem or a warning.
 *
 * A feature adds its function here, under the name of its group in layout-op-groups.ts, or a name of
 * its own where its operations are in every message.
 */

import type { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import { faceReportLines, type ViewMeasures } from './layout-face-report';

import { directionReportLines } from './layout-direction-report';
import { effectReportLines, type LayoutShotEffect } from './layout-effects-report';

import { cameraMomentLines } from './layout-camera-report-lines';

export interface LayoutReportLine {
  /** Capitals, one word: what the line begins with, and what it is asked for by. */
  name: string;
  /** What it says after the name, on one line, of any length: a longer one is only left out sooner. */
  says: string;
  /** What it says when it is asked for by name, where there is more. */
  whole?: string;
}

export type LayoutReportLines = (shot: {
  scene: LayoutScene;
  shot: LayoutShot;
  evaluator: ShotEvaluator;
  measures: ViewMeasures;
  /** What the report's own walk through the shot found of its effects; left out where the scene has none. */
  effects?: readonly LayoutShotEffect[];
}) => readonly LayoutReportLine[];

export const LAYOUT_REPORT_LINES: Readonly<Record<string, LayoutReportLines>> = {
  direction: directionReportLines,
  face: faceReportLines,
  effects: ({ effects = [] }) => effectReportLines(effects),
  shake_and_focus: cameraMomentLines,
};
