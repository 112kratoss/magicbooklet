/**
 * Live check of the Manga to anime page reader on real comic pages of different layouts.
 *
 * Each case is a freely licensed page on Wikimedia Commons, given to the reader by its public
 * link, with the order its panels are read in worked out by a person looking at the page. The
 * check says whether the reader saw which way the comic reads, found every panel, and put them in
 * that order: once as the model listed them and once after the app's own ordering
 * (`manga-page-reading.ts`), so a change to either shows what it is worth.
 *
 *   npm run eval:manga-reader                    # every page (about five cents a page at Kie)
 *   npm run eval:manga-reader -- --only strip    # only the cases whose name contains the text
 *   npm run eval:manga-reader -- --show          # print what was read as well
 *   npm run eval:manga-reader -- --write <pages> --seconds 10 --note "..."   # what a clip of them is filmed from
 *   npm run eval:manga-reader -- --pages pages.json   # pages on this computer, in place of the list
 *
 * --write takes one to four pages, as links or as paths on this computer, with commas between them. It
 * reads them and writes the brief, as a run does, and films nothing.
 *
 * A --pages file lists `{ name, path, direction, panels }`, each panel as in the list below. Its
 * pictures go to the reader inline, in the request itself, so they are never stored anywhere.
 *
 * Not part of CI: it needs KIE_AI_API_KEY and spends provider credits. Like `eval:enhancer`, it
 * drops the database settings before the first call, so nothing it does is written anywhere.
 */

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

import { callAdvancedPromptEnhancer } from '../../src/lib/prompt-enhancer';
import { type MangaBox, type MangaDirection, type MangaPanel, readMangaBoxes } from '../../src/lib/manga-page-reading';
import {
  buildMangaReadingPrompt,
  MANGA_DIRECTION_BUDGET_MS,
  MANGA_READER,
  MANGA_READING_SCHEMA,
  MANGA_WRITE_BUDGET_MS,
  mangaReadingBudgetMs,
  parseMangaReading,
  readMangaScene,
  writeMangaScene,
} from '../../src/lib/manga-to-anime-writer';
import { StudioPicturesRefusedError } from '../../src/lib/studio-recipe';
import { MANGA_NOT_A_COMIC } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons/';
/** The time the template gives a reading: what a write has left beside its brief, told to answer 5 s early. */
const WRITE_TIME_MS = MANGA_WRITE_BUDGET_MS - 5_000;
const READING_DEADLINE_MS = mangaReadingBudgetMs(WRITE_TIME_MS);
/** A panel's place, by eye, in thousandths of the picture: top, left, bottom, right. */
type Place = readonly [number, number, number, number];

interface PageCase {
  name: string;
  /** Under upload.wikimedia.org/wikipedia/commons/; the file's page there has its author and licence. */
  file: string;
  /** A picture on this computer, sent in its place (`--pages`). */
  path?: string;
  direction: MangaDirection | null;
  /** The panels in the order they are read. Empty when only the rest is checked. */
  panels: readonly Place[];
  /** Words that must be read, each with the panel it is in, from 1. */
  words?: ReadonlyArray<readonly [number, RegExp]>;
  noWords?: boolean;
  /** The reason the reader turns the picture down under, when it must. */
  problem?: typeof MANGA_NOT_A_COMIC;
}

