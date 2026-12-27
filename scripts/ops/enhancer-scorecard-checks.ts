/**
 * The checks of the prompt enhancer's scorecard (`npm run eval:enhancer:scorecard`), each written
 * once and run for every case it applies to. All of them are code: a string and a plan are
 * scored the same way on every run, whichever model wrote the plan. What only a reader or a
 * judge model can say (whether the beats are faithful, whether the picture would look right) is
 * not scored here.
 *
 * A case states what it expects as data (`expect`), so a new case needs no new code, and a
 * check reads the model's playbook for what the model's own grammar is, so the scorecard is
 * right on any branch: a model whose playbook changes profile is scored by its new grammar.
 */

import type { EnhancerContext, Medium } from '../../src/lib/prompt-enhancer';
import type { EnhancerPlaybook } from '../../src/lib/prompt-enhancer-playbooks';

export interface ScorecardCase {
  /** Stable across runs: the profile it exercises, then what it is about. */
  id: string;
  medium: Medium;
  model: string;
  prompt: string;
  context?: EnhancerContext;
  expect?: {
    /** Strings of the creator's that must be in the prompt as written (compared without case). */
    keeps?: string[];
    /** Lines someone speaks: in the prompt, and once. */
    speaks?: string[];
    /** What the creator asked for, each as alternatives; one of them must be named. */
    mentions?: string[][];
    /** The creator asked for no words on the picture: no quoted string may be added. */
    addsNoText?: boolean;
    /** The run makes no sound: nothing may be written about sound. */
    silent?: boolean;
    /** An edit or a short clip that must stay short. */
    maxWords?: number;
  };
}

export interface ScorecardAnswer {
  /** What the writer returned: a JSON plan for a structured model, the prompt itself otherwise. */
  rawPlan: string;
  /** The prompt as a creator gets it: compiled, then the safeguards. */
  prompt: string;
  /**
   * The prompt as compiled, before the safeguards. They put back a quoted string or a handle
   * the writer lost (as an instruction to draw text, for a spoken line), so what a writer kept
   * is read here: on the safeguarded prompt those checks could not fail. Without it the
   * safeguarded prompt is read.
   */
  compiledPrompt?: string;
}

export interface CheckResult {
  check: string;
  passed: boolean;
  /** What was found, where a failure needs it to be read. */
  detail?: string;
}

// The app's own pattern (`HANDLE_PATTERN` in src/lib/image-elements.ts): a handle is lower case.
// "@Hero" is no handle to a run, so it neither keeps one nor invents one.
const HANDLE = /(^|[^\w])(@[a-z0-9_]+)(?=$|[^\w])/g;

function handlesIn(text: string): string[] {
  return [...text.matchAll(HANDLE)].map((match) => match[2]);
}

