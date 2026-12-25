// What a stored layout uses that an older page or server may not know.
//
// A studio tab stays open over releases, and a layout can be changed meanwhile by an agent, by the
// assistant or in another tab, all with the newest code. A page that does not know something the
// layout now holds would play it wrongly, refuse every edit of it and export a wrong clip. So
// wherever the server hands a page a document it names, beside it, the features the document uses
// (`withLayoutFeatures`); a page that is told a name it does not know asks for a reload and shows
// nothing else (`unknownLayoutFeatures`, the save coordinator).
//
// The names are worked out from the document each time. Nothing is stored for them, so a layout
// saved before this, or before a feature, is what it was.
//
// This module imports nothing: the browser, the server and the tests read the same list.

export interface LayoutFeature {
  /** The fields the feature added to the document, wherever they sit in it; joints too. The outermost ones are enough. */
  keys?: readonly string[];
  /** The values it added to fields the document already had: `{ assetId: ['prop.flame'] }`. */
  values?: Readonly<Record<string, readonly string[]>>;
  /** The numbers it let a field go beyond, where that was new: `{ scale: [0.25, 4] }` is a scale under 0.25 or over 4. */
  beyond?: Readonly<Record<string, readonly [least: number, most: number]>>;
}

/**
 * Every feature added since layouts were first stored, by the name a page is told. A change that
 * lets a layout hold a field or a value it could not hold before adds one line here, at the end:
 *
 *   effects: { keys: ['effects'], values: { assetId: ['fx.smoke'] } },
 *
 * More of something that has shipped is a feature of its own, with a name of its own: the tabs
 * that are open know the old name, and not the new field. A name is never reused or renamed.
 * `layout-features.test.ts` fails for a field or a value of the document that no line here names.
 */
export const LAYOUT_FEATURES = {
  /** A fight told beat by beat (layout-fight.ts). */
  fight: { keys: ['hit', 'fallen'] },
  /** Steps taken without turning to where they lead: a fight's, a foot chase's. */
  footwork: { keys: ['keepFacing'] },
  /** A body tipped, raised or lowered whole: a fall, a squat, a seat, a leap (layout-motion-pose.ts). */
  groundedPoses: { keys: ['bodyPitch', 'bodyLift'] },
  /** A colour of the main light's own, and lamps (layout-light.ts). */
  light: { keys: ['sunColor', 'lamps'] },
  /** Lines, sounds and music (layout-cues.ts). */
  cues: { keys: ['cues'] },
  /** How a subject or the place is to look (layout-look.ts). */
  look: { keys: ['look'] },
  /** Poses that lie over somebody's marks. Each kind of them has a name of its own as well. */
  layers: { keys: ['layers'] },
  /** A stand-in whose face performs, over whatever the body does (layout-face.ts). */
  face: { keys: ['face'], values: { assetId: ['person.actor'] } },
  /** The times somebody or something is there (layout-presence.ts). */
  presence: { keys: ['presence'] },
  /** Fire, smoke, weather, beams and blasts (layout-effects.ts). */
  effects: { keys: ['effects'] },
  /** A camera that flows through its keys: every shot made since 2026-12-24 (layout-camera-stops.ts). */
  cameraPath: { keys: ['path'] },
  /** A camera shaken at moments of its shot. */
  cameraShakes: { keys: ['shakes'] },
  /** Who is in focus, from when. */
  focus: { keys: ['focus'] },
  /** Shots cut into one film (layout-film-frames.ts). */
  film: { keys: ['films'] },
  /** A camera's key put into its way, which goes on as it went (layout-camera-window.ts). */
  cameraTravel: { keys: ['partOf'] },
} as const satisfies Readonly<Record<string, LayoutFeature>>;

export type LayoutFeatureName = keyof typeof LAYOUT_FEATURES;
type Registry = Readonly<Record<string, LayoutFeature>>;

/** The names of the features a document uses, in the registry's order. */
export function layoutFeaturesOf(doc: unknown, registry: Registry = LAYOUT_FEATURES): string[] {
  const byKey = new Map<string, string[]>();
  const byValue = new Map<string, Map<string, string[]>>();
  const note = (map: Map<string, string[]>, word: string, name: string): void => {
    map.set(word, [...(map.get(word) ?? []), name]);
  };
  for (const [name, feature] of Object.entries(registry)) {
    for (const key of feature.keys ?? []) note(byKey, key, name);
    for (const [key, values] of Object.entries(feature.values ?? {})) {
      const known = byValue.get(key) ?? new Map<string, string[]>();
      for (const value of values) note(known, value, name);
      byValue.set(key, known);
    }
  }

  const beyond = Object.entries(registry).flatMap(([name, feature]) => Object.entries(feature.beyond ?? {}).map(([key, [least, most]]) => ({ name, key, least, most })));

  const used = new Set<string>();
  const look = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) look(item);
      return;
    }
    for (const [key, held] of Object.entries(value)) {
      for (const name of byKey.get(key) ?? []) used.add(name);
      const named = byValue.get(key);
      if (named) {
        for (const one of Array.isArray(held) ? held : [held]) {
          if (typeof one === 'string') for (const name of named.get(one) ?? []) used.add(name);
        }
      }
      if (typeof held === 'number') {
        for (const one of beyond) if (one.key === key && (held < one.least || held > one.most)) used.add(one.name);
      }
      look(held);
    }
  };
  look(doc);
  return Object.keys(registry).filter((name) => used.has(name));
}

/**
 * An answer to a page, with the features named beside every document it carries. An answer that
 * carries none is returned as it is.
 */
export function withLayoutFeatures<Body>(body: Body): Body {
  const layout = (body as { layout?: { doc?: unknown } | null } | null | undefined)?.layout;
  if (!layout || typeof layout.doc !== 'object' || layout.doc === null) return body;
  return { ...body, layout: { ...layout, features: layoutFeaturesOf(layout.doc) } };
}

/** The names among those a page was told that its own code does not know. A server that names none says nothing. */
export function unknownLayoutFeatures(told: unknown, registry: Registry = LAYOUT_FEATURES): string[] {
  if (!Array.isArray(told)) return [];
  return told.filter((name): name is string => typeof name === 'string' && !Object.prototype.hasOwnProperty.call(registry, name));
}
