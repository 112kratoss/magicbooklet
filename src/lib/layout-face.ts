/**
 * A stand-in's face: the channels a face can be posed by, and the named expressions built from them.
 *
 * A face is a layer over what the body does (`layeredJoints` in the engine): a list of beats beside the
 * person's marks, so a walk, a motion or a fight and a face each keep out of the other's way. A
 * beat's pose is a record of name to number, as a mark's is. The mannequin's joints in it are
 * radians, and of those a face has the head's three. A face channel is a share from 0 (at rest)
 * to 1 (as far as the face goes), under a `face` name.
 *
 * No three.js here: the server reads this module to check and to write documents. The head that
 * shows the channels is `layout-face-head.ts`.
 */

import type { PoseBeat } from '@/vendor/blockout/engine/types';

/** Every channel, in the order the head applies them. */
export const FACE_CHANNELS = [
  'faceSmile',
  'faceFrown',
  'facePout',
  'faceJaw',
  'faceTeeth',
  'faceSnarl',
  'faceTongue',
  'faceBrowUp',
  'faceBrowDown',
  'faceEyeWide',
  'faceBlink',
  'faceSquint',
] as const;

export type FaceChannel = (typeof FACE_CHANNELS)[number];

export const FACE_CHANNEL_KEYS: ReadonlySet<string> = new Set(FACE_CHANNELS);

export const isFaceChannel = (key: string): key is FaceChannel => FACE_CHANNEL_KEYS.has(key);

/** What each channel moves, for the catalogue an agent reads. */
export const FACE_CHANNEL_DOCS: Record<FaceChannel, string> = {
  faceSmile: 'mouth corners up and out, cheeks raised',
  faceFrown: 'mouth corners down',
  facePout: 'lips pushed forward, the lower one most',
  faceJaw: 'jaw dropped, mouth open',
  faceTeeth: 'lips drawn apart so the teeth show',
  faceSnarl: 'upper lip and nose pulled up',
  faceTongue: 'tongue out (open the jaw too)',
  faceBrowUp: 'brows raised',
  faceBrowDown: 'brows lowered and drawn together',
  faceEyeWide: 'eyes opened wide',
  faceBlink: 'eyes closed',
  faceSquint: 'lower lids raised',
};

export type FacePose = Partial<Record<FaceChannel, number>>;

export interface FaceExpression {
  id: string;
  name: string;
  /** What a person watching would call it. */
  description: string;
  /** What else a person may call it: a search for one of these finds it. */
  also: readonly string[];
  pose: FacePose;
}

/**
 * The named expressions. Each is a whole face: a channel an expression leaves out is at rest, so
 * going from one expression to the next never leaves part of the last one behind.
 *
 * A stored beat names its expression, so an id here is never taken away. It also keeps the pose it
 * was given, so changing a pose here changes no layout that is already saved.
 */
