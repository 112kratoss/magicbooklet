import { describe, expect, it } from 'vitest';
import {
  createNodeRunState,
  createStarterGraph,
  createTemplateReadyStarterGraph,
  createTemplateVersionSnapshotGraph,
  createWorkflowGraphHash,
  createWorkflowNode,
  duplicateWorkflowSelection,
  getExecutionOrder,
  getWorkflowAncestorPath,
  getResolvedWorkflowImageReferences,
  getWorkflowPromptMentionCandidates,
  getPromptEnhancementTargets,
  inspectWorkflowNodeCapabilities,
  inspectWorkflowNodeDependencies,
  mergeWorkflowCanvasGraph,
  normalizeNodeData,
  normalizeWorkflowGraph,
  resolveNodeInputs,
  serializeWorkflowGraph,
  validateWorkflowConnectionForGraph,
  validateWorkflowConnection,
  validateWorkflowTemplateAuthoringGraph,
  getResolvedWorkflowSubjects,
  type ImageInputNodeData,
  type VideoGenerateNodeData,
  type WorkflowCanvasEdge,
} from '@/lib/workflow-canvas';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import { getVideoInputAffordances } from '@/lib/generation-model-affordances';
import { VIDEO_RUN_DURATION_CAPS } from '@/lib/video-run-duration-caps';

function createImageReferenceGraph(count: number, model: 'nano-banana-2' | 'nano-banana-pro' | 'gpt-image-2' = 'nano-banana-2') {
  const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
  const imageInputs = Array.from({ length: count }, (_, index) => createWorkflowNode('image-input', { x: 0, y: index * 80 }));

  return normalizeWorkflowGraph({
    nodes: [
      {
        ...imageNode,
        data: normalizeNodeData('image-generate', {
          ...imageNode.data,
          model,
        }),
      },
      ...imageInputs.map((inputNode, index) => ({
        ...inputNode,
        data: {
          ...inputNode.data,
          imageUrl: `https://example.com/ref-${index}.png`,
        },
      })),
    ],
    edges: imageInputs.map((inputNode, index) => ({
      id: `image-ref-${index}`,
      source: inputNode.id,
      target: imageNode.id,
      sourceHandle: 'image',
      targetHandle: 'image-reference',
    })),
  });
}

