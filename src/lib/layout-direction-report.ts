/**
 * What the shot report says of a scene's light and of what is heard in a shot, a line each:
 * `LIGHT: night; main cool from back_left 25° up` and `AUDIO: 0-8s sound "steady rain"`. Neither is
 * there for a layout that has no light or sound of its own.
 */

import { cueReportLine, cuesInWords } from './layout-cues';
import { layoutLightFacts, lightReportLine } from './layout-light';
import type { LayoutReportLine, LayoutReportLines } from './layout-report-lines';

export const directionReportLines: LayoutReportLines = ({ scene, shot, evaluator }) => {
  const names = new Map(scene.entities.map((entity) => [entity.id, entity.label?.text ?? entity.id]));
  const calls = (id: string): string => names.get(id) ?? id;
  const first = evaluator.evaluate(0);
  const light = lightReportLine(
    layoutLightFacts({
      environment: scene.environment,
      first: first.camera,
      last: evaluator.evaluate(shot.duration).camera,
      stateOf: (id) => first.entities.find((state) => state.entityId === id),
      names: new Map(scene.entities.filter((entity) => entity.label).map((entity) => [entity.id, calls(entity.id)])),
      nameOf: calls,
    }),
  );
  const cues = shot.cues ?? [];
  const audio = cueReportLine(cues, shot.duration, calls);
  const lines: LayoutReportLine[] = [];
  if (light) lines.push({ name: 'LIGHT', says: light });
  if (audio) lines.push({ name: 'AUDIO', says: audio, whole: cuesInWords(cues, shot.duration, calls) });
  return lines;
};
