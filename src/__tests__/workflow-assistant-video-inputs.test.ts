import { describe, expect, it } from 'vitest';

import { planWorkflowStepPrice } from '@/app/create-workflow/useWorkflowRunPrices';
import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import { createWorkflowAssistantGraphProposal, sanitizeWorkflowAssistantBlueprint } from '@/lib/workflow-assistant';
import { assistantVideoInputs, type AssistantShotSlots } from '@/lib/workflow-assistant-video-inputs';
import {
  inspectWorkflowNodeCapabilities,
  normalizeWorkflowGraph,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
} from '@/lib/workflow-canvas';

/**
 * What the canvas assistant connects to a shot's steps. A person can name any model on offer, and
 * each takes its own inputs: frames, references or both, a start frame alone, no frames at all.
 */
const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const operations = new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry]));
const idsOf = (kind: 'video' | 'image') => catalog.models.filter((model) => model.kind === kind).map(({ id }) => id);

const SLOTS = [
  { slotKey: 'before', kind: 'image' }, { slotKey: 'after', kind: 'image' }, { slotKey: 'hero', kind: 'image' }, { slotKey: 'product', kind: 'image' },
  { slotKey: 'clip', kind: 'video' }, { slotKey: 'song', kind: 'audio' },
] as const;
const FILES = { 'image-input': 'imageUrl', 'video-input': 'videoUrl', 'audio-input': 'audioUrl' } as const;

const SHOTS = {
  'nothing of the person\'s': {},
  'a reference picture': { referenceImageSlotKeys: ['hero'] },
  'a start frame': { startSlotKey: 'before' },
  'a start and an end frame': { startSlotKey: 'before', endSlotKey: 'after' },
  'an end frame alone': { endSlotKey: 'after' },
  'two frames, a reference and a song': { startSlotKey: 'before', endSlotKey: 'after', referenceImageSlotKeys: ['hero'], referenceAudioSlotKeys: ['song'] },
  'a start frame and a song': { startSlotKey: 'before', referenceAudioSlotKeys: ['song'] },
  'two references, a clip and a song': { referenceImageSlotKeys: ['hero', 'product'], referenceVideoSlotKeys: ['clip'], referenceAudioSlotKeys: ['song'] },
  'a clip alone': { referenceVideoSlotKeys: ['clip'] },
  'a song alone': { referenceAudioSlotKeys: ['song'] },
} satisfies Record<string, Partial<AssistantShotSlots>>;

/** The shot as the assistant draws it, each of the person's files and the still already there. */
function draw(shot: Partial<AssistantShotSlots>, { video = 'kling-3.0-video', image = 'nano-banana-pro' } = {}) {
  const blueprint = sanitizeWorkflowAssistantBlueprint({
    assetSlots: SLOTS.map((slot) => ({ ...slot, label: slot.slotKey, purpose: slot.slotKey, required: true })),
    shots: [{ shotKey: 'one', title: 'One', purpose: '', beat: '', visualPrompt: 'A still.', videoPrompt: 'It moves.', motionPrompt: 'It moves.', duration: 12, startSlotKey: null, endSlotKey: null, referenceImageSlotKeys: [], referenceVideoSlotKeys: [], referenceAudioSlotKeys: [], ...structuredClone(shot) as object }],
    deliveryPlan: { primaryModel: video as never, stillImageModel: image as never, motionModel: 'kling-3.0', aspectRatio: '9:16' },
  }, { latestUserMessage: 'Build it.' });
  const { proposedGraph } = createWorkflowAssistantGraphProposal({
    currentGraph: normalizeWorkflowGraph({ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }), blueprint,
  });
  const graph: WorkflowCanvasGraph = {
    ...proposedGraph,
    nodes: proposedGraph.nodes.map((node) => {
      if (node.type in FILES) {
        const file = { [FILES[node.type as keyof typeof FILES]]: `https://cdn.example.com/${node.data.slotKey}` };
        return { ...node, data: { ...node.data, ...file, ...(node.type === 'video-input' ? { durationSeconds: 5 } : {}) } } as WorkflowCanvasNode;
      }
      if (node.type === 'image-generate') return { ...node, data: { ...node.data, runState: { ...node.data.runState, status: 'succeeded', outputUrl: 'https://cdn.example.com/still.jpg' } } } as WorkflowCanvasNode;
      return node;
    }),
  };
  const step = (type: 'video-generate' | 'image-generate') => {
    const node = graph.nodes.find((candidate) => candidate.type === type)!;
    const inputs = graph.edges.filter((edge) => edge.target === node.id && edge.targetHandle !== 'prompt').map((edge) => {
      const source = graph.nodes.find((candidate) => candidate.id === edge.source)!;
      return `${source.data.slotKey ?? 'the still'} as ${edge.targetHandle}`;
    });
    return { node, inputs };
  };
  return { graph, video: step('video-generate'), still: step('image-generate') };
}

