/**
 * How a Manga to anime film is told to a film model that is given the pages themselves (owner, 2026-12-27:
 * "the prompt should be motion explaining each reference page", and then "change the model from kling to
 * happy wan"). The pages show how everybody and everything looks; the script says how each panel moves and
 * how it leads into the next.
 *
 * One writer writes it, looking at the pages. Until then a director wrote the film from a retelling of
 * them, told to invent what happens between two panels, and a film model made it from those words alone: one
 * clip came back as a street fight that is on no page. The same pages given to HappyWan as pictures, with a
 * paragraph of motion for each panel, came back panel by panel (clips 13 and 14, 2026-12-27).
 *
 * Since 2026-12-31 the pages follow a sheet of each main character and an empty picture of each place
 * (`manga-drawings.ts`), and the prompt is built as clip 32's was, the first the owner liked for its action: who
 * and where from the pictures, the order and the poses from the pages, and how a fight moves from rules that are
 * this code's own, with the freezes and the impacts set shot by shot by the writer.
 *
 * Nothing in this file calls a model, reads the database or spends a credit.
 */

import type { AnimeStudioRewrite } from '@/lib/anime-studio-run-machine';
import { armsTold, type ArmsReading } from '@/lib/manga-character-look';
import { fightLookTold, type FightReading } from '@/lib/manga-fight-looks';
import { isHurtAt, MOST_MANGA_FACES, MOST_MANGA_HURT, MOST_MANGA_PLACES, mangaDrawingHandle, mangaOwnPictures, mangaSheetCast, withoutStrangeHandles } from '@/lib/manga-drawings';
import { asSentence, clock, filmLines, namesIn, spellScreenNames, spokenLine, timeShots } from '@/lib/manga-film-direction';
import { mangaCryIn } from '@/lib/manga-languages';
import { MANGA_LOOK_WORDS } from '@/lib/manga-looks';
import { mangaPanelPlace, mangaSpeechSeconds, type MangaDirection, type MangaLine, type MangaMoment, type MangaPanel } from '@/lib/manga-page-reading';
import type { MangaLookId } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

/** Everything of a reading the script is written from. */
export type MotionFilm = Readonly<{
  cast: ReadonlyArray<Readonly<{ screenName: string; look: string; voice?: string; /** False for a beast, a machine or a spirit. */ person?: boolean; /** Somebody real, who is filmed as somebody the reader made up. */ real?: boolean }>>;
  moments: readonly MangaMoment[];
  pageCount: number;
  direction: MangaDirection;
  language: string;
  durationSeconds: number;
  /** How the series is drawn as television anime. */
  tvLook?: string;
  /** A fight, a chase or a disaster, which moves by rules of its own. */
  action?: boolean;
  /** The pages' panels there is no time to film, each by the moment it comes before, from 0: what the next one comes from is often one of them. */
  besides?: ReadonlyArray<Readonly<{ before: number; panel: MangaPanel }>>;
  /** The pages' lines there is no time to say. */
  unsaid?: readonly MangaLine[];
}>;

export type MotionShot = Readonly<{
  /** The panel it brings to life, by its place in the film's moments, from 0. */
  moment: number;
  /** Who is left and who is right, who faces whom and which way each moves, said before anything does. */
  stands?: string;
  motion: string;
  /** The lines said in it, by their place in `filmLines`. */
  says: readonly number[];
  seconds: number;
  /** What the shot is called: "The stamp". */
  title?: string;
  /** Where it happens, by its place in the script's `places`, from 0. */
  place?: number;
  /** The camera goes on from the shot before it without a cut. */
  joined?: true;
}>;

export type MangaMotionScript = Readonly<{
  /** The whole of it in a sentence or two, each act the cause of the next. */
  about: string;
  /** Each character in a line, as the pages draw them, with the colours black ink does not give, and how they carry themselves. */
  cast: ReadonlyArray<Readonly<{ screenName: string; look: string; manner?: string }>>;
  /** Every place it happens in, in the order they are come to, each with the view of it that is drawn empty. */
  places: ReadonlyArray<Readonly<{ name: string; view: string }>>;
  /** Something that is neither somebody nor the place and carries the scene, where there is one. */
  thing?: Readonly<{ name: string; view: string }>;
  /** Whoever comes to look so bad that their clean sheet is wrong, from one of the film's moments on and until another, both from 0. */
  hurt?: ReadonlyArray<Readonly<{ screenName: string; from: number; until?: number; state: string }>>;
  /** The faces in a feeling their calm sheet is far from, each in the moment it is drawn in, from 0. */
  faces?: ReadonlyArray<Readonly<{ screenName: string; moment: number; face: string }>>;
  shots: readonly MotionShot[];
  /** Who says each line, by its place in `filmLines`, as the writer who saw its panel up close found; null where they did not say. */
  speakers?: ReadonlyArray<string | null>;
}>;

/** The name a page goes to the film model under, which is how the script speaks of it. */
export function mangaPageHandle(page: number): string {
  return `@page_${page}`;
}

/** A line begun as its shot opens is still under way a little after the words are counted out. */
const AFTER_A_LINE_SECONDS = 0.4;
const SHORTEST_SHOT = 0.6;
const LONGEST_SHOT = 5;
/**
 * What HappyWan takes, 20,000 characters, less the list of the pictures that the start puts before the prompt
 * (`compilePromptWithElements`): with eight drawings and four pages it is some 1,700 at its longest.
 */
const MOST_BRIEF_CHARS = 18_200;
/** Words the shots are written in, all together: clip 32's 22 shots had about 70 a second. */
const SHOT_WORDS_PER_SECOND = 65;
const MOST_SHOT_WORDS = 1_900;

const TEXT = { type: 'string' } as const;
const NUMBER = { type: 'number' } as const;
const record = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const list = (items: unknown) => ({ type: 'array', items });

/** Its fields are filled in the order of their names: what is seen in every panel comes before a word of how it moves. */
export const MANGA_MOTION_SCHEMA = record({
  aPanels: list(record({ aMoment: NUMBER, bSeen: TEXT })),
  aSpeakers: list(record({ aLine: NUMBER, bSpeaker: TEXT })),
  bAbout: TEXT,
  bCast: list(record({ aScreenName: TEXT, bLook: TEXT, cManner: TEXT })),
  bFaces: list(record({ aScreenName: TEXT, aMoment: NUMBER, bFace: TEXT })),
  bHurt: list(record({ aScreenName: TEXT, aFromMoment: NUMBER, aUntilMoment: NUMBER, bState: TEXT })),
  bPlaces: list(record({ aName: TEXT, bView: TEXT })),
  bThing: record({ aName: TEXT, bView: TEXT }),
  cShots: list(record({ aMoment: NUMBER, aPlace: NUMBER, aStands: TEXT, aTitle: TEXT, bJoined: { type: 'boolean' }, bMotion: TEXT, cSays: list(NUMBER), dSeconds: NUMBER })),
  // Nobody looks a film over before its owner has paid for it, so its writer does, in the same answer.
  dAgain: list(record({ aShot: NUMBER, bWrong: TEXT, cStands: TEXT, dMotion: TEXT })),
}) as Record<string, unknown>;

