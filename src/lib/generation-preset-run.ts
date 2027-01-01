import type {
  CatalogControl,
  CatalogInputSlot,
  GenerationModelDescriptor,
} from '@/lib/generation-model-catalog';
import type { CatalogGenerationInputAsset } from '@/lib/generation-model-adapters';
import type { PresetManifestBox, PresetSettingValue, PresetVersionRecord } from '@/lib/generation-preset-manifest';
import {
  INVALID_PRESET_INPUTS_CODE,
  isPresetBoxKey,
  presetClipProblem,
  type PresetBox,
  type PresetDemo,
  type PresetPrice,
  type PresetSummary,
} from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * A one-tap template's run, built on the server: the version's model,
 * settings and hidden prompt, with the person's files on the version's slots,
 * as the creators' start takes it (`UnifiedGenerationRequest`). The quote and
 * the start build it the same way, so the price a page shows is the price the
 * start charges, or refuses.
 *
 * No `server-only` marker: the ops CLI validates manifests with it under tsx.
 */

export class PresetRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Record<string, string>;

  constructor(message: string, status: number, code: string, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.name = 'PresetRequestError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

/** One box as a request names it. */
export interface PresetInputFact {
  box: string;
  url: string | null;
  storagePath: string | null;
  durationSeconds: number | null;
}

export interface PresetRunBody {
  version: number;
  inputs: PresetInputFact[];
  /** Always a number on a start; a quote may leave it out. */
  expectedCostCredits: number | null;
}

/** The run in the creators' start shape (`UnifiedGenerationRequest`). */
export interface PresetRunRequest {
  kind: PresetVersionRecord['modelKind'];
  modelId: string;
  catalogRevision: string;
  settings: Record<string, PresetSettingValue>;
  prompt: string;
  shots: [];
  inputs: CatalogGenerationInputAsset[];
  sourceGenerationId: null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function invalid(fieldErrors: Record<string, string>): PresetRequestError {
  return new PresetRequestError('Check the template\'s boxes, then try again.', 422, INVALID_PRESET_INPUTS_CODE, fieldErrors);
}

/**
 * Reads a quote's or a start's body. A start's every input needs its file's
 * link; a quote's needs only the length of a clip, and nothing of a picture.
 */
export function readPresetRunBody(value: unknown, { forStart }: { forStart: boolean }): PresetRunBody {
  if (!isRecord(value)) throw invalid({ body: 'The request body must be an object.' });
  const fieldErrors: Record<string, string> = {};
  const version = value.version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    fieldErrors.version = 'version must be the version the page shows.';
  }
  const rawInputs = value.inputs ?? [];
  if (!Array.isArray(rawInputs) || rawInputs.length > 8) {
    fieldErrors.inputs = 'inputs must list at most 8 boxes.';
  }
  const seen = new Set<string>();
  const inputs = (Array.isArray(rawInputs) ? rawInputs : []).flatMap((raw, index): PresetInputFact[] => {
    if (!isRecord(raw) || !isPresetBoxKey(raw.box)) {
      fieldErrors[`inputs.${index}`] = 'Each input names its box.';
      return [];
    }
    if (seen.has(raw.box)) {
      fieldErrors[`inputs.${raw.box}`] = 'This box is named twice.';
      return [];
    }
    seen.add(raw.box);
    const url = typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : null;
    if (forStart && !url) fieldErrors[`inputs.${raw.box}`] = 'Add a file here.';
    const storagePath = typeof raw.storagePath === 'string' && raw.storagePath.trim() ? raw.storagePath.trim() : null;
    const rawDuration = raw.durationSeconds;
    const durationSeconds = rawDuration === undefined || rawDuration === null ? null : Number(rawDuration);
    if (durationSeconds !== null && (!Number.isFinite(durationSeconds) || durationSeconds <= 0)) {
      fieldErrors[`inputs.${raw.box}`] = 'The length must be a number of seconds.';
      return [];
    }
    return [{ box: raw.box, url, storagePath, durationSeconds }];
  });
  const rawCost = value.expectedCostCredits;
  let expectedCostCredits: number | null = null;
  // The price the page showed is the person's only word on what the run costs (they never see its
  // model or settings), so a start must name it and is never charged above it (#988's review).
  if (forStart && (rawCost === undefined || rawCost === null)) {
    fieldErrors.expectedCostCredits = 'expectedCostCredits must be the price the page showed.';
  } else if (rawCost !== undefined && rawCost !== null) {
    if (typeof rawCost !== 'number' || !Number.isSafeInteger(rawCost) || rawCost < 0) {
      fieldErrors.expectedCostCredits = 'expectedCostCredits must be a whole number of credits, zero or more.';
    } else {
      expectedCostCredits = rawCost;
    }
  }
  if (Object.keys(fieldErrors).length > 0) throw invalid(fieldErrors);
  return { version: version as number, inputs, expectedCostCredits };
}

/** The catalog slot a box fills, in any of the model's input modes. */
export function presetBoxSlot(
  descriptor: Pick<GenerationModelDescriptor, 'inputModes'>,
  box: Pick<PresetManifestBox, 'slot'>,
): CatalogInputSlot | null {
  for (const mode of descriptor.inputModes ?? []) {
    const slot = mode.slots.find((candidate) => candidate.key === box.slot);
    if (slot) return slot;
  }
  return null;
}

function durationControl(descriptor: Pick<GenerationModelDescriptor, 'controls'>): CatalogControl | null {
  return descriptor.controls.find((control) => control.key === 'duration') ?? null;
}

/** The output lengths the model allows, in seconds, smallest first; empty when the length is not a setting. */
export function presetAllowedLengths(descriptor: Pick<GenerationModelDescriptor, 'controls'>): number[] {
  const control = durationControl(descriptor);
  if (!control) return [];
  if (control.type === 'choice') {
    return control.options.map((option) => Number(option.value)).filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  }
  if (control.type === 'integer') {
    const lengths: number[] = [];
    for (let value = control.min; value <= control.max && lengths.length < 600; value += Math.max(1, control.step)) {
      if (value > 0) lengths.push(value);
    }
    return lengths;
  }
  return [];
}

/**
 * The output length for a clip of `seconds` (`rules.lengthFromBox`): the
 * longest length the model allows that the clip covers. Null for a clip
 * shorter than every length, which the box's lower bound refuses first.
 */
export function presetLengthForClip(
  descriptor: Pick<GenerationModelDescriptor, 'controls'>,
  seconds: number,
): number | null {
  const lengths = presetAllowedLengths(descriptor);
  // A clip measured a hair short of a whole second still covers it.
  const covered = lengths.filter((length) => length <= seconds + 0.05);
  return covered.length > 0 ? covered[covered.length - 1] : null;
}

/** Whether the run's output length follows a box's clip, and the model can set it. */
function followsClipLength(version: Pick<PresetVersionRecord, 'rules' | 'modelKind'>, box: Pick<PresetManifestBox, 'key'>): boolean {
  // A motion run's length is its clip's already: the start sets it from the measured clip.
  return version.rules.lengthFromBox === box.key && version.modelKind !== 'motion';
}

/** A box's clip bounds: the model slot's, the template's own, and the shortest length the output can follow. */
export function presetBoxBounds(
  version: Pick<PresetVersionRecord, 'rules' | 'modelKind'>,
  box: PresetManifestBox,
  descriptor: Pick<GenerationModelDescriptor, 'controls' | 'inputModes'>,
): { minSeconds: number | null; maxSeconds: number | null } {
  if (box.kind === 'image') return { minSeconds: null, maxSeconds: null };
  const slot = presetBoxSlot(descriptor, box);
  const lows = [slot?.minDurationSeconds, box.minSeconds];
  if (followsClipLength(version, box)) lows.push(presetAllowedLengths(descriptor)[0]);
  const highs = [slot?.maxDurationSeconds, box.maxSeconds];
  const present = (values: Array<number | null | undefined>) => values.filter((value): value is number => typeof value === 'number' && value > 0);
  const low = present(lows);
  const high = present(highs);
  return {
    minSeconds: low.length > 0 ? Math.max(...low) : null,
    maxSeconds: high.length > 0 ? Math.min(...high) : null,
  };
}

/**
 * The run for these files, in the creators' start shape, or every box's
 * problem at once. A quote passes no links; a start passes them all.
 */
export function buildPresetRunRequest(
  version: PresetVersionRecord,
  inputs: readonly PresetInputFact[],
  { descriptor, catalogRevision }: {
    descriptor: Pick<GenerationModelDescriptor, 'controls' | 'inputModes'>;
    catalogRevision: string;
  },
): PresetRunRequest {
  const fieldErrors: Record<string, string> = {};
  const byBox = new Map(inputs.map((input) => [input.box, input]));
  for (const input of inputs) {
    if (!version.boxes.some((box) => box.key === input.box)) {
      fieldErrors[`inputs.${input.box}`] = 'This template has no such box.';
    }
  }

  const settings: Record<string, PresetSettingValue> = { ...version.settings };
  const assets: CatalogGenerationInputAsset[] = [];
  for (const box of version.boxes) {
    const input = byBox.get(box.key);
    if (!input) {
      if (box.required) fieldErrors[`inputs.${box.key}`] = 'Add a file here.';
      continue;
    }
    const bounds = presetBoxBounds(version, box, descriptor);
    const lengthProblem = presetClipProblem({ kind: box.kind, ...bounds }, input.durationSeconds);
    if (lengthProblem) {
      fieldErrors[`inputs.${box.key}`] = lengthProblem;
      continue;
    }
    if (followsClipLength(version, box)) {
      if (input.durationSeconds === null) {
        fieldErrors[`inputs.${box.key}`] = 'The clip\'s length is needed to price this run.';
        continue;
      }
      const length = presetLengthForClip(descriptor, input.durationSeconds);
      if (length === null) {
        fieldErrors[`inputs.${box.key}`] = 'This clip is too short for this template.';
        continue;
      }
      settings.duration = length;
    }
    assets.push({
      slot: box.slot,
      kind: box.kind,
      url: input.url,
      assetId: null,
      durationSeconds: box.kind === 'image' ? null : input.durationSeconds,
      label: box.label,
      handle: box.handle,
      storagePath: input.storagePath,
      sourceGenerationId: null,
    });
  }
  if (Object.keys(fieldErrors).length > 0) throw invalid(fieldErrors);

  // A motion run lasts as long as its performance clip: the start sets that from the measured clip
  // (`resolveBillableInputDurations`), and the quote does the same from the length the page sent.
  if (version.modelKind === 'motion') {
    const performance = assets.find((asset) => asset.kind === 'video' && typeof asset.durationSeconds === 'number');
    if (performance && typeof performance.durationSeconds === 'number') {
      settings.duration = Math.max(1, Math.ceil(performance.durationSeconds));
    }
  }

  return {
    kind: version.modelKind,
    modelId: version.modelId,
    catalogRevision,
    settings,
    prompt: version.prompt,
    shots: [],
    inputs: assets,
    sourceGenerationId: null,
  };
}

/** The creators' start body for a preset's run: what `postUnifiedGenerationForRoute` reads. */
export function presetStartRequestBody(run: PresetRunRequest, expectedCostCredits: number | null): Record<string, unknown> {
  return {
    kind: run.kind,
    modelId: run.modelId,
    catalogRevision: run.catalogRevision,
    settings: run.settings,
    prompt: run.prompt,
    inputs: run.inputs.map((asset) => ({
      slot: asset.slot,
      kind: asset.kind,
      url: asset.url,
      ...(asset.storagePath ? { storagePath: asset.storagePath } : {}),
      ...(typeof asset.durationSeconds === 'number' ? { durationSeconds: asset.durationSeconds } : {}),
      ...(asset.label ? { label: asset.label } : {}),
      ...(asset.handle ? { handle: asset.handle } : {}),
    })),
    ...(typeof expectedCostCredits === 'number' ? { expectedCostCredits } : {}),
  };
}

/**
 * The files a sample run is priced with: each box once, a clip at its sample
 * length (10 s unless the template says otherwise), held to its bounds.
 */
export function presetSampleInputs(
  version: PresetVersionRecord,
  descriptor: Pick<GenerationModelDescriptor, 'controls' | 'inputModes'>,
): { inputs: PresetInputFact[]; sampleSeconds: number | null } {
  let sampleSeconds: number | null = null;
  const inputs = version.boxes.map((box): PresetInputFact => {
    if (box.kind === 'image') return { box: box.key, url: null, storagePath: null, durationSeconds: null };
    const { minSeconds, maxSeconds } = presetBoxBounds(version, box, descriptor);
    const sample = Math.min(maxSeconds ?? 600, Math.max(minSeconds ?? 1, box.sampleSeconds ?? 10));
    sampleSeconds ??= sample;
    return { box: box.key, url: null, storagePath: null, durationSeconds: sample };
  });
  return { inputs, sampleSeconds };
}

/** At most this many lengths are tried per clip box; a wider range is stepped through, its ends kept. */
const MAX_PROBED_LENGTHS = 120;

/**
 * The clip lengths a box is priced at to learn whether its price follows the
 * clip: each whole second its bounds allow, and the bounds themselves. One
 * nearby length proves nothing: the output length snaps to the model's
 * lengths, and a price can move in steps (#988's review).
 */
export function presetProbeLengths(bounds: { minSeconds: number | null; maxSeconds: number | null }): number[] {
  const low = bounds.minSeconds ?? 1;
  const high = Math.max(low, bounds.maxSeconds ?? 600);
  const first = Math.ceil(low);
  const last = Math.floor(high);
  const step = Math.max(1, Math.ceil((last - first + 1) / MAX_PROBED_LENGTHS));
  const lengths = new Set<number>([low, high]);
  for (let seconds = first; seconds <= last; seconds += step) lengths.add(seconds);
  return [...lengths].sort((a, b) => a - b);
}

/**
 * The price a page shows before the person's files are measured: the sample
 * run's, and whether any clip length a box takes prices differently, each clip
 * box tried across its bounds with the other boxes held at their samples. A
 * length that does not quote counts as a different price, so the page asks the
 * quote for the person's own clip rather than start at a price that may not
 * hold. Throws when the sample run itself does not quote.
 */
export function presetSamplePriceWith(
  version: PresetVersionRecord,
  descriptor: Pick<GenerationModelDescriptor, 'controls' | 'inputModes'>,
  catalogRevision: string,
  quote: (run: PresetRunRequest) => number,
): PresetPrice {
  const options = { descriptor, catalogRevision };
  const sample = presetSampleInputs(version, descriptor);
  const credits = quote(buildPresetRunRequest(version, sample.inputs, options));
  const differs = version.boxes.some((box) => {
    if (box.kind === 'image') return false;
    const sampled = sample.inputs.find((input) => input.box === box.key)?.durationSeconds ?? null;
    return presetProbeLengths(presetBoxBounds(version, box, descriptor)).some((seconds) => {
      if (seconds === sampled) return false;
      const inputs = sample.inputs.map((input) => (input.box === box.key ? { ...input, durationSeconds: seconds } : input));
      try {
        return quote(buildPresetRunRequest(version, inputs, options)) !== credits;
      } catch {
        return true;
      }
    });
  });
  return { credits, followsLength: differs, sampleSeconds: differs ? sample.sampleSeconds : null };
}

/** What a client is told of a version: never its model, settings, prompt or slots. */
export function presetPublicSummary(
  version: PresetVersionRecord,
  {
    descriptor,
    price,
    publicMediaUrl,
    staged,
    aiMaker = null,
  }: {
    descriptor: Pick<GenerationModelDescriptor, 'controls' | 'inputModes'> | null;
    price: PresetPrice | null;
    publicMediaUrl: (path: string) => string;
    staged: boolean;
    aiMaker?: string | null;
  },
): PresetSummary {
  const boxes: PresetBox[] = version.boxes.map((box) => {
    const bounds = descriptor
      ? presetBoxBounds(version, box, descriptor)
      : { minSeconds: box.minSeconds, maxSeconds: box.maxSeconds };
    return {
      key: box.key,
      kind: box.kind,
      label: box.label,
      tip: box.tip,
      required: box.required,
      ...bounds,
    };
  });
  const media = (stored: { kind: 'image' | 'video'; path: string; posterPath: string | null }) => ({
    kind: stored.kind,
    url: publicMediaUrl(stored.path),
    posterUrl: stored.posterPath ? publicMediaUrl(stored.posterPath) : null,
  });
  const demo: PresetDemo = {
    before: version.demo.before.map(media),
    after: version.demo.after ? media(version.demo.after) : null,
  };
  const aspectRatio = typeof version.settings.aspectRatio === 'string' ? version.settings.aspectRatio : null;
  return {
    slug: version.slug,
    version: version.version,
    name: version.name,
    tagline: version.tagline,
    description: version.description,
    outputKind: version.outputKind,
    aspectRatio,
    demo,
    boxes,
    price,
    staged,
    ...(aiMaker ? { aiMaker } : {}),
  };
}
