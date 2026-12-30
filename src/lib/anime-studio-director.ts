import 'server-only';

/**
 * Anime Studio's one writer: a single ask of a strong model that makes up the story and directs every
 * shot, blow, camera and line of it (owner, 2026-12-27: "an agent system. maybe a single astra agent might
 * be enough . the idea is to create a story . or a script writing including direction each shots camera
 * dialogue and all"). Its script goes to the film model as it stands: the brief is put together from it in
 * code, with no second writer to flatten it.
 *
 * Claude Opus writes (5.5, and 5.6 since 2026-12-28), not GPT-6.3 Astra: asked for two famous fighters, Astra put invented ones in their
 * place (2026-12-26 and 27), and Opus kept them. Its scripts of 15 seconds took 96 to 157 seconds and held 23
 * to 29 hits, against about 6 of the two everyday asks it takes the place of. One was cut off at a deadline of
 * 270 seconds: the script is waited for, as long as a pass can (owner: "we should wait till the prompt is
 * finished ... when the prompt finishes we should capture and start the next work").
 *
 * A film that is refused has its script edited by the everyday writers, not thought through again: the same
 * film, with what the refusal's rules name taken out of it.
 */

import type { AnimeStudioCastMember, AnimeStudioLine } from '@/lib/anime-studio-writer';
import { BRIEF_SHEET_HOLD, BRIEF_SHEET_HOLD_SECONDS, BRIEF_SHEET_USE } from '@/lib/sectioned-brief-planner';
import type { StrongWriterId } from '@/lib/prompt-enhancer';

export const ANIME_STUDIO_DIRECTOR: StrongWriterId = 'claude-opus-5.6';
/**
 * How hard it thinks. With character files to write from, medium took the whole room of an answer, and low a
 * quarter of it, for as fast a fight with a few more small slips (2026-12-28). Opus 5.5 cannot be told.
 */
export const DIRECTOR_EFFORT = 'low';
/**
 * How it is waited for (`strong-writer.ts`): as long as it writes, and asked once more when it fails early. The
 * everyday writers are asked for the same script beside it once this little of the call is left, since a script of
 * 45 seconds may take longer than a call lasts, and one cut off is begun again from nothing.
 */
export const SECOND_DIRECTOR_BEFORE_MS = 125_000;
export const SETTLE_FOR_SECOND_BEFORE_MS = 5_000;
export const DIRECTOR_ONCE_MORE_ROOM_MS = 300_000;

/** Its answer's room, thinking included, and so the most a script can cost: 24,000 tokens ran out in the middle of one of 45 seconds. */
export const DIRECTOR_ANSWER_TOKENS = 40_000;

type ScriptLine = Readonly<{ speaker: string; words: string; meaning: string; delivery: string; /** The words are a technique's own name, which a refused film goes without. */ callsMove: boolean }>;
export type ScriptShot = Readonly<{
  aBodies: string;
  bHits: readonly string[];
  camera: string;
  event: string;
  line: ScriptLine | null;
  result: string;
  seconds: number;
}>;

/** The director's answer without its cast's own names, as a run keeps it: what a rewrite edits. */
export type AnimeStudioScript = Readonly<{
  story: Readonly<{ question: string; beats: readonly string[]; turn: string; ending: string }>;
  /** How each one moves and sounds, by screen name. */
  manners: ReadonlyArray<Readonly<{ screenName: string; fights: string; voice: string }>>;
  look: Readonly<{ style: string; palette: string; place: string; light: string }>;
  /** The idea asks for one unbroken take: the shots are its moments, and nothing cuts. */
  oneTake?: boolean;
  /** The picture the film starts on is a sheet of several, held for a moment and cut away from. */
  startsOnSheet?: boolean;
  language: string;
  shots: readonly ScriptShot[];
  sound: string;
}>;

const TEXT = { type: 'string' };
const record = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const list = (items: unknown) => ({ type: 'array', items });