describe('workflow canvas helpers', () => {
  it('validates supported handle pairings', () => {
    expect(validateWorkflowConnection('text', 'prompt')).toBe(true);
    expect(validateWorkflowConnection('image', 'image-reference')).toBe(true);
    expect(validateWorkflowConnection('image', 'reference-image')).toBe(true);
    expect(validateWorkflowConnection('video', 'reference-video')).toBe(true);
    expect(validateWorkflowConnection('audio', 'reference-audio')).toBe(true);
    expect(validateWorkflowConnection('video', 'prompt')).toBe(false);
  });

  it('resolves prompt and media inputs from incoming edges', () => {
    const graph = createStarterGraph();
    const videoNode = graph.nodes.find((node) => node.type === 'video-generate');
    expect(videoNode).toBeDefined();
    const resolved = resolveNodeInputs(graph, videoNode!.id);
    expect(resolved.prompt).toContain('UGC creator');
    expect(resolved.imageReferences).toEqual([]);
    expect(resolved.startFrameUrl).toBeNull();
  });

  it('treats legacy video reference-image edges as start-frame inputs', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-input', { x: 0, y: 140 });
    const videoNode = createWorkflowNode('video-generate', { x: 260, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...imageNode,
          data: {
            ...imageNode.data,
            imageUrl: 'https://example.com/start-frame.jpg',
          },
        },
        videoNode,
      ],
      edges: [
        { id: 'prompt-video', source: promptNode.id, target: videoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'legacy-frame', source: imageNode.id, target: videoNode.id, sourceHandle: 'image', targetHandle: 'reference-image' },
      ],
    });

    const resolved = resolveNodeInputs(graph, videoNode.id);
    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, videoNode);

    expect(resolved.startFrameUrl).toBe('https://example.com/start-frame.jpg');
    expect(resolved.imageReferences).toEqual([]);
    expect(capabilityValidation.startFrameCount).toBe(1);
  });

  it('derives downstream execution order', () => {
    const graph = createStarterGraph();
    const promptNode = graph.nodes.find((node) => node.type === 'text-input');
    const order = getExecutionOrder(graph, promptNode!.id, 'branch');
    expect(order.length).toBeGreaterThan(1);
  });

  it('resolves supported prompt enhancement targets from downstream media branches', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 180 });

    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, imageNode, videoNode],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-video', source: promptNode.id, target: videoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    expect(getPromptEnhancementTargets(graph, promptNode.id)).toEqual([
      {
        nodeId: imageNode.id,
        nodeType: 'image-generate',
        medium: 'image',
        depth: 1,
      },
      {
        nodeId: videoNode.id,
        nodeType: 'video-generate',
        medium: 'video',
        depth: 1,
      },
    ]);
  });

  it('offers voiceover and sound-effect branches as audio enhancement targets', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const voiceoverNode = createWorkflowNode('voiceover-generate', { x: 240, y: 0 });
    const sfxNode = createWorkflowNode('sound-effects-generate', { x: 240, y: 120 });
    // Music has no enhancement playbook and dialogue mode ignores connected
    // prompt text at run time — neither should surface as a target.
    const musicNode = createWorkflowNode('music-generate', { x: 240, y: 240 });
    const dialogueNode = createWorkflowNode('voiceover-generate', { x: 240, y: 360 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        voiceoverNode,
        sfxNode,
        musicNode,
        {
          ...dialogueNode,
          data: normalizeNodeData('voiceover-generate', {
            ...dialogueNode.data,
            model: 'text-to-dialogue-v3',
          }),
        },
      ],
      edges: [
        { id: 'prompt-voice', source: promptNode.id, target: voiceoverNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-sfx', source: promptNode.id, target: sfxNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-music', source: promptNode.id, target: musicNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-dialogue', source: promptNode.id, target: dialogueNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    const targets = getPromptEnhancementTargets(graph, promptNode.id);
    expect(targets.map((target) => [target.nodeType, target.medium]).sort()).toEqual([
      ['sound-effects-generate', 'audio'],
      ['voiceover-generate', 'audio'],
    ]);
    expect(targets.some((target) => target.nodeId === dialogueNode.id)).toBe(false);
  });

  it('skips multi-shot video nodes when resolving prompt enhancement targets', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...videoNode,
          data: normalizeNodeData('video-generate', {
            ...videoNode.data,
            isMultiShot: true,
          }),
        },
      ],
      edges: [
        { id: 'prompt-video', source: promptNode.id, target: videoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    expect(getPromptEnhancementTargets(graph, promptNode.id)).toEqual([]);
  });

  it('ignores supported media nodes that are not reachable from the selected prompt node', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const disconnectedVideoNode = createWorkflowNode('video-generate', { x: 240, y: 180 });

    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, imageNode, disconnectedVideoNode],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    expect(getPromptEnhancementTargets(graph, promptNode.id)).toEqual([
      {
        nodeId: imageNode.id,
        nodeType: 'image-generate',
        medium: 'image',
        depth: 1,
      },
    ]);
  });

  it('returns handled prompt-mention candidates from reachable image branches', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 120 });
    const videoSource = createWorkflowNode('image-input', { x: 0, y: 240 });
    const imageNode = createWorkflowNode('image-generate', { x: 260, y: 0 });
    const videoNode = createWorkflowNode('video-generate', { x: 260, y: 220 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...imageSource,
          data: {
            ...imageSource.data,
            title: 'Hero Bottle',
            imageUrl: 'https://example.com/image-ref.png',
            referenceHandle: '@hero',
          },
        },
        {
          ...videoSource,
          data: {
            ...videoSource.data,
            title: 'Hero Performer',
            imageUrl: 'https://example.com/video-ref.png',
            referenceHandle: '@hero',
          },
        },
        {
          ...imageNode,
          data: normalizeNodeData('image-generate', {
            ...imageNode.data,
            title: 'Poster Still',
          }),
        },
        {
          ...videoNode,
          data: normalizeNodeData('video-generate', {
            ...videoNode.data,
            title: 'Launch Video',
            model: 'seedance-1.5-pro',
          }),
        },
      ],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-video', source: promptNode.id, target: videoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'image-ref', source: imageSource.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
        { id: 'video-ref', source: videoSource.id, target: videoNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    expect(getWorkflowPromptMentionCandidates(graph, promptNode.id)).toEqual([
      {
        handle: '@hero',
        displayName: 'Hero Bottle',
        branchLabels: ['Poster Still (Nano Banana 2.0)'],
        sourceCount: 1,
      },
    ]);
  });

  it('excludes frame-mode and multi-shot video branches from prompt mention candidates', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 120 });
    const startFrameSource = createWorkflowNode('image-input', { x: 0, y: 240 });
    const multiShotSource = createWorkflowNode('image-input', { x: 0, y: 360 });
    const frameVideoNode = createWorkflowNode('video-generate', { x: 260, y: 0 });
    const multiShotVideoNode = createWorkflowNode('video-generate', { x: 260, y: 220 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...imageSource,
          data: {
            ...imageSource.data,
            title: 'Ignored Performer',
            imageUrl: 'https://example.com/ignored-ref.png',
            referenceHandle: '@frame_actor',
          },
        },
        {
          ...startFrameSource,
          data: {
            ...startFrameSource.data,
            title: 'Opening Frame',
            imageUrl: 'https://example.com/frame.png',
          },
        },
        {
          ...multiShotSource,
          data: {
            ...multiShotSource.data,
            title: 'Multi Shot Talent',
            imageUrl: 'https://example.com/multi-shot.png',
            referenceHandle: '@multi_actor',
          },
        },
        {
          ...frameVideoNode,
          data: normalizeNodeData('video-generate', {
            ...frameVideoNode.data,
            title: 'Frame Video',
          }),
        },
        {
          ...multiShotVideoNode,
          data: normalizeNodeData('video-generate', {
            ...multiShotVideoNode.data,
            title: 'Multi Shot Video',
            isMultiShot: true,
          }),
        },
      ],
      edges: [
        { id: 'prompt-frame-video', source: promptNode.id, target: frameVideoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-multi-video', source: promptNode.id, target: multiShotVideoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'frame-video-ref', source: imageSource.id, target: frameVideoNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
        { id: 'frame-video-start', source: startFrameSource.id, target: frameVideoNode.id, sourceHandle: 'image', targetHandle: 'start-frame' },
        { id: 'multi-shot-ref', source: multiShotSource.id, target: multiShotVideoNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    expect(getWorkflowPromptMentionCandidates(graph, promptNode.id)).toEqual([]);
  });

  it('keeps join nodes after every reachable upstream branch', () => {
    const start = createWorkflowNode('text-input', { x: 0, y: 0 });
    const left = createWorkflowNode('image-generate', { x: 0, y: 120 });
    const right = createWorkflowNode('video-generate', { x: 0, y: 240 });
    const join = createWorkflowNode('motion-generate', { x: 260, y: 180 });

    const graph = normalizeWorkflowGraph({
      nodes: [start, left, right, join],
      edges: [
        { id: 's-l', source: start.id, target: left.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 's-r', source: start.id, target: right.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'l-j', source: left.id, target: join.id, sourceHandle: 'image', targetHandle: 'reference-image' },
        { id: 'r-j', source: right.id, target: join.id, sourceHandle: 'video', targetHandle: 'reference-video' },
      ],
    });

    const order = getExecutionOrder(graph, start.id, 'branch');
    expect(order.indexOf(join.id)).toBeGreaterThan(order.indexOf(left.id));
    expect(order.indexOf(join.id)).toBeGreaterThan(order.indexOf(right.id));
  });

  it('normalizes malformed graph payloads', () => {
    const orphanNode = createWorkflowNode('note', { x: 10, y: 20 });
    const graph = normalizeWorkflowGraph({
      nodes: [{ ...orphanNode, type: 'note', position: { x: 12, y: 24 } }],
      edges: [{ id: 'bad', source: 'a', target: '' }],
    });
    expect(graph.nodes).toHaveLength(1);
    expect(graph.edges).toHaveLength(0);
  });

  it('serializes client-save graphs without run state or view-only decoration', () => {
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...createWorkflowNode('text-input', { x: 10, y: 20 }),
          selected: true,
          width: 320,
          data: {
            ...createWorkflowNode('text-input', { x: 10, y: 20 }).data,
            runState: createNodeRunState({ status: 'succeeded', outputUrl: 'https://example.com/output.jpg' }),
          },
        },
      ],
      edges: [
        {
          id: 'edge-1',
          source: 'a',
          target: 'b',
          sourceHandle: 'text',
          targetHandle: 'prompt',
          selected: true,
          animated: true,
          interactionWidth: 42,
          style: { stroke: '#fff' },
        },
      ],
    });

    const serialized = serializeWorkflowGraph(graph, { mode: 'client-save' });

    expect(serialized.nodes[0].data).not.toHaveProperty('runState');
    expect(serialized.nodes[0]).not.toHaveProperty('selected');
    expect(serialized.nodes[0]).not.toHaveProperty('width');
    expect(serialized.edges[0]).toEqual({
      id: 'edge-1',
      source: 'a',
      target: 'b',
      sourceHandle: 'text',
      targetHandle: 'prompt',
    });
  });

  it('preserves Seedance asset metadata in storage saves and strips source urls from share exports', () => {
    const imageInput = createWorkflowNode('image-input', { x: 0, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageInput,
          data: {
            ...imageInput.data,
            imageUrl: 'https://example.com/image.jpg',
            storagePath: 'generated_images/user/image.jpg',
            seedanceAsset: {
              assetId: 'asset-123',
              assetType: 'Image',
              status: 'active',
              sourceUrl: 'https://example.com/image.jpg',
              error: null,
              lastCheckedAt: '2026-04-01T00:00:00.000Z',
            },
          },
        },
      ],
      edges: [],
    });

    const storageSerialized = serializeWorkflowGraph(graph);
    const shareSerialized = serializeWorkflowGraph(graph, { mode: 'share-export' });

    expect(storageSerialized.nodes[0].data).toMatchObject({
      seedanceAsset: expect.objectContaining({
        assetId: 'asset-123',
        status: 'active',
        sourceUrl: 'https://example.com/image.jpg',
      }),
    });
    expect(shareSerialized.nodes[0].data).toMatchObject({
      seedanceAsset: expect.objectContaining({
        assetId: 'asset-123',
        status: 'active',
        sourceUrl: null,
      }),
    });
  });

  it('ignores selection-only changes in the client-save graph hash', () => {
    const baseGraph = createStarterGraph();
    const selectedGraph = normalizeWorkflowGraph({
      ...baseGraph,
      nodes: baseGraph.nodes.map((node, index) => ({ ...node, selected: index === 0 })),
      edges: baseGraph.edges.map((edge, index) => ({
        ...edge,
        selected: index === 0,
        animated: true,
        interactionWidth: 48,
        style: { stroke: '#22c55e' },
      })),
    });

    expect(createWorkflowGraphHash(baseGraph, { mode: 'client-save' })).toBe(
      createWorkflowGraphHash(selectedGraph, { mode: 'client-save' })
    );
  });

  it('resolves audio inputs from incoming edges', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const audioNode = createWorkflowNode('audio-input', { x: 0, y: 120 });
    const videoNode = createWorkflowNode('video-generate', { x: 260, y: 0 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        { ...audioNode, data: { ...audioNode.data, audioUrl: 'https://example.com/track.mp3' } },
        videoNode,
      ],
      edges: [
        { id: 'p', source: promptNode.id, target: videoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'a', source: audioNode.id, target: videoNode.id, sourceHandle: 'audio', targetHandle: 'reference-audio' },
      ],
    });

    const resolved = resolveNodeInputs(graph, videoNode.id);
    expect(resolved.audioUrls).toEqual(['https://example.com/track.mp3']);
  });

  it('keeps Seedance 2 reference media as references instead of frames', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-input', { x: 0, y: 120 });
    const videoNode = createWorkflowNode('video-input', { x: 0, y: 240 });
    const audioNode = createWorkflowNode('audio-input', { x: 0, y: 360 });
    const seedanceNode = createWorkflowNode('video-generate', { x: 260, y: 0 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...imageNode,
          data: {
            ...imageNode.data,
            imageUrl: 'https://example.com/reference.jpg',
            seedanceAsset: {
              ...(imageNode.data as ImageInputNodeData).seedanceAsset,
              assetId: 'asset-image',
              status: 'active',
              sourceUrl: 'https://example.com/reference.jpg',
              lastCheckedAt: '2026-04-01T00:00:00.000Z',
            },
          },
        },
        {
          ...videoNode,
          data: {
            ...videoNode.data,
            videoUrl: 'https://example.com/reference.mp4',
            durationSeconds: 6,
          },
        },
        {
          ...audioNode,
          data: {
            ...audioNode.data,
            audioUrl: 'https://example.com/reference.mp3',
          },
        },
        {
          ...seedanceNode,
          data: normalizeNodeData('video-generate', {
            ...seedanceNode.data,
            model: 'seedance-2',
          }),
        },
      ],
      edges: [
        { id: 'prompt-video', source: promptNode.id, target: seedanceNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'image-ref', source: imageNode.id, target: seedanceNode.id, sourceHandle: 'image', targetHandle: 'reference-image' },
        { id: 'video-ref', source: videoNode.id, target: seedanceNode.id, sourceHandle: 'video', targetHandle: 'reference-video' },
        { id: 'audio-ref', source: audioNode.id, target: seedanceNode.id, sourceHandle: 'audio', targetHandle: 'reference-audio' },
      ],
    });

    const resolved = resolveNodeInputs(graph, seedanceNode.id);
    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, seedanceNode);

    expect(resolved.imageReferences).toHaveLength(1);
    expect(resolved.startFrameUrl).toBeNull();
    expect(resolved.videoUrls).toEqual(['https://example.com/reference.mp4']);
    expect(resolved.audioUrls).toEqual(['https://example.com/reference.mp3']);
    expect(capabilityValidation.referenceImageCount).toBe(1);
    expect(capabilityValidation.referenceVideoCount).toBe(1);
    expect(capabilityValidation.referenceAudioCount).toBe(1);
  });

  it('migrates legacy audio models to current workflow defaults', () => {
    const voiceover = normalizeNodeData('voiceover-generate', {
      model: 'voiceover-v1',
      voice: 'Narrator',
      language: 'en',
    } as never);
    const soundFx = normalizeNodeData('sound-effects-generate', {
      model: 'sfx-v1',
      duration: 7,
      loop: true,
    } as never);

    expect(voiceover.model).toBe('text-to-speech-turbo-2-5');
    expect((voiceover as typeof voiceover & { languageCode: string }).languageCode).toBe('en');
    expect(soundFx.model).toBe('sound-effect-v2');
  });

  it('normalizes image-generator settings against the selected model', () => {
    const image = normalizeNodeData('image-generate', {
      model: 'nano-banana-pro',
      aspectRatio: '1:4',
      resolution: '8K',
      outputFormat: 'webp',
      googleSearch: true,
    } as never);

    expect(image.model).toBe('nano-banana-pro');
    expect(image.aspectRatio).toBe('9:16');
    expect(image.resolution).toBe('1K');
    expect(image.outputFormat).toBe('jpg');
    expect(image.googleSearch).toBe(false);
  });

  it('normalizes GPT Image 2 resolution constraints against aspect ratio', () => {
    const autoImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: 'auto',
      resolution: '4K',
      outputFormat: 'png',
      googleSearch: true,
    } as never);
    const squareImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '1:1',
      resolution: '4K',
    } as never);
    const portraitImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '4:5',
      resolution: '4K',
    } as never);
    const landscapeImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '16:9',
      resolution: '4K',
    } as never);
    const portraitAt2K = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '4:5',
      resolution: '2K',
    } as never);
    const tallImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '9:21',
      resolution: '4K',
    } as never);

    expect(autoImage.resolution).toBe('1K');
    expect(autoImage.outputFormat).toBe('jpg');
    expect(autoImage.googleSearch).toBe(false);
    expect(squareImage.resolution).toBe('1K');
    // Kie renders 5:4 and 4:5 at 1K or 4K, and 3:1, 1:3 and 9:21 at 1K only
    // (kie-resolution-rules-2026-12-16.md); every other ratio keeps the full ladder.
    expect(portraitImage.resolution).toBe('4K');
    expect(portraitAt2K.resolution).toBe('1K');
    expect(tallImage.resolution).toBe('1K');
    expect(landscapeImage.resolution).toBe('4K');
  });

  it('enforces Nano Banana 2 image-reference limits and blocks extra connections', () => {
    // Kie's image_input takes 14 (read 2026-12-26; 10 from 2026-10-20 until then).
    const graph = createImageReferenceGraph(14, 'nano-banana-2');
    const imageNode = graph.nodes.find((node) => node.type === 'image-generate');
    const extraInput = createWorkflowNode('image-input', { x: 0, y: 1280 });
    const graphWithExtraInput = normalizeWorkflowGraph({
      nodes: [...graph.nodes, extraInput],
      edges: graph.edges,
    });

    expect(imageNode).toBeDefined();
    expect(inspectWorkflowNodeCapabilities(graph, imageNode!)).toMatchObject({
      isValid: true,
      referenceImageCount: 14,
      referenceImageLimit: 14,
    });

    const validation = validateWorkflowConnectionForGraph({
      graph: graphWithExtraInput,
      sourceNodeId: extraInput.id,
      sourceHandle: 'image',
      targetNodeId: imageNode!.id,
      targetHandle: 'image-reference',
    });

    expect(validation.valid).toBe(false);
    expect(validation.message).toMatch(/up to 14 total image references/i);
  });

  it('enforces GPT Image 2 image-reference limits', () => {
    const graph = createImageReferenceGraph(16, 'gpt-image-2');
    const imageNode = graph.nodes.find((node) => node.type === 'image-generate');
    const extraInput = createWorkflowNode('image-input', { x: 0, y: 1360 });
    const graphWithExtraInput = normalizeWorkflowGraph({
      nodes: [...graph.nodes, extraInput],
      edges: graph.edges,
    });

    expect(imageNode).toBeDefined();
    expect(inspectWorkflowNodeCapabilities(graph, imageNode!)).toMatchObject({
      isValid: true,
      referenceImageCount: 16,
      referenceImageLimit: 16,
    });

    const validation = validateWorkflowConnectionForGraph({
      graph: graphWithExtraInput,
      sourceNodeId: extraInput.id,
      sourceHandle: 'image',
      targetNodeId: imageNode!.id,
      targetHandle: 'image-reference',
    });
    expect(validation.valid).toBe(false);
    expect(validation.message).toMatch(/up to 16 total image references/i);
  });

  it('creates default graph-sourced element bindings and resolves connected element inputs', () => {
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageSource,
          data: {
            ...imageSource.data,
            title: 'Hero Product',
            imageUrl: 'https://example.com/hero.png',
          },
        },
        imageNode,
      ],
      edges: [
        {
          id: 'element-edge',
          source: imageSource.id,
          target: imageNode.id,
          sourceHandle: 'image',
          targetHandle: 'element-image',
        },
      ],
    });

    const normalizedImageNode = graph.nodes.find((node) => node.id === imageNode.id);
    const resolved = resolveNodeInputs(graph, imageNode.id);

    expect((normalizedImageNode?.data as { referenceBindings?: Array<{ edgeId: string; handle: string | null }> }).referenceBindings).toEqual([
      { edgeId: 'element-edge', handle: '@hero_product' },
    ]);
    expect(resolved.imageReferences).toEqual([
      expect.objectContaining({
        edgeId: 'element-edge',
        sourceNodeId: imageSource.id,
        sourceTitle: 'Hero Product',
        url: 'https://example.com/hero.png',
      }),
    ]);
  });

  it('prefers source-owned handles over legacy target-owned bindings for connected refs', () => {
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageSource,
          data: normalizeNodeData('image-input', {
            ...imageSource.data,
            title: 'Hero Bottle',
            imageUrl: 'https://example.com/hero.png',
            referenceHandle: '@hero',
          }),
        },
        {
          ...imageNode,
          data: normalizeNodeData('image-generate', {
            ...imageNode.data,
            referenceBindings: [{ edgeId: 'image-ref', handle: '@legacy_hero' }],
          }),
        },
      ],
      edges: [
        {
          id: 'image-ref',
          source: imageSource.id,
          target: imageNode.id,
          sourceHandle: 'image',
          targetHandle: 'image-reference',
        },
      ],
    });

    expect(getResolvedWorkflowImageReferences(graph, imageNode.id)).toEqual([
      expect.objectContaining({
        edgeId: 'image-ref',
        handle: '@hero',
        handleSource: 'source',
      }),
    ]);
  });

  it('falls back to legacy target-owned bindings when the source has no handle yet', () => {
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageSource,
          data: normalizeNodeData('image-input', {
            ...imageSource.data,
            title: 'Hero Bottle',
            imageUrl: 'https://example.com/hero.png',
          }),
        },
        {
          ...imageNode,
          data: normalizeNodeData('image-generate', {
            ...imageNode.data,
            referenceBindings: [{ edgeId: 'image-ref', handle: '@legacy_hero' }],
          }),
        },
      ],
      edges: [
        {
          id: 'image-ref',
          source: imageSource.id,
          target: imageNode.id,
          sourceHandle: 'image',
          targetHandle: 'image-reference',
        },
      ],
    });

    expect(getResolvedWorkflowImageReferences(graph, imageNode.id)).toEqual([
      expect.objectContaining({
        edgeId: 'image-ref',
        handle: '@legacy_hero',
        handleSource: 'legacy-binding',
      }),
    ]);
  });

  it('uses source-owned handles from upstream image-generator outputs too', () => {
    const upstreamImageNode = createWorkflowNode('image-generate', { x: 0, y: 0 });
    const downstreamImageNode = createWorkflowNode('image-generate', { x: 260, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...upstreamImageNode,
          data: normalizeNodeData('image-generate', {
            ...upstreamImageNode.data,
            title: 'Styled Bottle',
            referenceHandle: '@styled_bottle',
            runState: createNodeRunState({
              status: 'succeeded',
              outputUrl: 'https://example.com/styled-bottle.png',
            }),
          }),
        },
        downstreamImageNode,
      ],
      edges: [
        {
          id: 'upstream-ref',
          source: upstreamImageNode.id,
          target: downstreamImageNode.id,
          sourceHandle: 'image',
          targetHandle: 'image-reference',
        },
      ],
    });

    expect(getResolvedWorkflowImageReferences(graph, downstreamImageNode.id)).toEqual([
      expect.objectContaining({
        edgeId: 'upstream-ref',
        handle: '@styled_bottle',
        handleSource: 'source',
        displayName: 'Styled Bottle',
      }),
    ]);
  });

  it('preserves image-reference edges after a model switch but blocks runs when the new limit is exceeded', () => {
    const graph = createImageReferenceGraph(9, 'nano-banana-pro');
    const imageNode = graph.nodes.find((node) => node.type === 'image-generate');

    expect(imageNode).toBeDefined();

    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, imageNode!);
    expect(capabilityValidation.isValid).toBe(false);
    expect(capabilityValidation.referenceImageCount).toBe(9);
    expect(capabilityValidation.referenceImageLimit).toBe(8);
    expect(capabilityValidation.issues[0]?.message).toMatch(/up to 8 total image references/i);

    const dependencyState = inspectWorkflowNodeDependencies(graph, imageNode!);
    expect(dependencyState.kind).toBe('blocked');
    expect(dependencyState.message).toMatch(/remove extra references/i);
  });

  it('validates prompt handles against connected source-owned reference handles', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const sourceImage = createWorkflowNode('image-input', { x: 0, y: 120 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...promptNode,
          data: {
            ...promptNode.data,
            text: 'Use @hero in the scene.',
          },
        },
        {
          ...sourceImage,
          data: {
            ...sourceImage.data,
            title: 'Hero',
            imageUrl: 'https://example.com/hero.png',
            referenceHandle: '@hero',
          },
        },
        imageNode,
      ],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'image-ref', source: sourceImage.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, graph.nodes.find((node) => node.id === imageNode.id)!);
    expect(capabilityValidation.isValid).toBe(true);
    expect(capabilityValidation.namedElementCount).toBe(1);
  });

  it('flags duplicate source-owned handles only on the affected generator node', () => {
    const firstImage = createWorkflowNode('image-input', { x: 0, y: 0 });
    const secondImage = createWorkflowNode('image-input', { x: 0, y: 140 });
    const imageNode = createWorkflowNode('image-generate', { x: 260, y: 0 });
    const unrelatedImageNode = createWorkflowNode('image-generate', { x: 260, y: 220 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...firstImage,
          data: normalizeNodeData('image-input', {
            ...firstImage.data,
            imageUrl: 'https://example.com/hero-a.png',
            referenceHandle: '@hero',
          }),
        },
        {
          ...secondImage,
          data: normalizeNodeData('image-input', {
            ...secondImage.data,
            imageUrl: 'https://example.com/hero-b.png',
            referenceHandle: '@hero',
          }),
        },
        imageNode,
        unrelatedImageNode,
      ],
      edges: [
        { id: 'image-ref-1', source: firstImage.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
        { id: 'image-ref-2', source: secondImage.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
        { id: 'image-ref-3', source: firstImage.id, target: unrelatedImageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    expect(inspectWorkflowNodeCapabilities(graph, imageNode).issues.map((issue) => issue.code)).toContain('duplicate-element-handles');
    expect(inspectWorkflowNodeCapabilities(graph, unrelatedImageNode).issues.map((issue) => issue.code)).not.toContain('duplicate-element-handles');
  });

  it('gates image-reference connections on the model capability, not a family list', () => {
    // The default video node is Kling 3.0 Cinematic, which genuinely takes no reusable
    // image references — so the connection is refused with the model's own reason.
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const sourceImage = createWorkflowNode('image-input', { x: 0, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [videoNode, sourceImage],
      edges: [],
    });

    const validation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: sourceImage.id,
      sourceHandle: 'image',
      targetNodeId: videoNode.id,
      targetHandle: 'image-reference',
    });

    expect(validation.valid).toBe(false);
    expect(validation.message).toMatch(/not available for Kling/i);
  });

  it('allows image-reference connections on non-Seedance models that publish capacity', () => {
    // wan-2.7 and minimax-h3 both declare reusable image references; the old
    // Seedance-only gate rejected them in the canvas while the create page accepted
    // them. On the canvas this holds in single-shot only: a canvas run refuses image
    // references in multi-shot on every model, kling-o3 included (test below).
    for (const model of ['wan-2.7', 'kling-o3', 'minimax-h3'] as const) {
      const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
      // Spreading the node data widens it across the whole WorkflowNodeData union, so
      // narrow back to the video-generate member before assigning.
      videoNode.data = {
        ...(videoNode.data as VideoGenerateNodeData),
        model,
      } satisfies VideoGenerateNodeData;
      const sourceImage = createWorkflowNode('image-input', { x: 0, y: 0 });
      const graph = normalizeWorkflowGraph({
        nodes: [videoNode, sourceImage],
        edges: [],
      });

      const validation = validateWorkflowConnectionForGraph({
        graph,
        sourceNodeId: sourceImage.id,
        sourceHandle: 'image',
        targetNodeId: videoNode.id,
        targetHandle: 'image-reference',
      });

      expect(validation.valid, model).toBe(true);
    }
  });

  it('refuses an image reference on a multi-shot step, Kling O3 included, as a canvas run would', () => {
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    videoNode.data = {
      ...(videoNode.data as VideoGenerateNodeData),
      model: 'kling-o3',
      isMultiShot: true,
    } satisfies VideoGenerateNodeData;
    const sourceImage = createWorkflowNode('image-input', { x: 0, y: 0 });
    const graph = normalizeWorkflowGraph({ nodes: [videoNode, sourceImage], edges: [] });

    const validation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: sourceImage.id,
      sourceHandle: 'image',
      targetNodeId: videoNode.id,
      targetHandle: 'image-reference',
    });
    expect(validation.valid).toBe(false);
    expect(validation.message).toMatch(/multi-shot/i);

    // The run's own check, which the drop now agrees with.
    const connected = normalizeWorkflowGraph({
      nodes: [videoNode, sourceImage],
      edges: [{ id: 'o3-ref', source: sourceImage.id, target: videoNode.id, sourceHandle: 'image', targetHandle: 'image-reference' }],
    });
    const inspected = inspectWorkflowNodeCapabilities(connected, connected.nodes.find((node) => node.id === videoNode.id)!);
    expect(inspected.issues.map((issue) => issue.code)).toContain('unsupported-elements-mode');
  });

  it('counts clips as references, with the model\'s own clip limit, on every model that takes them', () => {
    const inspect = (model: VideoGenerateNodeData['model']) => {
      const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
      videoNode.data = { ...(videoNode.data as VideoGenerateNodeData), model } satisfies VideoGenerateNodeData;
      const clip = createWorkflowNode('video-input', { x: 0, y: 0 });
      const graph = normalizeWorkflowGraph({
        nodes: [videoNode, clip],
        edges: [{ id: 'clip', source: clip.id, target: videoNode.id, sourceHandle: 'video', targetHandle: 'reference-video' }],
      });
      return inspectWorkflowNodeCapabilities(graph, graph.nodes.find((node) => node.id === videoNode.id)!);
    };

    // A Wan 2.7 step given only a clip is sent as a references run, so it reads as one.
    expect(inspect('wan-2.7')).toMatchObject({ activeReferenceMode: 'references', referenceVideoCount: 1, referenceVideoLimit: 5 });
    expect(inspect('seedance-2-5')).toMatchObject({ activeReferenceMode: 'references', referenceVideoLimit: 10 });
    expect(inspect('seedance-2')).toMatchObject({ referenceVideoLimit: 3 });
    // Kling 3.0's clips are named elements, which its start sends on a frames run: the quote
    // reads the step as frames (workflowVideoStepQuoteFacts), and so does its check.
    expect(inspect('kling-3.0-video')).toMatchObject({ activeReferenceMode: 'frames', referenceVideoLimit: 3 });
    // A model that takes no clips does not send one, so a leftover clip does not make it a references run.
    expect(inspect('hailuo-2.3')).toMatchObject({ activeReferenceMode: null, referenceVideoLimit: null });
  });

  it('still allows start and end frame connections on workflow video nodes', () => {
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const startImage = createWorkflowNode('image-input', { x: 0, y: 0 });
    const endImage = createWorkflowNode('image-input', { x: 0, y: 120 });
    const graph = normalizeWorkflowGraph({
      nodes: [videoNode, startImage, endImage],
      edges: [
        {
          id: 'video-start',
          source: startImage.id,
          target: videoNode.id,
          sourceHandle: 'image',
          targetHandle: 'start-frame',
        },
      ],
    });

    const endFrameValidation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: endImage.id,
      sourceHandle: 'image',
      targetNodeId: videoNode.id,
      targetHandle: 'end-frame',
    });

    expect(endFrameValidation.valid).toBe(true);
  });

  it('blocks image runs when a connected named-element source has no output yet', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const upstreamImage = createWorkflowNode('image-generate', { x: 0, y: 160 });
    const targetImage = createWorkflowNode('image-generate', { x: 260, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...promptNode,
          data: {
            ...promptNode.data,
            text: 'Use @hero in the scene.',
          },
        },
        {
          ...upstreamImage,
          data: {
            ...upstreamImage.data,
            title: 'Hero',
          },
        },
        targetImage,
      ],
      edges: [
        { id: 'prompt-target', source: promptNode.id, target: targetImage.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'element-edge', source: upstreamImage.id, target: targetImage.id, sourceHandle: 'image', targetHandle: 'element-image' },
      ],
    });

    const dependencyState = inspectWorkflowNodeDependencies(graph, graph.nodes.find((node) => node.id === targetImage.id)!);
    expect(dependencyState.kind).toBe('blocked');
    expect(dependencyState.message).toMatch(/does not have an image output yet/i);
  });

  it.each([
    ['waits for a reference still being made', 'processing', { kind: 'queued', message: 'Hero is still generating.' }],
    ['waits for a reference still in line', 'queued', { kind: 'queued', message: 'Hero is still generating.' }],
    ['stops on a reference that failed', 'failed', { kind: 'blocked', message: expect.stringMatching(/does not have an image output yet/i) }],
  ] as const)('%s, on a picture step and on a video step', (_what, status, state) => {
    const prompt = createWorkflowNode('text-input', { x: 0, y: 0 });
    const hero = createWorkflowNode('image-generate', { x: 0, y: 160 });
    for (const [type, settings] of [['image-generate', {}], ['video-generate', { model: 'minimax-h3' }]] as const) {
      const step = createWorkflowNode(type, { x: 260, y: 0 });
      const graph = normalizeWorkflowGraph({
        nodes: [
          { ...prompt, data: { ...prompt.data, text: 'The hero walks on.' } },
          { ...hero, data: { ...hero.data, title: 'Hero', runState: { ...hero.data.runState, status } } },
          { ...step, data: { ...step.data, ...settings } } as typeof step,
        ],
        edges: [
          { id: 'prompt', source: prompt.id, target: step.id, sourceHandle: 'text', targetHandle: 'prompt' },
          { id: 'hero', source: hero.id, target: step.id, sourceHandle: 'image', targetHandle: 'image-reference' },
        ],
      });
      expect(inspectWorkflowNodeDependencies(graph, graph.nodes.find((node) => node.id === step.id)!), type).toEqual(state);
    }
  });

  it('rejects extra reference image and video connections on motion nodes', () => {
    const motionNode = createWorkflowNode('motion-generate', { x: 240, y: 0 });
    const firstImage = createWorkflowNode('image-input', { x: 0, y: 0 });
    const secondImage = createWorkflowNode('image-input', { x: 0, y: 120 });
    const firstVideo = createWorkflowNode('video-input', { x: 0, y: 240 });
    const secondVideo = createWorkflowNode('video-input', { x: 0, y: 360 });
    const graph = normalizeWorkflowGraph({
      nodes: [motionNode, firstImage, secondImage, firstVideo, secondVideo],
      edges: [
        {
          id: 'motion-image-1',
          source: firstImage.id,
          target: motionNode.id,
          sourceHandle: 'image',
          targetHandle: 'reference-image',
        },
        {
          id: 'motion-video-1',
          source: firstVideo.id,
          target: motionNode.id,
          sourceHandle: 'video',
          targetHandle: 'reference-video',
        },
      ],
    });

    const imageValidation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: secondImage.id,
      sourceHandle: 'image',
      targetNodeId: motionNode.id,
      targetHandle: 'reference-image',
    });
    const videoValidation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: secondVideo.id,
      sourceHandle: 'video',
      targetNodeId: motionNode.id,
      targetHandle: 'reference-video',
    });

    expect(imageValidation.valid).toBe(false);
    expect(imageValidation.message).toMatch(/exactly 1 reference image/i);
    expect(videoValidation.valid).toBe(false);
    expect(videoValidation.message).toMatch(/exactly 1 reference video/i);
  });

  it('allows Kling 3.0 video nodes to connect named reference videos', () => {
    const klingNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const firstVideo = createWorkflowNode('video-input', { x: 0, y: 0 });
    const secondVideo = createWorkflowNode('video-input', { x: 0, y: 120 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...klingNode,
          data: normalizeNodeData('video-generate', {
            ...klingNode.data,
            model: 'kling-3.0-video',
          }),
        },
        {
          ...firstVideo,
          data: normalizeNodeData('video-input', {
            ...firstVideo.data,
            videoUrl: 'https://cdn.example.com/reference-1.mp4',
          }),
        },
        secondVideo,
      ],
      edges: [
        {
          id: 'kling-video-1',
          source: firstVideo.id,
          target: klingNode.id,
          sourceHandle: 'video',
          targetHandle: 'reference-video',
        },
      ],
    });

    const validation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: secondVideo.id,
      sourceHandle: 'video',
      targetNodeId: klingNode.id,
      targetHandle: 'reference-video',
    });
    const resolvedKlingNode = graph.nodes.find((node) => node.id === klingNode.id)!;
    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, resolvedKlingNode);

    expect(validation.valid).toBe(true);
    expect(capabilityValidation.isValid).toBe(true);
    expect(capabilityValidation.referenceVideoLimit).toBe(3);
    expect(capabilityValidation.referenceVideoCount).toBe(1);
  });

  it('enforces the Kling 3.0 video reference cap and blocks reference audio', () => {
    const klingNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const videoInputs = Array.from({ length: 4 }, (_, index) => createWorkflowNode('video-input', { x: 0, y: index * 120 }));
    const audioInput = createWorkflowNode('audio-input', { x: 0, y: 520 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...klingNode,
          data: normalizeNodeData('video-generate', {
            ...klingNode.data,
            model: 'kling-3.0-video',
          }),
        },
        ...videoInputs,
        audioInput,
      ],
      edges: videoInputs.slice(0, 3).map((videoInput, index) => ({
        id: `kling-video-${index + 1}`,
        source: videoInput.id,
        target: klingNode.id,
        sourceHandle: 'video',
        targetHandle: 'reference-video',
      })),
    });

    const extraVideoValidation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: videoInputs[3]!.id,
      sourceHandle: 'video',
      targetNodeId: klingNode.id,
      targetHandle: 'reference-video',
    });
    const audioValidation = validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: audioInput.id,
      sourceHandle: 'audio',
      targetNodeId: klingNode.id,
      targetHandle: 'reference-audio',
    });
    const overLimitGraph = normalizeWorkflowGraph({
      ...graph,
      edges: [
        ...graph.edges,
        {
          id: 'kling-video-4',
          source: videoInputs[3]!.id,
          target: klingNode.id,
          sourceHandle: 'video',
          targetHandle: 'reference-video',
        },
      ],
    });
    const overLimitNode = overLimitGraph.nodes.find((node) => node.id === klingNode.id)!;
    const capabilityValidation = inspectWorkflowNodeCapabilities(overLimitGraph, overLimitNode);

    expect(extraVideoValidation.valid).toBe(false);
    expect(extraVideoValidation.message).toMatch(/up to 3 reference videos/i);
    expect(audioValidation.valid).toBe(false);
    expect(audioValidation.message).toMatch(/audio/i);
    expect(capabilityValidation.isValid).toBe(false);
    expect(capabilityValidation.issues[0]?.code).toBe('too-many-reference-videos');
  });

  it('accepts Kling multi-shot prompts that mention connected video handles', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const klingNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const videoInput = createWorkflowNode('video-input', { x: 0, y: 160 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...klingNode,
          data: normalizeNodeData('video-generate', {
            ...klingNode.data,
            model: 'kling-3.0-video',
            isMultiShot: true,
            multiPrompts: [
              { id: 'shot-1', prompt: 'Start with @motion_ref crossing frame.', duration: 3 },
              { id: 'shot-2', prompt: 'Follow @motion_ref into a close-up.', duration: 4 },
            ],
          }),
        },
        {
          ...videoInput,
          data: normalizeNodeData('video-input', {
            ...videoInput.data,
            title: 'Motion ref',
            videoUrl: 'https://cdn.example.com/motion-ref.mp4',
          }),
        },
      ],
      edges: [
        { id: 'prompt-kling', source: promptNode.id, target: klingNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'kling-video-1', source: videoInput.id, target: klingNode.id, sourceHandle: 'video', targetHandle: 'reference-video' },
      ],
    });
    const resolvedKlingNode = graph.nodes.find((node) => node.id === klingNode.id)!;
    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, resolvedKlingNode);

    expect(capabilityValidation.isValid).toBe(true);
    expect(capabilityValidation.issues).toEqual([]);
  });

  it('blocks motion runs when a connected reference video exceeds the model duration limit', () => {
    const motionNode = createWorkflowNode('motion-generate', { x: 240, y: 0 });
    const imageNode = createWorkflowNode('image-input', { x: 0, y: 0 });
    const longVideoNode = createWorkflowNode('video-input', { x: 0, y: 160 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        motionNode,
        imageNode,
        {
          ...longVideoNode,
          data: normalizeNodeData('video-input', {
            ...longVideoNode.data,
            durationSeconds: 31,
          }),
        },
      ],
      edges: [
        {
          id: 'motion-image-1',
          source: imageNode.id,
          target: motionNode.id,
          sourceHandle: 'image',
          targetHandle: 'reference-image',
        },
        {
          id: 'motion-video-1',
          source: longVideoNode.id,
          target: motionNode.id,
          sourceHandle: 'video',
          targetHandle: 'reference-video',
        },
      ],
    });
    const resolvedMotionNode = graph.nodes.find((node) => node.id === motionNode.id);

    expect(resolvedMotionNode).toBeDefined();

    const capabilityValidation = inspectWorkflowNodeCapabilities(graph, resolvedMotionNode!);
    expect(capabilityValidation.isValid).toBe(false);
    expect(capabilityValidation.referenceVideoDurationLimitSeconds).toBe(30);
    expect(capabilityValidation.issues[0]?.code).toBe('reference-video-too-long');

    const dependencyState = inspectWorkflowNodeDependencies(graph, resolvedMotionNode!);
    expect(dependencyState.kind).toBe('blocked');
    expect(dependencyState.message).toMatch(/30s motion-control limit/i);
  });

  it('normalizes video-generator settings per model constraints', () => {
    const seedance = normalizeNodeData('video-generate', {
      model: 'seedance-1.5-pro',
      aspectRatio: '1:4',
      duration: 5,
      mode: 'std',
      sound: true,
      resolution: '4K',
      fixedLens: true,
    } as never);
    const seedance2 = normalizeNodeData('video-generate', {
      model: 'seedance-2',
      aspectRatio: '1:4',
      duration: 2,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
    } as never);
    const seedance2Fast = normalizeNodeData('video-generate', {
      model: 'seedance-2-fast',
      aspectRatio: '2:3',
      duration: 30,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
    } as never);
    const kling = normalizeNodeData('video-generate', {
      model: 'kling-3.0-video',
      duration: 20,
      resolution: '1080p',
      fixedLens: true,
    } as never);
    const veo = normalizeNodeData('video-generate', {
      model: 'veo-3.1',
      duration: 12,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
      mode: 'pro',
    } as never);

    expect(seedance.aspectRatio).toBe('9:16');
    expect(seedance.duration).toBe(4);
    expect(seedance.mode).toBe('');
    expect(seedance.resolution).toBe('480p');
    expect(seedance.sound).toBe(true);
    expect(seedance.fixedLens).toBe(true);

    expect(seedance2.aspectRatio).toBe('9:16');
    expect(seedance2.duration).toBe(4);
    expect(seedance2.resolution).toBe('1080p');
    expect(seedance2.sound).toBe(true);
    expect(seedance2.fixedLens).toBe(false);

    expect(seedance2Fast.aspectRatio).toBe('9:16');
    expect(seedance2Fast.duration).toBe(15);
    expect(seedance2Fast.resolution).toBe('480p');
    expect(seedance2Fast.sound).toBe(true);
    expect(seedance2Fast.fixedLens).toBe(false);

    expect(kling.duration).toBe(15);
    expect(kling.resolution).toBe('');
    expect(kling.fixedLens).toBe(false);

    expect(veo.duration).toBe(8);
    expect(veo.mode).toBe('veo3_lite');
    expect(veo.sound).toBe(false);
    expect(veo.resolution).toBe('1080p');
    expect(veo.fixedLens).toBe(false);
  });

  it('preserves dialogue turns on voiceover nodes', () => {
    const node = normalizeNodeData('voiceover-generate', {
      model: 'text-to-dialogue-v3',
      dialogueTurns: [
        { id: '1', voice: 'Rachel', text: 'First line' },
        { id: '2', voice: 'Adam', text: 'Second line' },
      ],
    } as never);

    expect(node.model).toBe('text-to-dialogue-v3');
    expect((node as typeof node & { dialogueTurns: Array<{ text: string }> }).dialogueTurns).toHaveLength(2);
    expect((node as typeof node & { dialogueTurns: Array<{ text: string }> }).dialogueTurns[1].text).toBe('Second line');
  });

  it('duplicates a selected subgraph with fresh ids and offset positions', () => {
    const start = createWorkflowNode('text-input', { x: 100, y: 120 });
    const image = createWorkflowNode('image-generate', { x: 340, y: 120 });
    const graph = normalizeWorkflowGraph({
      nodes: [start, image],
      edges: [
        { id: 'start-image', source: start.id, target: image.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    const result = duplicateWorkflowSelection(graph, [start.id, image.id], { x: 48, y: 64 });

    expect(result.duplicatedNodes).toHaveLength(2);
    expect(result.duplicatedEdges).toHaveLength(1);
    expect(result.nodeIdMap[start.id]).not.toBe(start.id);
    expect(result.nodeIdMap[image.id]).not.toBe(image.id);
    expect(result.duplicatedNodes[0].position).toEqual({
      x: graph.nodes[0].position.x + 48,
      y: graph.nodes[0].position.y + 64,
    });
    expect(result.duplicatedEdges[0].source).toBe(result.nodeIdMap[start.id]);
    expect(result.duplicatedEdges[0].target).toBe(result.nodeIdMap[image.id]);
  });

  it('duplicates only edges fully contained in the selected node set', () => {
    const start = createWorkflowNode('text-input', { x: 0, y: 0 });
    const image = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const video = createWorkflowNode('video-generate', { x: 480, y: 0 });

    const graph = normalizeWorkflowGraph({
      nodes: [start, image, video],
      edges: [
        { id: 'start-image', source: start.id, target: image.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'image-video', source: image.id, target: video.id, sourceHandle: 'image', targetHandle: 'reference-image' },
      ],
    });

    const result = duplicateWorkflowSelection(graph, [start.id, image.id]);

    expect(result.duplicatedNodes).toHaveLength(2);
    expect(result.duplicatedEdges).toHaveLength(1);
    expect(result.duplicatedEdges[0].source).toBe(result.nodeIdMap[start.id]);
    expect(result.duplicatedEdges[0].target).toBe(result.nodeIdMap[image.id]);
  });

  it('remaps graph-sourced element bindings when duplicating a selected subgraph', () => {
    const sourceImage = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...sourceImage,
          data: {
            ...sourceImage.data,
            title: 'Hero Product',
            imageUrl: 'https://example.com/hero.png',
          },
        },
        imageNode,
      ],
      edges: [
        {
          id: 'element-edge',
          source: sourceImage.id,
          target: imageNode.id,
          sourceHandle: 'image',
          targetHandle: 'element-image',
        },
      ],
    });

    const result = duplicateWorkflowSelection(graph, [sourceImage.id, imageNode.id]);
    const duplicatedImageNode = result.duplicatedNodes.find((node) => node.type === 'image-generate');

    expect(duplicatedImageNode?.data).toMatchObject({
      referenceBindings: [
        {
          edgeId: result.duplicatedEdges[0]?.id,
          handle: '@hero_product',
        },
      ],
    });
    expect(duplicatedImageNode?.data).not.toMatchObject({
      referenceBindings: [
        {
          edgeId: 'element-edge',
        },
      ],
    });
  });

  it('resets transient run state while preserving uploaded asset references on duplicates', () => {
    const imageInput = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageOutput = createWorkflowNode('image-generate', { x: 240, y: 0 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageInput,
          data: {
            ...imageInput.data,
            imageUrl: 'https://example.com/reference.jpg',
            storagePath: 'generated_images/user/reference.jpg',
            runState: {
              ...imageInput.data.runState,
              status: 'succeeded',
              outputUrl: 'https://example.com/preview.jpg',
            },
          },
        },
        {
          ...imageOutput,
          data: {
            ...imageOutput.data,
            runState: {
              ...imageOutput.data.runState,
              status: 'succeeded',
              generationId: 'gen-123',
              outputUrl: 'https://example.com/output.jpg',
              error: 'Old error',
              cost: 42,
              updatedAt: '2026-03-22T12:00:00.000Z',
            },
          },
        },
      ],
      edges: [],
    });

    const result = duplicateWorkflowSelection(graph, [imageInput.id, imageOutput.id]);
    const duplicatedInput = result.duplicatedNodes.find((node) => node.type === 'image-input');
    const duplicatedOutput = result.duplicatedNodes.find((node) => node.type === 'image-generate');

    expect(duplicatedInput?.data).toMatchObject({
      imageUrl: 'https://example.com/reference.jpg',
      storagePath: 'generated_images/user/reference.jpg',
      runState: {
        status: 'idle',
        outputUrl: null,
      },
    });
    expect(duplicatedOutput?.data.runState).toEqual({
      status: 'idle',
      generationId: null,
      outputUrl: null,
      error: null,
      cost: null,
      updatedAt: null,
    });
  });

  it('merges stored run state into incoming graph saves', () => {
    const existingStart = createWorkflowNode('text-input', { x: 0, y: 0 });
    const existingOutput = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const existingGraph = normalizeWorkflowGraph({
      nodes: [
        existingStart,
        {
          ...existingOutput,
          data: {
            ...existingOutput.data,
            title: 'Existing output',
            runState: createNodeRunState({
              status: 'succeeded',
              generationId: 'gen-123',
              outputUrl: 'https://example.com/existing.jpg',
            }),
          },
        },
      ],
      edges: [],
    });

    const newNode = createWorkflowNode('video-generate', { x: 480, y: 0 });
    const incomingGraph = normalizeWorkflowGraph({
      nodes: [
        {
          ...existingOutput,
          data: {
            ...existingOutput.data,
            title: 'Updated title',
            runState: createNodeRunState({ status: 'failed' }),
          },
        },
        newNode,
      ],
      edges: [],
    });

    const mergedGraph = normalizeWorkflowGraph(mergeWorkflowCanvasGraph(existingGraph, incomingGraph) as never);
    const preservedNode = mergedGraph.nodes.find((node) => node.id === existingOutput.id);
    const insertedNode = mergedGraph.nodes.find((node) => node.id === newNode.id);

    expect(mergedGraph.nodes.find((node) => node.id === existingStart.id)).toBeUndefined();
    expect(preservedNode?.data.title).toBe('Updated title');
    expect(preservedNode?.data.runState).toMatchObject({
      status: 'succeeded',
      generationId: 'gen-123',
      outputUrl: 'https://example.com/existing.jpg',
    });
    expect(insertedNode?.data.runState).toEqual(createNodeRunState());
  });
});

