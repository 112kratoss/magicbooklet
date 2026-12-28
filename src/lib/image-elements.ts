export interface ImageElementDescriptor {
  id: string;
  displayName: string;
  handle: string;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
}

export interface PersistedImageElementDraft {
  id: string;
  displayName: string;
}

const HANDLE_PATTERN = /(^|[^\w])(@[a-z0-9_]+)(?=$|[^\w])/g;

function toHandleBase(value: string, fallback = 'element'): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return normalized.length > 0 ? normalized : fallback;
}

export function createElementId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `element_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeElementDisplayName(value: string | undefined, index: number): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : `Element ${index}`;
}

export function buildElementHandle(
  displayName: string,
  usedHandles: Set<string>,
  fallbackIndex: number,
  standIn = 'element'
): string {
  const base = toHandleBase(displayName, standIn);
  let nextHandle = `@${base}`;

  if (!usedHandles.has(nextHandle)) {
    usedHandles.add(nextHandle);
    return nextHandle;
  }

  let suffix = Math.max(2, fallbackIndex);
  while (usedHandles.has(`@${base}_${suffix}`)) {
    suffix += 1;
  }

  nextHandle = `@${base}_${suffix}`;
  usedHandles.add(nextHandle);
  return nextHandle;
}

/**
 * What stands in where a name gives nothing to go by. `place` is the place of
 * the element on its card, counted from 1.
 */
type HandleStandIns = {
  /** The name of an element that has none. */
  displayName: (place: number) => string;
  /** What the handle is built from when the name has nothing a handle can hold. */
  handleBase: (place: number) => string;
};

const ELEMENT_STAND_INS: HandleStandIns = {
  displayName: (place) => normalizeElementDisplayName(undefined, place),
  handleBase: () => 'element',
};

const SUBJECT_STAND_INS: HandleStandIns = {
  displayName: (place) => `Subject ${place}`,
  handleBase: (place) => `subject_${place}`,
};

/** A reference clip or track with no name goes by what the creator calls a new one: "Video reference 2". */
const MEDIA_REFERENCE_STAND_INS: Record<'video' | 'audio', HandleStandIns> = {
  video: {
    displayName: (place) => `Video reference ${place}`,
    handleBase: (place) => `video_reference_${place}`,
  },
  audio: {
    displayName: (place) => `Audio reference ${place}`,
    handleBase: (place) => `audio_reference_${place}`,
  },
};

/**
 * Gives each reference element on a creator card its @handle.
 *
 * A handle follows its element's name: it is built from the name when the
 * element is added, and again when it is renamed (the caller passes the renamed
 * element without a handle). Nothing else changes it, because the prompt
 * mentions it: not another element being added, renamed or removed, and not a
 * reload or a remix, which pass back the handles they saved.
 *
 * The handles being kept are set aside first, so a new handle never takes one
 * that another element holds.
 *
 * `reservedHandles` are handles no new handle may take, though an element may
 * keep one: see `assignRemixElementHandles`.
 *
 * `standIns` is for a card whose elements go by another word: see
 * `assignSubjectHandles`.
 */
export function assignElementHandles<T extends { displayName?: string | null; handle?: string | null }>(
  elements: T[],
  reservedHandles: Iterable<string> = [],
  standIns: HandleStandIns = ELEMENT_STAND_INS
): Array<T & { displayName: string; handle: string }> {
  const usedHandles = new Set<string>();
  const keptHandles = elements.map((element) => {
    const handle = element.handle;
    if (typeof handle !== 'string' || !isValidElementHandle(handle) || usedHandles.has(handle)) {
      return null;
    }

    usedHandles.add(handle);
    return handle;
  });
  for (const handle of reservedHandles) {
    usedHandles.add(handle);
  }

  return elements.map((element, index) => {
    const place = index + 1;
    const displayName = element.displayName?.trim() || standIns.displayName(place);

    return {
      ...element,
      displayName,
      handle: keptHandles[index] ?? buildElementHandle(displayName, usedHandles, place, standIns.handleBase(place)),
    };
  });
}

/**
 * Names the references a remix hands back when some come without a handle (a
 * run kept before its references had handles), while the run's words still
 * mention the handles its source gave them.
 *
 * The source named them as `assignElementHandles` does, and a rebuild gives a
 * reference its source's handle for certain only where place plays no part: a
 * reference whose own name no other shares gets the handle of that name alone.
 * Where names repeat, the numbers come from place, and a source that lost or
 * added a reference before its run numbered them otherwise: three clips all
 * called "Reference Video" with the first removed ran as `@reference_video_2`
 * and `@reference_video_3`, and a rebuild hands `@reference_video_2` to the clip
 * after the one the words meant. So the rebuild is kept only when every mention
 * is answered by a handle handed back or by a reference named alone; otherwise
 * the references are named past every mentioned handle, and those mentions
 * show as unknown until the creator points them at the right references.
 */
export function assignRemixElementHandles<T extends { displayName?: string | null; handle?: string | null }>(
  elements: T[],
  mentionedHandles: Iterable<string>
): Array<T & { displayName: string; handle: string }> {
  const rebuilt = assignElementHandles(elements);
  const nameBases = elements.map((element) => toHandleBase(element.displayName ?? '', ''));
  const certain = new Set(rebuilt.flatMap((element, index) => {
    const handedBack = elements[index].handle === element.handle;
    const base = nameBases[index];
    const namedAlone = base !== ''
      && element.handle === `@${base}`
      && nameBases.filter((other) => other === base).length === 1;
    return handedBack || namedAlone ? [element.handle] : [];
  }));
  const mentioned = Array.from(mentionedHandles);
  return mentioned.every((handle) => certain.has(handle))
    ? rebuilt
    : assignElementHandles(elements, mentioned);
}

/**
 * Gives each Kling O3 named subject its @handle, by the rule of the element
 * cards: built from the name when the subject is added and again when it is
 * renamed, and kept through everything else.
 *
 * A subject's handle is written like every other handle, in lower case: the
 * prompt is read for lower-case handles only, and the server gives the provider
 * the subject under its handle in lower case, which the mention in the prompt
 * has to match. A handle that kept the capitals of its name ("@Hero_creator")
 * was one spelling on the card and another everywhere it was used.
 *
 * A subject whose name has nothing a handle can hold is called by its place,
 * "@subject_2", the handle a new subject gets from the name it starts with.
 */
export function assignSubjectHandles<T extends { displayName?: string | null; handle?: string | null }>(
  subjects: T[]
): Array<T & { displayName: string; handle: string }> {
  return assignElementHandles(subjects, [], SUBJECT_STAND_INS);
}

/**
 * Gives a video run's reference clips, or its tracks, their @handles, by the rule of the element cards:
 * built from the name when one is added and again when it is renamed, and kept through everything else.
 *
 * A prompt mentions a run's pictures, clips and tracks from one set of names, so a new handle is taken
 * past those the other kinds hold (`othersHandles`), and one that comes back under a handle of theirs
 * (a saved draft or a remix, beside what was picked meanwhile) gives way: no two references of a run
 * answer to one mention.
 */
export function assignMediaReferenceHandles<T extends { displayName?: string | null; handle?: string | null }>(
  kind: 'video' | 'audio',
  references: readonly T[],
  othersHandles: Iterable<string> = []
): Array<T & { displayName: string; handle: string }> {
  const taken = new Set(othersHandles);
  return assignElementHandles(
    references.map((reference) => (reference.handle && taken.has(reference.handle) ? { ...reference, handle: null } : reference)),
    taken,
    MEDIA_REFERENCE_STAND_INS[kind]
  );
}

/**
 * A remix's references beside the creator's own, in that order on the card (`restored`, then `own`),
 * with the @handle each is to keep. Where the creator's words stay (`ownWordsStay`: they typed while
 * the remix loaded), their own references keep the handles those words name and a restored one that
 * shares a handle gives way, as a reference added after the answer would be named past the original's:
 * the defaults are alike on both sides (`@element_1`), and the first holder keeps a handle, so the
 * creator's words pointed at the original's reference (2026-11-06 review). Where the original's words
 * come back, its references keep the handles they name. `assign` is the card's own rule
 * (`assignElementHandles`, `assignSubjectHandles`); only the handles it gives are taken.
 */
export function remixReferencesBesideOwn<T extends { displayName?: string | null; handle?: string | null }>(
  restored: readonly T[],
  own: readonly T[],
  ownWordsStay: boolean,
  assign: (items: T[]) => Array<T & { handle: string }> = assignElementHandles,
): T[] {
  if (!ownWordsStay || own.length === 0 || restored.length === 0) return [...restored, ...own];
  const handles = assign([...own, ...restored]).map((item) => item.handle);
  return [
    ...restored.map((item, index) => ({ ...item, handle: handles[own.length + index] })),
    ...own.map((item, index) => ({ ...item, handle: handles[index] })),
  ];
}

/**
 * Names a video form's pictures, clips and tracks in one go, each list in its card's order, where two
 * sides' references meet on the form: a remix's or a saved draft's, and what the creator picked while it
 * was read. One prompt mentions them all from one set of names, so a handle both sides hold is settled
 * over the three kinds at once: `keepsFirst` marks the side whose words the form shows, and its reference
 * keeps the handle those words name whatever kind the other holder is. Settled a kind at a time, pictures
 * first, an original's picture took "@dance" from the clip the creator's own words meant (2026-12-28
 * review). A reference that gives way, or came without a handle, takes one made from its name, past every
 * handle the others hold.
 */
export function nameReferencesTogether<
  P extends { displayName?: string | null; handle?: string | null },
  C extends { displayName?: string | null; handle?: string | null },
  T extends { displayName?: string | null; handle?: string | null },
>(
  lists: { pictures: readonly P[]; clips: readonly C[]; tracks: readonly T[] },
  keepsFirst: (reference: P | C | T) => boolean
) {
  const all = [...lists.pictures, ...lists.clips, ...lists.tracks];
  const holders = new Map<string, P | C | T>();
  for (const reference of [...all.filter(keepsFirst), ...all.filter((candidate) => !keepsFirst(candidate))]) {
    const { handle } = reference;
    if (handle && isValidElementHandle(handle) && !holders.has(handle)) holders.set(handle, reference);
  }

  const taken = new Set(holders.keys());
  const name = <R extends P | C | T>(references: readonly R[], standIns: HandleStandIns) => {
    const named = assignElementHandles(
      references.map((reference) => (
        reference.handle && holders.get(reference.handle) !== reference ? { ...reference, handle: null } : reference
      )),
      taken,
      standIns
    );
    for (const { handle } of named) taken.add(handle);
    return named as Array<R & { displayName: string; handle: string }>;
  };
  return {
    pictures: name(lists.pictures, ELEMENT_STAND_INS),
    clips: name(lists.clips, MEDIA_REFERENCE_STAND_INS.video),
    tracks: name(lists.tracks, MEDIA_REFERENCE_STAND_INS.audio),
  };
}

/** Every handle any of a run's words mention (its prompt and each shot's), once each. */
export function extractMentionedHandles(words: readonly unknown[]): string[] {
  return Array.from(new Set(words.flatMap((text) => extractPromptHandles(typeof text === 'string' ? text : ''))));
}

export function extractPromptHandles(prompt: string): string[] {
  const handles = new Set<string>();
  const normalizedPrompt = prompt || '';

  normalizedPrompt.replace(HANDLE_PATTERN, (_match, _prefix, handle: string) => {
    handles.add(handle);
    return _match;
  });

  return Array.from(handles);
}

export function findUnknownPromptHandles(prompt: string, validHandles: string[]): string[] {
  const validHandleSet = new Set(validHandles);
  return extractPromptHandles(prompt).filter((handle) => !validHandleSet.has(handle));
}

/**
 * The prompt without a removed reference's mentions. Only the space each mention leaves is
 * tidied, as the app tidies it: the spaces either side become one, none before punctuation or
 * at a line's start or end, and a prompt that did not start or end with space does not now.
 * The rest of the prompt (its spacing, indentation, blank lines) stays as it was typed.
 */
export function removePromptHandle(prompt: string, handle: string): string {
  if (!extractPromptHandles(prompt).includes(handle)) return prompt;
  const escaped = handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mention = new RegExp(`([ \\t]*)(?<![\\w@])${escaped}(?!\\w)([ \\t]*)`, 'g');
  let result = prompt.replace(mention, (match: string, before: string, after: string, offset: number, whole: string) => {
    const end = offset + match.length;
    const atLineStart = offset === 0 || whole[offset - 1] === '\n';
    const atLineEnd = end === whole.length || whole[end] === '\n';
    // A line's indentation stays; what trailed the mention goes with it.
    if (atLineStart) return atLineEnd ? '' : before;
    if (atLineEnd || /[,.;:!?)]/.test(whole[end] ?? '')) return '';
    return before || after ? ' ' : '';
  });
  if (!/^\s/.test(prompt)) result = result.trimStart();
  if (!/\s$/.test(prompt)) result = result.trimEnd();
  return result;
}

export function replacePromptHandles(prompt: string, replacements: Map<string, string>): string {
  if (replacements.size === 0) {
    return prompt;
  }

  return prompt.replace(HANDLE_PATTERN, (match, prefix: string, handle: string) => {
    const nextHandle = replacements.get(handle);
    if (!nextHandle || nextHandle === handle) {
      return match;
    }

    return `${prefix}${nextHandle}`;
  });
}

/**
 * The mention being typed at the caret: the "@" and what follows it.
 *
 * Capitals count here, though a handle has none. The panel this opens also finds
 * a reference by its name, and a name starts with a capital: at "@H" it has to
 * stay open for a subject called "Hero creator". The pages compare the query in
 * lower case, and the reference picked replaces what was typed with its handle.
 */
export function getMentionQueryAtCaret(
  prompt: string,
  caretIndex: number
): { query: string; replaceStart: number; replaceEnd: number } | null {
  const beforeCaret = prompt.slice(0, caretIndex);
  const match = beforeCaret.match(/(^|[^\w])@([A-Za-z0-9_]*)$/);

  if (!match) {
    return null;
  }

  const query = match[2] ?? '';
  return {
    query,
    replaceStart: caretIndex - query.length - 1,
    replaceEnd: caretIndex,
  };
}

export function insertHandleIntoPrompt(
  prompt: string,
  handle: string,
  selectionStart: number,
  selectionEnd: number,
  mentionQuery?: { replaceStart: number; replaceEnd: number } | null
): { prompt: string; caretIndex: number } {
  const start = mentionQuery ? mentionQuery.replaceStart : selectionStart;
  const end = mentionQuery ? mentionQuery.replaceEnd : selectionEnd;
  const prefix = prompt.slice(0, start);
  const suffix = prompt.slice(end);
  const needsLeadingSpace = prefix.length > 0 && !/\s$/.test(prefix);
  const needsTrailingSpace = suffix.length > 0 && !/^\s/.test(suffix);
  const inserted = `${needsLeadingSpace ? ' ' : ''}${handle}${needsTrailingSpace ? ' ' : ''}`;
  const nextPrompt = `${prefix}${inserted}${suffix}`;
  const nextCaretIndex = prefix.length + inserted.length;

  return {
    prompt: nextPrompt,
    caretIndex: nextCaretIndex,
  };
}

export function compileImagePromptWithElements(
  rawPrompt: string,
  elements: ImageElementDescriptor[]
): string {
  return compilePromptWithElements(rawPrompt, elements, 'image');
}

export function compilePromptWithElements(
  rawPrompt: string,
  elements: ImageElementDescriptor[],
  medium: 'image' | 'video' = 'image'
): string {
  const trimmedPrompt = rawPrompt.trim();
  if (!trimmedPrompt) {
    return trimmedPrompt;
  }

  const usedHandles = new Set(extractPromptHandles(trimmedPrompt));
  if (usedHandles.size === 0) {
    return trimmedPrompt;
  }

  const legendLines = elements
    .map((element, index) =>
      usedHandles.has(element.handle)
        ? `${element.handle} = attached reference image ${index + 1} (${element.displayName})`
        : null
    )
    .filter((line): line is string => Boolean(line));

  if (legendLines.length === 0) {
    return trimmedPrompt;
  }

  return [
    'Reference elements:',
    ...legendLines,
    medium === 'video'
      ? 'When an @handle is mentioned, preserve the appearance and identity of the matching attached reference image throughout the generated video.'
      : 'When an @handle is mentioned, preserve the appearance and identity of the matching attached reference image.',
    '',
    'Prompt:',
    trimmedPrompt,
  ].join('\n');
}

export function normalizeSubmittedElementDescriptors(value: unknown): ImageElementDescriptor[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((element, index): ImageElementDescriptor | null => {
      if (typeof element !== 'object' || element === null) {
        return null;
      }

      const typedElement = element as Partial<ImageElementDescriptor>;
      if (
        typeof typedElement.id !== 'string' ||
        typeof typedElement.displayName !== 'string' ||
        typeof typedElement.handle !== 'string'
      ) {
        return null;
      }

      if (!isValidElementHandle(typedElement.handle)) {
        return null;
      }

      return {
        id: typedElement.id,
        displayName: typedElement.displayName.trim() || `Element ${index + 1}`,
        handle: typedElement.handle,
        storagePath: typeof typedElement.storagePath === 'string' ? typedElement.storagePath : null,
        sourceGenerationId:
          typeof typedElement.sourceGenerationId === 'string'
            ? typedElement.sourceGenerationId
            : null,
      } satisfies ImageElementDescriptor;
    })
    .filter((element): element is ImageElementDescriptor => element !== null);
}

export function isValidElementHandle(value: string): boolean {
  return /^@[a-z0-9_]+$/.test(value);
}

export function createElementHandleReplacementMap(
  previousElements: Array<{ id: string; handle: string }>,
  nextElements: Array<{ id: string; handle: string }>
): Map<string, string> {
  const nextById = new Map(nextElements.map((element) => [element.id, element.handle]));
  const replacements = new Map<string, string>();

  previousElements.forEach((element) => {
    const nextHandle = nextById.get(element.id);
    if (nextHandle && nextHandle !== element.handle) {
      replacements.set(element.handle, nextHandle);
    }
  });

  return replacements;
}