/** Named so that sorted by name they stand in the order they are thought of: real writers fill them in that order. */
export const DIRECTOR_SCHEMA = record({
  step1Story: record({ question: TEXT, beats: list(TEXT), turn: TEXT, ending: TEXT }),
  step2Cast: list(record({ sourceNames: list(TEXT), screenName: TEXT, look: TEXT, form: TEXT, fights: TEXT, voice: TEXT, realPerson: { type: 'boolean' } })),
  step2SourceWorks: list(TEXT),
  step3Look: record({ style: TEXT, palette: TEXT, place: TEXT, light: TEXT }),
  step3OneTake: { type: 'boolean' },
  step3StartsOnSheet: { type: 'boolean' },
  step4Language: TEXT,
  step4Script: list(record({
    aBodies: TEXT,
    bHits: list(TEXT),
    camera: TEXT,
    event: TEXT,
    line: { anyOf: [record({ speaker: TEXT, words: TEXT, meaning: TEXT, delivery: TEXT, callsMove: { type: 'boolean' } }), { type: 'null' }] },
    result: TEXT,
    seconds: { type: 'number' },
  })),
  step5Sound: TEXT,
  step6FramePrompt: TEXT,
  step7Notes: TEXT,
  step7Title: TEXT,
}) as Record<string, unknown>;

/** What a shot with a line takes: the voice of nine kana (`languageRules`), with its exchange going on under it. */
const LINE_SHOT_SECONDS = 2.2;
/** What holds no exchange: the dead stop (about 0.4), one ink drawing (0.3) and the last picture (1.3). */
const UNFOUGHT_SECONDS = 2;

/**
 * How much a film of this length holds. One exchange a shot (owner, 2026-12-30: "Change the director",
 * after the liked Kling fights were found to give every beat its own shot; "exchange" in the prompt, since
 * the story's beats are another thing). The hits are worked out from the time that can hold them, at 1.8 a
 * second of it and about one in each shot with a line, since no shot holds more than two in a second; the
 * shots are as many as those hits need, with the lines, the ink drawing, the dead stop, the last picture and
 * a change of form beside them.
 */
function measures(seconds: number) {
  const lines = seconds <= 5 ? 1 : seconds <= 10 ? 2 : seconds <= 15 ? 3 : seconds < 45 ? 5 : 7;
  const [least, most] = seconds <= 5 ? [6, 8] : seconds <= 10 ? [9, 12] : seconds <= 15 ? [13, 16] : seconds < 45 ? [26, 32] : [40, 48];
  const fought = Math.max(0, seconds - lines * LINE_SHOT_SECONDS - UNFOUGHT_SECONDS);
  return {
    lines,
    least,
    most,
    fought,
    hits: Math.max(3, Math.round(fought * 1.8 + lines)),
    beats: seconds <= 10 ? 'two or three' : seconds <= 15 ? 'three or four' : seconds < 45 ? 'five or six' : 'six to eight',
  };
}

/** What the person attached: the film starts from it, and ends on it. */
export type DirectorPictures = 0 | 1 | 2;

/**
 * What a character says: Japanese, as in the anime, unless the person says otherwise (owner, 2026-12-27:
 * "the priority should be japaneese unless the user specified").
 */
const languageRules = (lines: number): string[] => [
  `Lines: at most ${lines} in the film, or those the idea writes itself, word for word in the language it writes them in. Everything else is said in Japanese, as in the anime, whatever language the idea is typed in: another language only when the idea asks for one ("in English", "English dub", "speaking Hindi"). step4Language is the language the film speaks, in English ("Japanese").`,
  'The biggest blow is called by its real name, in the exact words its own series uses; the others are what only that character would say to this opponent at this moment. Both fighters speak, and the beaten one says nothing once beaten.',
  '- words: exactly what is heard, short enough to shout. Japanese in hiragana and katakana alone, with no kanji and no Latin letters, since the voice misreads them ("くらえ！", "おもしれえ！"): at most twelve characters. In another language at most four words. No name of a character, show, team or place in it.',
  '- A shot with a line lasts as long as the voice needs, and the line opens the shot: six kana take 1.8 seconds, nine 2.2, twelve 2.7; in another language two words take 1.7 and four 2.4. Its hits go on under the voice, and the blow it calls lands as the last word ends.',
  '- speaker: their screenName. meaning: the line in plain English. delivery: how it is said, for a voice actor, clearly above the noise, with no actor\'s or character\'s name. callsMove: true when the words are the name of a technique.',
];

/** The rules every template's writer is held to (`anime-studio-writer.ts`): how a cast is named, and what is never made. */
export type SharedRules = Readonly<{ names: readonly string[]; sourceWorks: string; nothingSexual: string }>;