/** The edit of a refused script: the same, without looking at the pages again. */
export const MANGA_MOTION_EDIT_SCHEMA = record({
  bAbout: TEXT,
  bCast: list(record({ aScreenName: TEXT, bLook: TEXT, cManner: TEXT })),
  bPlaces: list(record({ aName: TEXT, bView: TEXT })),
  bThing: record({ aName: TEXT, bView: TEXT }),
  cShots: list(record({ aStands: TEXT, aTitle: TEXT, bMotion: TEXT })),
}) as Record<string, unknown>;

/** What the writer is told of how a fight is built: what the clips the owner liked for their action had in every shot (30 to 32). */
const FIGHT_RULES = [
  '- A blow is told as a body does it: the planted foot drives, the knee and the hips turn, the fist or the heel arrives last and fastest. Then what it does to the other one, at the point it meets them first, and what the ground, the wall or the water does.',
  '- Write HIT-STOP right where a blow lands or a body meets the ground or a wall: the film freezes there for an instant and then bursts loose. One in most shots with a contact, and never two in one shot.',
  '- Write HELD where the page draws a great pose, a face or a thing about to happen: the same freeze, a little longer. At most one shot in four.',
  '- Write IMPACT, by itself, after the hardest one or two contacts of the film, and nowhere else.',
  '- Never write slow motion, slowly, floats, drifts or lingers. A freeze is a freeze, and everything around it is at full fighting speed.',
  '- Each blow starts the next one: the throw that sends somebody into the wall is why they are on the ground in the next shot.',
  // Three films of three that were asked for "ten contacts in a second" came back as fists meeting in the air; the same
  // model, told seven moves by name, gave the best fighting there was (2027-01-02).
  '- Hand to hand, name every move and never a flurry: no "too fast to count", no "trading blows". Each has its own limb and its own end: it lands on a body, misses by a finger\'s width with what it misses still in the picture, or breaks something. About 0.4 seconds a move, both bodies seen head to foot, nobody back in a guard between two of them. The two change sides only by a move that is seen.',
  '- Whoever is hit shows it in the same instant: the place jerks away, then the head, then the breath is knocked out of them. Nobody is calm, smiles or speaks while it happens, unless the panel draws them so.',
  '- Whoever is thrown has lost all control. Say which part goes first, the back or a shoulder, with arms and legs trailing behind it; what throws them; the one direction they fly in until they land; and that they land on the back or the side. Never feet first and never on the feet, which is a jump, unless the panel draws them landing on their feet.',
  '- What one sends at another (a beam, fire, an arrow, a stone) leaves the one, grows, and comes at the other in one direction through all its shots. The hands of whoever it hits are empty and dark until it strikes, and the shot ends on what it did, not on its light. Who is seen when it comes is the page\'s choice. Those who are drawn in that panel are there from the first frame, before it comes. Those the page keeps back, for a surprise or an empty place, stay out until the panel that shows them.',
  '- A cut has no colour and no light, and nothing flies: a hair-thin dark gap is there, then the thing slides apart along it. Only a blade or a beam that is drawn is seen.',
];
const CALM_RULES = [
  '- Small things carry a quiet scene: a breath, an eye that turns away, fingers that close, hair and cloth in the wind. One of them in every shot, and one move of the camera.',
  '- Write HELD where a face or a view must be taken in: everything holds still for a blink. At most one shot in four. Nowhere else does anybody stand and wait.',
];

