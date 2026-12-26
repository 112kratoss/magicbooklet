/**
 * A film that never shows a character's face. Kling 4.5 turns down films in which it knows some
 * faces, and lets the same film through once the camera looks away: a fight was refused with one
 * face in it for a moment, and passed with nothing changed but that face, filmed from behind, by his
 * hands and from afar (2026-12-26). The character stays who they are, in the same hair, body and
 * clothes. Nothing is disguised: what the model does not take is not asked for.
 *
 * The writers are told who it is and how to stage them. The code here makes sure of it: Kling films
 * what is written, so nothing it is sent speaks of that face, in a look, a shot or a view. It asks of
 * every word whose it is and what it is said of: "behind" somebody else shows them, a temple may be a
 * building, and a blow stays a blow. What it cannot leave out cleanly it says of the head instead.
 *
 * Nothing in this file calls a model, reads the database or spends a credit.
 */

type Named = Readonly<{ screenName: string }>;

// ---------------------------------------------------------------------------------------------
// The words of a face
// ---------------------------------------------------------------------------------------------

/** Not of a face: chin-length hair, a camera at eye level, the mouth of the cave. */
const SAID_OF_ELSE = '(?!(?:-|\\s+)(?:length|level|height|high|line)\\b)(?!\\s+of\\s+(?:the|an?|this|that|its)\\b)';
/** A face sewn or painted on something is part of the clothes. */
const NOT_ON_CLOTH = '(?!\\s+on\\s+(?:the|its|his|her|their|each|one)\\s+(?:back|chest|front|sleeves?|shoulders?|hem|belt|buckle|coat|robe|shirt|jacket|cloak|cape|shield|banner|wall)\\b)';
/** To face somebody, or to fall face down, shows nothing of one. */
const FACE = `(?<!\\b(?:cliff|rock|clock|wall|stone|building|mountain|hammer)(?:['’]s)?\\s)(?<!\\bface(?:-|\\s)to(?:-|\\s))faces?(?!-(?:down|up|first|off|to)|\\s+(?:each|one|him|her|them|off|away|down|up|forward|to\\s+face|us|the)\\b|\\s+⟦)${NOT_ON_CLOTH}`;
const EYE = `(?<!\\b(?:bird|worm)['’]?s(?:-|\\s))(?<!\\bfish(?:-|\\s)?)eyes?${NOT_ON_CLOTH}`;
const PART = `(?:${FACE}|${EYE}|eyebrows?|eyelids?|eyelashes|foreheads?|noses?|nostrils?|cheeks?|cheekbones?|mouths?|lips?|teeth|fangs?|chins?|jaws?|jawlines?)${SAID_OF_ELSE}`;
/** Words that are of a face only when they are somebody's: a temple, a brow of a hill, a class of pupils. */
const OWNED_PART = "(?<=(?:['’]s?|\\b(?:his|her|their|its|one|both|left|right|furrowed|raised|dark|pale|white|black|thin|thick|heavy))\\s)(?:temples?|brows?|pupils?|iris(?:es)?)";
/** A glare may be the sun's. */
const LOOK_ON_IT = '(?:expressions?|grin(?:s|ning|ned)?|smil(?:e|es|ing|ed)|smirk(?:s|ing|ed)?|sneer(?:s|ing|ed)?|scowl(?:s|ing|ed)?|frown(?:s|ing|ed)?|glar(?:es|ing|ed)|(?<!\\b(?:the|lens|sun|sun[\'’]s|headlight)\\s)glare(?!\\s+(?:of|off|from)\\b)|gaz(?:e|es|ing|ed)|star(?:e|es|ing|ed)|leer(?:s|ing|ed)?|wink(?:s|ing|ed)?|blink(?:s|ing|ed)?|grimac(?:e|es|ing|ed))';
const word = (words: string, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, flags);
const OF_A_FACE = word(`${PART}|${OWNED_PART}|${LOOK_ON_IT}|facial|bearded`);
/** In a description every brow is somebody's, and what is worn or grown on a face goes with it. */
const IN_A_LOOK = word(`${PART}|temples?|brows?|pupils?|iris(?:es)?|${LOOK_ON_IT}|facial|eyed|beards?|bearded|moustaches?|mustaches?|goatees?|stubble|blindfolds?|eyepatch(?:es)?|glasses|sunglasses|monocles?`);

const JOINING = /(,\s+(?:and|but|then|while|as)\s+|,\s+|\s+(?:but|then|while|as)\s+|\s+and\s+(?!(?<=⟦\d+⟧\s+and\s+)⟦))/;

function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').replace(/^[,;\s]+|[,;\s]+$/g, '').trim();
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------------------------------------------------------------------------------------------
// Who somebody is, seen from behind
// ---------------------------------------------------------------------------------------------