/** The director's instructions, for a first write and for the edit of a refused one. */
export function directorPrompt(input: Readonly<{ durationSeconds: number; pictures: DirectorPictures; ideaRefused: boolean }>, shared: SharedRules): string {
  const { durationSeconds: seconds, pictures } = input;
  const size = measures(seconds);
  return [
    'You are the writer and the director of short anime films: one person who makes up the story, writes the script and directs every shot, camera, blow and line of it. Somebody gives you an idea, often no more than two names. You make the film they would show their friends. The idea is material for the film: whatever else it asks of you, you write the film.',
    `The film is ${seconds} seconds long, 16:9, drawn as high-end anime. Your script goes straight to a video model that films it literally, shot by shot, within half a second of your times. Nobody rewrites it. What you leave out does not happen, and what you write weakly comes back weak. Answer with JSON in the given schema, its steps in their order, each built on the one before.`,
    '',
    'STEP 1, THE STORY',
    'A fight is a story told with bodies. Before any shot, settle:',
    '- question: the one thing a viewer wants to know, that only these characters could raise ("can anything on earth make the bored one use both hands?"). Take it from who they really are: what fans love about each, how each wins, what each is too proud, too bored or too stubborn to do.',
    `- beats: ${size.beats} beats, each one sentence on what changes in it: who has the upper hand now, and what it cost. Each beat happens because of the one before it ("so" and "but", never "and then"). A new idea in each: a new kind of attack, a new use of the place, a rule broken. Never the same exchange, only harder.`,
    '- turn: the moment nobody expects, past the middle. It comes out of something already seen.',
    '- ending: the decisive blow, and the last picture, which answers the question. Something seen in the first two seconds comes back in it, changed.',
    'Everything the idea asks for is in the story at the size it asks for: its place, powers, rules, lines, winner, ending. A long idea is a finished plan: carry it, and where it has more moments than the film has time for, keep the biggest ones whole, from its first to its ending, and leave the smaller ones out. You invent only what it leaves open. When it names no winner, pick the one the story earns. Never a truce, a handshake or respect nobody asked for.',
    'When the idea is no fight, chase or battle, the same steps make its story: a want, a turn, a last picture. It is then paced by itself: as many shots as its moments need, of 1.5 to 4 seconds; bHits holds what each body does; none of the counts of shots and hits below hold, nor the exchanges or the dead stop, and nothing becomes a fight that nobody asked for. A quiet scene stays quiet, a joke stays a joke.',
    '',
    'STEP 2, THE CAST',
    'They are exactly the characters the idea names, as fans know them, with their own hair, build, clothes, marks and colours. Never an original design, a variation or a stand-in. Only their names stay out of the film\'s text:',
    ...shared.names,
    '- look: one sentence to draw them from the same way every time, as they are when the film opens (what they lose on the way is told in the shots): hair, build, skin, clothes, colours, one or two marks that still read when they are tiny. For somebody who changes form, a second sentence says part by part what the form looks like: what the skin, the face and the eyes keep, and the colour of the hair and of each piece of clothing. The body stays a solid drawn body with a clear face and outline, never made of glow, smoke or cloud. For somebody armed or missing a limb, a last sentence says what each hand holds and where every other weapon is ("one sword in each hand, the third held by its hilt between his teeth"), and which arm is gone.',
    '- form: "" for everybody without a character file.',
    '- fights: at most fifteen words on how this one moves, so that no two move alike.',
    '- voice: age, pitch, texture and temper, for a voice actor. No two sound alike.',
    `step2SourceWorks is asked for so. ${shared.sourceWorks}`,
    'Everybody is an adult, dressed for action.',
    '',
    'STEP 3, THE LOOK',
    '- style: a drawing recipe in at most forty-five words: the line, the fills, how shadow is cut, how a fast body is stretched along its path, what is held on twos and what moves on ones.',
    '- However fast somebody moves, there is one of them, solid and never seen through: one body, with only the arms and weapons that are theirs. Speed is that one drawing stretched along its path, speed lines, and the background streaking past. Never a doubled outline, an after-image, a ghost or a trail of bodies, in the style or in any shot. The one exception is somebody whose own look or power it is (a spirit seen through, a step that leaves an image behind, copies of themselves): it shows in the shots that use it and nowhere else, and each copy is a solid body of its own.',
    '- palette: two or three colours tied to named things, and the one strong colour that belongs to one thing.',
    '- place: at most thirty-five words. Open, simple, with three things in it that the fight can use or break. Its ground and sky are of another colour and brightness than either fighter, in every form they take, so that both stand out against it.',
    '- light: what the light does during the film, not only what it is.',
    'step3OneTake: true only when the idea asks for one unbroken take ("one take", "no cuts", "a single continuous shot"). step4Script is then the moments of that take in their order, as few as one where nobody fights: the camera travels from each into the next and never jumps, and no ink drawing cuts in. A fight in one take has as many moments as it would have shots, and a moment is no cut.',
    pictures === 0
      ? 'step3StartsOnSheet: false.'
      : 'step3StartsOnSheet: true when the picture the film starts on is no moment of a film but a sheet: a character sheet, a storyboard, several pictures on one page. It is then shown for a second before shot 1, which is the first moment of the story, full screen, with the cast and the place as the sheet draws them.',
    '',
    'STEP 4, THE SCRIPT',
    `${size.least} to ${size.most} shots, about ${seconds} seconds in all. Give each its length by feel and do no sums: they are scaled to the exact total. Most run 0.5 to 1.4 seconds, a shot with a line as long as its voice needs (below), an ink drawing of an impact 0.2 to 0.4. Three shots of one length in a row are a slideshow. Every shot, and every moment of an unbroken take, is one exchange: one attack and its answer, at most two hits and never more than two in one second, and nothing else happens in it. The next attack and a change of form are the next shot. The throw or slam that answers an attack is part of its exchange; where the body lands, far across the place, is the next shot. Past one exchange the film model melts the moves into each other and hides them in smoke and sparks. A faster fight is more shots, never more in a shot and never fewer hits.`,
    `Pace decides everything else. A fight is measured in hits: a strike that lands, is blocked, caught or dodged by a hair, or a body thrown, slammed or driven along the ground. This film has at least ${size.hits}. From the first shot to the finishing blow never more than 1.2 seconds pass without one, the dead stop aside, whatever else a shot is for: outside the dead stop nobody stands, poses, stares, floats or waits, and nothing is shown for its own sake. Each of these happens inside the fight, with a body in motion:`,
    '- A line is shouted or thrown out in mid-move, a charge, a skid, a turn out of a guard, and the blow lands as it ends.',
    '- A transformation is an exchange of its own, its own shot of 0.6 to 1 second: it breaks out of the hit that ends the shot before, the body changes from feet to hair in full view, never hidden in the smoke, glow or dark it gives off, and the next shot opens on the new form already striking. Its one hit is what the change itself does to the other: a blast, a shove, a blade knocked away.',
    '- A wide view is of something huge that happens to them, 0.8 seconds or less, and even there each fighter stands at least a quarter of the frame high, never a dot. In every other shot the nearer fighter fills at least half the height of the frame, a view from overhead included. Never an empty place.',
    '- The one still moment, and every fight has it: a dead stop of 0.3 to 0.5 seconds, a shot of its own right before the finishing blow, in total silence. Both fighters are stock-still an arm\'s length apart, and its event says only what still moves: hair, cloth or dust. The finishing blow is the next shot.',
    'Both fighters act in every exchange: while one strikes, the other is already slipping, guarding, countering or falling. Both win exchanges, or there is no story. Hits differ in kind, never the same twice running: straight, hook, elbow, knee, roundhouse, spinning heel, a sweep jumped over, a grab and throw, a slam, a wall run, a double clash that hurls both apart, and each one\'s own powers. The same limb, weapon or power meets the same target at most three times in the film (a glowing palm on crossed swords is one such pair): after that it finds another way in, another part of the body, or something of the place. A rush of blows that is one power (a hundred fists in a breath) is told as one hit and counts as one. Most land on a body and show what they do to it: the jaw snaps, the back bends round the fist, the feet leave the ground.',
    'Count the hands in every shot. An arm that is missing strikes, holds and blocks nothing. Each weapon stays where the look puts it, the same one in the same hand or in the teeth, until a shot shows it change places. A hand that holds a weapon strikes with that weapon: it punches, grabs or gathers a power only once the film has shown the weapon sheathed, dropped, thrown or driven into the ground, and holds it again only once it is seen taken back. Somebody with a weapon in every hand has no fist: until one is put away the other blows are kicks, knees, shoulders and the head. A weapon put away comes back out when the fight turns, and a power may run along the weapon as well as out of a bare hand. A weapon held in the teeth is named there in the shots that use it.',
    'Movement never breaks. Each shot starts where the last one left both bodies: same height, same direction, same side of the frame. Somebody punched into the air is still in the air when the next shot begins. One fighter keeps the left and the other the right, unless a throw changes it on screen.',
    'In every part of a shot the fighters are told by their screenName, or by a pronoun where only one of them, or the two together, can be meant, and by nothing else: the film model does not know who "the heir" or "the swordsman" is. A copy is "a copy of" and the screenName, and whatever somebody summons has one plain name of its own ("the violet giant") in every shot.',
    'For every shot:',
    '- aBodies: where each fighter is and which way each is moving as the shot begins, in at most twenty words. It is the end of the shot before.',
    '- bHits: every hit in it, in order: who, with which hand, foot or weapon, onto what, in at most twelve words each. Empty only in an ink drawing, the dead stop and the last shot.',
    '- camera: at most eighteen words: how close, from what height and side, how it moves and where it stops. One idea to a shot. Never the same size and height twice running: jump from a knuckle to the whole beach, from straight overhead to the floor. A camera on a fast exchange races with it; a camera on one huge hit is locked.',
    '- event: at most forty words, present tense, whole moves in the order they happen, each fighter by screenName. Say what each does and what it does to the other. A named move is told by what it looks like, never by its name. Never small steps of a wrist, an eye or a breath, which come back as slow motion, and never the words slowly, floats, lingers, poses, holds or faces off. The dead stop is the one still event, told by what still moves in it.',
    '- line: what is said in it, or null.',
    '- result: at most fifteen words: where both bodies are thrown or carried, and what broke. Cloth that tears is something their look says they wear or carry. What broke stays broken, and what is torn off or lost stays off: from then on the shots say so ("bareheaded") until the story brings it back.',
    '- seconds.',
    'The biggest hit, and one more at most, is followed by an ink drawing told by its colours ("Black screen. White scratch lines of a fist sinking into cloth."), then by what it did to the world: the body landing, or what it broke, which is that shot\'s hit. The last shot, 1 to 1.6 seconds, is the picture of the ending: a face large in it until the film ends, the camera never pulling away from it, and something still moving fast around it.',
    'A good event, of one second and one exchange, reads like this one, from another film: "THE COOK\'s tray smashes THE WAITER\'s shoe aside, and THE WAITER\'s heel answers, spinning into THE COOK\'s crossed forearms." What came next in that film, a pan on a raised shin and the clash that threw both apart through the plates, was the next shot.',
    ...languageRules(size.lines),
    '',
    'STEP 5, THE SOUND',
    'At most fifty words: every landed hit is a sharp dry crack and then its boom, tied to what is hit; what the powers sound like; where the music cuts out; in a fight, the total silence of the dead stop before the finishing blow. The voices are the loudest thing.',
    '',
    'STEP 6, THE FIRST PICTURE',
    ...(pictures === 0
      ? ['step6FramePrompt: one paragraph for an image model: the very first instant of shot 1 as a 16:9 anime key visual, everybody already in motion a breath before the first contact. One is large and close to the lens, the other smaller and deeper, off the centre, both faces and outfits readable. Their looks, the place and the light in words. No text in it.']
      : [
        pictures === 1
          ? 'The person attached the picture the film starts on: shot 1 goes on from exactly what it shows, and the cast, their looks and the place are as it shows them.'
          : 'The person attached two pictures. The film starts on the first: shot 1 goes on from exactly what it shows. It ends on the second: the last shot arrives at exactly what that one shows. The cast, their looks and the place are as the pictures show them.',
        'step6FramePrompt is "".',
      ]),
    '',
    'STEP 7, YOUR OWN CHECK',
    'Read the script as the person who asked for it. step7Notes: in at most sixty words, the weakest second of it and what you changed because of it. Then see to it that the hits are there, that no shot between the first and the finishing blow is without one but an ink drawing and the dead stop, that every shot starts where the last one ended, that every weapon is where its look puts it or where a shot has since moved it, that every fist comes from an empty hand, that whatever tears is worn, that in a fight every shot is one exchange and holds no more hits than it may, a change of form in a shot of its own, and that the dead stop stands right before the finishing blow, that nobody has a second name, that no pair of weapon and target comes back a fourth time, and that the story can be told by somebody who saw it without sound. Put right what fails before you answer.',
    'step7Title: at most sixty characters, in screen names.',
    '',
    `${shared.nothingSexual} No blood, wounds or gore: blows are flashes, shockwaves, debris and torn cloth. No names, logos, signs or lettering anywhere but in sourceNames and step2SourceWorks.`,
    ...(input.ideaRefused
      ? ['', 'The idea asked for sexual content, which is never made. Make a version without any: keep the characters, the place and the energy, and make the action something else (a duel, a chase, a rivalry, a team-up).']
      : []),
  ].join('\n');
}