export function buildMangaMotionPrompt(durationSeconds: number, action = true): string {
  const words = Math.min(MOST_SHOT_WORDS, Math.round(durationSeconds * SHOT_WORDS_PER_SECOND));
  return [
    'You turn comic pages into the script of a short film. A video model is given a sheet of each main character, an empty picture of each place, a picture of whoever is badly hurt and of a face or two where you ask for one, the same pages as pictures, and your script, and nothing else. The sheets show it who, the places where, and the pages the order, the poses and the camera angles. Your script tells it how each drawing moves, and how one leads into the next: what you do not make move stands still.',
    `The film is ${durationSeconds} seconds long. Answer with JSON in the given schema, its fields in their order.`,
    '',
    'THE DRAWING IS RIGHT',
    '- The comic\'s own design comes before every rule below. Its author chose who is shown and who is kept back, what comes first, whose face is seen and what is left to guess: keep all of it, a surprise above all. The rules are for what the pages leave open and for what a film model gets wrong by itself. Where a panel does otherwise, film the panel, and say it so plainly that nobody takes it for a mistake.',
    '- You are given the pages, then the panels that are filmed, enlarged, and what is lettered in each. How the characters look was noted by somebody else, and where a note and a drawing differ, the drawing is right.',
    '- Each panel with somebody in it was also looked at by itself, by two or three others who did not know of each other. Where they saw the same blow, that is who strikes whom and how it ends: film it so, blow for blow, and never turn it round. Where they did not agree, saw nobody strike, or nobody looked, see for yourself.',
    '- A small panel drawn over a big one, of a face or a hand, is a moment of its own and not a thing in the place: never a huge face in the air. Cut to it for an instant, before or after what the big one shows.',
    '- Every shot is one panel come alive: the same people, the same angle, the same pose and the same face, reached in full motion and gone again. Every moment has at least one shot, in the order given. A panel that holds two beats may have two.',
    '- Nothing is added: no blow, person, thing or place that is not drawn. Between two panels there is only the movement that carries everybody from the one into the other. In a fight that is a step, a slip, a duck or a blow that misses or is stopped, each of them named, and no blow lands that is not drawn.',
    '- When something breaks, bursts or falls, say exactly which thing does, and what stays whole. A thing that is drawn whole stays whole: pieces that fly around it are of what stood around it.',
    '- A panel may show no more than an edge or a corner of a thing. Look for the whole of it in the other panels, and name that. When it is nowhere, tell its shape and what it does, and never guess what it is.',
    '',
    'aPanels: before you write any motion, look at each moment\'s panel, enlarged and then in its page beside the ones around it. bSeen, at most 100 words, in this order:',
    '- Whose each body is, by what is on its torso, its hair and its marks. People who fight are often dressed alike from the waist down: a leg belongs to the torso it grows from, so follow it up from the foot, and every arm from the hand to the shoulder.',
    '- Who is above and who is below, who is on the ground, and who strikes: with which limb, and where it meets the other. The one who is hit has the head thrown back or the body folded, with the drops, the flash or the broken stone at that place; the one who strikes leans in behind the limb.',
    // A door that flies open was filmed as kicked in, and a tackle as a strike of the hand (2026-12-31).
    '- Of two bodies pressed together: which part of the one is on which part of the other (a shoulder in the belly, arms round the waist), and which way each one\'s face, chest and feet point. Whoever drives the other along with the whole body tackles them. Tell that, and no strike of a hand.',
    '- Of a thing that swings, breaks or falls: whose hand, foot or power is on it, in this panel or in the one before. When nobody\'s is, it moves by itself in the shot, and nobody kicks or strikes it.',
    '- What is on each face, which way everything leans or flies, and what is loose in the air: whose it is, and whom it goes to.',
    '- Where this is, by what stands behind them and under their feet in this very panel, and not by the next one. What is behind a body that is thrown or falls, and which part of it goes first.',
    '- Whether it is later than the panel before it, or the same instant from another side.',
    '- Who the panel is about and is not drawn in it: kept out of it, until which panel?',
    'Then read them in a row: whoever is down in one panel got there in the one before it, or between the two. What you write in cShots is what you saw here, blow for blow.',
    'aSpeakers: for every numbered line, the screenName of whoever says it: the one the balloon\'s tail points at; without a tail, the one in its panel whose mouth is open or whose act the words call out. A balloon often lies across two panels: a line is said by somebody in its own panel, and in a panel with one person in it, by them, unless its tail plainly runs out of the panel to somebody you know from the panels beside it. "" when you cannot tell who that is.',
    '',
    'bAbout: at most 45 words: what happens from the first shot to the last, each act the cause of the next.',
    'bCast: everybody who is seen, by the screenName they are given, spelled exactly so.',
    '- bLook, at most 50 words: their character sheet is drawn from this. Build, hair, eyes, every mark and where it is, and each garment down to the shoes, in the colours of the finished film. Known characters have the colours of their anime. Look at the arms in every panel before you write of them: bare to the shoulder, bare to the elbow, or covered to the wrist. Where the arms were looked at alone, that is how they are, whatever was noted before. No age, no wound and no torn cloth.',
    '- cManner, at most 20 words: how they carry themselves here, and the light their power has with its colour, where they have one: "Loose and amused. Power: clean electric blue."',
    `bFaces: at most ${MOST_MANGA_FACES}, and none when no panel needs one. A panel that draws one of them close in a feeling their calm face is far from: pain, terror, rage, grief, a scream, wild laughter. The face of whoever is threatened, or is told what changes everything, is one of these where a panel draws it. A picture is drawn from each.`,
    '- aScreenName, and aMoment, the moment whose panel it is in, from 1. bFace, at most 40 words: that face as it is drawn: how the brows, the lids, the pupils and the mouth stand, teeth, tears, sweat, and which way it is turned.',
    `bHurt: at most ${MOST_MANGA_HURT}, and none when nobody needs one. Whoever is drawn in such a state that the clean body of their sheet would be wrong: open wounds, blood, an arm that is gone, a sleeve in shreds. Dust, wet hair, a scratch or a single tear is none, and is told in the shots. A picture is drawn from each.`,
    '- aScreenName. aFromMoment: the first moment, from 1, in which they look like this. aUntilMoment: the moment whose panel shows it gone, 0 when none does. bState, at most 50 words: as in the worst of these panels and no worse: each wound, where it is on their own left or right, how big, what is stained, and which part of which garment is in shreds or burnt: "the left sleeve is in shreds up to the shoulder". Never that clothes come off.',
    `bPlaces: every different place the shots happen in, in the order the film comes to them: one, or ${MOST_MANGA_PLACES} when it truly moves on. A corner of the same place is no new one. An empty picture is drawn from each.`,
    '- aName: what it is in two to six words, with no name of its own: "the flooded square".',
    '- bView, 60 to 100 words: that place as a camera sees it with nobody in it, before anything is broken, through a 24 mm lens from where most of its shots see it: at eye height, or from high above when they look down on it: what stands at the left, the middle and the right, what is near and what is far, of what material and colour, the sky, the weather and the light. Put everything in it that somebody is thrown at, stands on or breaks in the shots. Pages in black ink are filmed in full colour. A place or a power of a known series has the colours its anime gives it, which a page in black ink cannot show.',
    'bThing: seldom anything: "" and "" when nothing needs it. One thing that is neither a person nor the place, that the shots of three moments or more turn on, and whose shape nobody would guess: a torn-off piece of a bridge that two people fight on, a great machine. aName: "the torn-off bridge slab". bView, at most 50 words: its shape, size, material and colour, by itself.',
    '',
    'cShots',
    '- aMoment: the moment it brings to life, from 1. aPlace: which of your bPlaces it happens in, from 1.',
    '- aStands: at most 30 words, before you write what moves. Everybody who is drawn in the panel by screenName, and nobody else, each at the left, the right, the middle, the top or the bottom, near or far, whom or what they face, whether they stand, kneel or lie, and which way they move. From far away, also how many people there are and how big: at least a tenth of the picture high, or the film leaves them out. It follows from the shot before: nobody changes sides, turns round or is suddenly elsewhere without a movement that is seen. In a chase both move the same way in every shot. "" only when nobody is seen.',
    '- aTitle: what the shot is, in one to four words: "The stamp".',
    '- bJoined: true when the camera flies on from the shot before without a cut, for two or three moments that are one movement through a place. A chase, a ride or a fall that takes several panels is always one such run, unless the page looks away in between: cut into short shots it falls apart. At most two such runs in the film. False otherwise.',
    `- bMotion: in the present tense, in the order it happens. About ${words} words for all the shots together, aStands counted in, more for the biggest and few for a face. First the camera, as the panel is drawn: how close, the lens in mm (18 to 28 wide, 35 to 50 for a body, 85 to 100 for a face or an eye), how high, from which side, and whether it is locked or what it does. Then who moves which part of the body, and what it meets. Then what the world does in answer: dust, cloth, hair, water, splinters.`,
    ...(action ? FIGHT_RULES : CALM_RULES),
    '- When the film comes to another place, show somebody leave or arrive, or let the camera carry us there.',
    '- Something big that breaks does so in one shot and falls in the next, which says where it lands. From then on it is told as it is now, "the four blocks". Whoever broke, cut or lifted it is seen doing it just before or just after.',
    '- A power that covers or surrounds somebody is told by what it does to what it meets, and by what it is not. The nearest everyday thing is filmed as that thing: "like water" is filmed as water, with bubbles.',
    '- The sheets show clean bodies and whole clothes. What the story has done to somebody stays on them: hair wet and dark, a sleeve torn off, dust from head to foot, a limp. From the panel it happens in, say it in three to eight words in every shot they are seen in, until a panel shows it gone. It is as bad as it is drawn, and never sudden.',
    '- A thought is heard over a face: the lips are shut and do not move. And the thing a line or a thought is about is seen with it or right after it, where a panel shows it.',
    '- Name the exact kind of an animal, a tool, a machine: "ox skulls with long snouts". "Horned skulls" are filmed as human ones.',
    '- The sheets show calm faces. A strong feeling in a close shot is told in the eyes, the brows and the mouth, also where you gave it a picture in bFaces, and has a sound of its own: a gasp, a sob, a laugh.',
    '- In a shot where everybody is still, one thing goes on growing: a light that creeps nearer, a crack that runs, a hand that closes. Otherwise it is a photograph.',
    '- It reads like this one, of another film: "Low and wide, tilted, 20 mm lens, locked, water at the lens. THE GIANT\'s iron fist comes down past us. THE RUNNER kicks her feet out from under herself and slides beneath his arm on one hip, back almost flat on the water, braid snapping up over her face, 「<a sharp breath> Hah!」. The fist goes on into the pillar. HIT-STOP: the stone is dented round his knuckles, a crown of water stands in the air. {one deep, dry crack} Then the pillar bursts towards us."',
    '- What is heard is written where it happens. A sound in curly brackets, in two to six words: {stone bursting}, the lettered sounds of the pages among them, as sounds. The effort of whoever strikes, strains, falls or is hit, in the pointed brackets of the example: what it is, in two to five words, and then the short cry itself, in the language of the lines and its own script. In a fight one in most shots with a blow or a strain, each on its own blow, never a long scream. No music.',
    '- Every shot opens with the movement already under way and is cut before it settles.',
    '- Say what is behind a face that is seen close: what the panel shows there, or what stands there in aPlace, in the light of the shot before. Left open, the film puts them somewhere else. Nothing small passes in front of a face unless it is drawn there: it looks like a wound.',
    '- A small panel of a face is a change in that face: what it was, and what it becomes.',
    '- Name people by their screenName in full. Do not tell their hair, face or clothes again. Never speak of a page, a panel, a drawing or a comic.',
    '- Only what is seen and heard is written: never a word about the script, its rules or what a shot does not need.',
    '- Letters drawn across a panel are a sound and not a thing. Tell what is in the open air where they stand, and never the letters.',
    '- cSays: the numbers of the lines said in it. Every line is said once, in a shot of its own moment. That shot opens on the speaker\'s face with the words already coming, and the camera stays on the speaker until the last of them: whatever else happens in the moment has a shot of its own after it. Never write the words of a line yourself, and never use quotation marks.',
    `- dSeconds: its length, ${durationSeconds} in all. 0.4 to 1 for an eye or a face, 1 to 2.5 for most, never less than its line needs. The biggest picture gets the most.`,
    '- The last shot ends on an act or a change in a face, still moving when the film stops.',
    '',
    'dAgain: now go through your shots twice, one after the other. First against the pages, because being right comes before being impressive. Look at its panel again, and not at what you wrote, and ask:',
    '- Is everybody there who is drawn in it, and nobody more? Is each of them seen from the side that is drawn?',
    '- Is it the same one doing the same thing to the same one, with the same limb, and does it end as it is drawn? Does anybody strike, kick, push or open anything that no drawn hand, foot or body is on?',
    '- Is behind them what is drawn there, in the light of the shot before?',
    '- Is the same thing broken, cut or open, and is everything else still whole? Is everybody as wet, torn or dusty as they are drawn, and no cleaner than in the shot before?',
    '- Is anything in it guessed: what something is made of, what a power is, why somebody does it? Take it out, and tell only what is seen.',
    'Then as a stranger who has never seen this comic:',
    '- Could I draw it: who is where, and who faces whom? Is everybody where the shot before left them, and moving the same way?',
    '- Of everything that flies, burns or strikes, do I see whose it is and who gets it? Or could I take whoever is hit for the one who did it? Is whoever the panel shows beside it there before it comes, and whoever the page holds back still unseen?',
    '- Is somebody thrown who looks like a jump? Are blows left without a name? Does somebody speak or smile while being hit?',
    '- From far away, do I know how many they are, and where each is? Is something that broke still whole?',
    'For each shot that fails, one entry: aShot, its number in cShots from 1; bWrong, at most 15 words; cStands and dMotion, its aStands and its bMotion written anew, whole. None for a shot that holds. A shot that does what its panel does holds, whatever these questions say.',
  ].join('\n');
}