describe('workflow template graph helpers', () => {
  it('creates a publish-ready transformation graph with consumer inputs and approval checkpoints', () => {
    const graph = createTemplateReadyStarterGraph();
    const output = graph.nodes.find((node) => node.type === 'video-generate');
    const validation = validateWorkflowTemplateAuthoringGraph({
      graph,
      outputNodeId: output?.id,
    });

    expect(graph.version).toBe(2);
    expect(graph.nodes.filter((node) => node.type === 'approval-gate')).toHaveLength(2);
    expect(validation.valid).toBe(true);
    expect(validation.outputKind).toBe('video');
    expect(validation.inputSlots.map((slot) => slot.key)).toEqual(['person', 'vehicle']);
  });

  it('keeps only the selected output ancestry and excludes disconnected canvas notes', () => {
    const graph = createTemplateReadyStarterGraph();
    const output = graph.nodes.find((node) => node.type === 'video-generate');
    const disconnected = createWorkflowNode('note', { x: 1800, y: 800 });
    const graphWithNote = normalizeWorkflowGraph({
      ...graph,
      nodes: [...graph.nodes, disconnected],
    });

    const path = getWorkflowAncestorPath(graphWithNote, output?.id);
    const snapshot = createTemplateVersionSnapshotGraph(graphWithNote, output?.id);

    expect(path.nodeIds).toContain(output?.id);
    expect(path.nodeIds).not.toContain(disconnected.id);
    expect(snapshot.nodes.some((node) => node.id === disconnected.id)).toBe(false);
  });

  it('strips consumer media while retaining only durable fixed-asset paths for the server compiler', () => {
    const consumer = createWorkflowNode('image-input', { x: 0, y: 0 });
    const fixed = createWorkflowNode('video-input', { x: 0, y: 180 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...consumer,
          data: normalizeNodeData('image-input', {
            ...consumer.data,
            imageUrl: 'https://example.com/consumer.jpg',
            storagePath: 'generated_images/user/consumer.jpg',
            templateInput: {
              mode: 'consumer',
              key: 'person',
              label: 'Your photo',
              guidance: 'Use a clear photo.',
              required: true,
            },
          }),
        },
        {
          ...fixed,
          data: normalizeNodeData('video-input', {
            ...fixed.data,
            videoUrl: 'https://example.com/fixed.mp4',
            storagePath: 'generated_videos/user/fixed.mp4',
            templateInput: {
              mode: 'fixed',
              key: '',
              label: 'Fixed video',
              guidance: '',
              required: true,
            },
          }),
        },
      ],
      edges: [],
    });

    const snapshot = createTemplateVersionSnapshotGraph(graph);
    const consumerData = snapshot.nodes.find((node) => node.id === consumer.id)?.data;
    const fixedData = snapshot.nodes.find((node) => node.id === fixed.id)?.data;

    expect(consumerData).toMatchObject({ imageUrl: null, storagePath: null });
    expect(fixedData).toMatchObject({ videoUrl: null, storagePath: 'generated_videos/user/fixed.mp4' });
    expect(consumerData).not.toHaveProperty('runState');
    expect(fixedData).not.toHaveProperty('runState');
  });

  it('enforces typed approval inputs and rejects connections that introduce cycles', () => {
    const image = createWorkflowNode('image-generate', { x: 0, y: 0 });
    const approval = createWorkflowNode('approval-gate', { x: 260, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [image, approval],
      edges: [{
        id: 'image-approval',
        source: image.id,
        target: approval.id,
        sourceHandle: 'image',
        targetHandle: 'image',
      }],
    });

    expect(validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: image.id,
      sourceHandle: 'image',
      targetNodeId: approval.id,
      targetHandle: 'video',
    })).toMatchObject({ valid: false });

    expect(validateWorkflowConnectionForGraph({
      graph,
      sourceNodeId: approval.id,
      sourceHandle: 'image',
      targetNodeId: image.id,
      targetHandle: 'image-reference',
    })).toMatchObject({ valid: false, message: expect.stringMatching(/cycle/i) });
  });
});

