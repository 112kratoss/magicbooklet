/**
 * A film that never shows a character's face. Kling 4.5 turns down films in which it knows some
 * faces, and lets the same film through once the camera looks away: a fight was refused with one
 * face in it for a moment, and passed with nothing changed but that face, filmed from behind, by his
 * hands and from afar (2026-12-26). The character stays who they are, in the same hair, body and
 * clothes. Nothing is disguised: what the model does not take is not asked for.
 *
 * The writers are told who it is and how to stage them. The code here makes sure of it: Kling films
 * what is written, so nothing it is sent speaks of that face, in a look, a shot or a view.
 *
 * Nothing in this file calls a model, reads the database or spends a credit.
 */

type Named = Readonly<{ screenName: string }>;

/** What only a face has, or does. A body that falls face-down or faces somebody shows nothing of it. */
const PART = "(?:faces?(?!-(?:down|up|first)|\\s+(?:each|one|him|her|them|off|away|down|up|forward|the\\b|⟦))|eyes?|eyebrows?|eyelids?|eyelashes|brows?|pupils?|iris(?:es)?|foreheads?|noses?|nostrils?|cheeks?|cheekbones?|mouths?|lips?|teeth|fangs?|chins?|jaws?|jawlines?|temples?)";
const WORN_OR_GROWN = '(?:facial|eyed|beards?|bearded|moustaches?|mustaches?|goatees?|stubble|blindfolds?|eyepatch(?:es)?|glasses|sunglasses|monocles?)';
const LOOK_ON_IT = '(?:expressions?|grin(?:s|ning|ned)?|smil(?:e|es|ing|ed)|smirk(?:s|ing|ed)?|sneer(?:s|ing|ed)?|scowl(?:s|ing|ed)?|frown(?:s|ing|ed)?|glar(?:e|es|ing|ed)|gaz(?:e|es|ing|ed)|star(?:e|es|ing|ed)|leer(?:s|ing|ed)?|wink(?:s|ing|ed)?|blink(?:s|ing|ed)?|grimac(?:e|es|ing|ed))';
const OF_A_FACE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${PART}|${WORN_OR_GROWN}|${LOOK_ON_IT})(?![\\p{L}\\p{N}])`, 'iu');

/** What is left hanging once the end of a list is gone: "a stance and a sharp", "torso and a startled". */
const LEFT_HANGING = /(?:,?\s+(?:and|with|or)|,)\s+(?:an?|the|his|her|their|its)(?:\s+[\w-]+)?$/i;
/** What is left of "Two narrow, bright blue eyes" once the eyes are gone. */
const PLAIN_WORD = '(?:very|slightly|narrow|wide|large|big|small|round|sharp|slanted|slanting|almond|almond-shaped|deep-set|hooded|heavy|[a-z]+-lidded|upturned|downturned|uncovered|bright|vivid|dark|pale|light|cold|soft|thin|thick|straight|strong|high|square|pointed|long|short|clear|plain|calm|cruel|fierce|tense|lean|blue|red|green|brown|black|white|gr[ae]y|gold(?:en)?|amber|yellow|purple|violet|silver|strained|distorted|startled|dazed|clenched)';
const WITHOUT_A_NOUN = new RegExp(`^(?:(?:two|both|an?|the|his|her|their|pair|of|and|${PLAIN_WORD})[,;]?\\s*)+$`, 'i');
/** The same at the end of a list that goes on: "a pale mane and a distorted". */
const ENDS_WITHOUT_A_NOUN = new RegExp(`(?:,?\\s+(?:and|with|or)|,)\\s+(?:an?|his|her|their|its)(?:,?\\s+${PLAIN_WORD})+$`, 'i');
const JOINING = /(,\s+(?:and|but|then|while|as)\s+|,\s+|\s+(?:and|but|then|while|as)\s+)/;

function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').replace(/^[,;\s]+|[,;\s]+$/g, '').trim();
}

/** The parts of a sentence that have nothing of a face in them; nothing when it opens on one. */
function faceless(sentence: string): string {
  // "A tall, grey-eyed woman" is still a tall woman.
  const plain = sentence.replace(/,?\s*[\w-]+-(?:eyed|faced|lipped|browed|jawed)(?=\s)/gi, '');
  const [first, ...rest] = plain.split(JOINING);
  if (OF_A_FACE.test(first)) return '';
  let kept = first;
  for (let at = 0; at < rest.length; at += 2) {
    const [joint, part] = [rest[at], rest[at + 1] ?? ''];
    if (!OF_A_FACE.test(part)) {
      kept += joint + part;
      continue;
    }
    // Two or three words more of the same list take their beginning with them; a clause of its own does not.
    if (/^(?!an?\b|the\b|his\b|her\b|their\b)(?:\S+\s*){1,3}$/i.test(part) && !/^\S+ing\b/i.test(part)) kept = kept.replace(LEFT_HANGING, '');
  }
  const left = tidy(kept);
  if (left === tidy(plain)) return left;
  return WITHOUT_A_NOUN.test(left) ? '' : left.replace(ENDS_WITHOUT_A_NOUN, '');
}

/** A character's look for a film that never shows their face: their hair, their body and their clothes. */
export function lookWithoutFace(look: string): string {
  const sentences = look.split(/(?<=[.!?])\s+/).flatMap((sentence) => {
    const end = /[.!?]$/.exec(sentence)?.[0] ?? '';
    const parts = sentence.slice(0, sentence.length - end.length).split(/;\s*/).map(faceless).filter(Boolean);
    return parts.length ? [`${parts.join('; ')}${end}`] : [];
  });
  return sentences.join(' ') || 'Seen from behind.';
}

/** The same for the marks that never change, which are a list. */
export function marksWithoutFace(marks: string): string {
  return marks.split(/;\s*/).filter((mark) => mark && !OF_A_FACE.test(mark)).join('; ');
}

// ---------------------------------------------------------------------------------------------
// What is done, and from where it is seen
// ---------------------------------------------------------------------------------------------

/** The text with each name as a token, the longest first: THE COOK is not in THE COOK MASTER. */
function withTokens(text: string, cast: readonly Named[]): string {
  return cast.map(({ screenName }, index) => ({ screenName, index }))
    .sort((a, b) => b.screenName.length - a.screenName.length)
    .reduce((told, { screenName, index }) => told.replace(new RegExp(`(?<![\\p{L}\\p{N}])${screenName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), `⟦${index}⟧`), text);
}