const CASES: PageCase[] = [
  {
    // Go Go! Encyclopedia Girls (CC BY-SA): translated, so only the art says it reads from the right.
    name: 'manga lettered in English, a tall panel beside two',
    file: 'c/c9/Go_Go%21_Encyclopedia_Girls_-_English_03.png',
    direction: 'right-to-left',
    panels: [[56, 674, 480, 911], [56, 89, 480, 670], [496, 384, 707, 911], [723, 384, 944, 911], [496, 89, 944, 378]],
    words: [[1, /if i answer now/i], [2, /take a hint/i], [3, /you know the answer/i], [4, /headlock/i], [5, /little late/i]],
  },
  {
    name: 'manga in Japanese, vertical lettering, small scan',
    file: 'f/f8/Wikipe-tan_manga_page2.jpg',
    direction: 'right-to-left',
    panels: [[56, 90, 396, 910], [413, 501, 648, 910], [413, 90, 648, 493], [666, 90, 944, 910]],
    words: [[1, /ぶち壊し/], [3, /テトラポッド/], [4, /誰か/]],
  },
  {
    name: 'manga in Japanese with its lettering taken out',
    file: '8/8f/Wikipe-tan_manga_page1_-_waifu2x_-_cleaned.png',
    direction: 'right-to-left',
    panels: [[225, 408, 621, 911], [225, 89, 621, 401], [638, 89, 943, 911]],
    noWords: true,
  },
  {
    name: 'coloured manga in German, a figure over the borders',
    file: '5/5c/Blue_Planet.jpeg',
    direction: 'right-to-left',
    panels: [[65, 773, 369, 937], [65, 359, 369, 807], [376, 61, 514, 997], [523, 657, 925, 1000], [523, 467, 996, 649], [523, 61, 925, 478]],
    words: [[2, /dienst/i], [4, /konferenz/i], [6, /besser/i]],
  },
  {
    name: 'pencil rough with slanted borders',
    file: '8/8b/IMGfirstpage0m.png',
    direction: 'right-to-left',
    panels: [[7, 543, 294, 970], [7, 345, 294, 538], [7, 30, 384, 233], [238, 64, 937, 970]],
  },
  {
    name: 'western page in colour, two panels',
    file: '8/82/Pepper%26Carrot_en_episode_03_page_03.jpg',
    direction: 'left-to-right',
    panels: [[28, 39, 717, 960], [737, 39, 970, 960]],
    words: [[2, /win this/i]],
  },
  {
    name: 'two facing pages in one picture, nineteen panels, German',
    file: '0/0a/KI-generierter_Comic_%C2%BBRotk%C3%A4ppchen%C2%AB_im_Stil_von_Naoki_Urasawa.png',
    direction: 'left-to-right',
    panels: [
      [105, 4, 326, 165], [105, 167, 326, 298], [105, 301, 326, 494],
      [331, 4, 538, 248], [331, 251, 538, 494],
      [544, 4, 749, 183], [544, 186, 749, 345], [544, 347, 749, 494],
      [753, 4, 990, 209], [753, 213, 990, 494],
      [0, 503, 270, 999],
      [274, 503, 473, 745], [274, 749, 473, 999],
      [477, 503, 699, 663], [477, 665, 699, 831], [477, 834, 699, 999],
      [703, 503, 990, 663], [703, 665, 990, 822], [703, 824, 990, 999],
    ],
    words: [[11, /fressen/i], [19, /mutter/i]],
  },
  {
    name: 'four-panel strip in Japanese, one column',
    file: '4/45/%E3%83%93%E3%83%AF%E3%83%83%E3%82%B7%E3%83%BC%EF%BC%94%E3%82%B3%E3%83%9E%E3%83%9E%E3%83%B3%E3%82%AC.jpg',
    direction: null,
    panels: [[199, 67, 385, 953], [397, 67, 579, 953], [594, 67, 778, 953], [793, 67, 974, 953]],
    words: [[3, /モデル/], [4, /ネス湖|ネッシー/]],
  },
  {
    // 1905: columns of unequal height that read row by row, by the numbers lettered under them.
    name: 'numbered page with staggered columns',
    file: '5/5c/Little_Nemo_in_Slumberland_%281905-10-22%29.jpeg',
    direction: 'left-to-right',
    panels: [
      [180, 0, 350, 338], [180, 340, 350, 673], [180, 678, 350, 1000],
      [354, 0, 515, 253], [354, 256, 622, 504], [354, 506, 730, 749], [354, 752, 834, 1000],
      [518, 0, 996, 253], [624, 256, 996, 504], [732, 506, 996, 749], [836, 752, 996, 1000],
    ],
  },
  {
    name: 'a photograph',
    file: 'c/c0/Parroquia_Nuestra_Se%C3%B1ora_de_la_Esperanza.jpg',
    direction: null,
    panels: [],
    problem: MANGA_NOT_A_COMIC,
  },
];