/** Both fighters are heard in more than half of the shots, as in the clips the owner liked for it (27 to 32, 2026-12-30). */
const CRIES_A_MOMENT = 0.55;

/**
 * What the script's writer is sent beside the pictures: `enlarged` are the moments whose panels follow the pages,
 * in order, and `fights` what the looks at single panels saw (`manga-fight-looks.ts`).
 */
export function mangaMotionRequest(film: MotionFilm, note: string, enlarged: readonly number[], fights: readonly FightReading[] = [], arms: readonly ArmsReading[] = []): string {
  const { pageCount, moments, language, besides = [], unsaid = [] } = film;
  const lines = filmLines(moments);
  return [
    `${pageCount === 1 ? 'The first picture is the page' : `The first ${pageCount} pictures are the pages, in story order`}, read ${film.direction.replaceAll('-', ' ')}.`,
    ...(enlarged.length ? [`After ${pageCount === 1 ? 'it' : 'them'}, enlarged and in this order: ${enlarged.map((moment) => `the panel of moment ${moment + 1}`).join(', ')}.`] : []),
    ...(film.action === false ? [] : ['', `The film is spoken in ${language}. At least ${Math.max(2, Math.round(moments.length * CRIES_A_MOMENT))} of its shots have an effort of whoever strikes, strains, falls or is hit, written exactly like this one: 「<a sharp breath> ${mangaCryIn(language)}」. What it is stays in English, and only the cry is in ${language}. Sounds in curly brackets are in English.`]),
    ...(note.trim() ? ['', `The person who sent them adds: ${note.trim()}`] : []),
    '',
    'The moments, in order:',
    // What the reader took to happen is left out: told that the wrong one lands a kick, the writer wrote it so, with the
    // panel before it (2026-12-27). What two looks at the panel alone agree on is told: they read it right. A moment
    // whose place on the page is not known is told, or it could not be found.
    ...moments.map((moment, index) => [
      asSentence(`Moment ${index + 1}, page ${moment.page}${mangaPanelPlace(moment.box) ? `, ${mangaPanelPlace(moment.box)}` : ''}, about ${clock(moment.seconds)} seconds${moment.box ? '' : `: ${moment.moment}`}`),
      moment.who?.length ? asSentence(`In it: ${moment.who.join(' and ')}`) : '',
      fightLookTold(fights.find((fight) => fight.moment === index)),
      moment.sounds.length ? asSentence(`Heard: ${moment.sounds.join('; ')}`) : '',
      ...lines.flatMap((line, at) => (line.moment === index ? [`Line ${at + 1}, which needs ${clock(lineSeconds(line.spoken))} seconds, ${line.kind === 'thought' ? 'thought' : 'said'} in ${language}: "${line.spoken}"`] : [])),
    ].filter(Boolean).join(' ')),
    ...(besides.length ? [
      '',
      'The pages have these panels too, which the film has no time for. They say why things happen. Where one of them fits into the start of the shot after it in an instant, a hand, a look, a step, let it be seen there, and film nothing that goes against one:',
      ...besides.map(({ before, panel }) => asSentence(`${before < moments.length ? `Before moment ${before + 1}` : 'After the last moment'}, page ${panel.page}${mangaPanelPlace(panel.box) ? `, ${mangaPanelPlace(panel.box)}` : ''}: ${panel.moment}`)),
    ] : []),
    ...(unsaid.length ? [
      '',
      'And these lines, which there is no time to say. Nobody says them, and whoever they are said to may still have heard them, by the face:',
      ...unsaid.map(({ speaker, spoken }) => `${speaker || 'A voice'}: "${spoken.replace(/"/g, '\'')}"`),
    ] : []),
    '',
    'Who they are, as somebody else noted them. The hair, the eyes and the marks can be trusted; sleeves, trousers and shoes were often guessed, so look:',
    ...film.cast.map(({ screenName, look }) => [`${screenName}: ${asSentence(look)}`, armsTold(arms.find((one) => one.screenName === screenName))].filter(Boolean).join(' ')),
  ].join('\n');
}

