/**
 * What the Manga to anime template reads off a person's comic pages, and the plain rules that turn
 * it into the moments of a clip: which panel comes first, which ones a clip of this length has room
 * for, how long each runs, what can be said in it and what shape the clip takes.
 *
 * The vision model says what is in each panel and where it is (`manga-to-anime-writer.ts`). It is
 * weakest at what a layout decides, so everything here is settled in code from the panels' places:
 * nothing in this file calls a model, reads the database or spends a credit.
 */

/** Manga reads right to left, western comics left to right, webtoons straight down. */
export type MangaDirection = 'right-to-left' | 'left-to-right' | 'top-to-bottom';

/**
 * How one picture is laid out. `rows` is a page read row by row. `columns` is a four-panel strip,
 * each column read down before the next. `spread` is two facing pages in one picture.
 */
export type MangaPageLayout = 'rows' | 'columns' | 'spread';

/** The picture's own proportions, which a panel's place alone does not give. */
export type MangaPageShape = 'strip' | 'portrait' | 'square' | 'landscape';

/** A panel's place on its picture, 0 to 1000 from the top left corner. */
export type MangaBox = Readonly<{ top: number; left: number; bottom: number; right: number }>;

export type MangaLine = Readonly<{
  kind: 'speech' | 'thought' | 'narration';
  /** Who says it, by screen name; empty when the page does not show. */
  speaker: string;
  /** What the balloon says, word for word. Kept with the run, never sent to a model that films. */
  words: string;
  /** What is said in the clip: the same line in the same language, short, with no name in it. */
  spoken: string;
}>;

export type MangaPanel = Readonly<{
  /** Which of the person's pictures it is on, from 1. */
  page: number;
  box: MangaBox | null;
  /** What is seen and what moves, by screen name. */
  moment: string;
  /** The framing as drawn: "low wide shot", "extreme close-up of an eye". */
  camera: string;
  lines: readonly MangaLine[];
  /** The page's lettered sound effects, as the sounds they stand for. */
  sounds: readonly string[];
  /** How much the story needs it, 1 to 5. */
  weight: number;
  /** Never filmed: a panel drawn to be suggestive, on a page that is otherwise fine. */
  leaveOut: boolean;
}>;

export type MangaPage = Readonly<{ shape: MangaPageShape; layout: MangaPageLayout }>;

/** A panel the clip films, with its share of the clip and the lines it has room for. */
export type MangaMoment = MangaPanel & Readonly<{ seconds: number }>;

/** The shapes both the picture model and Kling 4.5 Preview take. */
export const MANGA_CLIP_SHAPES = ['16:9', '4:3', '1:1', '3:4', '9:16'] as const;
export type MangaClipShape = (typeof MANGA_CLIP_SHAPES)[number];

const DIRECTIONS: readonly MangaDirection[] = ['right-to-left', 'left-to-right', 'top-to-bottom'];
const LAYOUTS: readonly MangaPageLayout[] = ['rows', 'columns', 'spread'];
const PAGE_RATIOS: Record<MangaPageShape, number> = { strip: 0.42, portrait: 0.7, square: 1, landscape: 1.42 };

export function readMangaDirection(value: unknown): MangaDirection {
  return DIRECTIONS.find((direction) => direction === value) ?? 'right-to-left';
}

export function readMangaPage(value: unknown): MangaPage {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const shape = (Object.keys(PAGE_RATIOS) as MangaPageShape[]).find((option) => option === record.shape);
  return { shape: shape ?? 'portrait', layout: LAYOUTS.find((option) => option === record.layout) ?? 'rows' };
}

/** A place as the model gave it, or null for one that has no area to read an order from. */
export function readMangaBox(value: unknown): MangaBox | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const at = (key: string) => (typeof record[key] === 'number' && Number.isFinite(record[key])
    ? Math.min(1000, Math.max(0, record[key] as number))
    : NaN);
  const box = { top: at('top'), left: at('left'), bottom: at('bottom'), right: at('right') };
  return box.bottom - box.top >= 10 && box.right - box.left >= 10 ? box : null;
}

