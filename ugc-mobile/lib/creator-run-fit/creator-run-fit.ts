/**
 * How a creator fits a run to a model and to a balance, on the web and, once it adopts
 * it, in the app: which settings a model opens on when a creator switches to it, and how
 * an option's price is read against the balance ("23", in amber past it). A remix is never
 * fitted: it opens on its original's model and settings whatever the balance, and a balance
 * short of it is offered a top-up (owner, 2026-11-01: another model would not make what the
 * creator came to remake), as every short balance is (owner, 2026-11-02: never a picture
 * instead).
 * Each side brings its own facts (its descriptors, its form, the prices its server
 * quoted); the decisions are made here, so the two cannot decide differently. The web
 * bundle compiles this file too: keep it free of React Native, Expo and Node imports.
 */

export type FitSettingValue = string | number | boolean;

/** A model's control, as far as fitting a run to it reads one (the catalog descriptor's shape). */
export type FitControl =
  | { key: string; type: 'choice'; defaultValue: string; options: ReadonlyArray<{ value: string }> }
  | { key: string; type: 'integer'; defaultValue: number; min: number; max: number; step?: number }
  | { key: string; type: 'boolean'; defaultValue: boolean };

/**
 * A resolution's height in pixels, near enough to order resolutions by: "480p" is 480,
 * "768P" 768, "2K" 2000 and "4k" 4000. Null for anything else ("Auto").
 */
export function resolutionRank(value: string): number | null {
  const pixels = /^(\d{3,4})p$/i.exec(value.trim());
  if (pixels) return Number(pixels[1]);
  const thousands = /^(\d+(?:\.\d+)?)k$/i.exec(value.trim());
  return thousands ? Number(thousands[1]) * 1000 : null;
}

/** The value nearest `target` by `measure`; of two as near, the smaller (the cheaper run). */
function nearest<T>(values: readonly T[], target: number, measure: (value: T) => number | null): T | null {
  let best: { value: T; distance: number; size: number } | null = null;
  for (const value of values) {
    const size = measure(value);
    if (size === null) continue;
    const distance = Math.abs(size - target);
    if (!best || distance < best.distance || (distance === best.distance && size < best.size)) {
      best = { value, distance, size };
    }
  }
  return best?.value ?? null;
}

function numeric(value: FitSettingValue | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function fitChoice(control: Extract<FitControl, { type: 'choice' }>, current: FitSettingValue | undefined): string {
  const values = control.options.map((option) => option.value);
  if (current !== undefined && values.includes(String(current))) return String(current);
  if (typeof current === 'string' && control.key === 'resolution') {
    const rank = resolutionRank(current);
    const fitted = rank === null ? null : nearest(values, rank, resolutionRank);
    if (fitted !== null) return fitted;
  }
  // A length offered as a list ("4", "8", "12"): the nearest one.
  const length = numeric(current);
  if (length !== null && values.every((value) => numeric(value) !== null)) {
    const fitted = nearest(values, length, numeric);
    if (fitted !== null) return fitted;
  }
  return control.defaultValue;
}

function fitInteger(control: Extract<FitControl, { type: 'integer' }>, current: FitSettingValue | undefined): number {
  const value = numeric(current);
  if (value === null) return control.defaultValue;
  const step = control.step && control.step > 0 ? control.step : 1;
  const clamped = Math.min(control.max, Math.max(control.min, value));
  return Math.min(control.max, control.min + Math.round((clamped - control.min) / step) * step);
}

/**
 * The settings a model opens on when a creator moves a run to it: every setting of the
 * run that the model offers is kept; a length or a resolution it does not offer becomes
 * the nearest it does (of two as near, the shorter or the lower, which costs less); any
 * other setting it does not offer, and any it has that the run lacks, takes the model's
 * own default. Only the model's own settings come back.
 */
export function fitSettingsToControls(
  controls: readonly FitControl[],
  current: Readonly<Record<string, FitSettingValue | undefined>>,
): Record<string, FitSettingValue> {
  const fitted: Record<string, FitSettingValue> = {};
  for (const control of controls) {
    const value = current[control.key];
    if (control.type === 'choice') fitted[control.key] = fitChoice(control, value);
    else if (control.type === 'integer') fitted[control.key] = fitInteger(control, value);
    else fitted[control.key] = typeof value === 'boolean' ? value : control.defaultValue;
  }
  return fitted;
}

/**
 * An option's price as the settings show it: the run's total, "23", and nothing more
 * (owner, 2026-11-07: the "· +1" past the balance was noise); `over` is how much it
 * costs past the balance, for the amber it is drawn in and the words a screen reader
 * says, null within the balance or without one.
 */
export function optionPriceLabel(cost: number, balance: number | null): { text: string; over: number | null } {
  const over = balance !== null && cost > balance ? cost - balance : null;
  return { text: String(cost), over };
}

/** Whether a setting's options all cost the same, every price known: then it says so once ("Same price for each"). */
export function samePriceForEach(costs: ReadonlyArray<number | null>): boolean {
  return costs.length > 1 && costs.every((cost) => cost !== null && cost === costs[0]);
}

/**
 * What a model row says about the run's references (or, for a run with none, its
 * frames): "Keeps your 2 references", "Keeps 1 of your 3 references", "Drops your
 * references"; null when the run has none. A dropped reference stays in the draft for a
 * model that takes it.
 */
export function referenceKeepWords(
  held: number,
  kept: number,
  noun: 'reference' | 'frame' = 'reference',
): { words: string; keepsAll: boolean } | null {
  if (held <= 0) return null;
  if (kept >= held) {
    return { words: held === 1 ? `Keeps your ${noun}` : `Keeps your ${held} ${noun}s`, keepsAll: true };
  }
  if (kept > 0) return { words: `Keeps ${kept} of your ${held} ${noun}s`, keepsAll: false };
  return { words: held === 1 ? `Drops your ${noun}` : `Drops your ${noun}s`, keepsAll: false };
}