describe('a video step takes the frames its model takes, one side at a time', () => {
  type Kind = 'start-frame' | 'end-frame' | 'image-reference' | 'reference-video' | 'reference-audio';
  const SOURCE: Record<Kind, { type: 'image-input' | 'video-input' | 'audio-input'; handle: 'image' | 'video' | 'audio' }> = {
    'start-frame': { type: 'image-input', handle: 'image' },
    'end-frame': { type: 'image-input', handle: 'image' },
    'image-reference': { type: 'image-input', handle: 'image' },
    'reference-video': { type: 'video-input', handle: 'video' },
    'reference-audio': { type: 'audio-input', handle: 'audio' },
  };

  /** A video step with each given kind already connected from an uploaded source. */
  function stepWith(model: string, kinds: Kind[], settings: Partial<VideoGenerateNodeData> = {}, clipSeconds = 4) {
    const step = createWorkflowNode('video-generate', { x: 480, y: 0 });
    step.data = normalizeNodeData('video-generate', { ...step.data, model, ...settings } as never);
    const sources = kinds.map((kind, index) => {
      const source = createWorkflowNode(SOURCE[kind].type, { x: 0, y: index * 120 });
      const url = `https://example.com/${kind}-${index}`;
      source.data = {
        ...source.data,
        ...(SOURCE[kind].type === 'image-input' ? { imageUrl: url } : SOURCE[kind].type === 'video-input' ? { videoUrl: url, durationSeconds: clipSeconds } : { audioUrl: url }),
      } as never;
      return source;
    });
    const graph = normalizeWorkflowGraph({
      nodes: [step, ...sources],
      edges: kinds.map((kind, index) => ({
        id: `${kind}-${index}`,
        source: sources[index].id,
        target: step.id,
        sourceHandle: SOURCE[kind].handle,
        targetHandle: kind,
      })),
    });
    return { graph, step: graph.nodes.find((node) => node.id === step.id)! };
  }

  function drop(model: string, held: Kind[], kind: Kind, settings: Partial<VideoGenerateNodeData> = {}) {
    const { graph, step } = stepWith(model, held, settings);
    const source = createWorkflowNode(SOURCE[kind].type, { x: -200, y: 0 });
    return validateWorkflowConnectionForGraph({
      graph: { ...graph, nodes: [...graph.nodes, source] },
      sourceNodeId: source.id,
      sourceHandle: SOURCE[kind].handle,
      targetNodeId: step.id,
      targetHandle: kind,
    });
  }

  function issueCodes(model: string, held: Kind[], settings: Partial<VideoGenerateNodeData> = {}, clipSeconds = 4) {
    const { graph, step } = stepWith(model, held, settings, clipSeconds);
    return inspectWorkflowNodeCapabilities(graph, step).issues.map((issue) => issue.code);
  }

  const START_ONLY = ['kling-3.0-turbo', 'happyhorse-1.1', 'hailuo-2.3', 'kling-o3', 'pixverse-v6-max', 'vidu-q4', 'kling-4.0-flash'];

  it('gives the Seedance 2 family the frame pair its start sends, as a frames run', () => {
    for (const model of ['seedance-2', 'seedance-2-fast', 'seedance-2-mini', 'seedance-2-5']) {
      expect(drop(model, [], 'start-frame'), model).toMatchObject({ valid: true });
      expect(drop(model, ['start-frame'], 'end-frame'), model).toMatchObject({ valid: true });

      const { graph, step } = stepWith(model, ['start-frame', 'end-frame']);
      const inspected = inspectWorkflowNodeCapabilities(graph, step);
      expect(inspected.issues, model).toEqual([]);
      expect(inspected.activeReferenceMode, model).toBe('frames');
      expect(resolveNodeInputs(graph, step.id)).toMatchObject({
        startFrameUrl: 'https://example.com/start-frame-0',
        endFrameUrl: 'https://example.com/end-frame-1',
        imageReferences: [],
      });
    }
  });

  it('refuses an end frame on the seven models whose start takes a start frame only', () => {
    for (const model of START_ONLY) {
      expect(drop(model, [], 'start-frame'), model).toMatchObject({ valid: true });
      expect(drop(model, ['start-frame'], 'end-frame'), model)
        .toMatchObject({ valid: false, message: expect.stringMatching(/takes a start frame only/) });
      // A step saved before the rule still holds its end edge: the run check names it.
      expect(issueCodes(model, ['start-frame', 'end-frame']), model).toContain('end-frame-not-supported');
    }
  });

  it('gives Gemini Omni Video no frames, which it has no slot for', () => {
    expect(drop('gemini-omni-video', [], 'start-frame'))
      .toMatchObject({ valid: false, message: expect.stringMatching(/takes no frames/) });
    expect(drop('gemini-omni-video', [], 'end-frame'))
      .toMatchObject({ valid: false, message: expect.stringMatching(/takes no frames/) });
    expect(drop('gemini-omni-video', [], 'image-reference')).toMatchObject({ valid: true });
    // A start frame saved on it before the frames followed each model is left out of the run,
    // as its start has always left it out: said in a note, not refused, so a canvas or a
    // published template that runs today keeps running.
    const { graph, step } = stepWith('gemini-omni-video', ['start-frame'], { resolution: '720p' });
    const inspected = inspectWorkflowNodeCapabilities(graph, step);
    expect(inspected.issues).toEqual([]);
    expect(inspected.unsupportedFeatureNotes).toContainEqual(expect.stringMatching(/start frame is left out of the run/));
  });

  it('reads a Kling 3.0 step with frames and a named clip as a frames run, as its quote does', () => {
    const { graph, step } = stepWith('kling-3.0-video', ['start-frame', 'end-frame', 'reference-video']);
    const inspected = inspectWorkflowNodeCapabilities(graph, step);
    expect(inspected.activeReferenceMode).toBe('frames');
    expect(inspected.issues.map((issue) => issue.code)).not.toContain('frame-element-conflict');
    // A multi-shot run sends no references, whatever it holds.
    const multiShot = stepWith('kling-3.0-video', ['start-frame', 'reference-video'], { isMultiShot: true });
    expect(inspectWorkflowNodeCapabilities(multiShot.graph, multiShot.step).activeReferenceMode).toBe('frames');
  });

  it('never tells a Kling 3.0 step to remove its frames for a @handle it does not know', () => {
    const { graph, step } = stepWith('kling-3.0-video', ['start-frame']);
    const text = createWorkflowNode('text-input', { x: -400, y: 0 });
    text.data = normalizeNodeData('text-input', { ...text.data, text: 'A dancer spins toward @ghost' } as never);
    const withPrompt = normalizeWorkflowGraph({
      nodes: [...graph.nodes, text],
      edges: [...graph.edges, { id: 'prompt', source: text.id, target: step.id, sourceHandle: 'text', targetHandle: 'prompt' }],
    });
    const issue = inspectWorkflowNodeCapabilities(withPrompt, withPrompt.nodes.find((node) => node.id === step.id)!)
      .issues.find((candidate) => candidate.code === 'unknown-element-handles');
    expect(issue?.message).toMatch(/@ghost/);
    expect(issue?.message).not.toMatch(/Remove the frame connections/);
  });

  it('counts clips and tracks as the runner sends them, and names a track on a model that takes clips alone', () => {
    // Gemini Omni 1.1 Flash takes one clip and no audio; a track left from another model is
    // sent with the step all the same (workflowVideoStepSendsReferenceMedia), and refused.
    const { graph, step } = stepWith('gemini-omni-1.1-flash', ['reference-audio'], { resolution: '720p' });
    const inspected = inspectWorkflowNodeCapabilities(graph, step);
    expect(inspected.activeReferenceMode).toBe('references');
    expect(inspected.issues).toContainEqual(expect.objectContaining({
      code: 'too-many-reference-audios',
      message: expect.stringMatching(/takes no reference audio/),
    }));
    // Beside a start frame it makes a references run the frame cannot join.
    expect(issueCodes('gemini-omni-1.1-flash', ['start-frame', 'reference-audio'], { resolution: '720p' })).toContain('frame-element-conflict');
  });

  it('keeps frames and references apart, as the start sends one side', () => {
    // Pictures, clips and tracks are references; a frame beside them is refused at the drop either way round.
    expect(drop('seedance-2', ['start-frame'], 'image-reference'))
      .toMatchObject({ valid: false, message: expect.stringMatching(/Remove it before adding references/) });
    expect(drop('seedance-2', ['end-frame'], 'reference-video')).toMatchObject({ valid: false });
    expect(drop('seedance-2', ['start-frame'], 'reference-audio')).toMatchObject({ valid: false });
    expect(drop('seedance-2', ['reference-video'], 'start-frame'))
      .toMatchObject({ valid: false, message: expect.stringMatching(/already has references/) });
    expect(drop('minimax-h3', ['reference-audio'], 'end-frame')).toMatchObject({ valid: false });
    // A step saved holding both is named before it runs: the start would leave the frames out.
    expect(issueCodes('seedance-2', ['start-frame', 'reference-video'])).toContain('frame-element-conflict');
    expect(issueCodes('wan-3.0', ['end-frame', 'image-reference'])).toContain('frame-element-conflict');
  });

  it('lets Wan 2.7 and Grok Imagine Video 1.5 keep a start frame beside their references, never an end frame', () => {
    for (const model of ['wan-2.7', 'grok-imagine-video-1.5']) {
      expect(drop(model, ['image-reference'], 'start-frame'), model).toMatchObject({ valid: true });
      expect(drop(model, ['start-frame'], 'image-reference'), model).toMatchObject({ valid: true });
      expect(issueCodes(model, ['start-frame', 'image-reference']), model).toEqual([]);
      expect(drop(model, ['image-reference'], 'end-frame'), model)
        .toMatchObject({ valid: false, message: expect.stringMatching(/keeps only a start frame beside references/) });
      expect(drop(model, ['start-frame', 'end-frame'], 'image-reference'), model)
        .toMatchObject({ valid: false, message: expect.stringMatching(/Remove the end frame/) });
      expect(issueCodes(model, ['start-frame', 'end-frame', 'image-reference']), model).toContain('frame-element-conflict');
    }
    // Wan 2.7's start frame also stays beside a clip.
    expect(drop('wan-2.7', ['reference-video'], 'start-frame')).toMatchObject({ valid: true });
  });

  it('keeps Kling 3.0 video elements beside its frames, which its start sends together', () => {
    expect(drop('kling-3.0-video', ['start-frame', 'end-frame'], 'reference-video')).toMatchObject({ valid: true });
    expect(drop('kling-3.0-video', ['reference-video'], 'start-frame')).toMatchObject({ valid: true });
    expect(issueCodes('kling-3.0-video', ['start-frame', 'end-frame', 'reference-video'])).not.toContain('frame-element-conflict');
  });

  it('names an end frame with no start frame, which the start refuses on every model but MiniMax H3', () => {
    expect(issueCodes('seedance-2', ['end-frame'])).toContain('end-frame-needs-start');
    expect(issueCodes('veo-3.1', ['end-frame'])).toContain('end-frame-needs-start');
    expect(issueCodes('minimax-h3', ['end-frame'])).not.toContain('end-frame-needs-start');
  });

  it('still gives a multi-shot step its optional start frame and no end frame', () => {
    expect(drop('kling-o3', [], 'start-frame', { isMultiShot: true })).toMatchObject({ valid: true });
    expect(drop('kling-3.0-video', ['start-frame'], 'end-frame', { isMultiShot: true }))
      .toMatchObject({ valid: false, message: expect.stringMatching(/multi-shot/) });
  });

  describe('says before the run what the start would refuse', () => {
    it('asks Hailuo 2.3 for its start image, and Vidu Q4 for a start frame or a picture', () => {
      expect(issueCodes('hailuo-2.3', [], { resolution: '768P' })).toContain('start-frame-required');
      expect(issueCodes('hailuo-2.3', ['start-frame'], { resolution: '768P' })).not.toContain('start-frame-required');
      const vidu = stepWith('vidu-q4', []);
      expect(inspectWorkflowNodeCapabilities(vidu.graph, vidu.step).issues).toContainEqual(expect.objectContaining({
        code: 'start-frame-required',
        message: expect.stringMatching(/needs a start frame or a reference picture/),
      }));
      expect(issueCodes('vidu-q4', ['image-reference'])).not.toContain('start-frame-required');
      expect(issueCodes('vidu-q4', ['start-frame'])).not.toContain('start-frame-required');
      // A model with a text run needs neither.
      expect(issueCodes('seedance-2', [])).not.toContain('start-frame-required');
    });

    it('counts the references a model shares out, as the quote counts them', () => {
      // Wan 2.7: five in all, its start frame apart.
      expect(issueCodes('wan-2.7', ['image-reference', 'image-reference', 'image-reference', 'reference-video', 'reference-audio']))
        .not.toContain('too-many-references');
      expect(issueCodes('wan-2.7', ['start-frame', 'image-reference', 'image-reference', 'image-reference', 'reference-video', 'reference-audio']))
        .not.toContain('too-many-references');
      expect(issueCodes('wan-2.7', ['image-reference', 'image-reference', 'image-reference', 'reference-video', 'reference-video', 'reference-audio']))
        .toContain('too-many-references');
      // Gemini Omni 1.1 Flash: seven slots, a clip taking two.
      const five = Array<Kind>(5).fill('image-reference');
      expect(issueCodes('gemini-omni-1.1-flash', [...five, 'reference-video'], { resolution: '720p' })).not.toContain('too-many-references');
      expect(issueCodes('gemini-omni-1.1-flash', [...five, 'image-reference', 'reference-video'], { resolution: '720p' }))
        .toContain('too-many-references');
    });

    it('holds the reference clips to each model\'s combined length, Seedance 2.5\'s 30 s included', () => {
      expect(issueCodes('minimax-h3', ['reference-video', 'reference-video'], {}, 8)).toContain('reference-video-too-long');
      expect(issueCodes('minimax-h3', ['reference-video', 'reference-video'], {}, 7)).not.toContain('reference-video-too-long');
      expect(issueCodes('wan-3.0', ['reference-video', 'reference-video'], {}, 8)).toContain('reference-video-too-long');
      expect(issueCodes('seedance-2', ['reference-video', 'reference-video'], {}, 8)).toContain('reference-video-too-long');
      // Until 2026-12-01 the canvas held Seedance 2.5 to 15 s; Kie takes 30.
      expect(issueCodes('seedance-2-5', ['reference-video', 'reference-video'], {}, 10)).not.toContain('reference-video-too-long');
      expect(issueCodes('seedance-2-5', ['reference-video', 'reference-video'], {}, 16)).toContain('reference-video-too-long');
    });

    it('holds a reference run or a frame pair to the length the quote allows it', () => {
      expect(issueCodes('wan-2.7', ['image-reference'], { duration: 15 })).toContain('duration-too-long-for-run');
      expect(issueCodes('wan-2.7', ['image-reference'], { duration: 10 })).not.toContain('duration-too-long-for-run');
      expect(issueCodes('wan-2.7', ['start-frame'], { duration: 15 })).not.toContain('duration-too-long-for-run');
      expect(issueCodes('wan-3.0', ['reference-video'], { duration: 20 })).toContain('duration-too-long-for-run');
      expect(issueCodes('wan-3.0', ['start-frame'], { duration: 20 })).not.toContain('duration-too-long-for-run');
      expect(issueCodes('gemini-omni-1.2-flash', ['start-frame', 'end-frame'], { duration: 12 })).toContain('duration-too-long-for-run');
      expect(issueCodes('gemini-omni-1.2-flash', ['start-frame', 'end-frame'], { duration: 10 })).not.toContain('duration-too-long-for-run');
      expect(issueCodes('gemini-omni-1.2-flash', ['start-frame'], { duration: 15 })).not.toContain('duration-too-long-for-run');
    });

    it('asks an Ideogram Character step for its character picture, as its quote does', () => {
      const imageStep = createWorkflowNode('image-generate', { x: 480, y: 0 });
      imageStep.data = normalizeNodeData('image-generate', { ...imageStep.data, model: 'ideogram-character' } as never);
      const picture = createWorkflowNode('image-input', { x: 0, y: 0 });
      picture.data = { ...picture.data, imageUrl: 'https://example.com/character.jpg' } as never;
      const codes = (edges: WorkflowCanvasEdge[]) => {
        const graph = normalizeWorkflowGraph({ nodes: [imageStep, picture], edges });
        return inspectWorkflowNodeCapabilities(graph, graph.nodes.find((node) => node.id === imageStep.id)!)
          .issues.map((issue) => issue.code);
      };
      expect(codes([])).toContain('reference-image-required');
      expect(codes([{ id: 'ref', source: picture.id, target: imageStep.id, sourceHandle: 'image', targetHandle: 'image-reference' }]))
        .not.toContain('reference-image-required');
    });

    it('leaves a motion step\'s clip out of the clips\' combined length, as only its run knows it', () => {
      // A motion clip is as long as its own reference clip; the quote measures the real files.
      const step = createWorkflowNode('video-generate', { x: 480, y: 0 });
      step.data = normalizeNodeData('video-generate', { ...step.data, model: 'wan-3.0' } as never);
      const motions = [0, 1].map((index) => createWorkflowNode('motion-generate', { x: 0, y: index * 160 }));
      const graph = normalizeWorkflowGraph({
        nodes: [step, ...motions],
        edges: motions.map((motion, index) => ({
          id: `motion-${index}`, source: motion.id, target: step.id, sourceHandle: 'video', targetHandle: 'reference-video',
        })),
      });
      expect(inspectWorkflowNodeCapabilities(graph, graph.nodes.find((node) => node.id === step.id)!).issues.map((issue) => issue.code))
        .not.toContain('reference-video-too-long');
    });

    describe('held to the quote\'s own rules, so a model that gains one fails here first', () => {
      const videoOperations = buildCodeGenerationModelOperations().filter((operation) => operation.kind === 'video');
      type QuoteRule = {
        type: string;
        key?: string;
        max?: number;
        field?: string;
        slotKeys?: string[];
        weights?: Record<string, number>;
        conditions?: Array<{ source: string; key: string; operator: string; value: unknown }>;
      };
      const rulesOf = (modelId: string) => (
        (videoOperations.find((operation) => operation.modelId === modelId)?.validationConfig as { rules?: QuoteRule[] } | undefined)?.rules ?? []
      );
      const videoModelIds = videoOperations.map((operation) => operation.modelId as VideoGenerateNodeData['model']);

      it('the output lengths a reference run or a frame pair is held to', () => {
        const fromQuote: Record<string, { references?: number; framePair?: number }> = {};
        for (const modelId of videoModelIds) {
          for (const rule of rulesOf(modelId)) {
            const onReferences = rule.conditions?.some((condition) => condition.key === 'referenceMode' && condition.value === 'elements');
            if (rule.type === 'control-range' && rule.key === 'duration' && onReferences && typeof rule.max === 'number') {
              fromQuote[modelId] = { ...fromQuote[modelId], references: rule.max };
            }
            const withEndFrame = rule.conditions?.some((condition) => condition.source === 'inputCount' && condition.key === 'endFrame');
            const durationOver = rule.conditions?.find((condition) => condition.key === 'duration' && condition.operator === 'greaterThan');
            if (rule.type === 'forbidden-combination' && withEndFrame && typeof durationOver?.value === 'number') {
              fromQuote[modelId] = { ...fromQuote[modelId], framePair: durationOver.value };
            }
          }
        }
        expect(VIDEO_RUN_DURATION_CAPS).toEqual(fromQuote);
      });

      it('the reference clips\' combined length and the count references share', () => {
        const kindOf: Record<string, 'pictures' | 'clips' | 'tracks' | 'characters'> = {
          images: 'pictures', imageReferences: 'pictures', videos: 'clips', videoReferences: 'clips',
          audios: 'tracks', audioReferences: 'tracks', characters: 'characters',
        };
        expect(videoModelIds.length).toBeGreaterThanOrEqual(25);
        for (const modelId of videoModelIds) {
          const rules = rulesOf(modelId);
          const affordances = getVideoInputAffordances(null, modelId, {});
          const clipSeconds = rules.find((rule) => rule.type === 'combined-duration' && rule.slotKeys?.includes('videoReferences'));
          expect(affordances.referenceVideos.maxDurationSeconds, `${modelId} clips' combined length`).toBe(clipSeconds?.max ?? null);

          const shared = rules.find((rule) => rule.type === 'weighted-slot-count' && rule.field === 'references');
          const budget = affordances.inputChoice.referencesBudget;
          expect(budget?.max ?? null, `${modelId} shared reference count`).toBe(shared?.max ?? null);
          if (shared && budget) {
            for (const [key, weight] of Object.entries(shared.weights ?? {})) {
              expect(budget.weights[kindOf[key]], `${modelId} ${key} weight`).toBe(weight);
            }
          }
        }
      });
    });
  });
});