type MeasuredBox = Record<keyof MangaBox, number>;

function measuredBox(value: unknown): MeasuredBox | null {
  if (!value || typeof value !== 'object') return null;
  const { top, left, bottom, right } = value as Record<string, unknown>;
  const sides = [top, left, bottom, right];
  return sides.every((side) => typeof side === 'number' && Number.isFinite(side)) ? { top, left, bottom, right } as MeasuredBox : null;
}

/**
 * Each panel's place, read as readMangaBox reads one. A reader now and then measures a tall page in
 * units of its own, as if it were 1000 wide and 1600 tall: a page whose places run past 1000 is
 * scaled back onto 1000 whole, so its last row stays its last row. The reading order and the place
 * the first frame is coloured from both go by them.
 */
export function readMangaBoxes(found: ReadonlyArray<Readonly<{ page: number; box: unknown }>>): (MangaBox | null)[] {
  const measured = found.map(({ box }) => measuredBox(box));
  const extents = new Map<number, Readonly<{ down: number; across: number }>>();
  found.forEach(({ page }, index) => {
    const box = measured[index];
    if (!box) return;
    const seen = extents.get(page) ?? { down: 1000, across: 1000 };
    extents.set(page, { down: Math.max(seen.down, box.bottom), across: Math.max(seen.across, box.right) });
  });
  return found.map(({ page }, index) => {
    const box = measured[index];
    const extent = extents.get(page);
    if (!box || !extent) return null;
    return readMangaBox({
      top: (box.top * 1000) / extent.down,
      left: (box.left * 1000) / extent.across,
      bottom: (box.bottom * 1000) / extent.down,
      right: (box.right * 1000) / extent.across,
    });
  });
}

// ---------------------------------------------------------------------------------------------
// The reading order
// ---------------------------------------------------------------------------------------------

/** How far two panels may overlap and still count as one after the other: slanted borders, loose places. */
const OVERLAP_ALLOWED = 45;

type Placed = Readonly<{ panel: MangaPanel; box: MangaBox }>;

/**
 * Splits panels into groups with a clear cut between them along one side, or answers one group
 * when no line can be drawn across without going through a panel.
 */
function cut(panels: readonly Placed[], from: 'top' | 'left', to: 'bottom' | 'right'): Placed[][] {
  const sorted = [...panels].sort((a, b) => a.box[from] - b.box[from] || a.box[to] - b.box[to]);
  const groups: Placed[][] = [];
  let end = -Infinity;
  for (const placed of sorted) {
    // A small panel set inside a larger one's edge belongs to it, however little it overlaps.
    const allowed = Math.min(OVERLAP_ALLOWED, (placed.box[to] - placed.box[from]) / 3);
    if (groups.length && placed.box[from] < end - allowed) groups[groups.length - 1].push(placed);
    else groups.push([placed]);
    end = Math.max(end, placed.box[to]);
  }
  return groups;
}

/** Whether a panel runs over the fold between two facing pages. */
function crossesFold({ box }: Placed): boolean {
  return box.left < 500 - OVERLAP_ALLOWED && box.right > 500 + OVERLAP_ALLOWED;
}

/**
 * Two facing pages in one picture. Each page is read whole, the first one first; a panel drawn
 * across both parts what stands above it from what stands below.
 */
function readSpread(panels: readonly Placed[], direction: MangaDirection): Placed[] {
  const sections: Array<{ across: boolean; panels: Placed[] }> = [];
  for (const row of cut(panels, 'top', 'bottom')) {
    const across = row.some(crossesFold);
    const last = sections[sections.length - 1];
    if (last && !last.across && !across) last.panels.push(...row);
    else sections.push({ across, panels: [...row] });
  }
  return sections.flatMap(({ across, panels: section }) => {
    if (across) return readGroup(section, direction, 'rows');
    const isLeft = ({ box }: Placed) => box.left + box.right < 1000;
    const halves = [section.filter(isLeft), section.filter((placed) => !isLeft(placed))];
    // Once the pages are apart, each is read as a page of its own.
    return (direction === 'right-to-left' ? halves.reverse() : halves).flatMap((half) => readGroup(half, direction, 'rows'));
  });
}