/** What a character is known by from behind: a part of a description that speaks of it is kept. */
const KNOWN_BY = word('hair|haired|fringe|bangs|ponytails?|braids?|locks|mane|spikes?|curls|bun|topknot|crown|coat|jacket|blazer|robes?|shirt|top|tunic|kimono|vest|waistcoat|suit|dress|uniform|trousers|pants|hakama|skirt|apron|cloak|cape|scarf|hood|hat|cap|helmet|mask|armou?r|collar|sleeves?|sash|belt|gloves?|boots?|shoes?|sandals?|body|build|frame|shoulders?|arms?|forearms?|hands?|legs?|torso|chest|waist|neck|back|wings?|tail|horns?|swords?|blades?|staff|spear|wheel|man|woman|men|women|person|figure|fighter|creature|beast');
const DESCRIBING = '(?:very|slightly|narrow|wide|large|big|small|round|sharp|slanted|slanting|almond|almond-shaped|deep-set|hooded|heavy|[a-z]+-lidded|upturned|downturned|uncovered|bright|vivid|dark|pale|light|cold|soft|thin|thick|straight|strong|high|square|pointed|long|short|clear|plain|calm|cruel|fierce|tense|lean|blue|red|green|brown|black|white|gr[ae]y|gold(?:en)?|amber|yellow|purple|violet|silver|strained|distorted|startled|dazed|clenched|slight|faint|broad|wry|grim|smug|wild|proud)';
/** "Two narrow", "a distorted": what is left of a face once it is gone. */
const WITHOUT_A_NOUN = new RegExp(`^(?:(?:two|both|an?|the|his|her|their|pair|of|and|${DESCRIBING})[,;]?\\s*)+$`, 'i');
const OWN_START = /^(?:an?|the|his|her|their|its|two|both|one)\b/i;
/** What joins a face to what is kept: hair over the eyes, a man with a scar across his cheek. */
const JOINS_A_FACE = /,?\s+(?:with|over|across|into|above|below|around|beside|under|near|between|past|to|down|on|in|at|hides?|hiding|covers?|covering|shades?|shading|frames?|framing|brush(?:es|ing)|touch(?:es|ing)|cross(?:es|ing)|reach(?:es|ing))\s+/gi;
/** What is left over once that is cut: "falls", "with a scar". */
const CUT_SHORT = /(?:,?\s+(?:falling|falls?|hanging|hangs?|sweeping|sweeps?|swept|drops?|dropping|down|parted|cut|that|which|and|with(?:\s+(?:an?|two|three|the|his|her|their))?(?:\s+[\w-]+){0,2}\s+(?:scars?|marks?|markings?|lines?|tattoos?|stripes?|patterns?)))+$/i;
const FACE_SUBJECT = new RegExp(`^(?:(?:the|an?|his|her|their|its|both|two|one)\\s+)?(?:[\\w-]+,?\\s+){0,2}?(?:${PART}|brows?|pupils?|iris(?:es)?)(?:\\s+|:)`, 'iu');
/** "Face framed by long silver hair": what is on this side of it. */
const FACE_BESIDE = new RegExp(`^.*?(?:${PART}|brows?)\\s+(?:(?:is|are|half|partly)\\s+)*(?:framed\\s+by|hidden\\s+(?:by|under|behind)|covered\\s+by|shadowed\\s+by|shaded\\s+by|under|beneath|above|below|behind)\\s+`, 'iu');

/** A part of a description with its words of a face cut out; nothing when they were what it was about. */
function describedWithoutFace(part: string): string {
  if (!IN_A_LOOK.test(part)) return part;
  const about = KNOWN_BY.test(part);
  if (!about) return '';
  const beside = part.replace(FACE_BESIDE, '');
  if (beside !== part && KNOWN_BY.test(beside)) return describedWithoutFace(beside);
  if (FACE_SUBJECT.test(part)) {
    const rest = part.split(/\s+with\s+/).slice(1).join(' with ');
    return rest && KNOWN_BY.test(rest) ? describedWithoutFace(rest) : '';
  }
  let left = part;
  for (let cuts = 0; cuts < 4; cuts += 1) {
    const at = IN_A_LOOK.exec(left);
    if (!at) break;
    const [before, after] = [left.slice(0, at.index), left.slice(at.index + at[0].length)];
    const joins = [...before.matchAll(JOINS_A_FACE)].at(-1);
    const kept = joins ? before.slice(0, joins.index) : before.replace(/(?:\b(?:an?|the|his|her|their|two|one|both)\s+)?(?:[\w-]+\s+)?$/i, '');
    left = `${kept.replace(CUT_SHORT, '')}${KNOWN_BY.test(after) ? after : ''}`;
  }
  left = tidy(left);
  return KNOWN_BY.test(left) && !IN_A_LOOK.test(left) ? left : '';
}