function withNames(text: string, cast: readonly Named[]): string {
  return text.replace(/⟦(\d+)⟧/g, (_, index) => cast[Number(index)].screenName);
}

const TOKEN = /⟦(\d+)⟧/;
const POSSESSIVE = "(?:⟦\\d+⟧(?:'s|’s|'|’)|his|her|their|the)";
/** A blow or a limb that goes to a face: "into THE COOK's lower jaw", "up under the chin". */
const TO_A_FACE = new RegExp(`\\b(to|into|at|against|across|past|under|over|on|by|toward|towards|beside|off)\\s+(${POSSESSIVE})\\s+(?:[\\w-]+\\s+){0,2}?${PART}(?![\\p{L}\\p{N}])`, 'giu');

function ownerOf(part: string, before: string | null): string | null {
  const at = OF_A_FACE.exec(part);
  const lead = part.slice(0, at?.index ?? 0);
  const named = [...lead.matchAll(/⟦(\d+)⟧/g)];
  return named.at(-1)?.[1] ?? before;
}

/**
 * What is done in a film, with nothing of these characters' faces in it. A blow to the face is one to
 * the head, an expression is left out, and everybody else keeps theirs. Empty when the face was all of it.
 */
export function textKeepingFacesAway(text: string, away: readonly string[], cast: readonly Named[]): string {
  const hidden = new Set(cast.flatMap(({ screenName }, index) => (away.includes(screenName) ? [String(index)] : [])));
  if (hidden.size === 0) return text;
  let last: string | null = null;
  const sentences = withTokens(text, cast).split(/(?<=[.;!?])\s+/).flatMap((sentence) => {
    const end = /[.;!?]+$/.exec(sentence)?.[0] ?? '';
    const pieces = sentence.slice(0, sentence.length - end.length).split(JOINING);
    let kept = '';
    /** Whose move the next part is, when the part that named them is gone. */
    let owed: string | null = null;
    let changed = false;
    for (let at = 0; at < pieces.length; at += 2) {
      const joint = at === 0 ? '' : pieces[at - 1];
      const was = last;
      let part = pieces[at];
      if (OF_A_FACE.test(part)) {
        // "A dazed look on the face" is no blow to it.
        const struck = /\b(?:looks?|expressions?|smiles?|grins?)\s+(?:on|across)\b/i.test(part) ? part : part.replace(TO_A_FACE, (whole, how: string, whose: string) => {
          const named = TOKEN.exec(whose)?.[1];
          return named !== undefined && !hidden.has(named) ? whole : `${how} ${whose} head`;
        });
        const owner = ownerOf(part, was);
        // A blow to nobody named is to whoever is struck; it is the head of somebody hidden, or no matter whose.
        if (struck !== part && !OF_A_FACE.test(struck)) part = struck;
        else if (owner === null || hidden.has(owner)) {
          const leads = /^⟦(\d+)⟧(?!['’])/.exec(part)?.[1];
          if (leads !== undefined) {
            owed = leads;
            last = leads;
          }
          if (/^(?!an?\b|the\b|his\b|her\b|their\b)(?:\S+\s*){1,6}$/i.test(part) && !/^⟦|^\S+ing\b/.test(part) && !/\b\S+ing$/.test(part)) kept = kept.replace(LEFT_HANGING, '');
          changed = true;
          continue;
        }
      }
      const named = TOKEN.exec(part)?.[1];
      if (named !== undefined) last = named;
      if (owed !== null && !/^(?:⟦|he\b|she\b|they\b|it\b|his\b|her\b|their\b|the\b|an?\b)/i.test(part) && !kept) part = `⟦${owed}⟧ ${part}`;
      owed = null;
      kept += kept ? joint + part : part;
    }
    if (!changed) return [`${kept}${end}`];
    const left = tidy(kept);
    return left ? [`${left}${end}`] : [];
  });
  return withNames(sentences.join(' '), cast);
}

/** Views that have nothing of the face of whoever they are on. */
const FROM_BEHIND = /\b(?:behind|from the back|back of|backs?\b|over (?:⟦\d+⟧['’]s|his|her|their|the|a) (?:[\w-]+ )?shoulder|past (?:⟦\d+⟧['’]s|his|her|their|the) (?:[\w-]+ )?(?:shoulder|arm|elbow|hip|back)|silhouettes?|tiny|distant|far (?:off|away|below|above)|overhead|bird'?s[- ]eye|straight down|top-down|from (?:directly |straight |high )?above|extreme wide|extreme long)\b/i;
/** Views of a part of somebody that is not their face. */
const ON_A_LIMB = /\b(?:macro|close|tight|insert|low|extreme)\b[^,.;]*\b(?:fists?|hands?|knuckles?|fingers?|palms?|wrists?|forearms?|elbows?|feet|foot|shoes?|soles?|sandals?|boots?|knees?|shins?|heels?|sash|sleeves?|blades?|weapon)\b/i;

/** Whose picture a view is, by the last of them it is on; null when it names nobody. */
function seenIn(view: string): string[] {
  return [...view.matchAll(/⟦(\d+)⟧/g)].map(([, index]) => index);
}

function viewShows(view: string, act: string, index: string): boolean {
  const inShot = seenIn(`${view} ${act}`).includes(index);
  const onFace = OF_A_FACE.test(view) && (ownerOf(view, seenIn(view).at(-1) ?? null) ?? index) === index && inShot;
  if (onFace) return true;
  if (!inShot) return false;
  if (FROM_BEHIND.test(view) || ON_A_LIMB.test(view)) return false;
  // A view on somebody else alone, in which this one does nothing, has them out of the picture.
  return seenIn(act).includes(index) || seenIn(view).includes(index);
}

/** Whether a shot as it is written would show this character's face. */
export function showsFaceOf(screenName: string, { camera, act }: Readonly<{ camera: string; act: string }>, cast: readonly Named[]): boolean {
  const index = String(cast.findIndex((member) => member.screenName === screenName));
  if (viewShows(withTokens(camera, cast), withTokens(act, cast), index)) return true;
  return textKeepingFacesAway(act, [screenName], cast) !== act;
}

/** A shot's view with these characters' backs to it. */
export function cameraKeepingFacesAway(camera: string, act: string, away: readonly string[], cast: readonly Named[]): string {
  const [view, done] = [withTokens(camera, cast), withTokens(act, cast)];
  const shown = cast.flatMap(({ screenName }, index) => (away.includes(screenName) && viewShows(view, done, String(index)) ? [index] : []));
  if (shown.length === 0) {
    // "She leaps", from below: whose face that is nobody can say, so it is nobody's.
    const isUnnamed = away.length > 0 && seenIn(`${view} ${done}`).length === 0 && /\b(?:he|she|they|him|her|them|his|their)\b/i.test(done);
    return isUnnamed && !FROM_BEHIND.test(view) && !ON_A_LIMB.test(view) ? `${camera.replace(/[.,;\s]+$/, '')}${camera ? ', from' : 'From'} behind` : camera;
  }
  const [first] = shown;
  const isOnThem = seenIn(view).includes(String(first)) || OF_A_FACE.test(view);
  if (isOnThem || !camera) return `From behind ${cast[first].screenName}, low, past the shoulder`;
  return `${camera.replace(/[.,;\s]+$/, '')}, ${shown.map((index) => cast[index].screenName).join(' and ')} with the back to the lens`;
}

/** A picture told in words, such as a film's first, with these characters' backs to it. */
export function placeKeepingFacesAway(text: string, away: readonly string[], cast: readonly Named[]): string {
  const told = withTokens(text, cast);
  const shown = cast.filter(({ screenName }, index) => away.includes(screenName) && told.includes(`⟦${index}⟧`));
  if (shown.length === 0 || FROM_BEHIND.test(told)) return text;
  return `${text.replace(/[.,;\s]+$/, '')}, ${shown.map(({ screenName }) => screenName).join(' and ')} with the back to the lens`;
}