function readGroup(panels: readonly Placed[], direction: MangaDirection, layout: MangaPageLayout): Placed[] {
  if (panels.length <= 1) return [...panels];
  const rightFirst = direction === 'right-to-left';
  const rows = () => cut(panels, 'top', 'bottom');
  const columns = () => {
    const groups = cut(panels, 'left', 'right');
    return rightFirst ? groups.reverse() : groups;
  };

  if (layout === 'spread') return readSpread(panels, direction);
  for (const split of layout === 'columns' ? [columns, rows] : [rows, columns]) {
    const groups = split();
    if (groups.length > 1) return groups.flatMap((group) => readGroup(group, direction, layout));
  }
  // Panels locked together with no line between them (a pinwheel): by height, then by side.
  return [...panels].sort((a, b) => (Math.abs(a.box.top - b.box.top) > OVERLAP_ALLOWED
    ? a.box.top - b.box.top
    : rightFirst ? b.box.right - a.box.right : a.box.left - b.box.left));
}

/** Whether a page's places can be read: one for every panel, and no two on top of each other. */
function placesAreClear(panels: readonly MangaPanel[]): boolean {
  if (panels.some((panel) => !panel.box)) return false;
  const area = (box: MangaBox) => (box.bottom - box.top) * (box.right - box.left);
  return panels.every((a, index) => panels.slice(index + 1).every((b) => {
    const [one, two] = [a.box!, b.box!];
    const height = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
    const width = Math.min(one.right, two.right) - Math.max(one.left, two.left);
    return height <= 0 || width <= 0 || (height * width) / Math.min(area(one), area(two)) < 0.5;
  }));
}

/**
 * The panels in the order the comic reads: the person's pictures in the order they gave them, and
 * each picture by its own layout. A page whose places cannot be read keeps the order the model
 * listed its panels in.
 */
export function orderMangaPanels(
  panels: readonly MangaPanel[],
  direction: MangaDirection,
  pages: readonly MangaPage[],
): MangaPanel[] {
  const numbers = [...new Set(panels.map((panel) => panel.page))].sort((a, b) => a - b);
  return numbers.flatMap((number) => {
    const onPage = panels.filter((panel) => panel.page === number);
    if (!placesAreClear(onPage)) return onPage;
    const placed = onPage.map((panel) => ({ panel, box: panel.box! }));
    if (direction === 'top-to-bottom') {
      return placed.sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left).map(({ panel }) => panel);
    }
    return readGroup(placed, direction, pages[number - 1]?.layout ?? 'rows').map(({ panel }) => panel);
  });
}

// ---------------------------------------------------------------------------------------------
// The moments a clip has room for
// ---------------------------------------------------------------------------------------------

/** About three to four seconds a panel: long enough to see, short enough to keep the page moving. */
const SECONDS_PER_MOMENT = 3.75;

/** How many panels a clip of this length films, when the pages have that many. */
export function mangaMomentCount(durationSeconds: number): number {
  return Math.max(2, Math.round(durationSeconds / SECONDS_PER_MOMENT));
}

/** The writing systems a line is measured by the character in: no spaces between words, or a syllable to a character. */
const SYLLABLE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/gu;

/**
 * How long a line takes to say, at an actor's pace, with a breath after it. In the paid clips six words
 * took 2.4 s, seven 1.6 and eight 2.4 (2026-12-27): room for more is a face that has nothing left to say.
 * Those were English: words in other letters keep the slower pace they had.
 */