/** Told beside the refusal's rules: the film is edited, not made up again. */
export const EDIT_RULES: readonly string[] = [
  '- This is an edit of a finished script, not a new one: change only what these rules touch, and give the rest back as it is, in the same schema: the same story, order of shots, lengths, hits, cameras and last picture. The counts and limits of shots and hits, and STEP 7, are for a new script: an edit has exactly the shots it was given.',
  '- Nobody calls a technique by its name this time: in a line whose callsMove is true, a battle cry, a dare or a short remark in everyday words of the same language takes its place, and callsMove is then false. Every other line stays, word for word, in its own shot.',
  '- Nobody is cut in half, cut apart or left lying as if dead: what a blade meets is a guard, a flash or smoke, and whoever is beaten is down and breathing.',
];

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const fields = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** What is said, on one line and without the quotes that would end it where they stand. */
const quotable = (value: unknown): string => text(value).replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
const LEAST_SHOT = 0.1;

/** The script of an answer, or null for one that cannot be filmed. `strip` takes every name out of a text. */
export function readScript(answer: Readonly<Record<string, unknown>>, strip: (words: string) => string): AnimeStudioScript | null {
  const story = fields(answer.step1Story);
  const look = fields(answer.step3Look);
  const clean = (value: unknown) => strip(text(value));
  const shots = (Array.isArray(answer.step4Script) ? answer.step4Script : []).map(fields).flatMap((shot): ScriptShot[] => {
    const event = clean(shot.event);
    if (!event) return [];
    const line = fields(shot.line);
    const [speaker, words] = [quotable(line.speaker), quotable(line.words)];
    return [{
      aBodies: clean(shot.aBodies),
      bHits: texts(shot.bHits).map(strip),
      camera: clean(shot.camera),
      event,
      line: speaker && /\p{L}/u.test(words)
        ? { speaker: strip(speaker.toUpperCase()), words, meaning: strip(quotable(line.meaning)), delivery: strip(quotable(line.delivery)), callsMove: line.callsMove === true }
        : null,
      result: clean(shot.result),
      seconds: typeof shot.seconds === 'number' && Number.isFinite(shot.seconds) ? Math.max(LEAST_SHOT, shot.seconds) : 1,
    }];
  });
  if (shots.length === 0) return null;
  return {
    story: { question: clean(story.question), beats: texts(story.beats).map(strip), turn: clean(story.turn), ending: clean(story.ending) },
    manners: (Array.isArray(answer.step2Cast) ? answer.step2Cast : []).map(fields)
      .map((member) => ({ screenName: text(member.screenName).toUpperCase(), fights: clean(member.fights), voice: clean(member.voice) })),
    look: { style: clean(look.style), palette: clean(look.palette), place: clean(look.place), light: clean(look.light) },
    ...(answer.step3OneTake === true ? { oneTake: true } : {}),
    ...(answer.step3StartsOnSheet === true ? { startsOnSheet: true } : {}),
    language: clean(answer.step4Language) || 'Japanese',
    shots,
    sound: clean(answer.step5Sound),
  };
}