/** How often a line stands in speech marks: quotes, corner brackets or MiniMax's dialogue mark. */
function timesSpoken(text: string, line: string): number {
  const marked = [...text.matchAll(/["“「]([^"“”「」]*)["”」]|<d>([\s\S]*?)<\/d>/g)].map((match) => (match[1] ?? match[2] ?? '').toLowerCase());
  return marked.filter((spoken) => spoken.includes(line.toLowerCase())).length;
}

function wordsIn(text: string): number {
  return text.trim().split(/\s+/).filter((word) => word.length > 0).length;
}

function occurrences(text: string, needle: string): number {
  return text.toLowerCase().split(needle.toLowerCase()).length - 1;
}

const QUOTED = /["“「]([^"“”「」]{2,})["”」]/g;

function quotedIn(text: string): string[] {
  return [...text.matchAll(QUOTED)].map((match) => match[1].trim().toLowerCase());
}

const SOUND_TEXT = /\baudio\b|\bBGM\b|\bmusic\b|\bsounds?:|sound effects?|room tone|\bSFX\b|soundscape|ambient (?:noise|sound)|\bwe hear\b/i;

/** The plan a structured model's writer returned, or null where it is not a JSON object. */
function parsePlan(rawPlan: string): Record<string, unknown> | null {
  const trimmed = rawPlan.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** "0-3s:" (or "1.5-3.5s:") windows that start at 0, touch each other and end on the clip's length. */
function timelineIsContiguous(prompt: string, duration: number | undefined): string | null {
  const windows = [...prompt.matchAll(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)s:/gm)].map((match) => [Number(match[1]), Number(match[2])]);
  if (windows.length === 0) return 'no "0-3s:" beat';
  if (windows[0][0] !== 0) return `first beat starts at ${windows[0][0]}`;
  for (let index = 1; index < windows.length; index += 1) {
    if (windows[index][0] !== windows[index - 1][1]) return `beat ${index + 1} does not start where beat ${index} ends`;
  }
  if (duration !== undefined && windows[windows.length - 1][1] !== duration) {
    return `last beat ends at ${windows[windows.length - 1][1]}, the clip is ${duration}s`;
  }
  return null;
}

/** What is wrong with a prompt by its model's own grammar, or null where nothing is. */
function grammarFault(
  evalCase: ScorecardCase,
  playbook: EnhancerPlaybook,
  prompt: string,
): string | null {
  const context = evalCase.context ?? {};
  const fromTextAlone = !context.hasStartImage && !context.hasEndImage && !context.hasReferenceVideo
    && !(context.referenceImageCount && context.referenceImageCount > 0)
    && !(context.elementReferences && context.elementReferences.length > 0);

  switch (playbook.compilerProfile as string | undefined) {
    case 'veo':
      // Veo draws a line in straight quotes as a subtitle.
      return /"[^"]{4,}"/.test(prompt) ? 'a line in straight quotes' : null;
    case 'bracket-camera':
      return /\[(?:push in|pull out|pan (?:left|right)|tilt (?:up|down)|truck (?:left|right)|zoom (?:in|out)|static shot|tracking shot|pedestal (?:up|down)|shake)[^\]]*\]/i.test(prompt)
        ? null
        : 'no bracket camera command';
    case 'timeline':
      return timelineIsContiguous(prompt, context.duration);
    case 'sectioned-brief':
      // Kling 4.5 Preview's brief: its shots under their heading, each window starting where the
      // last ends, or numbered where the clip's length is unknown.
      if (!/^SHOTS:$/m.test(prompt)) return 'no SHOTS: section';
      {
        // Numbered without seconds where the clip's length is unknown, or where it is too short for
        // a fifth of a second a shot (`briefShotWindows`).
        const numbered = [...prompt.matchAll(/^Shot (\d+): /gm)].map((match) => Number(match[1]));
        if (numbered.length > 0 && (context.duration === undefined || numbered.length * 0.2 > context.duration)) {
          return numbered.every((shot, index) => shot === index + 1) ? null : 'shots out of order';
        }
      }
      return timelineIsContiguous(prompt, context.duration);
    case 'prose-cuts':
      // Lightricks' form: cuts as sentences and no section labels.
      if (/\bShot \d+\s*[:(\[]/.test(prompt)) return 'a numbered shot';
      return /(?:^|[.!?]\s+)Audio:/.test(prompt) ? 'an Audio: label' : null;
    case 'h3-fields': {
      if (!fromTextAlone) return timelineIsContiguous(prompt, context.duration);
      if (!/^integrated_multimodal_description: \[Shot 1\] [\s\S]+\n\noverall_soundscape: \S[\s\S]*\n\nnon_diegetic_music: \S/.test(prompt)) {
        return 'not the three fields in order';
      }
      const cuts = [...prompt.matchAll(/\[Shot (\d+)\] At (\d\d):(\d\d)\.\d{3},/g)]
        .map((match) => ({ shot: Number(match[1]), seconds: Number(match[2]) * 60 + Number(match[3]) }));
      for (let index = 0; index < cuts.length; index += 1) {
        if (cuts[index].shot !== index + 2) return `shot ${cuts[index].shot} out of order`;
        if (index > 0 && cuts[index].seconds <= cuts[index - 1].seconds) return 'cut times do not increase';
        if (context.duration !== undefined && cuts[index].seconds >= context.duration) return 'a cut at or past the clip\'s end';
      }
      return /"[^"]{4,}"/.test(prompt.split('\n\n')[0]) && evalCase.expect?.speaks?.length
        ? 'a spoken line outside the dialogue mark'
        : null;
    }
    case 'shot-script': {
      const labels = [...prompt.matchAll(/^Shot (\d+) [([](\d+)-(\d+)s[)\]]/gm)]
        .map((match) => ({ shot: Number(match[1]), start: Number(match[2]), end: Number(match[3]) }));
      if (labels.length === 0) {
        // Kling 4.0's segments carry their seconds alone ("0-5s:").
        if (/^\d+-\d+s:/m.test(prompt)) return timelineIsContiguous(prompt, context.duration);
        // Shots numbered without seconds, where the clip's length was not stated.
        const numbered = [...prompt.matchAll(/^Shot (\d+):/gm)].map((match) => Number(match[1]));
        if (numbered.length > 1) return numbered.every((shot, index) => shot === index + 1) ? null : 'shots out of order';
        return /\bShot \d/.test(prompt) ? 'a shot label in a one-take clip' : null;
      }
      if (labels[0].start !== 0) return `shot 1 starts at ${labels[0].start}`;
      for (let index = 0; index < labels.length; index += 1) {
        if (labels[index].shot !== index + 1) return `shot ${labels[index].shot} out of order`;
        if (index > 0 && labels[index].start !== labels[index - 1].end) return `shot ${index + 1} does not start where shot ${index} ends`;
      }
      return context.duration !== undefined && labels[labels.length - 1].end !== context.duration
        ? `last shot ends at ${labels[labels.length - 1].end}, the clip is ${context.duration}s`
        : null;
    }
    case 'kling-shot': {
      const shotCap = (playbook.budget as { maxShotChars?: number }).maxShotChars;
      return context.isMultiShot && typeof context.shotIndex === 'number' && shotCap && prompt.length > shotCap
        ? `one shot of ${prompt.length} characters, the provider takes ${shotCap}`
        : null;
    }
    case 'seedance':
    case 'single-clip':
      return /\bShot \d+\s*[:(]/.test(prompt) && !context.isMultiShot ? 'a shot label in a single clip' : null;
    default:
      break;
  }

  if (evalCase.medium === 'audio' && /text-to-speech/.test(playbook.modelId)) {
    return /[$€£]\s?\d|\d|\.com\b|https?:/i.test(prompt) ? 'digits, a currency sign or a web address left for the voice to read' : null;
  }
  return null;
}

/**
 * Every check that applies to a case, scored against one answer. `requiredPlanFields` is the
 * `required` list of the plan schema the writer was asked to follow, empty where the model's
 * writer returns the prompt itself.
 */
export function scoreAnswer(
  evalCase: ScorecardCase,
  playbook: EnhancerPlaybook,
  answer: ScorecardAnswer,
  requiredPlanFields: readonly string[],
): CheckResult[] {
  const results: CheckResult[] = [];
  const { prompt } = answer;
  // What the writer itself kept, before a safeguard put anything back.
  const asWritten = answer.compiledPrompt ?? prompt;
  const expectations = evalCase.expect ?? {};

  if (requiredPlanFields.length > 0) {
    const plan = parsePlan(answer.rawPlan);
    const missing = plan ? requiredPlanFields.filter((field) => !(field in plan)) : [];
    results.push({
      check: 'plan_follows_schema',
      passed: plan !== null && missing.length === 0,
      detail: plan === null ? 'the plan is not a JSON object' : (missing.length > 0 ? `missing ${missing.join(', ')}` : undefined),
    });
  }

  results.push({ check: 'prompt_not_empty', passed: prompt.trim().length > 0 });

  const lost = (expectations.keeps ?? []).filter((text) => !asWritten.toLowerCase().includes(text.toLowerCase()));
  if (expectations.keeps) {
    results.push({ check: 'keeps_exact_text', passed: lost.length === 0, detail: lost.length > 0 ? `lost ${lost.map((text) => `"${text}"`).join(', ')}` : undefined });
  }

  if (expectations.speaks) {
    // A line is spoken where it stands in speech marks: its words elsewhere may be description
    // ("a beautiful melody"). A voice script is the line itself, with no marks around it.
    const wrong = expectations.speaks
      .map((line) => ({ line, times: evalCase.medium === 'audio' ? occurrences(asWritten, line) : timesSpoken(asWritten, line) }))
      .filter(({ times }) => times !== 1);
    results.push({
      check: 'spoken_line_once',
      passed: wrong.length === 0,
      detail: wrong.length > 0 ? wrong.map(({ line, times }) => `"${line}" ${times} times`).join(', ') : undefined,
    });
  }

  // A handle the creator wrote must survive, and a handle nobody declared is refused when the
  // run starts ("Unknown element mention").
  const declared = new Set([
    ...(evalCase.context?.elementReferences ?? []).map((element) => element.handle),
    ...handlesIn(evalCase.prompt),
  ]);
  const kept = handlesIn(asWritten);
  const dropped = handlesIn(evalCase.prompt).filter((handle) => !kept.includes(handle));
  const invented = [...new Set(handlesIn(prompt).filter((handle) => !declared.has(handle)))];
  if (declared.size > 0) {
    results.push({ check: 'keeps_handles', passed: dropped.length === 0, detail: dropped.length > 0 ? `dropped ${dropped.join(', ')}` : undefined });
  }
  results.push({ check: 'invents_no_handle', passed: invented.length === 0, detail: invented.length > 0 ? `invented ${invented.join(', ')}` : undefined });

  const unmentioned = (expectations.mentions ?? []).filter((alternatives) => (
    !alternatives.some((word) => new RegExp(`\\b${word}`, 'i').test(prompt))
  ));
  if (expectations.mentions) {
    results.push({
      check: 'keeps_what_was_asked',
      passed: unmentioned.length === 0,
      detail: unmentioned.length > 0 ? `dropped ${unmentioned.map((alternatives) => alternatives[0]).join(', ')}` : undefined,
    });
  }

  if (expectations.addsNoText) {
    const asked = new Set(quotedIn(evalCase.prompt));
    const added = quotedIn(prompt).filter((text) => !asked.has(text));
    results.push({ check: 'adds_no_text', passed: added.length === 0, detail: added.length > 0 ? `added ${added.map((text) => `"${text}"`).join(', ')}` : undefined });
  }

  if (expectations.silent) {
    const found = SOUND_TEXT.exec(prompt);
    results.push({ check: 'silent_run_has_no_sound', passed: found === null, detail: found ? `wrote "${found[0]}"` : undefined });
  }

  const cap = playbook.budget.maxChars;
  if (cap) {
    results.push({ check: 'within_character_cap', passed: prompt.length <= cap, detail: prompt.length > cap ? `${prompt.length} of ${cap}` : undefined });
  }
  // The word target is a target: a prompt well past it is the failure, as the older eval counts it.
  const mostWords = expectations.maxWords ?? Math.round(playbook.budget.targetWords[1] * 1.6);
  const words = wordsIn(prompt);
  results.push({ check: 'within_word_budget', passed: words <= mostWords, detail: words > mostWords ? `${words} words, at most ${mostWords}` : undefined });

  const fault = grammarFault(evalCase, playbook, prompt);
  results.push({ check: 'model_grammar', passed: fault === null, detail: fault ?? undefined });

  return results;
}

/** The share of `values` at or below which half of them fall. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export interface ScorecardRow {
  caseId: string;
  profile: string;
  writer: string;
  repeat: number;
  /** "ok", or how the ask failed: "http_500", "body_500", "timeout", "empty", "error". */
  status: string;
  latencyMs: number;
  results: CheckResult[];
}

/** Pass counts per writer, per profile and per check, and every failure with what was found. */
export function summarize(rows: ScorecardRow[]): string {
  const lines: string[] = [];
  const writers = [...new Set(rows.map((row) => row.writer))];

  lines.push('## Writers', '', '| Writer | Asks | Answered | Failed | Median answer |', '|---|---|---|---|---|');
  for (const writer of writers) {
    const own = rows.filter((row) => row.writer === writer);
    const answered = own.filter((row) => row.status === 'ok');
    const failed = own.filter((row) => row.status !== 'ok');
    const failures = [...new Set(failed.map((row) => row.status))].map((status) => `${failed.filter((row) => row.status === status).length} ${status}`);
    const middle = median(answered.map((row) => row.latencyMs));
    lines.push(`| ${writer} | ${own.length} | ${answered.length} | ${failed.length}${failures.length > 0 ? ` (${failures.join(', ')})` : ''} | ${middle === null ? 'n/a' : `${(middle / 1000).toFixed(1)} s`} |`);
  }

  const checks = [...new Set(rows.flatMap((row) => row.results.map((result) => result.check)))];
  lines.push('', '## Checks passed, of the answers scored', '', `| Check | ${writers.join(' | ')} |`, `|---|${writers.map(() => '---').join('|')}|`);
  for (const check of checks) {
    const cells = writers.map((writer) => {
      const scored = rows.filter((row) => row.writer === writer).flatMap((row) => row.results.filter((result) => result.check === check));
      return scored.length === 0 ? 'n/a' : `${scored.filter((result) => result.passed).length} of ${scored.length}`;
    });
    lines.push(`| ${check} | ${cells.join(' | ')} |`);
  }

  const profiles = [...new Set(rows.map((row) => row.profile))];
  lines.push('', '## Answers with every check passed, by profile', '', `| Profile | ${writers.join(' | ')} |`, `|---|${writers.map(() => '---').join('|')}|`);
  for (const profile of profiles) {
    const cells = writers.map((writer) => {
      const answered = rows.filter((row) => row.writer === writer && row.profile === profile && row.status === 'ok');
      return answered.length === 0 ? 'n/a' : `${answered.filter((row) => row.results.every((result) => result.passed)).length} of ${answered.length}`;
    });
    lines.push(`| ${profile} | ${cells.join(' | ')} |`);
  }

  const failures = rows.flatMap((row) => row.results
    .filter((result) => !result.passed)
    .map((result) => `- ${row.caseId} (${row.writer}, run ${row.repeat}): ${result.check}${result.detail ? `: ${result.detail}` : ''}`));
  const unanswered = rows.filter((row) => row.status !== 'ok').map((row) => `- ${row.caseId} (${row.writer}, run ${row.repeat}): ${row.status}`);
  lines.push('', '## Failed checks', '', ...(failures.length > 0 ? failures : ['None.']));
  lines.push('', '## Asks with no answer', '', ...(unanswered.length > 0 ? unanswered : ['None.']));

  return lines.join('\n');
}

/** A plain request for a playbook the fixed set has no case for yet, so it is scored all the same. */
const GENERIC_PROMPTS: Record<Medium, string> = {
  image: 'a glass perfume bottle on wet black stone, single hard light, luxury ad',
  video: 'a barista hands a coffee across the counter and smiles',
  motion: 'keep the subject and replace the background with a sunny beach',
  audio: 'Welcome to the morning show, here is what is coming up today.',
};

/**
 * The fixed set, and one generic case for every playbook it has none for. A playbook added on
 * another branch is then scored the day it lands, and the set's test does not fail on a main
 * that neither branch ran against. A generic case checks less than a written one: its id ends
 * in "/generic", so a summary shows which playbooks still want cases of their own.
 */
export function casesForEveryPlaybook(
  cases: readonly ScorecardCase[],
  playbooks: Record<string, EnhancerPlaybook>,
  resolve: (model: string) => string | undefined,
): ScorecardCase[] {
  const covered = new Set(cases.map((evalCase) => resolve(evalCase.model)));
  const generic = Object.values(playbooks)
    .filter((playbook) => !covered.has(playbook.modelId))
    .map((playbook): ScorecardCase => ({
      id: `${playbook.modelId}/generic`,
      medium: playbook.medium,
      model: playbook.modelId,
      prompt: GENERIC_PROMPTS[playbook.medium],
    }));
  return [...cases, ...generic];
}