export function mangaSpeechSeconds(line: string): number {
  const characters = line.match(SYLLABLE_SCRIPT)?.length ?? 0;
  const words = line.replace(SYLLABLE_SCRIPT, ' ').split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  return characters === 0 && words === 0 ? 0 : characters / 6.5 + words / (/\p{Script=Latin}/u.test(line) ? 3 : 2.6) + 0.3;
}

/** At most this share of a clip is speech: the rest is the picture's. */
const SPEECH_SHARE = 0.65;
/**
 * At most this share of a fight or a chase is the shots somebody speaks in. A paid clip of a fight
 * opened on both fighters' speeches, and stood still for half its length (2026-12-26).
 */
const ACTION_SPEECH_SHARE = 0.3;
/** In a shorter one, room for a single line of the eight words a reader is told to write, up to this share. */
const ACTION_LINE_SECONDS = 4.5;
const ACTION_LINE_SHARE = 0.42;
/**
 * And up to this long when it ends on a line and somebody else's answer, two lines of those eight words: with
 * the answer left out the line hangs in the air, and the pages' last word is lost (a paid clip of 2026-12-27).
 */
const LAST_EXCHANGE_SECONDS = 7.6;
/** A fight that would be more than half talk for it ends on one line. */
const LAST_EXCHANGE_SHARE = 0.51;

/** Up to how much of a fight this long may be said when it ends on such an exchange; 0 for one too short to. */
function mostSpeechWithLastExchange(durationSeconds: number): number {
  if (durationSeconds * LAST_EXCHANGE_SHARE < LAST_EXCHANGE_SECONDS) return 0;
  return Math.max(LAST_EXCHANGE_SECONDS, mangaMostSpeechSeconds(durationSeconds, true));
}

/**
 * For whoever plans an action film: the one line it is worth stopping talk for. With talk held down, three
 * plans of three left out the loser's few words of surprise that the comic's fight ends on (2026-12-26).
 */
const ANSWERING_LINE_RULE = '- A few words that answer what was just done, like the loser\'s surprise at the blow that turned it, are part of the action and not talk: when the pages have them, their panel is in the plan, after the act they answer, before any second exchange that settles nothing.';

/** What whoever plans an action film is told of the lines that belong in it whatever else is cut. */
export function mangaAnsweringLineRules(durationSeconds: number): string[] {
  const most = mostSpeechWithLastExchange(durationSeconds);
  const alone = most > mangaMostSpeechSeconds(durationSeconds, true);
  return [
    ANSWERING_LINE_RULE,
    ...(most > 0 ? [`- When the pages' story ends on a line and somebody else's answer to it, the two belong together: their panels are the last two of the plan, or the last one when both are said in it, ${alone ? 'nobody else speaks in the film' : 'they come before anything else that is said'}, and they may take up to ${Math.floor(LAST_EXCHANGE_SECONDS)} seconds together. Room for them is made of other talk and of looks, never of an act: whatever is swung, thrown or brought down on the pages before them is in the plan as well, from the first of it.`] : []),
  ];
}

/** What a shot with a line in it runs beside the words: the film model takes up to a second to start one. */
export const MANGA_LINE_ONSET_SECONDS = 0.8;

/** The most of a clip this long that may go to what is said in it; the shortest fight has room for a last word. */
export function mangaMostSpeechSeconds(durationSeconds: number, action: boolean): number {
  if (!action) return durationSeconds * SPEECH_SHARE;
  return Math.max(durationSeconds * ACTION_SPEECH_SHARE, Math.min(ACTION_LINE_SECONDS, durationSeconds * ACTION_LINE_SHARE));
}

const MAX_LINES_PER_MOMENT = 2;