export const FACE_EXPRESSIONS: readonly FaceExpression[] = [
  { id: 'neutral', name: 'Neutral', description: 'face at rest', also: ['calm', 'blank', 'serious', 'bored', 'still'], pose: {} },
  { id: 'smirk', name: 'Smirk', description: 'a small closed smile', also: ['smug', 'sly', 'amused'], pose: { faceSmile: 0.4, faceSquint: 0.15 } },
  { id: 'smile', name: 'Smile', description: 'a warm closed smile', also: ['happy', 'smiling', 'pleased', 'friendly', 'joy'], pose: { faceSmile: 0.8, faceSquint: 0.3 } },
  {
    id: 'grin',
    name: 'Grin',
    description: 'a wide smile showing teeth',
    also: ['grinning', 'delighted', 'excited', 'proud'],
    pose: { faceSmile: 1, faceTeeth: 1, faceJaw: 0.1, faceSquint: 0.45, faceBrowUp: 0.1 },
  },
  {
    id: 'laugh',
    name: 'Laugh',
    description: 'mouth open in a laugh',
    also: ['laughing', 'giggle', 'chuckle'],
    pose: { faceSmile: 1, faceTeeth: 0.9, faceJaw: 0.55, faceSquint: 0.6, faceBrowUp: 0.2 },
  },
  {
    id: 'frown',
    name: 'Frown',
    description: 'mouth turned down hard, lower lip out',
    also: ['worried', 'confused', 'displeased', 'upset', 'disapproving'],
    pose: { faceFrown: 1, facePout: 0.6, faceBrowDown: 0.25 },
  },
  { id: 'sad', name: 'Sad', description: 'mouth down, brows lifted', also: ['cry', 'crying', 'sobbing', 'tears', 'sorrow', 'hurt'], pose: { faceFrown: 0.7, faceBrowUp: 0.4, facePout: 0.25 } },
  { id: 'pout', name: 'Pout', description: 'lips pushed out', also: ['sulky', 'sulking'], pose: { facePout: 1, faceBrowDown: 0.2 } },
  {
    id: 'surprise',
    name: 'Surprise',
    description: 'brows up, eyes wide, mouth dropped open',
    also: ['surprised', 'amazed', 'astonished', 'gasp'],
    pose: { faceJaw: 0.5, faceBrowUp: 1, faceEyeWide: 1 },
  },
  {
    id: 'shock',
    name: 'Shock',
    description: 'eyes wide, teeth bared in a tight grimace',
    also: ['shocked', 'scared', 'afraid', 'terrified', 'horrified', 'frightened', 'fear'],
    pose: { faceTeeth: 1, faceSmile: 0.25, faceJaw: 0.12, faceEyeWide: 1, faceBrowUp: 0.6 },
  },
  {
    id: 'scream',
    name: 'Scream',
    description: 'mouth wide open, eyes wide',
    also: ['screaming', 'terror', 'panic'],
    pose: { faceJaw: 1, faceTeeth: 0.6, faceEyeWide: 0.8, faceBrowUp: 0.35 },
  },
  {
    id: 'shout',
    name: 'Shout',
    description: 'mouth open in anger, brows down',
    also: ['shouting', 'yell', 'rage'],
    pose: { faceJaw: 0.8, faceTeeth: 0.7, faceBrowDown: 0.9, faceSnarl: 0.5, faceSquint: 0.3 },
  },
  {
    id: 'snarl',
    name: 'Snarl',
    description: 'teeth bared, upper lip pulled up, brows down',
    also: ['disgusted', 'sneer', 'hate', 'fierce'],
    pose: { faceTeeth: 1, faceSnarl: 1, faceBrowDown: 1, faceJaw: 0.18, faceSquint: 0.35, faceFrown: 0.3 },
  },
  { id: 'angry', name: 'Angry', description: 'brows down, mouth tight', also: ['anger', 'furious', 'mad', 'glare', 'annoyed'], pose: { faceBrowDown: 1, faceFrown: 0.5, faceSquint: 0.3 } },
  {
    id: 'tongue-out',
    name: 'Tongue out',
    description: 'mouth open, tongue out',
    also: ['tongue_out', 'cheeky', 'silly'],
    pose: { faceJaw: 0.6, faceTongue: 1, faceSquint: 0.4, faceBrowDown: 0.2 },
  },
  { id: 'eyes-closed', name: 'Eyes closed', description: 'eyes shut, face at rest', also: ['eyes_closed', 'blink', 'wink', 'asleep', 'sleeping'], pose: { faceBlink: 1 } },
];

const EXPRESSION_BY_ID = new Map(FACE_EXPRESSIONS.map((expression) => [expression.id, expression]));

export const FACE_EXPRESSION_IDS: ReadonlySet<string> = new Set(EXPRESSION_BY_ID.keys());

export function faceExpression(id: string): FaceExpression | undefined {
  return EXPRESSION_BY_ID.get(id);
}

/** An expression at a strength: the channels that are on. One left out is at rest. */
export function facePoseAt(pose: FacePose, strength = 1): FacePose {
  const share = Math.min(1, Math.max(0, strength));
  const out: FacePose = {};
  for (const channel of FACE_CHANNELS) {
    const value = Math.round(Math.min(1, Math.max(0, (pose[channel] ?? 0) * share)) * 1000) / 1000;
    if (value > 0) out[channel] = value;
  }
  return out;
}

/* --------------------------------------- a performance --------------------------------------- */