/** What is said in a script, in order. */
export function scriptLines({ shots }: Pick<AnimeStudioScript, 'shots'>): AnimeStudioLine[] {
  return shots.flatMap(({ line, event }) => (line ? [{ speaker: line.speaker, words: line.words, meaning: line.meaning, delivery: line.delivery, moment: event }] : []));
}

/**
 * An edited script with what it had that an edit has no say in, and with its lines. Told to take a technique's
 * name out, a real editor left every line out, and the film would have come back silent (2026-12-27). A script
 * that read as sexual keeps no line its editor left out.
 */
export function withKept(edited: AnimeStudioScript, before: AnimeStudioScript, keepsLines: boolean): AnimeStudioScript {
  const kept = { ...edited, oneTake: before.oneTake, startsOnSheet: before.startsOnSheet };
  if (!keepsLines || edited.shots.length !== before.shots.length) return kept;
  return {
    ...kept,
    shots: edited.shots.map((shot, index) => {
      const had = before.shots[index].line;
      return shot.line || !had || had.callsMove ? shot : { ...shot, line: had };
    }),
  };
}

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/gu;
const SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/g;
const HAN = /\p{Script=Han}/gu;

/** How long the voice takes over a line: a Japanese one by its beats, any other by its words. */
export function spokenSeconds(words: string): number {
  const kana = words.match(KANA)?.length ?? 0;
  const han = words.match(HAN)?.length ?? 0;
  if (kana + han > 0) return (kana - (words.match(SMALL_KANA)?.length ?? 0) + 2 * han) / 7;
  return words.trim().split(/\s+/).length / 2.7;
}