function lineSeconds(spoken: string): number {
  return mangaSpeechSeconds(spoken) + AFTER_A_LINE_SECONDS;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : [];
}

/** Somebody of the cast, however their name was spelled: "the rain-swordswoman" is THE RAIN SWORDSWOMAN. */
function memberNamed<Member extends Readonly<{ screenName: string }>>(told: unknown, cast: readonly Member[]): Member | undefined {
  const name = spellScreenNames(textOf(told), cast).toLowerCase();
  return cast.find(({ screenName }) => screenName.toLowerCase() === name);
}

function readCast(value: unknown, film: Pick<MotionFilm, 'cast'>): MangaMotionScript['cast'] {
  const told = records(value);
  // Whoever its writer leaves out is still in the pages, and in the notes of them.
  return film.cast.flatMap(({ screenName, look, real }) => {
    const own = told.find((member) => memberNamed(member.aScreenName, film.cast)?.screenName === screenName);
    // Of somebody real the writer, who sees the pages, would tell how they are drawn: the look made up for them stays.
    const seen = (real ? '' : textOf(own?.bLook)) || look;
    const manner = textOf(own?.cManner);
    return seen ? [{ screenName, look: seen, ...(manner ? { manner } : {}) }] : [];
  });
}

/** A place or a thing to be drawn; none of one that was not told how it looks. */
function readView(value: unknown): Readonly<{ name: string; view: string }>[] {
  const { aName, bView } = (value ?? {}) as Record<string, unknown>;
  const [name, view] = [textOf(aName).replace(/[.\s]+$/, ''), textOf(bView)];
  return name && view ? [{ name, view }] : [];
}

/**
 * Every line in one shot of its own moment: the first shot that claims it, or the moment's first. A line in
 * another moment's shot would be said by somebody who is not in the picture.
 */
function withEveryLine(shots: readonly MotionShot[], moments: readonly MangaMoment[]): MotionShot[] {
  const says = shots.map((): number[] => []);
  filmLines(moments).forEach((line, at) => {
    const own = shots.findIndex((shot) => shot.moment === line.moment && shot.says.includes(at));
    says[own >= 0 ? own : shots.findIndex((shot) => shot.moment === line.moment)]?.push(at);
  });
  return shots.map((shot, index) => ({ ...shot, says: says[index] }));
}

function timed(shots: readonly MotionShot[], film: Pick<MotionFilm, 'moments' | 'durationSeconds'>): MotionShot[] {
  const lines = filmLines(film.moments);
  const seconds = timeShots(shots.map(({ says, seconds: asked }) => {
    const least = Math.max(SHORTEST_SHOT, says.reduce((all, at) => all + lineSeconds(lines[at].spoken), 0));
    return { asked, least, most: Math.max(least, LONGEST_SHOT), stretch: film.durationSeconds };
  }), film.durationSeconds);
  return shots.map((shot, index) => ({ ...shot, seconds: seconds[index] }));
}

/**
 * A word of whether a mark is needed, to the end of its clause. What a freeze does ("HIT-STOP is right on the jaw: the
 * head snaps back"), and where it is not ("IMPACT never comes: the fist stops at her nose"), is the film's, and a point
 * inside a number ("0.2 seconds") ends nothing.
 */
const SAID_OF_A_MARK = /\b(?:(?:[Nn]o|[Tt]he|[Aa]n?)\s+)?(?:HIT-STOP|HELD|IMPACT)\b\s+(?:here\s+)?(?:(?:is|are|was|would|should|can|need)\s+)?(?:(?:not|never|isn't|aren't)\s+)?(?:be\s+)?(?:needed|used|necessary|required|called\s+for|unneeded|unused|unnecessary|saved|reserved|left\s+out)\b(?:[^.;{}]|\.(?=\d))*[.;](?!\d)\s*(\p{Ll})?/gu;

/**
 * A shot without what its writer said to itself of the marks it was told to use, which the film model would take for
 * something to show: "HIT-STOP is not needed for a second freeze;" (2026-12-31).
 */
function withoutRemarks(motion: string): string {
  return motion.replace(SAID_OF_A_MARK, (_, next?: string) => next?.toUpperCase() ?? '').trim();
}

/**
 * A cry in the brackets the film model reads one by, 「<a sharp breath> はっ！」, which its writer leaves off as often as not.
 * With no marks of its own it is one word: "<a grunt> The ground cracks!" is a grunt, and then what happens.
 */
function withCries(motion: string): string {
  return motion.replace(/«\s*<([^<>]{2,60})>\s*([^<>{}«»「」]{1,24}?)\s*»/gu, '「<$1> $2」')
    .replace(/(?<!「)<([^<>]{2,60})>\s*「([^<>{}「」]{1,24})」/gu, '「<$1> $2」')
    .replace(/(?<!「)<([^<>]{2,60})>\s*([^<>{}「」.;\s]{1,24}?[!！?？…]+)/gu, '「<$1> $2」');
}

