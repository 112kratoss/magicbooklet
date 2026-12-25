/**
 * What a shot shows of the faces performed in it: each beat with its time, and how the camera has
 * the face at that moment. A face is a small thing in a wide shot and nothing at all from behind,
 * and the picture is the only place that shows, so the report says it.
 */

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { entityHeight } from '@/vendor/blockout/engine/assets';
import type { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { CameraState, EntityState, ShotSizeId } from '@/vendor/blockout/engine/types';

import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import { fromHead, hasMannequinRig, headOf, stagedBody } from './layout-mannequin';
import type { LayoutReportLines } from './layout-report-lines';

/** How a face is had: a turned one still reads, one from behind or out of the frame does not. */
export type FaceSeen = 'front' | 'three-quarter' | 'profile' | 'behind' | 'out';

export interface LayoutShotFace {
  t: number;
  who: string;
  expression: string;
  /** Left out at full strength. */
  strength?: number;
  seen: FaceSeen;
  /** The shot size it is seen at, where it is in the frame. */
  size?: ShotSizeId;
}

/** The view's own measures, handed in: this module is read by the report and does not read it. */
export interface ViewMeasures {
  project(camera: CameraState, aspect: number, point: { x: number; y: number; z: number }): { x: number; y: number; depth: number };
  sizeOf(camera: CameraState, state: EntityState, heightM: number): ShotSizeId;
}

const DEG = 180 / Math.PI;
/** The middle of the head, as a share of a standing person's height. */
const HEAD_AT = 0.93;
/** Seen from this far above or below, degrees, a head is its crown or its chin. */
const ONLY_CROWN_OR_CHIN = 65;
/** Shot sizes at which a face is large enough to be read. */
const READABLE: ReadonlySet<ShotSizeId> = new Set<ShotSizeId>(['MS', 'MCU', 'CU', 'ECU']);

export const faceIsRead = (face: LayoutShotFace): boolean =>
  face.size !== undefined && READABLE.has(face.size) && face.seen !== 'behind' && face.seen !== 'out';

const facesOf = (scene: LayoutScene, shot: LayoutShot) =>
  (scene.blocking.find((take) => take.id === shot.blockingTakeId)?.tracks ?? []).flatMap((track) =>
    track.layers?.face?.length ? [{ id: track.entityId, beats: track.layers.face }] : [],
  );

/** The beats inside the shot, in time order. */
export function shotFaces(scene: LayoutScene, shot: LayoutShot, evaluator: ShotEvaluator, measures: ViewMeasures): LayoutShotFace[] {
  const found: LayoutShotFace[] = [];
  for (const { id, beats } of facesOf(scene, shot)) {
    const entity = scene.entities.find((candidate) => candidate.id === id);
    if (!entity || !hasMannequinRig(entity.assetId)) continue;
    const heightM = entityHeight(entity.assetId, entity.transform.scale, entity.params);
    for (const beat of beats) {
      if (beat.time > shot.duration + 1e-9) break;
      const { camera, entities } = evaluator.evaluate(beat.time);
      const state = entities.find((candidate) => candidate.entityId === id);
      if (!state) continue;
      // Where it is drawn: somebody knocked down has their face near the ground, and up.
      const body = stagedBody(entity, state);
      const head = headOf(body);
      const at = measures.project(camera, ASPECT_RATIOS[shot.aspect], head);
      const inFrame = at.depth > 0.05 && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
      // The camera as the face has it: how far round to a side, and how far up or down.
      const eye = fromHead(body, camera.position);
      const off = Math.abs(Math.atan2(eye.x, -eye.z)) * DEG;
      const over = Math.abs(Math.atan2(eye.y, Math.hypot(eye.x, eye.z))) * DEG;
      const seen: FaceSeen = !inFrame ? 'out' : over > ONLY_CROWN_OR_CHIN || off > 110 ? 'behind' : off <= 25 ? 'front' : off <= 65 ? 'three-quarter' : 'profile';
      // As large as on somebody who stands with their head there.
      const standing = { ...state, position: { x: head.x, y: head.y - heightM * HEAD_AT, z: head.z } };
      found.push({
        t: Math.round(beat.time * 1000) / 1000,
        who: id,
        expression: beat.expression,
        ...(beat.strength !== undefined ? { strength: beat.strength } : {}),
        seen,
        ...(inFrame ? { size: measures.sizeOf(camera, standing, heightM) } : {}),
      });
    }
  }
  return found.sort((a, b) => a.t - b.t);
}

const words = (face: LayoutShotFace): string =>
  `${Math.round(face.t * 100) / 100} ${face.expression}${face.strength !== undefined ? ` ${Math.round(face.strength * 100)}%` : ''} (${face.seen === 'out' ? 'out of frame' : `${face.size} ${face.seen}`})`;

/** `ana 1.5 frown (CU front), 4 grin (CU front); bo 2 shock (WS behind)`: whose is said once in a row. */
export function facesInWords(faces: readonly LayoutShotFace[]): string {
  let who = '';
  return faces
    .map((face, index) => {
      const same = face.who === who;
      who = face.who;
      return `${same ? ', ' : `${index ? '; ' : ''}${face.who} `}${words(face)}`;
    })
    .join('');
}

/** Beats the line says before it counts the rest. */
const SAID = 8;

/** The report's line on the faces of a shot. */
export const faceReportLines: LayoutReportLines = ({ scene, shot, evaluator, measures }) => {
  const faces = shotFaces(scene, shot, evaluator, measures);
  if (faces.length === 0) return [];
  const whole = `(second, expression, how the camera has it) ${facesInWords(faces)}`;
  if (faces.length <= SAID) return [{ name: 'FACES', says: whole }];
  return [{ name: 'FACES', says: `(second, expression, how the camera has it) ${facesInWords(faces.slice(0, SAID))}; and ${faces.length - SAID} more`, whole }];
};