/** The joints of the head a face may turn, and how far, radians: past these a neck is broken. */
export const FACE_HEAD_LIMITS = { headX: 0.8, headY: 1.4, headZ: 0.65 } as const;
export type FaceHeadJoint = keyof typeof FACE_HEAD_LIMITS;
export const isFaceHeadJoint = (key: string): key is FaceHeadJoint => Object.prototype.hasOwnProperty.call(FACE_HEAD_LIMITS, key);

/** How long a face takes to change where a beat does not say, seconds. */
export const FACE_CHANGE_S = 0.3;

/** A beat of a face as a layout stores it: the pose, and the words it was asked for in. */
export interface FaceBeat extends PoseBeat {
  expression: string;
  /** Left out at full strength. */
  strength?: number;
}

/** A beat as `perform_face` takes it. */
export interface FaceBeatInput {
  atS: number;
  expression: string;
  strength?: number;
  overS?: number;
  headTurnDeg?: number;
  headNodDeg?: number;
  headTiltDeg?: number;
}

const DEG = Math.PI / 180;

/**
 * The beats of a performance as they are stored. A change takes `overS`, or the time since the beat
 * before where that is shorter, so an expression is always reached when it was asked for.
 *
 * Which way each joint turns is the renderer's: a head turned to its left and tilted to its right
 * are positive there, and a chin lowered is negative.
 */
export function faceBeats(input: readonly FaceBeatInput[]): FaceBeat[] {
  return input.map((beat, index) => {
    const strength = beat.strength ?? 1;
    const joints: Record<string, number> = { ...facePoseAt(faceExpression(beat.expression)!.pose, strength) };
    if (beat.headTurnDeg) joints.headY = beat.headTurnDeg * DEG;
    if (beat.headNodDeg) joints.headX = -beat.headNodDeg * DEG;
    if (beat.headTiltDeg) joints.headZ = beat.headTiltDeg * DEG;
    const since = beat.atS - (input[index - 1]?.atS ?? 0);
    return {
      time: beat.atS,
      over: Math.min(beat.overS ?? FACE_CHANGE_S, since),
      expression: beat.expression,
      ...(strength !== 1 ? { strength } : {}),
      joints,
    };
  });
}

const angleOf = (radians: number | undefined): number => Math.round(((radians ?? 0) / DEG) * 1e6) / 1e6 || 0;

/** Stored beats in `perform_face`'s own words, to change one and send the list again. */
export function faceBeatInputs(beats: readonly FaceBeat[]): FaceBeatInput[] {
  return beats.map((beat, index) => {
    const turn = angleOf(beat.joints.headY);
    const nod = angleOf(beat.joints.headX && -beat.joints.headX);
    const tilt = angleOf(beat.joints.headZ);
    const asLeftOut = Math.min(FACE_CHANGE_S, beat.time - (beats[index - 1]?.time ?? 0));
    return {
      atS: beat.time,
      expression: beat.expression,
      ...(beat.strength !== undefined ? { strength: beat.strength } : {}),
      ...(beat.over !== asLeftOut ? { overS: beat.over } : {}),
      ...(turn ? { headTurnDeg: turn } : {}),
      ...(nod ? { headNodDeg: nod } : {}),
      ...(tilt ? { headTiltDeg: tilt } : {}),
    };
  });
}

/**
 * The face in a pose, as the catalogue shows an expression: the channels that are on, without the
 * `face` of their names (`{ smile: 1, teeth: 1 }`). Nothing when the face is at rest.
 */