/** A sentence of a description without the face in it; nothing when that was all of it. */
function sentenceWithoutFace(sentence: string): string {
  if (!IN_A_LOOK.test(sentence) && !/-(?:eyed|faced|lipped|browed|jawed)\b/i.test(sentence)) return sentence;
  // "Marks: none on face, arms or wrists" says that there is nothing to draw.
  if (/^(?:no\b|marks?:?\s+none)/i.test(sentence) && IN_A_LOOK.test(sentence)) return '';
  // "A tall, grey-eyed woman" is still a tall woman.
  const plain = sentence.replace(/,?\s*[\w-]+-(?:eyed|faced|lipped|browed|jawed)(?=\s)/gi, '');
  const pieces = plain.split(JOINING);
  const kept: Array<{ joint: string; part: string }> = [];
  let wasCut = false;
  for (let at = 0; at < pieces.length; at += 2) {
    const part = describedWithoutFace(pieces[at]);
    if (!part) {
      // Its adjectives go with it: "two narrow, bright eyes", "a distorted, snarling face".
      const ownStart = OWN_START.test(pieces[at]);
      while (kept.length && WITHOUT_A_NOUN.test(kept.at(-1)!.part) && (!ownStart || OWN_START.test(kept.at(-1)!.part))) kept.pop();
      wasCut = true;
      continue;
    }
    // After a sentence that opened on the face, only what names something else is not still about it.
    if (kept.length === 0 && at > 0 && !KNOWN_BY.test(part)) continue;
    const joint = at === 0 || kept.length === 0 ? '' : pieces[at - 1];
    const endedOnWith = at > 0 && /^\s+and\s+$/.test(joint) && pieces[at - 2] !== kept.at(-1)?.part && /\swith\s/i.test(pieces[at - 2]);
    kept.push({ joint: endedOnWith ? ' with ' : joint, part });
    if (part !== pieces[at]) wasCut = true;
  }
  const left = tidy(kept.map(({ joint, part }) => joint + part).join(''));
  // A word alone, "arms" of "unmarked face and arms", says nothing either.
  return (wasCut || plain !== sentence) && (WITHOUT_A_NOUN.test(left) || !left.includes(' ')) ? '' : left;
}

/** A character's look for a film that never shows their face: their hair, their body and their clothes. */
export function lookWithoutFace(look: string): string {
  const sentences = look.split(/(?<=[.!?])\s+/).flatMap((sentence) => {
    const end = /[.!?]$/.exec(sentence)?.[0] ?? '';
    const parts = sentence.slice(0, sentence.length - end.length).split(/;\s*/).map(sentenceWithoutFace).filter(Boolean);
    return parts.length ? [`${capital(parts.join('; '))}${end}`] : [];
  });
  return sentences.join(' ') || 'Seen from behind.';
}

/** The same for the marks that never change, which are a list. */
export function marksWithoutFace(marks: string): string {
  return marks.split(/;\s*/).map((mark) => (mark ? sentenceWithoutFace(mark) : '')).filter(Boolean).join('; ');
}

// ---------------------------------------------------------------------------------------------
// What is done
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

