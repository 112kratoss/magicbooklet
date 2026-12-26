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
 * building, and a blow stays a blow. An expression is never simply struck out, since whoever the rest
 * of the sentence is about may go with it: the body says it instead, from behind as well as from the front.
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
/** But "with a snarl on his face THE COOK leaps" is of one. */
const HIS_FACE = '(?<=\\b(?:his|her|their)\\s)faces?(?=\\s+(?:⟦|(?:away|up|down|forward|off|to|the)\\b))';
const EYE = `(?<!\\b(?:bird|worm)['’]?s(?:-|\\s))(?<!\\bfish(?:-|\\s)?)eyes?${NOT_ON_CLOTH}`;
const PART = `(?:${FACE}|${HIS_FACE}|${EYE}|eyebrows?|eyelids?|eyelashes|foreheads?|noses?|nostrils?|cheeks?|cheekbones?|mouths?|lips?|teeth|fangs?|chins?|jaws?|jawlines?)${SAID_OF_ELSE}`;
/** Words that are of a face only when they are somebody's: a temple, a brow of a hill, a class of pupils. */
const OWNED_PART = "(?<=(?:['’]s?|\\b(?:his|her|their|its|one|both|left|right|furrowed|raised|dark|pale|white|black|thin|thick|heavy))\\s)(?:temples?|brows?|pupils?|iris(?:es)?)|brows?(?=\\s+(?:furrowed|raised|knit(?:ted)?|creased|drawn|lowered|arched|set)\\b)";
/** A glare may be the sun's. */
const LOOK_ON_IT = '(?:expressions?|grin(?:s|ning|ned)?|smil(?:e|es|ing|ed)|smirk(?:s|ing|ed)?|sneer(?:s|ing|ed)?|scowl(?:s|ing|ed)?|frown(?:s|ing|ed)?|glar(?:es|ing|ed)|(?<!\\b(?:the|lens|sun|sun[\'’]s|headlight)\\s)glare(?!\\s+(?:of|off|from)\\b)|gaz(?:e|es|ing|ed)|star(?:e|es|ing|ed)|leer(?:s|ing|ed)?|wink(?:s|ing|ed)?|blink(?:s|ing|ed)?|grimac(?:e|es|ing|ed))';
const word = (words: string, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, flags);
const OF_A_FACE = word(`${PART}|${OWNED_PART}|${LOOK_ON_IT}|facial|bearded`);
/** In a description every brow is somebody's, and what is worn or grown on a face goes with it. */
const IN_A_LOOK = word(`${PART}|temples?|brows?|pupils?|iris(?:es)?|${LOOK_ON_IT}|facial|eyed|beards?|bearded|moustaches?|mustaches?|goatees?|stubble|blindfolds?|eyepatch(?:es)?|glasses|sunglasses|monocles?`);

/**
 * Where a sentence may be taken apart. "THE COOK and THE MONK charge" is one of them no less than "between
 * THE COOK and THE MONK", and "at THE COOK and THE MONK's fist misses" two.
 */