function overlap(box: MangaBox | null, [top, left, bottom, right]: Place): number {
  if (!box) return 0;
  const height = Math.min(box.bottom, bottom) - Math.max(box.top, top);
  const width = Math.min(box.right, right) - Math.max(box.left, left);
  if (height <= 0 || width <= 0) return 0;
  const shared = height * width;
  return shared / ((box.bottom - box.top) * (box.right - box.left) + (bottom - top) * (right - left) - shared);
}

/** Which of the page's panels each one read is, from 1; 0 for one that is none of them. */
function matched(boxes: ReadonlyArray<MangaBox | null>, truth: readonly Place[]): number[] {
  return boxes.map((box) => {
    const best = truth.map((place, index) => ({ index, share: overlap(box, place) })).sort((a, b) => b.share - a.share)[0];
    return best && best.share > 0.25 ? best.index + 1 : 0;
  });
}

function inOrder(numbers: readonly number[]): boolean {
  const seen = numbers.filter((number) => number > 0);
  return seen.every((number, index) => index === 0 || number >= seen[index - 1]);
}

const INLINE_TYPES: Readonly<Record<string, string>> = {
  '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
};

/** A Commons page by its public link; a picture on this computer inline, so it is put nowhere. */
function pictureUrl(page: Pick<PageCase, 'file' | 'path'>): string {
  if (!page.path) return COMMONS + page.file;
  const type = INLINE_TYPES[extname(page.path).toLowerCase()];
  if (!type) throw new Error(`${page.path}: only JPEG, PNG and WebP pages can be sent`);
  return `data:${type};base64,${readFileSync(page.path).toString('base64')}`;
}

/** The pages a --pages file lists, in place of CASES. */
function localCases(file: string): PageCase[] {
  const listed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(listed)) throw new Error(`${file}: expected a list of pages`);
  return listed.map((entry: Partial<PageCase>, index) => {
    const { name, path, direction, panels } = entry;
    if (typeof name !== 'string' || typeof path !== 'string' || !Array.isArray(panels)) {
      throw new Error(`${file}: page ${index + 1} needs a name, a path and its panels`);
    }
    return { name, file: '', path, direction: direction ?? null, panels };
  });
}

function runWithoutADatabase() {
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) delete process.env[name];
}

function argument(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? '' : null;
}

function describePanel(panel: MangaPanel): string {
  const lines = panel.lines.map((line) => `${line.kind} ${line.speaker || '?'}: ${line.words} → ${line.spoken}`);
  return [`  [${panel.weight}${panel.leaveOut ? ', left out' : ''}] ${panel.moment} (${panel.camera})`, ...lines.map((line) => `      ${line}`), ...panel.sounds.map((sound) => `      ~ ${sound}`)].join('\n');
}