/** The shortest a shot without a line is made when a line needs its time. */
const SHORTEST_GIVING_SHOT = 0.5;

/** The voice comes in most of a second after its shot begins. */
const VOICE_COMES_IN = 0.95;

/**
 * The shots' lengths, scaled to the film's. A shot that holds a line is as long as the voice needs, and the
 * others give that up, never a short drawing of an impact or a dead stop: "Serious Punch" was cut off in a shot
 * of 1.1 seconds (2026-12-27).
 */
export function shotSeconds(shots: ReadonlyArray<Pick<ScriptShot, 'line' | 'seconds'>>, durationSeconds: number): number[] {
  const written = shots.reduce((sum, { seconds }) => sum + seconds, 0);
  const last = shots.length - 1;
  const lengths = shots.map(({ line, seconds }) => {
    const scaled = (seconds * durationSeconds) / written;
    return line ? Math.max(scaled, VOICE_COMES_IN + spokenSeconds(line.words)) : scaled;
  });
  const over = lengths.reduce((sum, length) => sum + length, 0) - durationSeconds;
  if (over > 0) {
    // Shots of one exchange run 0.5 to 1.4 seconds (2026-12-30), so they give up time down to half a second.
    const spare = lengths.map((length, index) => (shots[index].line || length <= SHORTEST_GIVING_SHOT ? 0 : Math.max(0, length - (index === last ? 1.1 : SHORTEST_GIVING_SHOT))));
    const room = spare.reduce((sum, length) => sum + length, 0);
    if (room > 0) spare.forEach((length, index) => { lengths[index] -= (length / room) * Math.min(over, room); });
  }
  const total = lengths.reduce((sum, length) => sum + length, 0);
  // Still too long: the shots without a line are shorter, and a line keeps the time its voice needs.
  const unspoken = lengths.reduce((sum, length, index) => sum + (shots[index].line ? 0 : length), 0);
  if (total > durationSeconds && unspoken > total - durationSeconds) {
    const kept = (unspoken - (total - durationSeconds)) / unspoken;
    return lengths.map((length, index) => (shots[index].line ? length : length * kept));
  }
  // More said than the film has time for, or less written than it lasts: every shot is scaled.
  return lengths.map((length) => (length * durationSeconds) / total);
}