/** Why the step would not run, in the canvas's words and then the price's. */
function refusals({ graph, video: { node } }: ReturnType<typeof draw>): string[] {
  const { issues, unsupportedFeatureNotes } = inspectWorkflowNodeCapabilities(graph, node);
  const said = [...issues.map(({ message }) => message), ...unsupportedFeatureNotes.filter((note) => note.includes('left out'))];
  if (said.length > 0) return said;
  const plan = planWorkflowStepPrice(graph, node);
  if (plan.kind !== 'quote') return [`no price: ${plan.kind}`];
  try {
    quoteGenerationModel({ ...plan.input, catalogRevision: null }, { catalog, operations });
    return [];
  } catch (error) {
    return [(error as Error).message];
  }
}

describe('what the assistant connects to a shot\'s video step', () => {
  describe.each(Object.entries(SHOTS))('a shot with %s', (_what, shot) => {
    it.each(idsOf('video'))('runs on %s', (video) => {
      expect(refusals(draw(shot, { video }))).toEqual([]);
    });
  });

  const PAIR = SHOTS['a start and an end frame'];
  const EVERYTHING = SHOTS['two references, a clip and a song'];
  it.each([
    ['keeps a start and an end frame as they are', 'kling-3.0-video', PAIR, ['before as start-frame', 'after as end-frame']],
    ['keeps the pair and leaves out what cannot go beside it', 'happywan', SHOTS['two frames, a reference and a song'], ['before as start-frame', 'after as end-frame']],
    ['sends the pair as references to the Seedance 2 family', 'seedance-2-mini', PAIR, ['before as image-reference', 'after as image-reference']],
    ['sends the pair as references where only a start frame fits', 'pixverse-v7', PAIR, ['before as image-reference', 'after as image-reference']],
    ['starts on the first picture where nothing else fits', 'kling-3.0-turbo', PAIR, ['before as start-frame']],
    ['sends a picture as a reference to a model with no frames', 'muse-video-2.0', SHOTS['a start frame'], ['before as image-reference']],
    ['starts on a reference picture where a model takes none', 'kling-4.5-preview', SHOTS['a reference picture'], ['hero as start-frame']],
    ['opens on the still before an end frame', 'kling-4.5-preview', SHOTS['an end frame alone'], ['the still as start-frame', 'after as end-frame']],
    ['sends pictures, clips and tracks to a model that takes all three', 'magi-2', EVERYTHING, ['hero as image-reference', 'product as image-reference', 'clip as reference-video', 'song as reference-audio']],
    ['leaves out the clip a model does not take', 'happywan-prime', EVERYTHING, ['hero as image-reference', 'product as image-reference', 'song as reference-audio']],
    ['leaves out clips and tracks where a model takes pictures alone', 'kling-4.0', EVERYTHING, ['hero as image-reference', 'product as image-reference']],
    ['keeps the start frame beside references where the model does', 'grok-imagine-video-1.5', { startSlotKey: 'before', referenceImageSlotKeys: ['hero'] }, ['before as start-frame', 'hero as image-reference']],
    ['puts the still beside a song that may not go alone', 'minimax-h3', SHOTS['a song alone'], ['the still as image-reference', 'song as reference-audio']],
    ['starts a model that never runs from text alone on the still', 'hailuo-2.3', {}, ['the still as start-frame']],
    ['connects nothing to a model that runs from text', 'kling-3.0-video', {}, []],
  ] as const)('%s: %s', (_what, video, shot, inputs) => {
    expect(draw(shot, { video }).video.inputs).toEqual(inputs);
  });

  it('fills no more than the count a model\'s references share, the clip before the pictures', () => {
    const { inputs } = assistantVideoInputs({ model: 'gemini-omni-video', mode: 'std' }, {
      startSlotKey: null, endSlotKey: null, referenceImageSlotKeys: [...'abcdefgh'], referenceVideoSlotKeys: ['clip'], referenceAudioSlotKeys: ['song'],
    });
    // Seven in all, a clip counting as two, and no track.
    expect(inputs.map(({ slotKey }) => slotKey)).toEqual(['a', 'b', 'c', 'd', 'e', 'clip']);
  });
});

describe('what the assistant connects to a shot\'s still', () => {
  it.each(idsOf('image'))('no more pictures than %s takes', (image) => {
    const { graph, still: { node } } = draw(SHOTS['two frames, a reference and a song'], { image });
    expect(inspectWorkflowNodeCapabilities(graph, node).issues).toEqual([]);
  });

  it('each picture once, and none on a model that takes none', () => {
    expect(draw({ startSlotKey: 'hero', referenceImageSlotKeys: ['hero', 'product'] }).still.inputs)
      .toEqual(['hero as image-reference', 'product as image-reference']);
    expect(draw(SHOTS['a reference picture'], { image: 'z-image' }).still.inputs).toEqual([]);
  });
});