async function readCase(page: PageCase): Promise<{ name: string; passed: boolean; report: string[] }> {
  const startedAt = Date.now();
  const report: string[] = [];
  const check = (passed: boolean, label: string) => {
    report.push(`${passed ? '✓' : '✗'} ${label}`);
    return passed;
  };
  let answer: string;
  try {
    answer = (await callAdvancedPromptEnhancer(MANGA_READER, buildMangaReadingPrompt(1), 'The page is attached.', {
      responseSchema: MANGA_READING_SCHEMA, deadlineMs: READING_DEADLINE_MS, imageUrls: [pictureUrl(page)],
    })).enhancedPrompt;
  } catch (error) {
    return { name: page.name, passed: false, report: [`✗ no answer: ${error instanceof Error ? error.message : String(error)}`] };
  }
  report.push(`  answered in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);

  try {
    const reading = parseMangaReading(answer, 1);
    if (page.problem) return { name: page.name, passed: check(false, `is turned down as ${page.problem}`), report };
    const listed = (JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { panels: Array<{ box: unknown }> }).panels;
    const asListed = matched(readMangaBoxes(listed.map(({ box }) => ({ page: 1, box }))), page.panels);
    const ordered = matched(reading.panels.map(({ box }) => box), page.panels);
    const missing = page.panels.map((_, index) => index + 1).filter((number) => !ordered.includes(number));
    const results = [
      page.direction ? check(reading.direction === page.direction, `reads ${page.direction} (${reading.direction}, ${reading.pages[0].layout}, ${reading.language})`) : true,
      check(missing.length === 0, `finds all ${page.panels.length} panels${missing.length ? `, missing ${missing.join(' ')}` : ''}`),
      check(inOrder(ordered), `in reading order: ${ordered.join(' ')}`),
      ...(page.words ?? []).map(([number, words]) => check(
        reading.panels.some((panel, index) => ordered[index] === number && panel.lines.some((line) => words.test(line.words))),
        `reads ${words} in panel ${number}`,
      )),
      page.noWords ? check(reading.panels.every((panel) => panel.lines.every((line) => !line.spoken)), 'invents no words') : true,
    ];
    report.push(`  as the model listed them: ${asListed.join(' ')}${inOrder(asListed) ? '' : ' (out of order)'}`);
    if (process.argv.includes('--boxes')) {
      // Where the model put each panel, top, left, bottom, right: what the app's own ordering goes by.
      report.push(...listed.map(({ box }, index) => `    listed ${index + 1}: ${JSON.stringify(box)} → panel ${asListed[index] || 'none'}`));
    }
    if (process.argv.includes('--show')) {
      report.push(`  ${reading.title} | ${reading.place} | ${reading.light} | ${reading.colours}`);
      report.push(...reading.cast.map((member) => `  ${member.screenName} [${member.sourceNames.join(', ')}]: ${member.look}`));
      report.push(`  works: ${reading.sourceWorks.join(', ') || '-'}; other names: ${reading.otherNames.join(', ') || '-'}`);
      report.push(...reading.panels.map(describePanel));
    }
    return { name: page.name, passed: results.every(Boolean), report };
  } catch (error) {
    if (error instanceof StudioPicturesRefusedError) {
      return { name: page.name, passed: check(error.reason === page.problem, `is turned down as ${page.problem ?? 'nothing'} (${error.reason})`), report };
    }
    return { name: page.name, passed: false, report: [...report, `✗ ${error instanceof Error ? error.message : String(error)}`] };
  }
}

async function main() {
  runWithoutADatabase();
  const url = argument('--write');
  if (url) {
    const startedAt = Date.now();
    const input = {
      pageUrls: url.split(',').map((page) => (/^https?:/.test(page) ? page : pictureUrl({ file: '', path: page }))),
      note: argument('--note') ?? '',
      durationSeconds: Number(argument('--seconds') ?? 10),
      quality: '480p',
      opening: argument('--opening') === 'page' ? 'page' : 'panel',
      rewrite: null,
    } as const;
    // In two parts, each in time of its own, as a run writes it.
    const begun = await readMangaScene({ ...input, answerBy: Date.now() + WRITE_TIME_MS });
    const readIn = Date.now() - startedAt;
    const scene = await writeMangaScene({ ...input, begun, answerBy: Date.now() + MANGA_DIRECTION_BUDGET_MS - 5_000 });
    console.log(`read in ${(readIn / 1000).toFixed(1)}s, directed and checked in ${((Date.now() - startedAt - readIn) / 1000).toFixed(1)}s\n`);
    console.log(JSON.stringify({ title: scene.title, aspectRatio: scene.aspectRatio, opening: scene.opening, reading: scene.reading, moments: scene.moments }, null, 2));
    console.log(`\n===== THE STORY =====\n${scene.scene}\n\n===== THE FIRST FRAME =====\n${scene.framePrompt || '(none)'}\n\n===== THE BRIEF =====\n${scene.brief}`);
    return;
  }

  const only = (argument('--only') ?? '').toLowerCase();
  const pagesFile = argument('--pages');
  const waiting = (pagesFile ? localCases(pagesFile) : CASES).filter((page) => page.name.toLowerCase().includes(only));
  const results: Awaited<ReturnType<typeof readCase>>[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let page = waiting.shift(); page; page = waiting.shift()) results.push(await readCase(page));
  }));
  for (const { name, passed, report } of results) console.log(`\n${passed ? 'PASS' : 'FAIL'}  ${name}\n${report.join('\n')}`);
  console.log(`\n${results.filter(({ passed }) => passed).length} of ${results.length} pages read right.`);
  if (results.some(({ passed }) => !passed)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