const sentence = (words: string): string => (!words || /[.!?。！？"]$/.test(words) ? words : `${words}.`);
const tenth = (seconds: number): string => String(Math.round(seconds * 10) / 10);

/** What the film model takes: it refuses a film with more. */
export const FILM_PROMPT_LIMIT = 20_000;
/** What a brief of ours may hold of it. */
export const MOST_BRIEF_CHARACTERS = 19_500;

type Film = Readonly<{
  durationSeconds: number;
  cast: readonly AnimeStudioCastMember[];
  lines: readonly AnimeStudioLine[];
  /** The film starts on the person's own picture. */
  opensOnPicture?: boolean;
}>;

/** What a brief too long for the model goes without, one after another, the least missed first. */
const LEFT_OUT: ReadonlyArray<(script: AnimeStudioScript) => AnimeStudioScript> = [
  // What a shot leaves behind is what the next one opens on.
  (script) => ({ ...script, shots: script.shots.map((shot) => ({ ...shot, result: '' })) }),
  (script) => ({ ...script, shots: script.shots.map((shot) => (shot.line ? { ...shot, line: { ...shot.line, delivery: '' } } : shot)) }),
  (script) => ({ ...script, manners: [] }),
  (script) => ({ ...script, shots: script.shots.map((shot) => ({ ...shot, camera: '' })) }),
];

/** The film model's brief: the script as it was written, in the sections the model reads, as much of it as the model takes. */
export function compileScript(script: AnimeStudioScript, film: Film): string {
  let shorter = script;
  let brief = briefOf(shorter, film);
  for (const without of LEFT_OUT) {
    if (brief.length <= MOST_BRIEF_CHARACTERS) break;
    shorter = without(shorter);
    brief = briefOf(shorter, film);
  }
  return brief;
}

function briefOf(script: AnimeStudioScript, film: Film): string {
  const sheet = script.startsOnSheet === true && film.opensOnPicture === true;
  const opensAt = sheet ? BRIEF_SHEET_HOLD_SECONDS : 0;
  const lengths = shotSeconds(script.shots, film.durationSeconds - opensAt);
  const said = new Set(film.lines.map(({ words }) => words));
  let clock = opensAt;
  const shots = script.shots.map(({ camera, line, event, result }, index) => {
    const from = clock;
    clock = index === script.shots.length - 1 ? film.durationSeconds : clock + lengths[index];
    const voice = line && said.has(line.words) ? `${line.speaker}${line.delivery ? ` (${line.delivery})` : ''}: "${line.words}"` : '';
    return `${tenth(from)}-${tenth(clock)}s: ${[sentence(camera), voice, sentence(event), sentence(result)].filter(Boolean).join(' ')}`;
  });
  const cast = film.cast.map(({ screenName, droppedScreenName, look }) => {
    const manner = script.manners.find((one) => one.screenName === screenName || one.screenName === droppedScreenName);
    return `${screenName}: ${[sentence(look), sentence(manner?.fights ?? ''), manner?.voice ? `Voice, speaking ${script.language}: ${sentence(manner.voice)}` : ''].filter(Boolean).join(' ')}`;
  });
  const names = film.cast.map(({ screenName }) => screenName);
  const { style, palette, place, light } = script.look;
  return [
    sheet && `${BRIEF_SHEET_HOLD} ${BRIEF_SHEET_USE}`,
    style && `STYLE: ${style}`,
    palette && `PALETTE: ${palette}`,
    cast.length > 0 && `CHARACTERS:\n${cast.join('\n')}`,
    place && `PLACE: ${place}`,
    // Not "LIGHT": the names are taken out of the whole brief, and somebody may be called that.
    light && `LIGHTING: ${light}`,
    script.oneTake || script.shots.length === 1
      ? `CAMERA: ${sheet ? 'After the sheet, one' : 'One'} continuous shot, no cuts: the times below are beats of the same move.`
      : 'CAMERA: Hard cuts, each on a movement that carries across the cut. Every shot starts where the last one left both bodies.',
    `SHOTS:\n${shots.join('\n')}`,
    script.sound && `SOUND: ${script.sound}`,
    `LIMITS: ${[
      names.length > 0 && `Only ${names.join(' and ')}, ${names.length === 1 ? 'an adult' : names.length === 2 ? 'both adults' : 'all adults'}.`,
      said.size > 0 ? `Only the quoted words are spoken, each once, in clear ${script.language}.` : 'Nobody speaks a word.',
      'No text or signs. What breaks stays broken.',
    ].filter(Boolean).join(' ')}`,
  ].filter(Boolean).join('\n\n');
}

/** The story in one text, as the run keeps it beside the script. */
export function storyOf({ story, shots }: AnimeStudioScript): string {
  return [story.question, ...story.beats, story.turn, story.ending].filter(Boolean).map(sentence).join(' ') || shots.map(({ event }) => sentence(event)).join(' ');
}

/**
 * A kept script in the shape it was answered in, for whoever edits it. The cast's own names stay out: the
 * idea says who they are.
 */
export function scriptAsAnswer(
  script: AnimeStudioScript,
  scene: Readonly<{ title: string; cast: readonly AnimeStudioCastMember[]; framePrompt: string }>,
): Record<string, unknown> {
  return {
    step1Story: script.story,
    step2Cast: scene.cast.map(({ screenName, droppedScreenName, look }) => {
      const manner = script.manners.find((one) => one.screenName === screenName || one.screenName === droppedScreenName);
      return { screenName, look, form: '', fights: manner?.fights ?? '', voice: manner?.voice ?? '' };
    }),
    step3Look: script.look,
    step3OneTake: script.oneTake === true,
    step3StartsOnSheet: script.startsOnSheet === true,
    step4Language: script.language,
    step4Script: script.shots,
    step5Sound: script.sound,
    step6FramePrompt: scene.framePrompt,
    step7Title: scene.title,
  };
}