/** The heaviest panels, spread over the story, back in reading order. */
function choosePanels(panels: readonly MangaPanel[], count: number): MangaPanel[] {
  const open = panels.map((panel, index) => ({ panel, index })).filter(({ panel }) => !panel.leaveOut);
  if (open.length <= count) return open.map(({ panel }) => panel);
  const chosen: typeof open = [];
  while (chosen.length < count) {
    // Of equally heavy panels, the one furthest from what is already told: three moments of one
    // page out of four would leave the other pages out.
    const distance = (index: number) => (chosen.length
      ? Math.min(...chosen.map((other) => Math.abs(other.index - index)))
      : 0);
    const next = open
      .filter((candidate) => !chosen.includes(candidate))
      .sort((a, b) => b.panel.weight - a.panel.weight || distance(b.index) - distance(a.index) || a.index - b.index)[0];
    chosen.push(next);
  }
  return chosen.sort((a, b) => a.index - b.index).map(({ panel }) => panel);
}

/** Splits a length into half seconds by need, each at least one second, adding up to the length. */
function shareSeconds(needs: readonly number[], total: number): number[] {
  const units = Math.round(total * 2);
  const least = units >= needs.length * 2 ? 2 : 1;
  const spare = units - least * needs.length;
  const sum = needs.reduce((all, need) => all + need, 0) || 1;
  const exact = needs.map((need) => (need / sum) * spare);
  const shares = exact.map((value) => Math.floor(value));
  const byRemainder = exact.map((value, index) => ({ index, left: value - Math.floor(value) }))
    .sort((a, b) => b.left - a.left || a.index - b.index);
  for (let left = spare - shares.reduce((all, share) => all + share, 0), at = 0; left > 0; left -= 1, at += 1) {
    shares[byRemainder[at % byRemainder.length].index] += 1;
  }
  return shares.map((share) => (share + least) / 2);
}

/**
 * The same seconds with nobody cut off: half seconds go from the panels with most to spare to the
 * ones shorter than they must be. `least` adds up to no more than the seconds do.
 */
function lengthenShort(seconds: readonly number[], least: readonly number[]): number[] {
  const given = [...seconds];
  const spare = (index: number) => given[index] - least[index];
  for (;;) {
    const short = given.findIndex((_, index) => spare(index) < 0);
    if (short === -1) return given;
    const from = given.reduce((most, _, index) => (spare(index) > spare(most) ? index : most), 0);
    if (spare(from) < 0.5) return given;
    given[from] -= 0.5;
    given[short] += 0.5;
  }
}

/** How long a panel's lines take to say. */
function speechSecondsOf(panel: MangaPanel): number {
  return panel.lines.reduce((all, line) => all + mangaSpeechSeconds(line.spoken), 0);
}

/** How long lines take of a fight, which waits for the whole of the shot each is said in. */
function talkSecondsOf(lines: MangaPanel['lines']): number {
  return lines.reduce((all, line) => all + mangaSpeechSeconds(line.spoken) + MANGA_LINE_ONSET_SECONDS, 0);
}

/**
 * The line a fight ends on and somebody else's answer to it, in the last panel or the last two; empty when it does
 * not end so, or has no time for both.
 */
function lastExchange(chosen: readonly MangaPanel[], durationSeconds: number): MangaPanel['lines'] {
  const spoken = (panel?: MangaPanel) => (panel?.lines ?? []).filter(({ kind, speaker, spoken: said }) => kind === 'speech' && speaker && mangaSpeechSeconds(said) > 0);
  const own = spoken(chosen.at(-1));
  // Every two lines that follow each other, the last panel's own from its end: an answer may be lettered in two balloons.
  const pairs = [...own.slice(1).map((answer, index) => [own[index], answer]).reverse(), [...spoken(chosen.at(-2)).slice(-1), ...own.slice(0, 1)]];
  const ending = pairs.find(([line, answer]) => line && answer && line.speaker !== answer.speaker) ?? [];
  return talkSecondsOf(ending) <= mostSpeechWithLastExchange(durationSeconds) ? ending : [];
}

/** The lines of a panel there is time for in one moment: those that must be kept, and then the first ones. */
function linesHeard({ lines }: MangaPanel, kept: MangaPanel['lines']): MangaPanel['lines'] {
  const said = lines.filter((line) => mangaSpeechSeconds(line.spoken) > 0);
  const most = [...said.filter((line) => kept.includes(line)), ...said.filter((line) => !kept.includes(line))].slice(0, MAX_LINES_PER_MOMENT);
  return said.filter((line) => most.includes(line));
}