const JOINING = /(,\s+(?:and|but|then|while|as)\s+|,\s+|\s+(?:but|then|while|as)\s+|\s+and\s+(?!(?<=(?:^|[,;]\s+|\b(?:as|while|then|but)\s+)⟦\d+⟧\s+and\s+)⟦)(?!(?<=⟦\d+⟧\s+and\s+)⟦\d+⟧(?!['’]s|\s+[a-z]*[a-rt-z]s\b)))/;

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

const tokensIn = (text: string) => [...text.matchAll(/⟦(\d+)⟧/g)].map(([, index]) => index);

const POSSESSIVE = "(?:(?:the\\s+)?⟦\\d+⟧(?:'s|’s|'|’)|his|her|their|the)";
const FACE_PART = `(?:${PART}|${OWNED_PART})`;
/** A move of the fight, in whatever form: what holds one is never left out. */
const STRIKE = word('(?:punch|kick|hit|strik|struck|slam|smash|slap|elbow|knee|hook|jab|stomp|slash|cut|stab|block|parr|catch|caught|grab|seiz|shov|push|pull|throw|thrown|threw|hurl|fling|flung|launch|crash|driv|drove|land|connect|snap|crack|break|broke|ram|chop|sweep|swept|tackl|uppercut|headbutt|clip|graz|glanc|rak|batter|pummel|swing|swung|dodg|duck|lung|charg|spin|roundhous|crush|knock|send|sent|rip|tear|tore|yank|drag|palm|flick|tap|pok|grip|pinch|clutch|bit|grind|rub|smear)(?:e|es|s|ed|ing|ping|ting|ming|bing|y|ies|ied|en|er)?');
/** A face that breaks into a smile breaks nothing. */
const BREAKS_INTO_A_LOOK = new RegExp(`\\b(?:break|crack|split|burst)\\w*\\s+(?:into\\s+)?(?:an?\\s+)?(?:[\\w-]+,?\\s+){0,2}?${LOOK_ON_IT}`, 'giu');
/** "Grips his jaw", "grinds his face into the tiles": what is told right after a blow is what it takes hold of. */
const TAKES_HOLD = new RegExp(`${STRIKE.source}\\s+$`, 'iu');
/** What only eyes and lips do, in the words of a blow: "his eyes snap open", "her gaze cuts to the door", "his jaw locks shut". */
const EYES = '(?:eyes?|eyelids?|pupils?|iris(?:es)?|brows?|eyebrows?|gazes?|glares?|stares?|lips?|teeth)';
const EYES_DO = new RegExp(`\\b(?:${EYES}\\s+(?:[\\w-]+ly\\s+)?[a-z]+|(?<!\\bwith\\s+(?:an?|his|her|their)\\s+(?:[\\w-]+,?\\s+){0,3})(?:grin|smile|smirk|sneer|scowl|frown|leer|expression|look)\\s+(?:[\\w-]+ly\\s+)?[a-z]+s|(?:jaws?|mouths?|faces?)\\s+(?:[\\w-]+ly\\s+)?[a-z]+\\s+(?:open|shut|closed|wide|slack|tight))\\b`, 'giu');
const isBlow = (part: string) => STRIKE.test(part.replace(BREAKS_INTO_A_LOOK, '').replace(EYES_DO, ''));
/** A blow or a limb that goes to a face: "into THE COOK's lower jaw", "up under the chin". */
const TO_A_FACE = new RegExp(`\\b(to|into|at|against|across|past|under|over|on|by|toward|towards|beside|off|in|from)\\s+(${POSSESSIVE})\\s+(?:[\\w-]+\\s+){0,2}?${FACE_PART}(?![\\p{L}\\p{N}])`, 'giu');
const SOMEBODYS_FACE = new RegExp(`(?<![\\p{L}\\p{N}])(${POSSESSIVE})\\s+(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}(?:\\s+and\\s+${FACE_PART})*(?![\\p{L}\\p{N}])`, 'giu');
/** Where something runs that is no blow: "sweat runs down his cheek", "vanishes before her eyes". */
const RUNS_ON_A_FACE = new RegExp(`(?:\\s+with\\s+(?:an?|one|his|her|their)\\s+(?:hands?|fists?|fingers?))?,?\\s+(?:before|down|across|over|on|in|under|along|behind|at|beside|by|near)\\s+(?:the\\s+corners?\\s+of\\s+)?(${POSSESSIVE})\\s+(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}$`, 'iu');
/** "With his eyes half shut", to the end of the part. */
const WITH_A_FACE = new RegExp(`,?\\s+with\\s+(?:(${POSSESSIVE})\\s+)?(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}(?![\\p{L}\\p{N}])[^,;]*$`, 'iu');
const LED_BY_A_FACE = /^with\s+(?:[\w-]+,?\s+){1,5}?on\s+(?:his|her|their)\s+(?:faces?|lips|mouth)\s+(?=⟦)/i;
const WITH_A_LOOK = new RegExp(`,?\\s+(?:with|in)\\s+(?:an?\\s+|the\\s+|his\\s+|her\\s+|their\\s+)?(?:[\\w-]+,?\\s+){0,3}?${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'giu');
/** "With thick black facial lines", wherever it is said. */
const FACIAL = new RegExp(`,?\\s+(?:with|and|in)\\s+(?:${POSSESSIVE}\\s+|an?\\s+)?(?:[\\w-]+,?\\s+){0,3}?facial\\s+[\\w-]+`, 'giu');
/** "Side light catches faces": of nobody in particular, and so of the hidden one too. */
const FACES_IN_A_LIGHT = /(?<=\b(?:catch(?:es|ing)?|lights?|lighting|touch(?:es|ing)?|strik(?:es|ing)|on|over|across|of|all|both)\s)faces\b/gi;
/** "Rises grinning". */
const LOOKING_SO = new RegExp(`(?<=\\w)\\s+(?=\\w+ing$)${LOOK_ON_IT}$`, 'iu');
/** "With a grin slams THE MONK into the floor": the slam is told in the same breath. */
const WITH_A_LOOK_ACTS = new RegExp(`^with\\s+(?:an?|his|her|their)\\s+(?:[\\w-]+,?\\s+){0,3}?${LOOK_ON_IT}\\s+(?=[a-z]+s\\b)`, 'iu');
/** A hand laid over a face, by whoever's it is, is one over the head. */
const HAND_OVER_A_FACE = new RegExp(`(?<=\\b(?:hands?|palms?|arms?|forearms?|fingers?|sleeves?)\\s+(?:over|across|around|on|onto)\\s+(?:his|her|their))\\s+(?:[\\w-]+\\s+)?${FACE_PART}(?![\\p{L}\\p{N}])`, 'giu');
const LOOKS = new RegExp(`(?<![\\p{L}\\p{N}])${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'giu');
const SUBJECT = '(?:(?:the\\s+)?⟦\\d+⟧(?:,?\\s+and\\s+(?:the\\s+)?⟦\\d+⟧)*|(?:he|she|they|who)\\b)';
/** A part that is an expression and nothing else: "THE COOK smirks at …", "his eyes widen", "a grin splits …". */
const ONLY_A_LOOK = [
  new RegExp(`^(?:${SUBJECT}\\s+)?(?:(?:is|are|was|were|keeps?|stays?|stands?|starts?)\\s+(?:still\\s+)?)?(?:[\\w-]+ly\\s+)?${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`^(?:with\\s+|in\\s+)?(?:${POSSESSIVE}\\s+|an?\\s+|both\\s+|one\\s+|two\\s+)?(?:[\\w'’-]+,?\\s+){0,2}?(?:${FACE_PART}|${LOOK_ON_IT}|looks?\\s+on)(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`^(?:${SUBJECT}\\s+)?(?:fix|cast|avert|narrow|open|shut|clos|bar|grit|clench|wip|widen|lower|rais|lift|lick|purs|roll|squeez|furrow|set|open)(?:s|es|e|ing|ting|ed)?\\s+(?:${POSSESSIVE}|one|both|an)\\s+(?:[\\w-]+\\s+){0,2}?(?:${FACE_PART}|${LOOK_ON_IT})(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`^(?:${SUBJECT}\\s+)?(?:[\\w-]+ly\\s+)?(?:crack|flash|giv|wear|show|forc|manag|break|split|bear|bore|wore|gave)\\w*\\s+(?:into\\s+)?(?:an?\\s+|the\\s+|his\\s+|her\\s+|their\\s+)?(?:[\\w-]+,?\\s+){0,2}?(?!\\w+(?:ing|ed)\\b)${LOOK_ON_IT}(?![\\p{L}\\p{N}])`, 'iu'),
  // "Dark facial marks", one of the things a picture is made of.
  new RegExp(`^(?:with\\s+)?(?:${POSSESSIVE}\\s+|an?\\s+)?(?:[\\w-]+,?\\s+){0,3}?facial\\s+[\\w-]+`, 'iu'),
  /^(?:an?\s+)?(?:[\w-]+\s+){1,3}?(?:twists?|crosses|splits|spreads|flickers|plays|tugs|curls|creeps|flashes|fills|lights)\b/i,
];
/** A part that says what somebody does next, and not what stands beside them: "drives a knee", not "arms flung out". */
const IS_A_MOVE = /^(?:[\w-]+ly\s+)?(?!(?:hands|fists|arms|legs|feet|shoulders|knuckles|fingers|sleeves|sparks|robes|knees|elbows|limbs)\b)[a-z]+s\b/i;
/** "A startled" of "a startled, dazed look", once the look is gone. */
const LEFT_HANGING = new RegExp(`(?:,?\\s+(?:while\\s+)?(?:wear(?:s|ing)|giv(?:es|ing)|flash(?:es|ing)|show(?:s|ing)|(?:settl|break)(?:es|s|ing)\\s+into|into|and|with|in)|,)\\s+(?:an?|his|her|their)(?:,?\\s+(?:[\\w-]+ly\\s+)?(?:[\\w-]+(?:ed|ful|less|ish|ous|ive)|${DESCRIBING}))+$`, 'i');
const ONLY_A_SUBJECT = new RegExp(`^${SUBJECT}$`, 'i');
const PLANTED = /\b(?:plant|bur(?:y|ie)|sinks?\b|sank|dig|jam|press|land|stamp|thrust|shov|push|set|put)/i;
/** The part of a face a phrase ends on, with what describes it. */
const OF_A_FACE_LAST = new RegExp(`(?<=(?:['’]s?|\\b(?:his|her|their|the)))\\s+(?:[\\w-]+,?\\s+){0,2}?${FACE_PART}$`, 'iu');
const LED_BY = new RegExp(`^${SUBJECT}(?!['’])(?=\\s|$)`, 'i');
/** What runs over a face and is no blow to it. */
const LIGHT_THINGS = /\b(?:sweat|blood|tears?|rain|water|drops?|light|shadows?|hair|strands?|locks|wind|dust|glow|smoke|ash|snow|gleam|grime|dirt|warmth|colou?r|flash|impact|marks?|lines?)\b/i;
const OF_A_FACE_FIRST = new RegExp(`^(?:${POSSESSIVE}\\s+)?(?:[\\w-]+\\s+){0,2}?${FACE_PART}(?![\\p{L}\\p{N}])`, 'iu');
const STARTS_ON_A_FACE = new RegExp(`^(?:${PART}|brows?)(?![\\p{L}\\p{N}])`, 'iu');
const TWO_SUBJECTS = new RegExp(`^(?:[\\w-]+\\s+){0,2}?${FACE_PART}\\s+(\\w+)(\\s.*)$`, 'iu');

/** What a face says, said by the rest of the body: each verb for one, for several, and beside somebody else's. */
const BODY_SAYS = {
  glad: { one: 'leans', many: 'lean', beside: 'leaning', alone: ' in', to: ' toward ' },
  looking: { one: 'turns', many: 'turn', beside: 'turning', alone: '', to: ' to ' },
  hard: { one: 'tenses', many: 'tense', beside: 'tensing', alone: '', to: '' },
} as const;
const GLAD = /\b(?:grin|smil|smirk|leer|wink)\w*/i;
const LOOKING = /\b(?:gaz|star(?:e|es|ing|ed)\b|looks?\b)\w*|\b(?:eyes?|pupils?)\s+(?:[\w-]+ly\s+)?(?:lock|fix|settle|cut|flick|shift|dart|slid|slide|drift|follow|track|turn|move|land)\w*|\b(?:fix|cast|avert|lower|rais|lift)(?:s|es|e|ing|ed)?\s+(?:his|her|their|the)\s+(?:[\w-]+\s+){0,2}eyes?\b/i;
const AT_SOMEBODY = /\b(?:at|on|onto|to|toward|towards)\s+((?:the\s+)?⟦\d+⟧|him|her|them|each other|one another)(?![\p{L}\p{N}])/iu;

function saidByTheBody(part: string, subject: string, isBeside: boolean): string {
  const said = part.startsWith(subject) ? part.slice(subject.length) : part;
  const mood = GLAD.test(said) ? BODY_SAYS.glad : LOOKING.test(said) ? BODY_SAYS.looking : BODY_SAYS.hard;
  const at = AT_SOMEBODY.exec(said)?.[1];
  const how = at && at !== subject ? { ...(mood === BODY_SAYS.hard ? BODY_SAYS.looking : mood), at } : { ...mood, at: '' };
  const isMany = /^they$/i.test(subject) || tokensIn(subject).length > 1;
  const verb = isBeside || /^\s+(?:[\w-]+ly\s+)?\w+ing\b/i.test(said) ? how.beside : isMany ? how.many : how.one;
  return `${subject ? `${subject} ` : ''}${verb}${how.at ? `${how.to}${how.at}` : how.alone}`;
}

/** Whose look a part tells of: who does it, or whose face it is on. Not whom it is aimed at. */
const ON_THE_FACE_OF = new RegExp(`(⟦\\d+⟧)(?:['’]s?)\\s+(?:[\\w-]+,?\\s+){0,3}?(?:${FACE_PART}|${LOOK_ON_IT})(?![\\p{L}\\p{N}])`, 'iu');
/** "With a grin THE COOK leaps": the leap is told in the same breath. */
const LED_IN_BY_A_LOOK = new RegExp(`^(?:with\\s+|in\\s+)?(?:(?:an?|his|her|their|the|both)\\s+)?(?:[\\w-]+,?\\s+){0,2}?(?:${FACE_PART}|${LOOK_ON_IT})(?:\\s+(?:[\\w-]+(?:ed|ing|en)|wide|shut|open|set|low|narrow|tight|hard|cold|bare))?\\s+(?=(?:the\\s+)?⟦\\d+⟧\\s+[a-z]+s\\b)`, 'iu');
/** What a back is seen by, and what may fly at the lens without a face behind it. */
const NO_FACE_ON_IT = '(?:back|backs|shoulders?|nape|sash|coat|cape|cloak|robe|sleeves?|heels?|fists?|hands?|knuckles?|fingers?|palms?|wrists?|forearms?|arms?|elbows?|feet|foot|shoes?|soles?|sandals?|boots?|knees?|shins?|legs?|calf|calves|blades?|swords?|weapon)';
/** What a look has after it that is no more of the look: "and with one hand he catches the blade". */
const HIS_LIMB = new RegExp(`\\b(?:his|her|their)\\s+(?:[\\w-]+\\s+)?${NO_FACE_ON_IT}\\b`, 'i');
const doesMore = (part: string) => /⟦|\b(?:he|she|they|it)\b/i.test(part) || HIS_LIMB.test(part) || isBlow(part);

const ONLY_THE_BODY = /^(?:⟦\d+⟧ (?:leans in|turns|tenses)[.;!?]*\s*)+$/;

/** "Until THE COOK's eyes widen", "as her gaze cuts to the door", inside a part that says more than that. */
const EYES_IN_A_PART = new RegExp(`(?<![\\p{L}\\p{N}]|\\bwith\\s)((?:the\\s+)?⟦\\d+⟧(?:'s|’s|'|’)|his|her|their)\\s+(?:[\\w-]+,?\\s+){0,2}?${EYES}\\s+(?:[\\w-]+ly\\s+)?(?!(?:and|or|of|with|on|onto|in|into|to|toward|towards|as|at|before|behind|under|from|against|off|for|by|over|across|while|then|but|the|a|an)\\b)[a-z]+(?:\\s+(?:open|shut|closed|wide|narrow))?(\\s+(?:on|onto|to|toward|towards)\\b)?`, 'giu');
const HE: Readonly<Record<string, string>> = { his: 'he', her: 'she', their: 'they' };

/** A part that cannot go, with what it says of a hidden face said of the head. */
function saidOfTheHead(part: string, isShown: (whose: string) => boolean, goesOn: boolean): string {
  const stays = goesOn || isBlow(part);
  return part
    .replace(EYES_IN_A_PART, (whole, whose: string, at = '') => {
      if (isShown(whose)) return whole;
      const who = HE[whose.toLowerCase()] ?? whose.replace(/['’]s?$/, '');
      const [turn, tense] = who === 'they' ? ['turn', 'tense'] : ['turns', 'tenses'];
      return at ? `${who} ${turn} to` : `${who} ${tense}`;
    })
    .replace(LED_BY_A_FACE, '')
    .replace(LOOKING_SO, '')
    .replace(HAND_OVER_A_FACE, ' head')
    .replace(WITH_A_FACE, (whole, whose = '') => (isShown(whose) || stays ? whole : ''))
    .replace(RUNS_ON_A_FACE, (whole, whose: string, at: number) => {
      if (isShown(whose) || stays) return whole;
      // Sweat runs down the shoulders as well as a cheek, and what is planted in a face is planted against the head.
      if (LIGHT_THINGS.test(part.slice(0, at))) return whole.replace(OF_A_FACE_LAST, ' shoulders').replace(/^.*?\b(before|at|beside|by|near)\s/i, ' over ');
      if (PLANTED.test(part.slice(0, at)) && /^,?\s+(?:in|into|on|across|over|against)\b/i.test(whole)) return ` against ${whose} head`;
      if (/^,?\s+before\b/i.test(whole)) return whose.includes('⟦') ? ` in front of ${whose.replace(/['’]s?$/, '')}` : '';
      return whose.includes('⟦') ? whole.replace(OF_A_FACE_LAST, ' head') : '';
    })
    .replace(SOMEBODYS_FACE, (whole, whose: string) => (isShown(whose) ? whole : `${whose} head`))
    .replace(WITH_A_LOOK, '')
    .replace(FACIAL, '')
    .replace(FACES_IN_A_LIGHT, 'figures')
    .replace(LOOKS, (look) => (/ing$/i.test(look) ? 'turning' : /ed$/i.test(look) ? 'turned' : /s$/i.test(look) ? 'turns' : 'turn'));
}

/** Somebody whose look has gone out of a sentence: who, what it was joined by, and what their body does in its place. */
type Waiting = Readonly<{ subject: string; joint: string; instead: string; isAlone: boolean; isApposed?: true }>;

/** What comes next in a sentence, said of whoever is waiting; null when it is not plainly theirs. */
function takenUpBy({ subject, isAlone }: Waiting, joint: string, part: string, isLast: boolean): string | null {
  if (!isAlone) return null;
  const isNamed = subject.includes('⟦');
  const isTheirs = isNamed || /^(?:he|she|they)$/i.test(subject);
  // "They trade five blows" is the two of them, whoever's look went before.
  const isMany = /^they$/i.test(subject) || tokensIn(subject).length > 1;
  if (/^(?:he|she|they)\b/i.test(part)) return isTheirs && /^they/i.test(part) === isMany ? part.replace(/^\S+/, subject) : null;
  // "His swing cuts the air, then slams …" would be the swing that slams.
  if (/^(?:his|her|their)\s/i.test(part)) return isTheirs && isLast ? (isNamed ? part.replace(/^\S+/, `${subject}'s`) : part) : null;
  return !/\b(?:as|while)\s*$/i.test(joint) && IS_A_MOVE.test(part) ? `${subject} ${part}` : null;
}

/** What is said with a part of a face and is no part of one: a blink, eyes that meet, a cheek that gives under a fist. */
function withoutSayings(told: string, isShown: (whose: string) => boolean): string {
  const many = (verb: string) => (/s$/i.test(verb) ? 's' : '');
  return told
    .replace(/\b(in) (?:the|a) (?:blink|wink)(?: of an eye)?\b/gi, (_, how: string) => `${how} an instant`)
    .replace(/\b(looks?|stares?)\s+(⟦\d+⟧|him|her|them)\s+(?:[a-z]+\s+)?in the (?:eyes?|face)\b/gi, (_, verb: string, whom: string) => `turn${many(verb)} to ${whom}`)
    .replace(/\b(locks?|meets?)\s+eyes\b/gi, (_, verb: string) => `square${many(verb)} off`)
    .replace(/(⟦\d+⟧)['’]s\s+teeth\s+(?:sink|bite|clamp|close|tear)\s+(?:in|on|down|around)(?:to)?\b/gi, (whole, who: string) => (isShown(who) ? whole : `${who} bites into`))
    .replace(/(⟦\d+⟧)['’]s\s+(?:cheeks?|face|jaw|nose)\s+(?:bulges?|gives?|buckles?|crumples?|folds?|flattens?)\s+(?:a?round|under|against|on|beneath)\s+(⟦\d+⟧['’]s\s+[\w-]+)/gi, (whole, who: string, blow: string) => (isShown(who) ? whole : `${blow} drives into ${who}'s head`));
}

/**
 * What is done in a film, with nothing of these characters' faces in it. A blow to the face is one to
 * the head, an expression is the body's, and everybody else keeps theirs. Empty when the face was all of it.
 */
export function textKeepingFacesAway(text: string, away: readonly string[], cast: readonly Named[]): string {
  const hidden = new Set(cast.flatMap(({ screenName }, index) => (away.includes(screenName) ? [String(index)] : [])));
  if (hidden.size === 0) return text;
  const isShown = (whose: string) => {
    const named = /⟦(\d+)⟧/.exec(whose)?.[1];
    return named !== undefined && !hidden.has(named);
  };
  /** Whom the clause is about, and whom the sentence is: "THE COOK ducks as THE MONK's fist misses, grins …". */
  let [clauseOf, sentenceOf]: Array<string | null> = [null, null];
  /** Who was named last: "drives a knee into THE COOK, and his eyes bulge" may be of either. */
  let namedLast: string | null = null;
  let ended = '.';
  const plain = withoutSayings(withTokens(text, cast), isShown);
  const sentences = plain.split(/(?<=[.;!?])\s+/).flatMap((sentence) => {
    const end = /[.;!?]+$/.exec(sentence)?.[0] ?? '';
    const pieces = sentence.slice(0, sentence.length - end.length).split(JOINING);
    let kept = '';
    let waiting: Waiting | null = null;
    /** Whether what follows a look that is gone still describes it, or is still done by it. */
    let gone: { joint: string; described: boolean; ofItself: boolean } | null = null;
    let changed = false;
    const add = (joint: string, part: string) => { kept += kept ? joint + part : part; };
    let isAside = false;
    for (let at = 0; at < pieces.length; at += 2) {
      let part = pieces[at];
      let joint = at === 0 ? '' : pieces[at - 1];
      const isBare = !/^(?:⟦|he\b|she\b|they\b|it\b|who\b)/i.test(part) && !OWN_START.test(part) && !IS_A_MOVE.test(part);
      // "Their faces are tense and focused": the second word goes with the first.
      if (gone?.described && isBare && !doesMore(part) && (part.split(/\s+/).length <= 2 || joint.trim() === 'and')) continue;
      // "His eyes open wide, then settle …": the eyes still do.
      if (gone?.ofItself && (waiting || !kept) && isBare && !doesMore(part) && /\b(?:then|and)\b/.test(joint)) continue;

      if (LED_IN_BY_A_LOOK.test(part) && !isShown(/⟦\d+⟧/.exec(part.replace(LED_IN_BY_A_LOOK, ''))![0])) {
        changed = true;
        part = part.replace(LED_IN_BY_A_LOOK, '');
      }
      const relates = /^(?:who|whom|whose)\b/i.test(part) ? tokensIn(pieces.slice(0, at).join('')).at(-1) ?? null : null;
      const goesBack = isAside && /^,|\b(?:then|but)\b/.test(joint);
      if (/\b(?:as|while)\s*$/i.test(joint)) isAside = true;
      const face = OF_A_FACE.exec(part);
      const lead = tokensIn(part.slice(0, face?.index ?? 0));
      // "THE COOK and THE MONK glare at each other" is a look of both.
      const together = tokensIn(LED_BY.exec(part)?.[0] ?? '');
      const wearer = ON_THE_FACE_OF.exec(part)?.[1] ?? null;
      // "THE COOK catches THE MONK's wrist with a smile" is a smile of the one who catches.
      const isAlongside = face !== null && /\bwith\s+(?:(?:an?|his|her|their)\s+)?(?:[\w-]+,?\s+){0,3}$/i.test(part.slice(0, face.index));
      const owners = relates !== null ? [relates]
        : together.length > 1 && together.length === lead.length ? together
          : lead.length ? [isAlongside && part.startsWith('⟦') ? lead[0] : lead.at(-1)!]
            : wearer !== null ? tokensIn(wearer)
              : [clauseOf, ...(at === 0 || goesBack ? [sentenceOf] : []), ...(/^(?:he|she|they|his|her|their)\b/i.test(part) && namedLast !== null ? [namedLast] : [])];
      const isHidden = owners.some((owner) => owner === null || hidden.has(owner));
      // Whom a move or a look is aimed at is not who the clause is about: "drives a knee into THE MONK, grins …".
      const isAimed = !part.startsWith('⟦') && (IS_A_MOVE.test(part) || /^(?:[\w-]+ly\s+)?\w+ing\b/i.test(part) || (face !== null && lead.length === 0 && wearer === null));
      const about = relates ?? (isAimed ? null : tokensIn(part)[0]) ?? null;
      namedLast = tokensIn(part).at(-1) ?? namedLast;
      if (about !== null) {
        clauseOf = about;
        // "What THE MONK is doing" is still said by whoever says it.
        if (relates === null && !isAside && (sentenceOf === null || part.startsWith('⟦'))) sentenceOf = about;
        if (relates !== null) isAside = true;
      }

      if (OF_A_FACE.test(part) && !isHidden && (isBlow(part) || part.search(HAND_OVER_A_FACE) >= 0)) {
        // "His knee drives up under the chin": the chin is not his, and a head serves for anybody's.
        // Nor is the jaw he grips his own, though the eyes he does it with are.
        const struck = part
          .replace(TO_A_FACE, (whole, how: string, whose: string) => (/^the$/i.test(whose) || (/^(?:his|her|their)$/i.test(whose) && /^(?:to|into|at|against|under|towards?)$/i.test(how)) ? `${how} ${whose} head` : whole))
          .replace(SOMEBODYS_FACE, (whole, whose: string, at: number) => (!whose.includes('⟦') && TAKES_HOLD.test(part.slice(0, at)) ? `${whose} head` : whole))
          .replace(HAND_OVER_A_FACE, ' head');
        changed ||= struck !== part;
        part = struck;
      } else if (OF_A_FACE.test(part) && isHidden) {
        changed = true;
        part = part.replace(WITH_A_LOOK_ACTS, '');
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
          gone = { joint, described: /\b(?:is|are|was|were|stays?|grows?|goes|remains?|looks?)\b/i.test(part), ofItself: OF_A_FACE_FIRST.test(part) };
          const does = LED_BY.exec(part)?.[0] ?? null;
          const aimedAt = AT_SOMEBODY.exec(part.slice(does?.length ?? 0))?.[1] ?? null;
          const his = /^(?:his|her|their)\b/i.exec(part)?.[0] ?? null;
          // "His eyes lock on THE MONK. He charges": he turns to them, and who "he" goes for is still said.
          const subject = does ?? wearer ?? (his !== null && aimedAt?.includes('⟦') && !/^,\s+$/.test(joint) ? HE[his.toLowerCase()] : null);
          if (subject !== null) {
            if (waiting) add(waiting.joint, waiting.instead);
            const isBeside = does === null && /^,\s+$/.test(joint);
            waiting = { subject, joint, instead: saidByTheBody(part, subject, isBeside), isAlone: aimedAt === null || (does === null && !aimedAt.includes('⟦')) };
            continue;
          }
          // "Glares at THE MONK" is what somebody does; "eyes locked on THE MONK" is how.
          const isDone = IS_A_MOVE.test(part) && !STARTS_ON_A_FACE.test(part);
          if (aimedAt?.includes('⟦') && !(goesBack && isDone)) {
            // "THE COOK, eyes locked on THE MONK, charges" is still THE COOK's charge at them.
            if (waiting) add(waiting.joint, waiting.isApposed ? waiting.subject : waiting.instead);
            waiting = null;
            add(joint, saidByTheBody(part, '', !isDone));
            continue;
          }
          if (goesBack && sentenceOf !== null && !waiting && isDone) {
            // "THE COOK ducks as THE MONK's fist misses, grins and slams …": it is not the fist that slams.
            const who = `⟦${sentenceOf}⟧`;
            waiting = { subject: who, joint: ', and ', instead: saidByTheBody(part, who, false), isAlone: aimedAt === null };
            continue;
          }
          if (!OWN_START.test(part)) kept = kept.replace(LEFT_HANGING, '');
          // "THE COOK wears a slight, composed smile": with only the name kept, what comes next says what they do.
          if (!waiting && ONLY_A_SUBJECT.test(kept)) {
            waiting = { subject: kept, joint: '', instead: saidByTheBody(part, kept, false), isAlone: true, ...(at === 2 && ONLY_A_SUBJECT.test(pieces[0]) ? { isApposed: true } : {}) };
            kept = '';
          }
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
      // "Through flying debris, eyes wide and arms flung out": what is left still stands beside it.
      if (gone && /^\s+and\s+$/.test(joint) && gone.joint.startsWith(',') && !IS_A_MOVE.test(part) && !part.startsWith('⟦')) joint = ', ';
      gone = null;
      if (waiting) {
        const taken = takenUpBy(waiting, joint, part, at + 2 >= pieces.length);
        // "THE COOK, eyes wide, both hands rising, …": the name alone is enough to stand beside.
        const instead = waiting.isApposed && /^,\s+$/.test(joint) && !part.startsWith('⟦') ? waiting.subject : waiting.instead;
        const isAnother = taken !== null && waiting.subject.includes('⟦') && /\band\b/.test(joint) && /^,\s+$/.test(waiting.joint);
        add(isAnother ? ', and ' : waiting.joint, taken ?? instead);
        waiting = null;
        if (taken !== null) continue;
      }
      add(joint, part);
    }
    // Of a "he" or a "who" with nothing more to do, the sentence before has said enough.
    if (waiting?.instead.includes('⟦')) add(waiting.joint, waiting.instead);
    const startsAnew = ended !== ';';
    ended = end.slice(-1);
    if (!changed) return [sentence];
    const left = tidy(kept);
    return left ? [`${startsAnew ? capital(left) : left}${end}`] : [];
  });
  const kept = sentences.join(' ');
  if (ONLY_THE_BODY.test(kept)) return '';
  return withNames(/;\s*$/.test(kept) && !/;\s*$/.test(text) ? kept.replace(/;\s*$/, '.') : kept, cast);
}

// ---------------------------------------------------------------------------------------------
// From where it is seen
// ---------------------------------------------------------------------------------------------

/** Views in which nobody has a face. */
const HIDES_ALL = /\b(?:silhouettes?|tiny|far (?:off|away|below|above)|small in (?:the )?frame|overhead|bird['’]?s[- ]eye|straight down|top-down|from (?:directly |straight |high )?above|extreme (?:wide|long)|on the (?:feet|hands|fists))\b/i;
const ON_A_LIMB = new RegExp(`\\b(?:macro|close|tight|insert|low|extreme)\\b[^,.;]*\\b(?:${NO_FACE_ON_IT})\\b`, 'i');
const FROM_BEHIND_THEM = /\b(?:from (?:behind|the back)|behind (?:both|them|him|her|the (?:fighters|two|pair))|backs? (?:to|turned))\b(?!\s+(?:⟦|to\b))/i;
const FRONT_ON = /\b(?:front-on|head-on|frontal|from the front|in profile|profile|side view|side-on|three-quarter|fac(?:es|ing) (?:us|the (?:lens|camera|viewer))|(?:at|toward|towards|into) (?:us|the (?:lens|camera)))\b/gi;
const HIDING = /\bhid(?:es|ing|den)\b[^,;.]*/gi;
/** A camera that goes all the way round somebody passes their face. Half a circle behind the back does not. */
const CIRCLES = /\b(?:orbit\w*|circling|circles?\s+(?:round|around|them|him|her|both|the|all|⟦)|full circles?|360\b|all the way (?:a)?round|spiral\w*\s+(?:a)?round|(?:rac|swing|spin|arc|whirl|sweep|curv|whip|com)\w*\s+(?:a)?round\s+(?:them|him|her|both|the (?:fighters?|two|pair|clash|fight|exchange|duel|bodies|action|blows)|⟦|(?:in)?to\s+(?:(?:the|his|her|their)\s+(?:front|side|faces?)|face\b)))/i;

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
  // "Both faces lit by sparks" are the faces of everybody there.
  const isEverybodys = faceAt !== null && /^faces$/i.test(faceAt[0]);
  if (faceAt && (faceOf === index || (faceOf === undefined && (inView || onlyInAct || isEverybodys)))) return true;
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

/** What a view from the front is, once it is from behind: "THE COOK faces us in the rain" still stands in it. */
function frontTurned(front: string): string {
  if (/^facing/i.test(front)) return 'standing';
  if (/^fac/i.test(front)) return 'stands';
  if (/view$/i.test(front)) return 'view';
  return /^(?:at|toward|towards|into)\b/i.test(front) ? 'ahead' : '';
}

/** A picture told in words, such as a film's first, with these characters' backs to it. */
export function placeKeepingFacesAway(text: string, away: readonly string[], cast: readonly Named[]): string {
  const told = withTokens(text, cast);
  const shown = cast.flatMap(({ screenName }, index) => (away.includes(screenName) && viewShows(told, '', String(index)) ? [String(index)] : []));
  if (shown.length === 0) return text;
  const turned = told.replace(FRONT_ON, (front, at: number) => {
    // Before anybody is named it is said of the whole picture, "Knee-height, front-on: …".
    const whose = tokensIn(told.slice(0, at)).at(-1);
    return whose === undefined || shown.includes(whose) ? frontTurned(front) : front;
  });
  return withNames(`${tidy(turned).replace(/,(?:\s*,)+/g, ',').replace(/,\s*:/g, ':').replace(/[.,;\s]+$/, '')}, ${shown.map((index) => `⟦${index}⟧`).join(' and ')} with the back to the lens`, cast);
}