/** The script as its writer answered it, or why it is none: a moment without a shot is a panel the film would leave out. */
export function readMangaMotion(answer: Readonly<Record<string, unknown>>, film: MotionFilm): MangaMotionScript | string {
  const [thing] = readView(answer.bThing);
  const again = records(answer.dAgain);
  const castOf = (told: unknown) => memberNamed(told, film.cast)?.screenName;
  const momentOf = (told: unknown) => (film.moments[Math.round(Number(told)) - 1] ? Math.round(Number(told)) - 1 : null);
  const faces = records(answer.bFaces).flatMap((told): NonNullable<MangaMotionScript['faces']>[number][] => {
    const [screenName, moment, face] = [castOf(told.aScreenName), momentOf(told.aMoment), textOf(told.bFace)];
    return screenName && moment !== null && face ? [{ screenName, moment, face }] : [];
  });
  const hurt = records(answer.bHurt).flatMap((told): NonNullable<MangaMotionScript['hurt']>[number][] => {
    const [screenName, from, until, state] = [castOf(told.aScreenName), momentOf(told.aFromMoment), momentOf(told.aUntilMoment), textOf(told.bState)];
    return screenName && from !== null && state ? [{ screenName, from, state, ...(until !== null && until > from ? { until } : {}) }] : [];
  }).filter(({ screenName }, index, all) => all.findIndex((one) => one.screenName === screenName) === index);
  const told = records(answer.bPlaces).flatMap(readView).slice(0, ORDINALS.length);
  const placeOf = (shot: Record<string, unknown>) => Math.min(told.length, Math.max(1, Math.round(Number(shot.aPlace)) || 1)) - 1;
  // One that no shot is in is not drawn and paid for.
  const used = told.flatMap((_, at) => (records(answer.cShots).some((shot) => placeOf(shot) === at) ? [at] : []));
  const places = used.map((at) => told[at]);
  const found = records(answer.cShots).flatMap((shot, index): MotionShot[] => {
    const moment = Math.round(Number(shot.aMoment)) - 1;
    // What its writer wrote anew on reading the shots again stands in the place of what was there.
    const better = again.findLast((entry) => Math.round(Number(entry.aShot)) === index + 1 && textOf(entry.dMotion));
    const motion = withCries(withoutRemarks(textOf(better?.dMotion ?? shot.bMotion).replace(/["“”]/g, '')));
    const before = textOf(shot.aStands);
    // "" is a shot nobody is seen in, unless the new one still names somebody.
    const isEmptied = better && !textOf(better.cStands) && namesIn(motion, film.cast).length === 0;
    const stands = (isEmptied ? '' : textOf(better?.cStands) || before).replace(/["“”]/g, '').replace(/[.\s]+$/, '');
    return motion && film.moments[moment] ? [{
      moment,
      ...(stands ? { stands } : {}),
      motion,
      says: Array.isArray(shot.cSays) ? shot.cSays.map((line) => Math.round(Number(line)) - 1) : [],
      seconds: Math.max(0, Number(shot.dSeconds) || 0),
      ...(textOf(shot.aTitle) ? { title: textOf(shot.aTitle).replace(/[.:\s]+$/, '') } : {}),
      ...(places.length ? { place: used.indexOf(placeOf(shot)) } : {}),
      ...(shot.bJoined === true ? { joined: true } : {}),
    }] : [];
  }).sort((one, other) => one.moment - other.moment);
  const missing = film.moments.flatMap((_, index) => (found.some(({ moment }) => moment === index) ? [] : [index + 1]));
  if (missing.length) return `The script had no shot of moment ${missing.join(', ')}.`;
  const speakers = records(answer.aSpeakers);
  return {
    about: textOf(answer.bAbout),
    cast: readCast(answer.bCast, film),
    places,
    ...(thing ? { thing } : {}),
    ...(hurt.length ? { hurt } : {}),
    ...(faces.length ? { faces } : {}),
    shots: timed(withEveryLine(found, film.moments), film),
    speakers: filmLines(film.moments).map((_, at) => {
      return memberNamed(speakers.find((entry) => Math.round(Number(entry.aLine)) === at + 1)?.bSpeaker, film.cast)?.screenName ?? null;
    }),
  };
}

/**
 * How a fight moves, word for word as in the clips the owner liked for it (30 to 32, 2026-12-30: "its better", "oh yes,
 * good improvements"). Until then the film was told never to stop moving: without a freeze on the blow, and without
 * weight before it, the same fight read as sliding and soft beside Kling's.
 */
const fightMoves = (speed: string) => [
  'HOW THE FIGHT MOVES',
  'Real weight: a move starts in the planted foot, the knee drives, the hips turn, fist or heel arrives last and fastest. Whoever is hit gives way at the point of contact first. Hair and loose cloth arrive a beat later and overshoot.',
  'HIT-STOP: on every named contact both bodies, the water, the stones and the camera freeze completely, solid as a photograph, for about five frames; then everything bursts loose at once, faster than before. HELD means the same freeze, a little longer.',
  `Between the stops: full fighting speed, ${speed}. Never slow motion, never floating, never sliding feet. Big pieces fall and turn with their true weight.`,
  'Nobody goes back to a guard: the end of one move is the start of the next. Fist never meets fist in the air. Hands are plain until they strike; the light of a power trails behind the blow and is gone when it lands, unless the shot says otherwise.',
  'Whoever is thrown has no control: the back or a shoulder goes first, arms and legs trail behind, and they land on the back or the side, never on the feet.',
  'IMPACT: for four frames the light of the hit blows the background out to pure white, both bodies turn to near-black shapes and sparks shoot from the point of contact.',
  'Where a shot says otherwise, the shot is right.',
];
const CALM_MOVES = [
  'HOW IT MOVES',
  'Real weight in every step and gesture, at natural speed, never slow motion and never floating. Hair and loose cloth follow a beat later. HELD means that everything holds still, solid as a photograph, for a blink; everywhere else something moves in every frame.',
];

/**
 * Who says each line of the film, by its place in `filmLines`: whoever is alone in its panel when somebody is, then
 * whoever the script's writer saw saying it, then the reader's speaker. A balloon often lies across two panels, and
 * a line said in a shot of somebody else is said by somebody who is not in the picture (clip 5, 2026-12-26). Only where
 * the reader, the count of its page and the writer all name the same one is it theirs, in the picture or out of it.
 */
export function mangaLineSpeakers(film: Pick<MotionFilm, 'moments' | 'cast'>, script: Pick<MangaMotionScript, 'speakers'>): string[] {
  return filmLines(film.moments).map((line, index) => {
    const who = film.moments[line.moment].who ?? [];
    const alone = who.length === 1 && line.kind !== 'narration'
      ? film.cast.find(({ screenName }) => screenName.toLowerCase() === who[0].trim().toLowerCase())?.screenName
      : undefined;
    if (line.agreed && script.speakers?.[index] === line.speaker) return line.speaker;
    return alone ?? script.speakers?.[index] ?? line.speaker;
  });
}

const READ_IN: Record<MangaDirection, string> = {
  'right-to-left': 'top to bottom, right before left',
  'left-to-right': 'top to bottom, left before right',
  'top-to-bottom': 'straight down',
};
const ORDINALS = ['first', 'second', 'third'];

/** Somebody's voice in its first few words, short enough to stand beside every line: "light, quick young man". */
function voiceOf(film: Pick<MotionFilm, 'cast'>, speaker: string): string {
  const voice = film.cast.find(({ screenName }) => screenName === speaker)?.voice ?? '';
  return voice.split(/[.;\n]/)[0].trim();
}

/** "0-2.5s and 6-10s": when the film is in a place. */
function timesIn(shots: ReadonlyArray<Readonly<{ from: number; to: number; place?: number }>>, place: number): string {
  const spans: Array<{ from: number; to: number }> = [];
  for (const shot of shots) {
    if (shot.place !== place) continue;
    const last = spans.at(-1);
    if (last && Math.abs(last.to - shot.from) < 0.01) last.to = shot.to;
    else spans.push({ from: shot.from, to: shot.to });
  }
  return spans.map(({ from, to }) => `${clock(from)}-${clock(to)}s`).join(' and ');
}

/** "A", "A and B", "A, B and C". */
function listed(items: readonly string[]): string {
  return items.join(', ').replace(/, (?=[^,]*$)/, ' and ');
}

/** The shots with the last sentence of the longest taken off, one at a time, until the whole is short enough. */
function shortened(shots: readonly MotionShot[]): MotionShot[] | null {
  const sentences = shots.map(({ motion }) => motion.split(/(?<=[.!?}」])\s+/));
  const longest = sentences.reduce((most, parts, index) => (parts.length > 1 && (most < 0 || shots[index].motion.length > shots[most].motion.length) ? index : most), -1);
  return longest < 0 ? null : shots.map((shot, index) => (index === longest ? { ...shot, motion: sentences[index].slice(0, -1).join(' ') } : shot));
}

/**
 * What the film model is sent: what each picture is for, the look, who they are, how it moves, and then every
 * panel by its page and its place on it, with its seconds and its motion. `drawn` are the drawings that are sent
 * before the pages (`planMangaDrawings`), by handle: one that was left out is not spoken of, and a place without
 * its picture is told in words.
 */
export function composeMangaMotionBrief(film: MotionFilm, script: MangaMotionScript, { look, drawn }: Readonly<{ look: MangaLookId; drawn: readonly string[] }>): string {
  const brief = writeMotionBrief(film, script, look, drawn);
  const shorter = brief.length > MOST_BRIEF_CHARS ? shortened(script.shots) : null;
  return shorter ? composeMangaMotionBrief(film, { ...script, shots: shorter }, { look, drawn }) : withoutStrangeHandles(brief, [...drawn, ...Array.from({ length: film.pageCount }, (_, index) => mangaPageHandle(index + 1))]);
}

function writeMotionBrief(film: MotionFilm, script: MangaMotionScript, look: MangaLookId, drawn: readonly string[]): string {
  const { moments, pageCount, durationSeconds, language, action = true } = film;
  const words = MANGA_LOOK_WORDS[look];
  const speakers = mangaLineSpeakers(film, script);
  const lines = filmLines(moments).map(({ agreed, ...line }, index): MangaLine & { moment: number } => ({
    ...line, speaker: speakers[index], ...(agreed && speakers[index] === line.speaker ? { agreed } : {}),
  }));
  let at = 0;
  const shots = script.shots.map((shot) => {
    const from = at;
    at += shot.seconds;
    return { ...shot, from, to: at };
  });
  const sent = (handle: string) => drawn.includes(handle);
  const sheets = mangaSheetCast(script.cast, film).map(({ screenName }, index) => ({ screenName, handle: mangaDrawingHandle('sheet', index + 1) })).filter(({ handle }) => sent(handle));
  const own = mangaOwnPictures(script, film);
  const hurt = own.hurt.filter(({ handle }) => sent(handle));
  // Its picture counts for the shots of its moment that it is seen in, or for them all where none of them says its name.
  const faces = own.faces.filter(({ handle }) => sent(handle)).map((face) => {
    const inMoment = shots.filter(({ moment }) => moment === face.moment);
    const seen = inMoment.filter(({ stands = '', motion }) => namesIn(`${stands} ${motion}`, film.cast).some(({ screenName }) => screenName === face.screenName));
    return { ...face, shots: seen.length ? seen : inMoment };
  });
  const places = script.places.map((place, index) => ({ ...place, handle: mangaDrawingHandle('place', index + 1), times: timesIn(shots, index), nth: ORDINALS[index] })).filter(({ times }) => times);
  const thing = script.thing && sent(mangaDrawingHandle('thing', 1)) ? script.thing : undefined;
  // Told once at the top, two voices in one film drift together: with two speakers each line says again whose it is.
  const voiced = new Set(lines.map(({ speaker }) => speaker).filter((speaker) => voiceOf(film, speaker)));
  const others = [...new Set(lines.map(({ speaker }) => speaker).filter((speaker) => speaker && !script.cast.some(({ screenName }) => screenName === speaker)))];
  const pages = pageCount === 1 ? mangaPageHandle(1) : `${mangaPageHandle(1)} to ${mangaPageHandle(pageCount)}`;
  const kind = `a ${words.film} ${action ? 'action film' : 'film'}`;
  return [
    `Overview: one scene of ${kind}, ${durationSeconds} seconds. ${asSentence(script.about)}`.trim(),
    '',
    'PICTURES',
    ...sheets.map(({ screenName, handle }) => `${handle}: character sheet of ${screenName}, front, side, back and face: build, face, hair, marks, clothes and shoes.`),
    ...(sheets.length ? [`Take only the ${sheets.length === 1 ? 'person from it' : 'people from these'}. ${sheets.length === 1 ? 'The sheet, its row' : 'The sheets, their rows'} of figures, the standing poses and the grey ground are never a shot. The face on a sheet is calm: take its shape from there, and what it feels from the shots.`] : []),
    ...hurt.map((state) => {
      const other = [state.from > 0 && 'Before', state.until !== undefined && 'After'].filter(Boolean).join(' and ');
      return [
        `${state.handle}: ${state.screenName} as hurt as they are for ${timesIn(shots.map((shot) => ({ ...shot, place: isHurtAt(state, shot.moment) ? 1 : 0 })), 1)}: every wound, stain and tear from here, each where it is here.`,
        other && `${other.replace(' and After', ' and after')} that ${state.screenName} looks as on ${state.drawnFrom[0]}.`,
      ].filter(Boolean).join(' ');
    }),
    ...faces.map(({ screenName, handle, shots: seen }) => `${handle}: the face of ${screenName} for ${seen.map(({ from, to }) => `${clock(from)}-${clock(to)}s`).join(' and ')}: how the eyes, the brows and the mouth stand there, and nothing else of it.`),
    ...(hurt.length + faces.length ? ['The grey ground and the still poses of these are never a shot either.'] : []),
    ...places.filter(({ handle }) => sent(handle)).map(({ handle, name, times, nth }) => `${handle}: ${places.length > 1 ? `the ${nth} place` : 'the place'}, ${name}, for ${times}. It is where they are, and never an empty shot.`),
    ...(thing ? [`${mangaDrawingHandle('thing', 1)}: ${thing.name}, by itself: its shape and what it is made of.`] : []),
    `${pages}: ${pageCount === 1 ? 'the comic page, the storyboard' : `${pageCount} comic pages in story order, the storyboard`} of this ${action ? 'fight' : 'scene'}. ${pageCount === 1 ? 'It gives' : 'They give'} the order of the moves, who stands where, the camera angle and the pose at each ${action ? 'hit' : 'beat'}. Read ${pageCount === 1 ? 'it' : 'each page'} ${READ_IN[film.direction]}. When a shot names a panel, the action arrives at exactly that pose and angle.`,
    `Do not use the line-art style or the text of the ${pageCount === 1 ? 'page' : 'pages'}. ${words.ink}; speech balloons, big jagged letters, speed lines, panel borders and white paper are never in the picture.`,
    '',
    `LOOK, for every single frame: ${words.frame}${look === 'anime' && film.tvLook ? ` ${asSentence(film.tvLook)}` : ''}`,
    ...places.filter(({ handle }) => !sent(handle)).map(({ name, view, times }) => `Place for ${times}, ${name}: ${asSentence(view)}`),
    '',
    'WHO IS IN IT',
    ...script.cast.map(({ screenName, look: seen, manner }) => {
      const voice = film.cast.find((member) => member.screenName === screenName)?.voice;
      return `${screenName}: ${[seen, manner, voice && `Voice: ${voice}`].flatMap((part) => (part ? [asSentence(part)] : [])).join(' ')}`;
    }),
    // HappyWan now and then draws somebody twice; the prompts most liked on Higgsfield say it so (2026-12-30).
    ...(script.cast.length ? [`Exactly one of each, never twice in the same picture${others.length ? `. Heard only: ${listed(others)}` : ''}.`] : []),
    '',
    ...(action ? fightMoves(words.speed) : CALM_MOVES),
    '',
    'SHOTS',
    ...shots.map((shot) => {
      const { page, box } = moments[shot.moment];
      const place = mangaPanelPlace(box);
      return `${clock(shot.from)}-${clock(shot.to)}s. ${shot.title ? `${shot.title.toUpperCase()}, ` : ''}${mangaPageHandle(page)}${place ? `, ${place}` : ''}. ${[
        shot.joined && shot.from > 0 ? 'The same unbroken shot flies on.' : '',
        shot.stands ? asSentence(shot.stands) : '',
        ...faces.flatMap(({ screenName, handle, shots: seen }) => (seen.includes(shot) ? [`The face of ${screenName} is as in ${handle}.`] : [])),
        // Only the first is under way as the shot opens: an answer waits for its question.
        ...shot.says.map((line, nth) => spokenLine(lines[line], language, [], nth === 0, voiced.size > 1 ? voiceOf(film, lines[line].speaker) : '')),
        asSentence(shot.motion),
      ].filter(Boolean).join(' ')}`;
    }),
    '',
    'VIDEO-WIDE RULES',
    'The same rendering, faces and clothes in close-ups and wide shots. Facing and places carry on across every cut. Every shot is already in motion on its first frame. No slow motion.',
    `No background music: only the sounds and voices written above, each exactly on its own beat.${lines.length ? ` The spoken lines are said word for word, in ${language} as it is spoken by those born to it, one voice at a time, each ending before its shot ends.` : ' Nobody speaks.'}${action ? ' At each freeze the sound of the blow lands first, then everything drops out.' : ''}`,
    `No text, signs or subtitles anywhere. ${words.never}`,
  ].join('\n');
}

/**
 * The edit of a script whose film was refused. Its shots, their order, their times and what happens in them
 * stay: a film of something else is not what the pages' owner pays for. The last clip made under the older
 * rule, which staged a refused film anew, had none of its pages left in it (2026-12-27).
 */
export function buildMangaMotionEditPrompt({ level, refusal }: Pick<AnimeStudioRewrite, 'level' | 'refusal'>): string {
  return [
    'A video service turned down a film made from this script and did not say why. Edit the script so that the same film can be made. Answer with JSON in the given schema.',
    '- cShots: every shot you are given, in the same order and as many. bMotion: the same event, seen from the same place and with the same result, in other words. aTitle: what the shot is, in one to four plain words. aStands: the same people in the same places, turned the same way. Never leave out, add or swap an event, a person or a thing.',
    '- Tell a hit by its flash, its shockwave, flying debris and torn cloth, never by blood, wounds or pain, in the titles and in aStands too: whoever lies in blood lies on the ground.',
    '- What stands in capitals (HIT-STOP, HELD, IMPACT), in curly brackets or in pointed brackets stays where it is.',
    '- bAbout: the same story in other words. bCast: the same people, exactly as they look. Take out only a name, a title, a team, a logo or an emblem.',
    '- bPlaces and bThing: the same places and the same thing, as many and in the same order, with no word in them of death, blood or harm.',
    ...(refusal === 'prompt_gate' ? ['- It read as sexual: take out everything suggestive.'] : []),
    ...(level === 2 ? ['- It was turned down twice. Go a step further in the words alone: whatever still sounds violent is told by what it does to the place.'] : []),
    '- Name people only by their screenName, spelled exactly so. No quotation marks.',
  ].join('\n');
}

export function mangaMotionEditRequest(script: MangaMotionScript): string {
  return JSON.stringify({
    bAbout: script.about,
    bCast: script.cast.map(({ screenName, look, manner = '' }) => ({ aScreenName: screenName, bLook: look, cManner: manner })),
    bPlaces: script.places.map(({ name, view }) => ({ aName: name, bView: view })),
    bThing: { aName: script.thing?.name ?? '', bView: script.thing?.view ?? '' },
    cShots: script.shots.map(({ stands = '', title = '', motion }) => ({ aStands: stands, aTitle: title, bMotion: motion })),
  });
}

/** The refused script in its edited words. One with another number of shots is no edit of it. */
export function applyMangaMotionEdit(answer: Readonly<Record<string, unknown>>, script: MangaMotionScript, film: Pick<MotionFilm, 'cast'>): MangaMotionScript | string {
  const told = records(answer.cShots).map((shot) => textOf(shot.bMotion).replace(/["“”]/g, ''));
  if (told.length !== script.shots.length || told.some((motion) => !motion)) return 'The edited script had other shots.';
  const cast = readCast(answer.bCast, { cast: script.cast.length ? script.cast : film.cast });
  const places = records(answer.bPlaces).map((place) => readView(place)[0]);
  const thing = script.thing && readView(answer.bThing)[0];
  /** What the edit made of a part: gone where it was emptied, and as it was where the edit has none. */
  const edited = (told: unknown, before: string | undefined) => (typeof told === 'string' ? textOf(told).replace(/["“”]/g, '').replace(/[.:\s]+$/, '') : before);
  return {
    ...script,
    about: textOf(answer.bAbout) || script.about,
    cast: cast.map((member) => ({ ...script.cast.find(({ screenName }) => screenName === member.screenName), ...member })),
    places: script.places.map((place, index) => places[index] ?? place),
    ...(thing ? { thing } : {}),
    shots: script.shots.map(({ stands, title, ...shot }, index) => {
      const { aStands, aTitle } = records(answer.cShots)[index];
      const now = { stands: edited(aStands, stands), title: edited(aTitle, title) };
      return { ...shot, ...(now.stands ? { stands: now.stands } : {}), ...(now.title ? { title: now.title } : {}), motion: told[index] };
    }),
  };
}