/**
 * The panels a clip films, with their seconds and the lines there is time to say: a panel is never
 * shorter than what is said in it. A long page's speech is cut from its lightest panels first: a
 * clip whose actors talk through every second has no room for the drawing.
 */
function timeMoments(filmed: readonly MangaPanel[], needOf: (panel: MangaPanel, index: number) => number, durationSeconds: number, action: boolean): MangaMoment[] {
  // A fight that ends on a line and its answer keeps both, before anything said earlier.
  const kept = action ? lastExchange(filmed, durationSeconds) : [];
  const asLettered = filmed.map((panel) => ({ ...panel, lines: linesHeard(panel, kept) }));
  if (asLettered.length === 0) return [];

  const total = (values: readonly number[]) => values.reduce((all, value) => all + value, 0);
  const silent = durationSeconds >= asLettered.length ? 1 : 0.5;
  const least = (panels: readonly MangaPanel[]) => panels.map((panel) => Math.max(silent, Math.ceil(speechSecondsOf(panel) * 2) / 2));
  // In an action film a line's whole shot counts: the fight waits for all of it.
  const spoken = (panels: readonly MangaPanel[]) => total(panels.map((panel) => (action ? talkSecondsOf(panel.lines) : speechSecondsOf(panel))));
  const fits = (panels: readonly MangaPanel[], most: number) => spoken(panels) <= most && total(least(panels)) <= durationSeconds;
  const goes = (panel: MangaPanel) => panel.lines.findLast((line) => !kept.includes(line));
  const chosen: MangaPanel[] = [...asLettered];
  while (chosen.some(goes) && !fits(chosen, mangaMostSpeechSeconds(durationSeconds, action))) {
    const lightest = chosen.map((panel, index) => ({ panel, index })).filter(({ panel }) => goes(panel))
      .sort((a, b) => a.panel.weight - b.panel.weight || speechSecondsOf(b.panel) - speechSecondsOf(a.panel))[0];
    const gone = goes(lightest.panel);
    chosen[lightest.index] = { ...lightest.panel, lines: lightest.panel.lines.filter((line) => line !== gone) };
  }

  const seconds = lengthenShort(shareSeconds(chosen.map(needOf), durationSeconds), least(chosen));
  return chosen.map((panel, index) => ({ ...panel, seconds: seconds[index] }));
}

/** The moments a clip films by the reader's own weights, in reading order: what is filmed without a plan. */
export function chooseMangaMoments(panels: readonly MangaPanel[], durationSeconds: number, action = false): MangaMoment[] {
  return timeMoments(
    choosePanels(panels, mangaMomentCount(durationSeconds)),
    (panel) => panel.weight + speechSecondsOf(panel) * 1.5,
    durationSeconds,
    action,
  );
}

/** A panel the reader wants filmed, by its number in reading order, from 1. */
export type MangaPlannedPanel = Readonly<{ panel: number; seconds: number }>;

/** A blow is on screen for about this long, so a planned film may hold more of them than panels to look at. */
const SECONDS_PER_PLANNED_MOMENT = 2.5;

/** The most panels a planned clip of this length films. */
export function mangaMostMoments(durationSeconds: number): number {
  return Math.max(2, Math.round(durationSeconds / SECONDS_PER_PLANNED_MOMENT));
}

/**
 * The moments of a plan, held to the comic: its own panels, each once, in reading order, none that is
 * left out, and no more than there is time for. Null when too little of the plan is left to film: fewer
 * than half the panels a clip of this length films, when the pages have them, would be held pictures.
 */