const POSSESSIVE = "(?:(?:the\\s+)?⟦\\d+⟧(?:'s|’s|'|’)|his|her|their|the)";
const FACE_PART = `(?:${PART}|${OWNED_PART})`;
/** A move of the fight, in whatever form: what holds one is never left out. */
const STRIKE = word('(?:punch|kick|hit|strik|struck|slam|smash|slap|elbow|knee|hook|jab|stomp|slash|cut|stab|block|parr|catch|caught|grab|seiz|shov|push|pull|throw|thrown|threw|hurl|fling|flung|launch|crash|driv|drove|land|connect|snap|crack|break|broke|ram|chop|sweep|swept|tackl|uppercut|headbutt|clip|graz|glanc|rak|batter|pummel|swing|swung|dodg|duck|lung|charg|spin|roundhous|crush|knock|send|sent|rip|tear|tore|yank|drag|palm)(?:e|es|s|ed|ing|ping|ting|ming|bing|y|ies|ied|en|er)?');
/** A face that breaks into a smile breaks nothing. */
const BREAKS_INTO_A_LOOK = new RegExp(`\\b(?:break|crack|split|burst)\\w*\\s+into\\s+(?:an?\\s+)?(?:[\\w-]+,?\\s+){0,2}?${LOOK_ON_IT}`, 'giu');
const isBlow = (part: string) => STRIKE.test(part.replace(BREAKS_INTO_A_LOOK, ''));
/** A blow or a limb that goes to a face: "into THE COOK's lower jaw", "up under the chin". */
const TO_A_FACE = new RegExp(`\\b(to|into|at|against|across|past|under|over|on|by|toward|towards|beside|off|in|from)\\s+(${POSSESSIVE})\\s+(?:[\\w-]+\\s+){0,2}?${FACE_PART}(?![\\p{L}\\p{N}])`, 'giu');
const SOMEBODYS_FACE = new RegExp(`(?<![\\p{L}\\p{N}])(${POSSESSIVE})\\s+(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}(?:\\s+and\\s+${FACE_PART})*(?![\\p{L}\\p{N}])`, 'giu');
/** Where something runs that is no blow: "sweat runs down his cheek", "vanishes before her eyes". */
const RUNS_ON_A_FACE = new RegExp(`(?:\\s+with\\s+(?:an?|one|his|her|their)\\s+(?:hands?|fists?|fingers?))?,?\\s+(?:before|down|across|over|on|in|under|along|behind|at|beside|by|near)\\s+(?:the\\s+corners?\\s+of\\s+)?(${POSSESSIVE})\\s+(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}$`, 'iu');
/** "With his eyes half shut", to the end of the part. */
const WITH_A_FACE = new RegExp(`,?\\s+with\\s+(?:(${POSSESSIVE})\\s+)?(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}(?![\\p{L}\\p{N}])[^,;]*$`, 'iu');
const WITH_A_LOOK = new RegExp(`,?\\s+(?:with|in)\\s+(?:an?\\s+|the\\s+|his\\s+|her\\s+|their\\s+)?(?:[\\w-]+,?\\s+){0,3}?${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'giu');
/** "With thick black facial lines", wherever it is said. */
const FACIAL = new RegExp(`,?\\s+(?:with|and|in)\\s+(?:${POSSESSIVE}\\s+|an?\\s+)?(?:[\\w-]+,?\\s+){0,3}?facial\\s+[\\w-]+`, 'giu');
/** "Side light catches faces": of nobody in particular, and so of the hidden one too. */
const FACES_IN_A_LIGHT = /(?<=\b(?:catch(?:es|ing)?|lights?|lighting|touch(?:es|ing)?|strik(?:es|ing)|on|over|across|of|all|both)\s)faces\b/gi;
const LOOKS = new RegExp(`(?<![\\p{L}\\p{N}])${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'giu');
const SUBJECT = '(?:(?:the\\s+)?⟦\\d+⟧(?:,?\\s+and\\s+(?:the\\s+)?⟦\\d+⟧)*|he|she|they)';
/** A part that is an expression and nothing else: "THE COOK smirks at …", "his eyes widen", "a grin splits …". */
const ONLY_A_LOOK = [
  new RegExp(`^(?:${SUBJECT}\\s+)?(?:[\\w-]+ly\\s+)?${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`^(?:with\\s+|in\\s+)?(?:${POSSESSIVE}\\s+|an?\\s+|both\\s+|one\\s+|two\\s+)?(?:[\\w'’-]+,?\\s+){0,2}?(?:${FACE_PART}|${LOOK_ON_IT}|looks?\\s+on)(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`^(?:${SUBJECT}\\s+)?(?:fix|cast|avert|narrow|open|shut|clos|bar|grit|clench|wip|widen|lower|rais|lift|lick|purs|roll|squeez|furrow|set)(?:s|es|e|ing|ting|ed)?\\s+${POSSESSIVE}\\s+(?:[\\w-]+\\s+){0,2}?(?:${FACE_PART}|${LOOK_ON_IT})(?![\\p{L}\\p{N}])`, 'iu'),
  // "Dark facial marks", one of the things a picture is made of.
  new RegExp(`^(?:with\\s+)?(?:${POSSESSIVE}\\s+|an?\\s+)?(?:[\\w-]+,?\\s+){0,3}?facial\\s+[\\w-]+`, 'iu'),
  /^(?:an?\s+)?(?:[\w-]+\s+){1,3}?(?:twists?|crosses|splits|spreads|flickers|plays|tugs|curls|creeps|flashes|fills|lights)\b/i,
];
/** A part that says what somebody does next, and not what stands beside them: "drives a knee", not "arms flung out". */
const IS_A_MOVE = /^(?:[\w-]+ly\s+)?(?!(?:hands|fists|arms|legs|feet|shoulders|knuckles|fingers|sleeves|sparks|robes|knees|elbows|limbs)\b)[a-z]+s\b/i;
/** "A startled" of "a startled, dazed look", once the look is gone. */
const LEFT_HANGING = new RegExp(`(?:,?\\s+(?:while\\s+)?(?:wear(?:s|ing)|giv(?:es|ing)|flash(?:es|ing)|show(?:s|ing)|(?:settl|break)(?:es|s|ing)\\s+into|into|and|with|in)|,)\\s+(?:an?|his|her|their)(?:,?\\s+(?:[\\w-]+ly\\s+)?(?:[\\w-]+(?:ed|ful|less|ish|ous|ive)|${DESCRIBING}))+$`, 'i');
const ONLY_A_SUBJECT = new RegExp(`^${SUBJECT}$`, 'i');
const OF_A_FACE_FIRST = new RegExp(`^(?:${POSSESSIVE}\\s+)?(?:[\\w-]+\\s+){0,2}?${FACE_PART}(?![\\p{L}\\p{N}])`, 'iu');
const TWO_SUBJECTS = new RegExp(`^(?:[\\w-]+\\s+){0,2}?${FACE_PART}\\s+(\\w+)(\\s.*)$`, 'iu');

function ownerOf(part: string, before: string | null): string | null {
  const at = OF_A_FACE.exec(part);
  const lead = part.slice(0, at?.index ?? 0);
  const named = [...lead.matchAll(/⟦(\d+)⟧/g)];
  return named.at(-1)?.[1] ?? before;
}

/** A part that cannot go, with what it says of a hidden face said of the head. */
function saidOfTheHead(part: string, isShown: (whose: string) => boolean, goesOn: boolean): string {
  const stays = goesOn || isBlow(part);
  return part
    .replace(WITH_A_FACE, (whole, whose = '') => (isShown(whose) || stays ? whole : ''))
    .replace(RUNS_ON_A_FACE, (whole, whose: string) => (isShown(whose) || stays ? whole : ''))
    .replace(SOMEBODYS_FACE, (whole, whose: string) => (isShown(whose) ? whole : `${whose} head`))
    .replace(WITH_A_LOOK, '')
    .replace(FACIAL, '')
    .replace(FACES_IN_A_LIGHT, 'figures')
    .replace(LOOKS, (look) => (/ing$/i.test(look) ? 'turning' : /ed$/i.test(look) ? 'turned' : /s$/i.test(look) ? 'turns' : 'turn'));
}

/** The next part once the one that said whose it is has gone. */
function withItsSubject(part: string, owed: string, relates: string | null): string {
  const who = /^(who|whom|whose|which|that)\s+/i.exec(part)?.[1].toLowerCase();
  if (who) {
    const rest = part.replace(/^\S+\s+/, '');
    if (who === 'which' || who === 'that') return `it ${rest}`;
    return `⟦${relates ?? owed}⟧${who === 'whose' ? "'s" : ''} ${rest}`;
  }
  if (/^(?:he|she|they)\b/i.test(part)) return part.replace(/^\S+/, `⟦${owed}⟧`);
  if (/^(?:his|her|their)\s/i.test(part)) return part.replace(/^\S+/, `⟦${owed}⟧'s`);
  if (/^(?:⟦|it\b|the\b|an?\b)/i.test(part)) return part;
  // "drives a knee" is theirs, "both hands rising" stands beside them, and "both feet leave the tiles" is a sentence.
  if (IS_A_MOVE.test(part)) return `⟦${owed}⟧ ${part}`;
  return /\w(?:ing|ed)\b|\b(?:out|up|wide|low|raised)$/i.test(part) ? `⟦${owed}⟧, ${part}` : part;
}

/**
 * What is done in a film, with nothing of these characters' faces in it. A blow to the face is one to
 * the head, an expression is left out, and everybody else keeps theirs. Empty when the face was all of it.
 */
export function textKeepingFacesAway(text: string, away: readonly string[], cast: readonly Named[]): string {
  const hidden = new Set(cast.flatMap(({ screenName }, index) => (away.includes(screenName) ? [String(index)] : [])));
  if (hidden.size === 0) return text;
  const isShown = (whose: string) => {
    const named = /⟦(\d+)⟧/.exec(whose)?.[1];
    return named !== undefined && !hidden.has(named);
  };
  let last: string | null = null;
  let ended = '.';
  const sentences = withTokens(text.replace(/\bin (?:the|a) blink of an eye\b/gi, 'in an instant'), cast).split(/(?<=[.;!?])\s+/).flatMap((sentence) => {
    const end = /[.;!?]+$/.exec(sentence)?.[0] ?? '';
    const pieces = sentence.slice(0, sentence.length - end.length).split(JOINING);
    let kept = '';
    /** Whose the next part is, when the part that named them is gone, and the last it named. */
    let owed: { whose: string; relates: string | null } | null = null;
    /** What a part that is gone was joined by, and whether what follows still describes it. */
    let gone: { joint: string; described: boolean; ofItself: boolean } | null = null;
    let changed = false;
    for (let at = 0; at < pieces.length; at += 2) {
      let part = pieces[at];
      let joint = at === 0 ? '' : pieces[at - 1];
      // "Their faces are tense and focused": the second word goes with the first.
      const isBare = !/^(?:⟦|he\b|she\b|they\b|it\b)/i.test(part) && !OWN_START.test(part) && !IS_A_MOVE.test(part);
      if (gone?.described && isBare && (part.split(/\s+/).length <= 2 || joint.trim() === 'and')) continue;
      // "His eyes open wide, then settle …": the eyes still do.
      if (gone?.ofItself && !kept && isBare && /\b(?:then|and)\b/.test(joint)) continue;
      const named = tokensIn(part);
      const owner = ownerOf(part, last);
      const isHidden = owner === null || hidden.has(owner);
      if (OF_A_FACE.test(part) && !isHidden && isBlow(part)) {
        // "His knee drives up under the chin": the chin is not his, and a head serves for anybody's.
        const struck = part.replace(TO_A_FACE, (whole, how: string, whose: string) => (/^the$/i.test(whose) ? `${how} ${whose} head` : whole));
        changed ||= struck !== part;
        part = struck;
      } else if (OF_A_FACE.test(part) && isHidden) {
        changed = true;
        const blow = isBlow(part);
        // "A dazed look on the face" is no blow to it.
        const isOnlyALook = /\blooks?\s+(?:on|across)\b/i.test(part) || ONLY_A_LOOK.some((look) => look.test(part));
        const alsoDoes = joint.trim() === 'and' && /^(?:the|his|her|their|an?|⟦\d+⟧['’]s)\s+(?:[\w-]+\s+){0,2}[\w-]+$/i.test(kept) ? TWO_SUBJECTS.exec(part) : null;
        if (alsoDoes) {
          // "His raised hand and alert eyes show …": the hand still does.
          kept += ` ${/s$/i.test(alsoDoes[1]) ? alsoDoes[1] : `${alsoDoes[1]}s`}${alsoDoes[2]}`;
          continue;
        }
        if (isOnlyALook && !blow) {
          if (!OWN_START.test(part) && named.length === 0) kept = kept.replace(LEFT_HANGING, '');
          // "THE COOK, eyes wide, raises a fist": with only the name kept, what comes next says whose it is.
          if (ONLY_A_SUBJECT.test(kept)) kept = '';
          // Whoever goes with it is named again by what they do next, unless the sentence is still theirs.
          const whose = named[0] ?? (kept ? null : last);
          owed = whose !== null ? { whose, relates: named.at(-1) ?? null } : null;
          gone = { joint, described: /\b(?:is|are|was|were|stays?|grows?|goes|remains?|looks?)\b/i.test(part), ofItself: OF_A_FACE_FIRST.test(part) };
          if (named.length) last = named[0];
          continue;
        }
        const struck = part.replace(TO_A_FACE, (whole, how: string, whose: string) => (
          isShown(whose) || (!blow && !/^(?:to|into|against|towards?|past|off)$/i.test(how)) ? whole : `${how} ${whose} head`
        ));
        // "On his smiling face and raised hand": with the face cut out, the hand would hang.
        const next = pieces[at + 2] ?? '';
        const goesOn = pieces[at + 1]?.trim() === 'and' && next !== '' && !IS_A_MOVE.test(next) && !next.startsWith('⟦');
        part = OF_A_FACE.test(struck) ? saidOfTheHead(struck, isShown, goesOn) : struck;
      }
      if (owed) part = withItsSubject(part, owed.whose, owed.relates);
      if (gone && /^\s+and\s+$/.test(joint) && gone.joint.startsWith(',') && !IS_A_MOVE.test(part) && !part.startsWith('⟦')) joint = ', ';
      owed = null;
      gone = null;
      last = tokensIn(part)[0] ?? last;
      kept += kept ? joint + part : part;
    }
    const startsAnew = ended !== ';';
    ended = end.slice(-1);
    if (!changed) return [`${kept}${end}`];
    const left = tidy(kept);
    return left ? [`${startsAnew ? capital(left) : left}${end}`] : [];
  });
  const kept = sentences.join(' ');
  return withNames(/;\s*$/.test(kept) && !/;\s*$/.test(text) ? kept.replace(/;\s*$/, '.') : kept, cast);
}

// ---------------------------------------------------------------------------------------------
// From where it is seen
// ---------------------------------------------------------------------------------------------

/** Views in which nobody has a face. */
const HIDES_ALL = /\b(?:silhouettes?|tiny|far (?:off|away|below|above)|small in (?:the )?frame|overhead|bird['’]?s[- ]eye|straight down|top-down|from (?:directly |straight |high )?above|extreme (?:wide|long)|on the (?:feet|hands|fists))\b/i;
/** What a back is seen by, and what may fly at the lens without a face behind it. */
const NO_FACE_ON_IT = '(?:back|backs|shoulders?|nape|sash|coat|cape|cloak|robe|sleeves?|heels?|fists?|hands?|knuckles?|fingers?|palms?|wrists?|forearms?|arms?|elbows?|feet|foot|shoes?|soles?|sandals?|boots?|knees?|shins?|legs?|calf|calves|blades?|swords?|weapon)';
const ON_A_LIMB = new RegExp(`\\b(?:macro|close|tight|insert|low|extreme)\\b[^,.;]*\\b(?:${NO_FACE_ON_IT})\\b`, 'i');
const FROM_BEHIND_THEM = /\b(?:from (?:behind|the back)|behind (?:both|them|him|her|the (?:fighters|two|pair))|backs? (?:to|turned))\b(?!\s+(?:⟦|to\b))/i;
const FRONT_ON = /\b(?:front-on|head-on|frontal|from the front|in profile|profile|side view|side-on|three-quarter|fac(?:es|ing) (?:us|the (?:lens|camera|viewer))|(?:at|toward|towards|into) (?:us|the (?:lens|camera)))\b/gi;
const HIDING = /\bhid(?:es|ing|den)\b[^,;.]*/gi;
/** A camera that goes all the way round somebody passes their face. Half a circle behind the back does not. */
const CIRCLES = /\b(?:orbit\w*|circling|circles?\s+(?:round|around|them|him|her|both|the|all|⟦)|full circles?|360[- ]?degrees?|all the way (?:a)?round|(?:rac|swing|spin|arc|whirl|sweep)\w*\s+(?:a)?round\s+(?:them|him|her|both|the (?:fighters|two|pair)|⟦))/i;

/** The parts of a view, with what joins them between. */
const viewParts = (view: string) => view.split(/(\s*[,;.]\s+|\s+(?:and|then|while)\s+(?!⟦))/);
/** "A three-quarter view" is an angle, and no quarter of a circle. */
const goesAllTheWay = (part: string) => CIRCLES.test(part) && !/\bhalf\b|(?<!\bthree[- ])\bquarter\b/i.test(part);
const passesTheFace = (view: string) => viewParts(view).some(goesAllTheWay);

/** A view without the moves that go all the way round, for a film with a face in it that is not shown. */
export function viewWithoutCircling(view: string): string {
  if (!passesTheFace(view)) return view;
  const pieces = viewParts(view);
  const kept: string[] = [];
  for (let at = 0; at < pieces.length; at += 2) {
    if (goesAllTheWay(pieces[at])) continue;
    kept.push(kept.length ? (pieces[at - 1] ?? '') + pieces[at] : pieces[at]);
  }
  return capital(tidy(kept.join('')));
}

const tokensIn = (text: string) => [...text.matchAll(/⟦(\d+)⟧/g)].map(([, index]) => index);

/** Whose back a view is on, by what it says of each. */
function backsIn(view: string): Set<string> {
  const backs = new Set<string>();
  for (const [, first, second] of view.matchAll(/\b(?:behind|past|over)\s+⟦(\d+)⟧(?:\s+and\s+⟦(\d+)⟧)?/gi)) {
    backs.add(first);
    if (second) backs.add(second);
  }
  for (const [, index] of view.matchAll(/⟦(\d+)⟧(?:['’]s?\s+(?:[\w-]+\s+){0,2}(?:backs?|shoulders?|nape|sash)\b|\s+(?:seen\s+)?from\s+(?:behind|the\s+back)|(?:\s+and\s+⟦\d+⟧)?\s+with\s+(?:the|his|her|their)\s+backs?\b)/gi)) backs.add(index);
  for (const [, index] of view.matchAll(/⟦\d+⟧\s+and\s+⟦(\d+)⟧\s+with\s+(?:the|his|her|their)\s+backs?\b/gi)) backs.add(index);
  return backs;
}

/** Whether a view shows this character's face in a shot of this act. */
function viewShows(written: string, act: string, index: string): boolean {
  const view = written.replace(HIDING, 'hiding');
  const [inView, inAct] = [tokensIn(view).includes(index), tokensIn(act).includes(index)];
  if (!inView && !inAct) return false;
  const onlyInAct = tokensIn(act)[0] === index;
  const faceAt = OF_A_FACE.exec(view);
  const faceOf = faceAt && tokensIn(view.slice(0, faceAt.index)).at(-1);
  if (faceAt && (faceOf === index || (faceOf === undefined && (inView || onlyInAct)))) return true;
  const backs = backsIn(view);
  for (const front of view.matchAll(FRONT_ON)) {
    const before = view.slice(0, front.index);
    // "A frontal view of THE COOK" is of the one it goes on to name.
    const owner = /^[^,;.⟦]*\b(?:of|on|onto|at)\s+(?:the\s+)?⟦(\d+)⟧/i.exec(view.slice(front.index + front[0].length))?.[1] ?? tokensIn(before).at(-1);
    // "THE COOK's fist into the lens", "past THE COOK's sash at the lens".
    const isALimb = new RegExp(`\\b${NO_FACE_ON_IT}\\b[^⟦]*$`, 'i').test(owner === undefined ? before : before.slice(before.lastIndexOf('⟦')));
    if (!isALimb && (owner === index || (owner === undefined && !backs.has(index)))) return true;
  }
  if (backs.has(index)) return false;
  if (HIDES_ALL.test(view)) return false;
  if (written !== view) return false;
  const onSomebodysBack = backs.size > 0;
  if (inView) {
    if (new RegExp(`⟦${index}⟧['’]s?\\s+(?:[\\w-]+\\s+){0,2}${NO_FACE_ON_IT}\\b`, 'i').test(view)) return false;
    return onSomebodysBack || !FROM_BEHIND_THEM.test(view);
  }
  if (onSomebodysBack) return true;
  if (FROM_BEHIND_THEM.test(view) || ON_A_LIMB.test(view)) return false;
  // Close on somebody else, this one is out of the picture.
  return !/\b(?:close|closer|close-up|tight|medium|waist-up|chest-up|insert|macro|on|onto)\b[^,;.]*⟦/i.test(view);
}

/** Whether a shot as it is written would show this character's face. */
export function showsFaceOf(screenName: string, { camera, act }: Readonly<{ camera: string; act: string }>, cast: readonly Named[]): boolean {
  const index = String(cast.findIndex((member) => member.screenName === screenName));
  const [view, done] = [withTokens(camera, cast), withTokens(act, cast)];
  const isInShot = tokensIn(`${view} ${done}`).includes(index);
  if (viewShows(view, done, index) || (isInShot && passesTheFace(view))) return true;
  return textKeepingFacesAway(act, [screenName], cast) !== act;
}

/** Views that hide everybody, for a shot of two whose faces are both kept away. */
const NOBODY_SEEN = [
  'Straight down from above, tracking with them',
  'Far off and low, both small in the frame, tracking with them',
  'At ankle height, on the feet, fists and what they strike',
] as const;

/** A shot's view with these characters' backs to it. */
export function cameraKeepingFacesAway(camera: string, act: string, away: readonly string[], cast: readonly Named[]): string {
  const [asWritten, done] = [withTokens(camera, cast), withTokens(act, cast)];
  const inShot = new Set(tokensIn(`${asWritten} ${done}`));
  const hidden = cast.flatMap(({ screenName }, index) => (away.includes(screenName) && inShot.has(String(index)) ? [String(index)] : []));
  if (hidden.length === 0) {
    // "She leaps", from below: whose face that is nobody can say, so it is nobody's.
    const isUnnamed = away.length > 0 && inShot.size === 0 && /\b(?:he|she|they|him|her|them|his|their)\b/i.test(done);
    const isAway = HIDES_ALL.test(asWritten) || FROM_BEHIND_THEM.test(asWritten) || ON_A_LIMB.test(asWritten);
    return isUnnamed && !isAway ? `${camera.replace(/[.,;\s]+$/, '')}${camera ? ', from' : 'From'} behind` : camera;
  }
  const view = viewWithoutCircling(asWritten);
  const shown = hidden.filter((index) => viewShows(view, done, index));
  if (shown.length === 0 && view) return view === asWritten ? camera : withNames(view, cast);
  const nameOf = (index: string) => cast[Number(index)].screenName;
  if (hidden.length > 1) {
    const backs = [...backsIn(view)].filter((index) => !shown.includes(index));
    // Over one of them, the other faces us: a back that fills the frame is in front of that face.
    const isOnThem = shown.some((index) => tokensIn(view).includes(index));
    return backs.length && !isOnThem && view.search(FRONT_ON) < 0 && !OF_A_FACE.test(view)
      ? withNames(`${view.replace(/[.,;\s]+$/, '')}, ${nameOf(backs[0])} filling the frame and hiding ${shown.map(nameOf).join(' and ')}`, cast)
      : NOBODY_SEEN[done.length % NOBODY_SEEN.length];
  }
  const [only] = hidden;
  const turned = `From behind ${nameOf(only)}, low, past the shoulder`;
  if (!view || tokensIn(view).includes(only) || backsIn(view).size > 0 || OF_A_FACE.test(view)) return turned;
  const plain = tidy(view.split(/(?<=[,;.])\s+/).filter((part) => part.search(FRONT_ON) < 0).join(' '));
  return plain ? withNames(`${capital(plain.replace(/[.,;\s]+$/, ''))}, ${nameOf(only)} with the back to the lens`, cast) : turned;
}

/** A picture told in words, such as a film's first, with these characters' backs to it. */
export function placeKeepingFacesAway(text: string, away: readonly string[], cast: readonly Named[]): string {
  const told = withTokens(text, cast);
  const shown = cast.filter(({ screenName }, index) => away.includes(screenName) && viewShows(told, '', String(index)));
  if (shown.length === 0) return text;
  return `${text.replace(/[.,;\s]+$/, '')}, ${shown.map(({ screenName }) => screenName).join(' and ')} with the back to the lens`;
}