describe('Kling O3 named subjects on a video step', () => {
  type Other = 'start-frame' | 'end-frame' | 'image-reference';

  /** A video step with one picture on SUBJECTS per handle given (null: no @handle), and other picture edges. */
  function subjectsStep(model: string, handles: Array<string | null>, settings: Partial<VideoGenerateNodeData> = {}, others: Other[] = [], promptText?: string) {
    const step = createWorkflowNode('video-generate', { x: 480, y: 0 });
    step.data = normalizeNodeData('video-generate', { ...step.data, model, ...settings } as never);
    const pictures = handles.map((handle, index) => {
      const picture = createWorkflowNode('image-input', { x: 0, y: index * 120 });
      picture.data = { ...picture.data, title: `Picture ${index + 1}`, imageUrl: `https://example.com/subject-${index}.jpg`, referenceHandle: handle } as never;
      return picture;
    });
    const extras = others.map((kind, index) => {
      const picture = createWorkflowNode('image-input', { x: -200, y: index * 120 });
      picture.data = { ...picture.data, imageUrl: `https://example.com/${kind}-${index}.jpg` } as never;
      return { picture, kind };
    });
    const text = createWorkflowNode('text-input', { x: -400, y: 0 });
    text.data = normalizeNodeData('text-input', { ...text.data, text: promptText ?? '' } as never);
    const graph = normalizeWorkflowGraph({
      nodes: [step, ...pictures, ...extras.map((extra) => extra.picture), ...(promptText === undefined ? [] : [text])],
      edges: [
        ...pictures.map((picture, index) => ({ id: `subject-${index}`, source: picture.id, target: step.id, sourceHandle: 'image', targetHandle: 'subject-image' })),
        ...extras.map(({ picture, kind }, index) => ({ id: `${kind}-${index}`, source: picture.id, target: step.id, sourceHandle: 'image', targetHandle: kind })),
        ...(promptText === undefined ? [] : [{ id: 'prompt', source: text.id, target: step.id, sourceHandle: 'text', targetHandle: 'prompt' }]),
      ],
    });
    return { graph, step: graph.nodes.find((node) => node.id === step.id)! };
  }

  const inspect = (...args: Parameters<typeof subjectsStep>) => {
    const { graph, step } = subjectsStep(...args);
    return inspectWorkflowNodeCapabilities(graph, step);
  };
  const codes = (...args: Parameters<typeof subjectsStep>) => inspect(...args).issues.map((issue) => issue.code);

  function dropOn(model: string, handles: Array<string | null>, targetHandle: 'subject-image' | Other, settings: Partial<VideoGenerateNodeData> = {}, others: Other[] = []) {
    const { graph, step } = subjectsStep(model, handles, settings, others);
    const source = createWorkflowNode('image-input', { x: -600, y: 0 });
    source.data = { ...source.data, imageUrl: 'https://example.com/new.jpg', referenceHandle: 'maya' } as never;
    return validateWorkflowConnectionForGraph({
      graph: { ...graph, nodes: [...graph.nodes, source] },
      sourceNodeId: source.id,
      sourceHandle: 'image',
      targetNodeId: step.id,
      targetHandle,
    });
  }

  it('takes a subject picture on Kling O3, in single-shot and across shots, and on no other model', () => {
    expect(dropOn('kling-o3', [], 'subject-image')).toMatchObject({ valid: true });
    expect(dropOn('kling-o3', [], 'subject-image', { isMultiShot: true })).toMatchObject({ valid: true });
    expect(dropOn('seedance-2', [], 'subject-image')).toMatchObject({ valid: false, message: expect.stringMatching(/takes no named subjects/) });
    expect(dropOn('kling-3.0-video', [], 'subject-image')).toMatchObject({ valid: false });
  });

  it('keeps subjects apart from frames and reference pictures, as the start does', () => {
    expect(dropOn('kling-o3', [], 'subject-image', {}, ['start-frame']))
      .toMatchObject({ valid: false, message: expect.stringMatching(/replace frames and reference pictures/) });
    expect(dropOn('kling-o3', [], 'subject-image', {}, ['image-reference'])).toMatchObject({ valid: false });
    expect(dropOn('kling-o3', ['maya', 'maya'], 'start-frame'))
      .toMatchObject({ valid: false, message: expect.stringMatching(/uses named subjects/) });
    expect(dropOn('kling-o3', ['maya', 'maya'], 'image-reference')).toMatchObject({ valid: false });
    // A step saved holding both is named before it runs.
    expect(codes('kling-o3', ['maya', 'maya'], {}, ['start-frame'])).toContain('subjects-replace-frames');
    expect(codes('kling-o3', ['maya', 'maya'], {}, ['image-reference'])).toContain('subjects-replace-frames');
  });

  it('takes twelve subject pictures at most', () => {
    expect(dropOn('kling-o3', Array<string>(11).fill('maya'), 'subject-image')).toMatchObject({ valid: true });
    expect(dropOn('kling-o3', Array<string>(12).fill('maya'), 'subject-image'))
      .toMatchObject({ valid: false, message: expect.stringMatching(/12 in all/) });
  });

  it('reads pictures sharing an @handle as one subject, of 2 to 4 pictures, 3 subjects at most', () => {
    const two = inspect('kling-o3', ['maya', 'leo', 'maya', 'leo']);
    expect(two.issues).toEqual([]);
    expect(two).toMatchObject({ activeReferenceMode: 'subjects', subjectCount: 2, subjectPictureCount: 4 });

    expect(codes('kling-o3', ['maya'])).toContain('subject-image-count');
    expect(codes('kling-o3', Array<string>(5).fill('maya'))).toContain('subject-image-count');
    expect(codes('kling-o3', ['maya', 'maya', null])).toContain('subject-needs-a-handle');
    expect(codes('kling-o3', ['a', 'a', 'b', 'b', 'c', 'c', 'd', 'd'])).toContain('too-many-subjects');
    // A step switched away from Kling O3 says so.
    expect(codes('seedance-2', ['maya', 'maya'])).toContain('subjects-not-supported');
  });

  it('counts named subjects only, a picture with no @handle apart', () => {
    expect(inspect('kling-o3', ['maya', 'maya', null])).toMatchObject({ subjectCount: 1, subjectPictureCount: 3 });
  });

  it('reads a picture through an approval gate by the handle of the picture it gates', () => {
    const { graph, step } = subjectsStep('kling-o3', ['maya']);
    const look = createWorkflowNode('image-input', { x: -800, y: 0 });
    look.data = { ...look.data, title: 'Gated look', imageUrl: 'https://example.com/gated.jpg', referenceHandle: 'maya' } as never;
    const gate = createWorkflowNode('approval-gate', { x: -400, y: 300 });
    gate.data = normalizeNodeData('approval-gate', { ...gate.data, mediaKind: 'image' } as never);
    const gated = normalizeWorkflowGraph({
      nodes: [...graph.nodes, look, gate],
      edges: [
        ...graph.edges,
        { id: 'to-gate', source: look.id, target: gate.id, sourceHandle: 'image', targetHandle: 'image' },
        { id: 'gate-to-step', source: gate.id, target: step.id, sourceHandle: 'image', targetHandle: 'subject-image' },
      ],
    });
    expect(getResolvedWorkflowSubjects(gated, step.id)).toEqual([
      expect.objectContaining({ handle: '@maya', images: [expect.anything(), expect.anything()] }),
    ]);
    expect(inspectWorkflowNodeCapabilities(gated, gated.nodes.find((node) => node.id === step.id)!).issues.map((issue) => issue.code))
      .not.toContain('subject-needs-a-handle');
  });

  it('waits for a subject picture a step in the same run is still making, rather than blocking', () => {
    const { graph, step } = subjectsStep('kling-o3', ['maya'], {}, [], 'A street dance by @maya');
    const maker = createWorkflowNode('image-generate', { x: -800, y: 0 });
    maker.data = normalizeNodeData('image-generate', {
      ...maker.data,
      referenceHandle: 'maya',
      runState: { ...(maker.data as { runState: object }).runState, status: 'processing' },
    } as never);
    const withMaker = normalizeWorkflowGraph({
      nodes: [...graph.nodes, maker],
      edges: [...graph.edges, { id: 'made', source: maker.id, target: step.id, sourceHandle: 'image', targetHandle: 'subject-image' }],
    });
    expect(inspectWorkflowNodeDependencies(withMaker, withMaker.nodes.find((node) => node.id === step.id)!)).toMatchObject({ kind: 'queued' });
  });

  it('offers each subject\'s @handle where the prompt is written', () => {
    const { graph } = subjectsStep('kling-o3', ['maya', 'maya'], {}, [], 'A street dance by ');
    const prompt = graph.nodes.find((node) => node.type === 'text-input')!;
    expect(getWorkflowPromptMentionCandidates(graph, prompt.id).map((candidate) => candidate.handle)).toEqual(['@maya']);
  });

  it('lets the prompt and every shot name a subject by its @handle', () => {
    expect(codes('kling-o3', ['maya', 'maya'], {}, [], 'A street dance by @maya')).not.toContain('unknown-element-handles');
    expect(codes('kling-o3', ['maya', 'maya'], {}, [], 'A street dance by @ghost')).toContain('unknown-element-handles');
    const shots = { isMultiShot: true, multiPrompts: [{ id: 'shot-1', prompt: '@maya walks in', duration: 5 }, { id: 'shot-2', prompt: '@maya waves', duration: 5 }] };
    expect(codes('kling-o3', ['maya', 'maya'], shots as Partial<VideoGenerateNodeData>)).toEqual([]);
  });
});