export function planMangaMoments(
  panels: readonly MangaPanel[],
  plan: readonly MangaPlannedPanel[],
  durationSeconds: number,
  action = false,
): MangaMoment[] | null {
  const planned = new Map<number, number>();
  for (const { panel, seconds } of plan) {
    const drawn = panels[panel - 1];
    if (drawn && !drawn.leaveOut && !planned.has(panel)) planned.set(panel, Number.isFinite(seconds) && seconds > 0 ? seconds : SECONDS_PER_PLANNED_MOMENT);
  }
  const film = [...planned].sort(([a], [b]) => a - b).map(([number, seconds]) => ({ panel: panels[number - 1], seconds }));
  // Too many for the clip: the lightest go, but never the last, which is how the story ends, nor the line it answers.
  const ending = action ? lastExchange(film.map(({ panel }) => panel), durationSeconds) : [];
  const spared = film.at(-2)?.panel.lines.some((line) => ending.includes(line)) ? 2 : 1;
  while (film.length > mangaMostMoments(durationSeconds)) {
    const lightest = film.slice(0, -spared).reduce((least, { panel }, index) => (panel.weight < film[least].panel.weight ? index : least), 0);
    film.splice(lightest, 1);
  }
  const enough = Math.max(2, Math.ceil(mangaMomentCount(durationSeconds) / 2));
  if (film.length < Math.min(enough, panels.filter((panel) => !panel.leaveOut).length)) return null;
  // `shareSeconds` gives each a second before it shares the rest, so a plan that adds up is kept as it is.
  return timeMoments(
    film.map(({ panel }) => panel),
    (_, index) => Math.max(0, film[index].seconds - 1),
    durationSeconds,
    action,
  );
}

// ---------------------------------------------------------------------------------------------
// Shapes and places
// ---------------------------------------------------------------------------------------------

function ratioOf(shape: MangaClipShape): number {
  const [width, height] = shape.split(':').map(Number);
  return width / height;
}

function nearestShape(ratio: number): MangaClipShape {
  return [...MANGA_CLIP_SHAPES].sort((a, b) => (
    Math.abs(Math.log(ratioOf(a) / ratio)) - Math.abs(Math.log(ratioOf(b) / ratio))
  ))[0];
}

/** The shape nearest to what the filmed panels are, so the least has to be made up around them. */
export function mangaShapeOfMoments(
  moments: ReadonlyArray<Pick<MangaPanel, 'page' | 'box' | 'weight'>>,
  pages: readonly MangaPage[],
): MangaClipShape {
  const pageRatio = (number: number) => PAGE_RATIOS[pages[number - 1]?.shape ?? 'portrait'];
  const placed = moments.filter((moment) => moment.box);
  if (!placed.length) return nearestShape(pageRatio(moments[0]?.page ?? 1));
  const weights = placed.reduce((all, moment) => all + moment.weight, 0);
  const mean = placed.reduce((all, moment) => {
    const box = moment.box!;
    return all + moment.weight * Math.log(((box.right - box.left) / (box.bottom - box.top)) * pageRatio(moment.page));
  }, 0) / weights;
  return nearestShape(Math.exp(mean));
}

/** The clip shape nearest to a whole page's. */
export function mangaShapeOfPage(page: MangaPage | undefined): MangaClipShape {
  return nearestShape(PAGE_RATIOS[page?.shape ?? 'portrait']);
}

/** Where a panel is, in the words a picture model finds it by: "at the top right". */
export function mangaPanelPlace(box: MangaBox | null): string {
  if (!box) return '';
  const [width, height] = [box.right - box.left, box.bottom - box.top];
  if (width >= 850 && height >= 850) return 'filling the whole page';
  const middle = (box.top + box.bottom) / 2;
  const row = middle < 340 ? 'at the top' : middle > 660 ? 'at the bottom' : 'in the middle';
  if (width >= 700) return `running across the page ${row}`;
  const centre = (box.left + box.right) / 2;
  const side = centre < 400 ? 'left' : centre > 600 ? 'right' : 'centre';
  if (height >= 850) return `down the whole ${side} side`;
  return row === 'in the middle' ? `in the middle of the page, ${side === 'centre' ? 'at the centre' : `on the ${side}`}` : `${row} ${side}`;
}