export function faceReadout(joints: Record<string, number> | undefined): Record<string, number> | undefined {
  if (!joints) return undefined;
  const out: Record<string, number> = {};
  for (const channel of FACE_CHANNELS) {
    const value = joints[channel];
    if (typeof value === 'number' && value > 0) out[channel.charAt(4).toLowerCase() + channel.slice(5)] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The stand-ins that have a face to pose. */
export const FACE_ASSET_IDS: ReadonlySet<string> = new Set(['person.actor']);

export const hasFace = (assetId: string): boolean => FACE_ASSET_IDS.has(assetId);

/* ------------------------------------- the words that mean a face ------------------------------------ */

/** English words of a message that needs the notes on `perform_face` (`LAYOUT_OP_GROUPS`). */
export const FACE_WORDS: readonly string[] = [
  'face', 'faces', 'facial', 'expression*', 'emotion*', 'smil*', 'smirk*', 'grin', 'grins', 'grinning', 'laugh*', 'frown*', 'sad', 'sadly', 'cry', 'cries', 'crying', 'tears', 'teary', 'tearful*', 'pout*', 'surpris*', 'shocked', 'scream*', 'shout*', 'yell', 'yells', 'yelling', 'snarl*',
  'angry', 'angrily', 'anger', 'scared', 'afraid', 'fear', 'fearful*', 'happy', 'happi*', 'tongue', 'blink*', 'wink*', 'eyes closed', 'closes her eyes', 'closes his eyes', 'closes their eyes',
  'close her eyes', 'close his eyes', 'close their eyes', 'rolls her eyes', 'rolls his eyes', 'rolls their eyes', 'eyebrow*', 'furious*', 'terrif*', 'worried', 'worries', 'sob', 'sobs', 'sobbing', 'giggl*', 'gasp*', 'disgust*', 'confused', 'bored', 'delight*', 'proud', 'proudly', 'blush*', 'sneer*', 'glares',
  'nod', 'nods', 'nodding', 'shakes her head', 'shakes his head', 'shakes their head', 'shaking her head', 'shaking his head', 'shake her head', 'shake his head', 'looks away',
];

/** The same in Spanish, Portuguese, French, German, Italian, Indonesian, Turkish and Hindi in Latin letters; then other scripts. */
export const FACE_WORDS_ABROAD: readonly string[] = [
  'sonr', 'expresi', 'llora', 'llanto', 'grita', 'gritan', 'grito', 'enfad', 'enoj', 'triste', 'asust', 'sorprend', 'sorpres', 'ríe', 'risa', 'sorri', 'rosto', 'chora', 'raiva', 'assust', 'surpres', 'zangad', 'expressã', 'expressõ', 'emoci', 'emoç',
  'sourire', 'sourit', 'souriant', 'visage', 'pleur', 'crie(?!r a)', 'criant', 'colère', 'apeur', 'effray', 'grimac', 'lächel', 'lachen', 'lacht', 'gesicht', 'weint', 'weinen', 'schrei(?!b)', 'wütend', 'traurig', 'überrasch', 'ängstlich', 'grins', 'erschr', 'zwinker',
  'sorrid', 'sorris', 'piang', 'urla', 'arrabbiat', 'spavent', 'espression', 'senyum', 'tersenyum', 'wajah', 'menangis', 'nangis', 'tertawa', 'teriak', 'berteriak', 'marah', 'sedih', 'terkejut', 'ketakutan', 'ekspresi', 'emosi',
  'gülüms', 'gülü', 'ağla', 'bağır', 'kızgın', 'üzgün', 'şaşır', 'korkm', 'yüzü', 'ifade', 'muskura', 'hansta', 'hansti', 'hanso', 'gussa', 'chehr', 'udaas', 'chilla',
  'मुस्कुर', 'मुस्करा', 'हँस', 'हंसत', 'चेहर', 'गुस्स', 'उदास', 'चिल्ला', 'रोत', 'ചിരി', 'കരയ', 'മുഖ', 'ദേഷ്യ', 'സങ്കട', 'சிரி', 'அழு', 'முகம', 'முகத்த', 'கோபம', 'يبتسم', 'تبتسم', 'ابتسام', 'وجهه', 'يبكي', 'تبكي', 'يصرخ', 'تصرخ', 'غاضب', 'حزين', 'يضحك', 'تضحك', 'تعابير',
  'улыб', 'лицо', 'лица', 'лице', 'лицом', 'плач', 'крич', 'злит', 'злой', 'злая', 'грус', 'удив', 'испуг', 'смеет', 'смеёт', 'смеют', 'эмоци', 'хмур', '笑', '泣', '哭', '怒', '表情', '驚', '惊讶', '惊恐', '悲', '尖叫', '叫び', '叫ぶ', '叫ん', '顔', '脸', '臉', '生气', '生氣', '伤心', '傷心', '웃', '미소', '울고', '울어', '울음', '표정', '화난', '화나', '슬프', '슬픈', '놀라', '놀란', '얼굴', '소리치',
];
