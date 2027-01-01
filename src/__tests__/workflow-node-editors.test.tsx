import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkflowModelCatalogContext, type useWebGenerationModelCatalog } from '@/lib/generation-model-client';
import { buildListedGenerationModelCatalog } from '@/lib/model-list-order';
import { WorkflowCanvasInspector } from '@/app/create-workflow/WorkflowNodeEditors';
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../../ugc-mobile/lib/model-catalog/protocol';
import {
  createCanvasEdge,
  createStarterGraph,
  createWorkflowNode,
  normalizeNodeData,
  normalizeWorkflowGraph,
  type AudioInputNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
  type ImageInputNodeData,
  type VideoInputNodeData,
  type WorkflowNodeData,
} from '@/lib/workflow-canvas';

const { requestPromptEnhancementMock } = vi.hoisted(() => ({
  requestPromptEnhancementMock: vi.fn(),
}));

vi.mock('@/components/enhancePromptClient', () => {
  class PromptEnhancementError extends Error {
    remainingCredits?: number;

    constructor(message: string, options?: { remainingCredits?: number }) {
      super(message);
      this.name = 'PromptEnhancementError';
      this.remainingCredits = options?.remainingCredits;
    }
  }

  return {
    PromptEnhancementError,
    requestPromptEnhancement: requestPromptEnhancementMock,
  };
});

// The account the page has signed in, which the editor's presses go out under.
const pageAuth = vi.hoisted(() => ({ session: { user: { id: 'user-1' } } as { user: { id: string } } | null }));
vi.mock('@/components/AuthProvider', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/components/AuthProvider')>(),
  useAuth: () => ({ session: pageAuth.session }),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: {
          session: {
            access_token: 'test-token',
          },
        },
      })),
    },
  },
}));

vi.mock('../../ugc-mobile/lib/model-catalog/protocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ugc-mobile/lib/model-catalog/protocol')>()),
  // Not the shipped price, so the enhancer's label can only come from the constant.
  PROMPT_ENHANCEMENT_COST_CREDITS: 3,
}));

function renderInteractiveInspector(
  initialNodeOrGraph: WorkflowCanvasNode | WorkflowCanvasGraph,
  options?: {
    onCreditsUpdate?: (remainingCredits: number | null) => void;
    selectedNodeId?: string;
    onDeleteEdgeSpy?: (edgeId?: string) => void;
    uploadAssetImpl?: (file: File, bucket: 'generated_images' | 'generated_videos' | 'generated_audio') => Promise<{ signedUrl: string; storagePath: string }>;
    // Filled in by the harness: selects another node, as a click on the canvas would.
    controls?: { selectNode?: (nodeId: string) => void };
    onSetError?: (message: string | null) => void;
  }
) {
  const uploadAsset = vi.fn(async (file: File, bucket: 'generated_images' | 'generated_videos' | 'generated_audio') => {
    if (options?.uploadAssetImpl) {
      return options.uploadAssetImpl(file, bucket);
    }

    return {
      signedUrl: `https://example.com/${file.name || 'test'}`,
      storagePath: `${bucket}/user-1/${file.name || 'test'}`,
    };
  });
  const resolvedGraph = 'nodes' in initialNodeOrGraph
    ? initialNodeOrGraph
    : {
        ...createStarterGraph(),
        nodes: [initialNodeOrGraph],
        edges: [],
      };

  function Harness() {
    const [graph, setGraph] = useState<WorkflowCanvasGraph>(resolvedGraph);
    const [selectedNodeId, setSelectedNodeId] = useState(options?.selectedNodeId);
    useLayoutEffect(() => {
      if (options?.controls) options.controls.selectNode = setSelectedNodeId;
    }, []);
    const selectedNode = graph.nodes.find((node) => node.id === (selectedNodeId ?? graph.nodes[0]?.id)) ?? null;

    return (
      <WorkflowModelCatalogContext.Provider value={{
        catalog: buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }),
        summaries: buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models,
        error: null,
      } as unknown as ReturnType<typeof useWebGenerationModelCatalog>}>
      <div className="relative h-[800px]">
        <WorkflowCanvasInspector
          activePanel="parameters"
          graph={graph}
          nodePopupPosition={{ left: 160, top: 96, width: 420, caretLeft: 210 }}
          nodes={graph.nodes}
          onCreditsUpdate={options?.onCreditsUpdate}
          runAffordance={null}
          selectedEdge={null}
          selectedNode={selectedNode}
          selection={selectedNode ? { nodeIds: [selectedNode.id], edgeIds: [] } : { nodeIds: [], edgeIds: [] }}
          onClearSelection={vi.fn()}
          onDeleteEdge={(edgeId) => {
            options?.onDeleteEdgeSpy?.(edgeId);
            if (!edgeId) {
              return;
            }

            setGraph((current) => ({
              ...current,
              edges: current.edges.filter((edge) => edge.id !== edgeId),
            }));
          }}
          onDeleteNode={vi.fn()}
          onDeleteSelection={vi.fn()}
          onOpenPreview={vi.fn()}
          onRunBranch={vi.fn()}
          onRunNode={vi.fn()}
          onSetError={options?.onSetError ?? vi.fn()}
          onPanelChange={vi.fn()}
          onUpdateNode={(nodeId, updates) => {
            setGraph((current) => ({
              ...current,
              nodes: current.nodes.map((node) => (
                node.id === nodeId
                  ? {
                      ...node,
                      data: normalizeNodeData(node.type, {
                        ...node.data,
                        ...updates,
                      } as Partial<WorkflowNodeData>),
                    }
                  : node
              )),
            }));
          }}
          onUploadAsset={uploadAsset}
        />
      </div>
      </WorkflowModelCatalogContext.Provider>
    );
  }

  return {
    ...render(<Harness />),
    uploadAsset,
  };
}

describe('WorkflowNodeEditors: utility steps', () => {
  it('sets which frame a frame step takes, and asks for a time only for one at a time', () => {
    renderInteractiveInspector(createWorkflowNode('video-frame', { x: 0, y: 0 }));

    const frame = screen.getByRole('combobox', { name: 'Frame' });
    expect(frame).toHaveValue('last');
    expect(screen.queryByRole('spinbutton', { name: 'Time into the clip (seconds)' })).not.toBeInTheDocument();
    expect(screen.getByText(/Free\. Works on clips of up to 60 s\./)).toBeInTheDocument();
    expect(screen.getByText('Cost: Free')).toBeInTheDocument();
    expect(screen.queryByText(/Generation ID/)).not.toBeInTheDocument();

    fireEvent.change(frame, { target: { value: 'at' } });
    const time = screen.getByRole('spinbutton', { name: 'Time into the clip (seconds)' });
    fireEvent.change(time, { target: { value: '2.5' } });
    expect(time).toHaveValue(2.5);
  });

  it('says in its settings what would stop its run, against the clip’s known length', () => {
    const clip = createWorkflowNode('video-input', { x: 0, y: 0 });
    const trim = createWorkflowNode('video-trim', { x: 300, y: 0 });
    const graph = {
      ...createStarterGraph(),
      nodes: [
        { ...clip, data: { ...clip.data, storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4', durationSeconds: 6 } },
        { ...trim, data: { ...trim.data, startSeconds: 1, endSeconds: 9 } },
      ],
      edges: [createCanvasEdge(clip.id, 'video', trim.id, 'video')],
    } as WorkflowCanvasGraph;
    renderInteractiveInspector(graph, { selectedNodeId: trim.id });

    expect(screen.getByRole('status')).toHaveTextContent('The clip is 6 s long. End the trim inside it, or leave the end empty to keep the rest.');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'End (seconds)' }), { target: { value: '5' } });
    expect(screen.queryByText(/The clip is 6 s long/)).not.toBeInTheDocument();
  });

  it('keeps a trim to the clip’s end until an end is asked for', () => {
    renderInteractiveInspector(createWorkflowNode('video-trim', { x: 0, y: 0 }));

    const start = screen.getByRole('spinbutton', { name: 'Start (seconds)' });
    const toTheEnd = screen.getByRole('checkbox', { name: 'Keep to the end of the clip' });
    expect(toTheEnd).toBeChecked();
    expect(screen.queryByRole('spinbutton', { name: 'End (seconds)' })).not.toBeInTheDocument();

    fireEvent.change(start, { target: { value: '1.5' } });
    fireEvent.click(toTheEnd);
    // An end five seconds on from the start, to adjust.
    expect(screen.getByRole('spinbutton', { name: 'End (seconds)' })).toHaveValue(6.5);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Keep to the end of the clip' }));
    expect(screen.queryByRole('spinbutton', { name: 'End (seconds)' })).not.toBeInTheDocument();
  });

  it('sets how a join takes a clip of another shape, and says what it joins', () => {
    renderInteractiveInspector(createWorkflowNode('video-join', { x: 0, y: 0 }));

    const shape = screen.getByRole('combobox', { name: 'Clips of another shape' });
    expect(shape).toHaveValue('fit');
    fireEvent.change(shape, { target: { value: 'fill' } });
    expect(screen.getByRole('combobox', { name: 'Clips of another shape' })).toHaveValue('fill');
    expect(screen.getByText(/Clips play in the order of the CLIP points they come into/)).toBeInTheDocument();
    expect(screen.getByText(/Free\. Joins 2 to 4 clips of up to 60 s each\./)).toBeInTheDocument();
    expect(screen.getByText('Cost: Free')).toBeInTheDocument();
    // With no clips connected, the run check says what it needs.
    expect(screen.getByRole('status')).toHaveTextContent('Join clips needs at least 2 clips.');
  });

  it('sets where a split cuts: at the scene change with a time to fall back on, or at a time', () => {
    renderInteractiveInspector(createWorkflowNode('video-split', { x: 0, y: 0 }));

    const cutAt = screen.getByRole('combobox', { name: 'Cut at' });
    expect(cutAt).toHaveValue('scene');
    const fallback = screen.getByRole('spinbutton', { name: 'If no scene change is found, split at (seconds, 0 for none)' });
    expect(fallback).toHaveValue(0);
    fireEvent.change(fallback, { target: { value: '1.5' } });
    expect(screen.getByRole('spinbutton', { name: 'If no scene change is found, split at (seconds, 0 for none)' })).toHaveValue(1.5);

    fireEvent.change(cutAt, { target: { value: 'time' } });
    expect(screen.getByRole('spinbutton', { name: 'Split at (seconds)' })).toHaveValue(1.5);
    expect(screen.getByText(/The part before the cut comes out on BEFORE and the rest on AFTER/)).toBeInTheDocument();
    expect(screen.getByText('Cost: Free')).toBeInTheDocument();
  });

  it('sets what Add audio does with its track: in the clip’s sound’s place or over it, repeated, and how loud', () => {
    renderInteractiveInspector(createWorkflowNode('video-audio', { x: 0, y: 0 }));

    const track = screen.getByRole('combobox', { name: 'Track' });
    expect(track).toHaveValue('replace');
    fireEvent.change(track, { target: { value: 'mix' } });
    expect(screen.getByRole('combobox', { name: 'Track' })).toHaveValue('mix');

    const repeat = screen.getByRole('checkbox', { name: 'Repeat a shorter track to the end of the clip' });
    expect(repeat).not.toBeChecked();
    fireEvent.click(repeat);
    expect(screen.getByRole('checkbox', { name: 'Repeat a shorter track to the end of the clip' })).toBeChecked();

    const volume = screen.getByRole('spinbutton', { name: 'Track volume (%)' });
    expect(volume).toHaveValue(100);
    fireEvent.change(volume, { target: { value: '250' } });
    // Held to twice the track's own volume.
    expect(screen.getByRole('spinbutton', { name: 'Track volume (%)' })).toHaveValue(200);
    expect(screen.getByText(/the track is cut to the clip’s length/)).toBeInTheDocument();
    expect(screen.getByText('Cost: Free')).toBeInTheDocument();
  });
});

describe('WorkflowNodeEditors', () => {
  beforeEach(() => {
    requestPromptEnhancementMock.mockReset();
  });

  it('renders the parameters popup and forwards title edits and clear-selection actions', () => {
    const graph = createStarterGraph();
    const node = graph.nodes[0];
    const onUpdateNode = vi.fn();
    const onClearSelection = vi.fn();

    render(
      <div className="relative h-[800px]">
        <WorkflowCanvasInspector
          activePanel="parameters"
          graph={graph}
          nodePopupPosition={{ left: 160, top: 96, width: 420, caretLeft: 210 }}
          nodes={graph.nodes}
          runAffordance={null}
          selectedEdge={null}
          selectedNode={node}
          selection={{ nodeIds: [node.id], edgeIds: [] }}
          onClearSelection={onClearSelection}
          onDeleteEdge={vi.fn()}
          onDeleteNode={vi.fn()}
          onDeleteSelection={vi.fn()}
          onOpenPreview={vi.fn()}
          onRunBranch={vi.fn()}
          onRunNode={vi.fn()}
          onSetError={vi.fn()}
          onPanelChange={vi.fn()}
          onUpdateNode={onUpdateNode}
          onUploadAsset={vi.fn(async () => ({
            signedUrl: 'https://example.com/test.jpg',
            storagePath: 'generated_images/user-1/test.jpg',
          }))}
        />
      </div>
    );

    expect(screen.getByTestId('workflow-inspector-popup')).toBeInTheDocument();
    expect(screen.getByTestId('workflow-inspector-caret')).toBeInTheDocument();
    expect(screen.getByTestId('dock-node-editor')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue(node.data.title), {
      target: { value: 'Updated prompt title' },
    });

      expect(onUpdateNode).toHaveBeenCalledWith(
      node.id,
      expect.objectContaining({ title: 'Updated prompt title' })
    );

    fireEvent.click(screen.getByRole('button', { name: /clear selection/i }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it('keeps node selection overlay-free until the popup is explicitly opened elsewhere', () => {
    const graph = createStarterGraph();
    const node = graph.nodes[0];

    render(
      <div className="relative h-[800px]">
        <WorkflowCanvasInspector
          activePanel={null}
          graph={graph}
          nodePopupPosition={null}
          nodes={graph.nodes}
          runAffordance={null}
          selectedEdge={null}
          selectedNode={node}
          selection={{ nodeIds: [node.id], edgeIds: [] }}
          onClearSelection={vi.fn()}
          onDeleteEdge={vi.fn()}
          onDeleteNode={vi.fn()}
          onDeleteSelection={vi.fn()}
          onOpenPreview={vi.fn()}
          onRunBranch={vi.fn()}
          onRunNode={vi.fn()}
          onSetError={vi.fn()}
          onPanelChange={vi.fn()}
          onUpdateNode={vi.fn()}
          onUploadAsset={vi.fn(async () => ({
            signedUrl: 'https://example.com/test.jpg',
            storagePath: 'generated_images/user-1/test.jpg',
          }))}
        />
      </div>
    );

    expect(screen.queryByTestId('workflow-inspector-popup')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dock-node-editor')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflow-inspector-menu')).not.toBeInTheDocument();
  });

  it('keeps the connection menu on the right for selected edges', () => {
    const graph = createStarterGraph();
    const edge = graph.edges[0];
    const onPanelChange = vi.fn();

    render(
      <div className="relative h-[800px]">
        <WorkflowCanvasInspector
          activePanel={null}
          graph={graph}
          nodePopupPosition={null}
          nodes={graph.nodes}
          runAffordance={null}
          selectedEdge={edge}
          selectedNode={null}
          selection={{ nodeIds: [], edgeIds: [edge.id] }}
          onClearSelection={vi.fn()}
          onDeleteEdge={vi.fn()}
          onDeleteNode={vi.fn()}
          onDeleteSelection={vi.fn()}
          onOpenPreview={vi.fn()}
          onRunBranch={vi.fn()}
          onRunNode={vi.fn()}
          onSetError={vi.fn()}
          onPanelChange={onPanelChange}
          onUpdateNode={vi.fn()}
          onUploadAsset={vi.fn(async () => ({
            signedUrl: 'https://example.com/test.jpg',
            storagePath: 'generated_images/user-1/test.jpg',
          }))}
        />
      </div>
    );

    expect(screen.getByTestId('workflow-inspector-menu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /connection/i }));
    expect(onPanelChange).toHaveBeenCalledWith('connection');
  });

  it('groups the model menu as the model lists are: recommended, the rest newest first, older versions last', () => {
    renderInteractiveInspector(createWorkflowNode('video-generate', { x: 0, y: 0 }));

    const menu = screen.getByLabelText('Model') as HTMLSelectElement;
    const groups = Array.from(menu.querySelectorAll('optgroup'));
    expect(groups.map((group) => group.label)).toEqual(['Recommended', 'More models, newest first', 'Older versions']);
    expect(groups[0].querySelector('option')).toHaveTextContent('Gemini Omni 1.2 Flash');
    expect(Array.from(groups[2].querySelectorAll('option')).map((option) => option.textContent)).toContain('Seedance 2');
    expect(Array.from(menu.options).map((option) => option.value)).toEqual(
      buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models.filter(({ kind }) => kind === 'video').map(({ id }) => id),
    );
  });

  it('draws the two motion models, and the menus that hold no models, with no groups', () => {
    renderInteractiveInspector(createWorkflowNode('motion-generate', { x: 0, y: 0 }));

    for (const label of ['Model', 'Resolution']) {
      const menu = screen.getByLabelText(label) as HTMLSelectElement;
      expect(menu.querySelector('optgroup')).toBeNull();
      expect(menu.options.length).toBe(2);
    }
  });

  it('updates image-node fields when the model changes', () => {
    const node = createWorkflowNode('image-generate', { x: 0, y: 0 });

    renderInteractiveInspector(node);

    expect(screen.getByRole('option', { name: 'GPT Image 2' })).toBeInTheDocument();

    // Nano Banana 2, the default, lost its Google Search toggle when Kie dropped
    // google_search (2026-10-20); no image model offers one now.
    expect(screen.queryByLabelText(/google search grounding/i)).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: '1:4' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'nano-banana-pro' },
    });

    expect(screen.queryByLabelText(/google search grounding/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '1:4' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'nano-banana-2' },
    });

    expect(screen.queryByLabelText(/google search grounding/i)).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: '1:4' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'gpt-image-2' },
    });
    expect(screen.queryByLabelText(/google search grounding/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Output format')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Aspect ratio'), {
      target: { value: 'auto' },
    });
    expect(Array.from((screen.getByLabelText('Resolution') as HTMLSelectElement).options).map((option) => option.value)).toEqual(['1K']);
  });

  it('shows image-reference limits and invalid-state guidance when the selected model is over capacity', () => {
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const imageInputs = Array.from({ length: 9 }, (_, index) => createWorkflowNode('image-input', { x: 0, y: index * 80 }));
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageNode,
          data: normalizeNodeData('image-generate', {
            ...imageNode.data,
            model: 'nano-banana-pro',
          }),
        },
        ...imageInputs,
      ],
      edges: imageInputs.map((inputNode, index) => ({
        id: `image-ref-${index}`,
        source: inputNode.id,
        target: imageNode.id,
        sourceHandle: 'image',
        targetHandle: 'reference-image',
      })),
    });

    renderInteractiveInspector(graph, { selectedNodeId: imageNode.id });

    expect(screen.getByText(/capabilities & limits/i)).toBeInTheDocument();
    expect(screen.getByText('Image refs')).toBeInTheDocument();
    expect(screen.getAllByText('9/8').length).toBeGreaterThan(0);
    expect(screen.getByText(/supports up to 8 total image references in workflows/i)).toBeInTheDocument();
  });

  it('shows inherited source handles in image-generator references instead of inline handle editors', () => {
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageSource,
          data: normalizeNodeData('image-input', {
            ...imageSource.data,
            title: 'Hero Product',
            imageUrl: 'https://example.com/hero.png',
            referenceHandle: '@hero_product',
          }),
        },
        imageNode,
      ],
      edges: [
        { id: 'image-ref', source: imageSource.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: imageNode.id });

    expect(screen.getAllByText(/^image references$/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/source:/i)).toBeInTheDocument();
    expect(screen.getByText('Hero Product')).toBeInTheDocument();
    expect(screen.getByText('@hero_product')).toBeInTheDocument();
    expect(screen.getByText(/^Source handle$/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/hero product handle/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/add named elements/i)).not.toBeInTheDocument();
  });

  it('updates source-owned reference handles on image-input nodes', () => {
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 0 });

    renderInteractiveInspector(imageSource);

    fireEvent.change(screen.getByLabelText('Reference handle'), {
      target: { value: 'lead_product' },
    });

    expect(screen.getByDisplayValue('@lead_product')).toBeInTheDocument();
    expect(screen.getByText(/optional global @handle for this image source/i)).toBeInTheDocument();
  });

  it('shows Seedance asset prep controls on input nodes and persists asset metadata edits', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        success: true,
        assetId: 'asset-123',
        status: 'processing',
        sourceUrl: 'https://example.com/hero.png',
        lastCheckedAt: '2026-04-04T00:00:00.000Z',
      }),
    })));

    const baseImageSource = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageSource = {
      ...baseImageSource,
      data: normalizeNodeData('image-input', {
        ...baseImageSource.data,
        imageUrl: 'https://example.com/hero.png',
        seedanceAsset: {
          assetId: null,
          assetType: 'Image',
          status: 'idle',
          sourceUrl: 'https://example.com/hero.png',
          error: null,
          lastCheckedAt: null,
        },
      }),
    };

    renderInteractiveInspector(imageSource);

    expect(screen.getByText(/track whether this uploaded source has already been prepared for Seedance 2 references/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /prepare asset/i }));

    await waitFor(() => {
      expect(screen.getByText('asset-123')).toBeInTheDocument();
      expect(screen.getAllByText('Processing').length).toBeGreaterThan(0);
    });
  });

  it('removes connected named-element edges from the inspector', () => {
    const onDeleteEdgeSpy = vi.fn();
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageSource,
          data: normalizeNodeData('image-input', {
            ...imageSource.data,
            title: 'Hero Product',
            imageUrl: 'https://example.com/hero.png',
            referenceHandle: '@hero_product',
          }),
        },
        imageNode,
      ],
      edges: [
        { id: 'image-ref', source: imageSource.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    renderInteractiveInspector(graph, {
      selectedNodeId: imageNode.id,
      onDeleteEdgeSpy,
    });

    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(onDeleteEdgeSpy).toHaveBeenCalledWith('image-ref');
    expect(screen.queryByText('@hero_product')).not.toBeInTheDocument();
  });

  it('shows legacy handled references as compatibility-only state', () => {
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...imageNode,
          data: normalizeNodeData('image-generate', {
            ...imageNode.data,
            elements: [
              {
                id: 'legacy-hero',
                displayName: 'Legacy Hero',
                handle: '@legacy_hero',
                storagePath: 'generated_images/user-1/legacy-hero.jpg',
                url: 'https://example.com/legacy-hero.jpg',
                sourceGenerationId: null,
              },
            ],
          }),
        },
      ],
      edges: [],
    });

    renderInteractiveInspector(graph, { selectedNodeId: imageNode.id });

    expect(screen.getByText(/legacy handled references/i)).toBeInTheDocument();
    expect(screen.getByText('Legacy Hero')).toBeInTheDocument();
    expect(screen.getByText('@legacy_hero')).toBeInTheDocument();
  });

  it('updates video-node fields when the model changes', () => {
    const node = createWorkflowNode('video-generate', { x: 0, y: 0 });

    renderInteractiveInspector(node);

    expect(screen.getByLabelText(/quality mode/i)).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Duration' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Resolution')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/fixed lens/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'gemini-omni-1.1-flash' },
    });

    expect(screen.queryByLabelText(/quality mode/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Resolution')).toBeInTheDocument();
    // No model offered takes a fixed lens since Kie retired Seedance 1.5 Pro.
    expect(screen.queryByLabelText(/fixed lens/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Duration').tagName).toBe('SELECT');

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'seedance-2' },
    });

    expect(screen.getByText(/Seedance references/i)).toBeInTheDocument();
    expect(screen.getAllByText(/prepared assets/i).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/fixed lens/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Duration').tagName).toBe('INPUT');

    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'veo-3.1' },
    });

    expect(screen.getByLabelText(/model variant/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Resolution')).toHaveValue('720p');
    expect(screen.queryByLabelText(/native audio/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/fixed lens/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Duration' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Duration')).not.toBeInTheDocument();
    expect(screen.getByText('8 sec fixed')).toBeInTheDocument();
  });

  it('shows a video step the frames its model takes, beside its references', () => {
    const node = createWorkflowNode('video-generate', { x: 0, y: 0 });
    renderInteractiveInspector(node);

    // Seedance 2 takes a frame pair or references, one side per run.
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'seedance-2' } });
    expect(screen.getByText(/Seedance 2 runs on a start and end frame, or on connected image, video, and audio references/)).toBeInTheDocument();
    expect(screen.getByText(/Frames and references do not run together/)).toBeInTheDocument();
    expect(screen.getByText('Optional')).toBeInTheDocument();

    // Hailuo 2.3 animates one start image and takes no end frame.
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'hailuo-2.3' } });
    expect(screen.getByText(/This model takes no end frame/)).toBeInTheDocument();
    expect(screen.getByText('Not taken by this model')).toBeInTheDocument();

    // Wan 2.7 keeps its start frame beside references.
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'wan-2.7' } });
    expect(screen.getByText(/A start frame can stay beside references/)).toBeInTheDocument();
    expect(screen.getByText('Image references')).toBeInTheDocument();

    // Gemini Omni Video takes no frames: its references alone.
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gemini-omni-video' } });
    expect(screen.queryByText('Start frame', { selector: 'div' })).not.toBeInTheDocument();
    expect(screen.getByText('Image references')).toBeInTheDocument();
  });

  it('shows Seedance 2 readiness summaries for connected reference assets', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageInput = createWorkflowNode('image-input', { x: 0, y: 120 });
    const videoInput = createWorkflowNode('video-input', { x: 0, y: 240 });
    const audioInput = createWorkflowNode('audio-input', { x: 0, y: 360 });
    const seedanceNode = createWorkflowNode('video-generate', { x: 240, y: 0 });

    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...imageInput,
          data: normalizeNodeData('image-input', {
            ...imageInput.data,
            imageUrl: 'https://example.com/reference.jpg',
            seedanceAsset: {
              ...(imageInput.data as ImageInputNodeData).seedanceAsset,
              assetId: 'asset-image',
              status: 'active',
              sourceUrl: 'https://example.com/reference.jpg',
            },
          }),
        },
        {
          ...videoInput,
          data: normalizeNodeData('video-input', {
            ...videoInput.data,
            videoUrl: 'https://example.com/reference.mp4',
            durationSeconds: 6,
            seedanceAsset: {
              ...(videoInput.data as VideoInputNodeData).seedanceAsset,
              assetId: 'asset-video',
              status: 'processing',
              sourceUrl: 'https://example.com/reference.mp4',
            },
          }),
        },
        {
          ...audioInput,
          data: normalizeNodeData('audio-input', {
            ...audioInput.data,
            audioUrl: 'https://example.com/reference.mp3',
            seedanceAsset: {
              ...(audioInput.data as AudioInputNodeData).seedanceAsset,
              assetId: null,
              status: 'idle',
              sourceUrl: 'https://example.com/reference.mp3',
            },
          }),
        },
        {
          ...seedanceNode,
          data: normalizeNodeData('video-generate', {
            ...seedanceNode.data,
            model: 'seedance-2-fast',
          }),
        },
      ],
      edges: [
        { id: 'prompt', source: promptNode.id, target: seedanceNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'image', source: imageInput.id, target: seedanceNode.id, sourceHandle: 'image', targetHandle: 'reference-image' },
        { id: 'video', source: videoInput.id, target: seedanceNode.id, sourceHandle: 'video', targetHandle: 'reference-video' },
        { id: 'audio', source: audioInput.id, target: seedanceNode.id, sourceHandle: 'audio', targetHandle: 'reference-audio' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: seedanceNode.id });

    expect(screen.getByText(/Seedance references/i)).toBeInTheDocument();
    expect(screen.getByText(/1\/3 ready/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Image refs/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Video refs/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Audio refs/i).length).toBeGreaterThan(0);
  });

  describe('a Seedance 2 step', () => {
    function seedanceStepWith(edges: Array<{ title: string; targetHandle: 'start-frame' | 'end-frame' | 'reference-image' }>) {
      const step = createWorkflowNode('video-generate', { x: 240, y: 0 });
      const sources = edges.map(({ title }, index) => {
        const source = createWorkflowNode('image-input', { x: 0, y: index * 120 });
        return {
          ...source,
          data: normalizeNodeData('image-input', { ...source.data, title, imageUrl: `https://example.com/${index}.jpg` }),
        };
      });
      const graph = normalizeWorkflowGraph({
        nodes: [...sources, { ...step, data: normalizeNodeData('video-generate', { ...step.data, model: 'seedance-2' }) }],
        edges: edges.map(({ targetHandle }, index) => ({
          id: `edge-${index}`, source: sources[index].id, target: step.id, sourceHandle: 'image', targetHandle,
        })),
      });
      renderInteractiveInspector(graph, { selectedNodeId: step.id });
    }
    const valueBeside = (label: string) => screen.getAllByText(label).map((element) => element.nextElementSibling?.textContent);

    it('lists its frame pair as frames, never among its Seedance references', () => {
      seedanceStepWith([
        { title: 'Before shot', targetHandle: 'start-frame' },
        { title: 'After shot', targetHandle: 'end-frame' },
      ]);

      expect(valueBeside('Start frame')).toContain('Before shot');
      expect(valueBeside('End frame')).toContain('After shot');
      // The pair goes as first_frame_url and last_frame_url, never as a reference or a prepared asset.
      expect(screen.queryByText('URL reference only')).not.toBeInTheDocument();
      expect(screen.getByText('0/0 ready')).toBeInTheDocument();
      expect(valueBeside('Inputs')).toContain('Frames');
    });

    it('reads a reference-image edge as the image reference it is, not as its start frame', () => {
      seedanceStepWith([{ title: 'Reference pic', targetHandle: 'reference-image' }]);

      expect(valueBeside('Start frame')).toContain('Not connected');
      expect(valueBeside('Start frame')).not.toContain('Reference pic');
      expect(valueBeside('Inputs')).toContain('References');
    });
  });

  it('lists a Kling O3 step\'s named subjects by their @handle, with their pictures and limits', () => {
    const step = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const pictures = ['maya', 'maya', 'leo'].map((handle, index) => {
      const picture = createWorkflowNode('image-input', { x: 0, y: index * 120 });
      return {
        ...picture,
        data: normalizeNodeData('image-input', {
          ...picture.data,
          title: `Look ${index + 1}`,
          imageUrl: `https://example.com/look-${index + 1}.jpg`,
          referenceHandle: handle,
        }),
      };
    });
    const graph = normalizeWorkflowGraph({
      nodes: [...pictures, { ...step, data: normalizeNodeData('video-generate', { ...step.data, model: 'kling-o3' }) }],
      edges: pictures.map((picture, index) => ({
        id: `subject-${index}`, source: picture.id, target: step.id, sourceHandle: 'image', targetHandle: 'subject-image',
      })),
    });

    renderInteractiveInspector(graph, { selectedNodeId: step.id });

    // The card's title, and the Inputs row's value.
    expect(screen.getAllByText('Named subjects')).toHaveLength(2);
    expect(screen.getByText('@maya')).toBeInTheDocument();
    expect(screen.getByText('2 pictures')).toBeInTheDocument();
    expect(screen.getByText('Look 1, Look 2')).toBeInTheDocument();
    expect(screen.getByText('@leo')).toBeInTheDocument();
    // One picture is too few for a subject, and the limits say how many there are.
    expect(screen.getByText(/Each named subject needs 2 to 4 pictures: @leo has 1/)).toBeInTheDocument();
    const valueBeside = (label: string) => screen.getAllByText(label).map((element) => element.nextElementSibling?.textContent);
    expect(valueBeside('Subjects')).toContain('2/3');
    expect(valueBeside('Subject pictures')).toContain('3/12');
    expect(valueBeside('Inputs')).toContain('Named subjects');
  });

  it('shows Kling video reference handles in the video node inspector', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const videoInput = createWorkflowNode('video-input', { x: 0, y: 120 });
    const klingNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...videoInput,
          data: normalizeNodeData('video-input', {
            ...videoInput.data,
            title: 'Motion ref',
            videoUrl: 'https://example.com/reference.mp4',
            storagePath: 'uploads/user-1/reference.mp4',
          }),
        },
        {
          ...klingNode,
          data: normalizeNodeData('video-generate', {
            ...klingNode.data,
            model: 'kling-3.0-video',
          }),
        },
      ],
      edges: [
        { id: 'prompt', source: promptNode.id, target: klingNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'video', source: videoInput.id, target: klingNode.id, sourceHandle: 'video', targetHandle: 'reference-video' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: klingNode.id });

    expect(screen.getByText(/Kling video elements/i)).toBeInTheDocument();
    expect(screen.getByText('@motion_ref')).toBeInTheDocument();
    expect(screen.getAllByText(/1 connected/i).length).toBeGreaterThan(0);
  });

  it('shows workflow-video limits and unsupported standalone feature messaging', () => {
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 0 });
    const imageInput = createWorkflowNode('image-input', { x: 0, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [videoNode, imageInput],
      edges: [
        { id: 'video-start-1', source: imageInput.id, target: videoNode.id, sourceHandle: 'image', targetHandle: 'start-frame' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: videoNode.id });

    expect(screen.getByText(/capabilities & limits/i)).toBeInTheDocument();
    expect(screen.getAllByText('Start frame').length).toBeGreaterThan(0);
    expect(screen.getByText('1/1')).toBeInTheDocument();
    expect(screen.getByText(/connect one image to Start frame, then connect another image to End frame/i)).toBeInTheDocument();
    expect(
      screen.getByText(/single-shot video uses the shared upstream prompt text unless you switch into multi-shot/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Image references$/i)).not.toBeInTheDocument();
  });

  it('shows motion validation errors and the reference-video limit when a connected clip is too long', () => {
    const motionNode = createWorkflowNode('motion-generate', { x: 240, y: 0 });
    const imageInput = createWorkflowNode('image-input', { x: 0, y: 0 });
    const videoInput = createWorkflowNode('video-input', { x: 0, y: 160 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        motionNode,
        imageInput,
        {
          ...videoInput,
          data: normalizeNodeData('video-input', {
            ...videoInput.data,
            durationSeconds: 31,
          }),
        },
      ],
      edges: [
        { id: 'motion-image-1', source: imageInput.id, target: motionNode.id, sourceHandle: 'image', targetHandle: 'reference-image' },
        { id: 'motion-video-1', source: videoInput.id, target: motionNode.id, sourceHandle: 'video', targetHandle: 'reference-video' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: motionNode.id });

    expect(screen.getByText(/reference video limit/i)).toBeInTheDocument();
    expect(screen.getByText('30s')).toBeInTheDocument();
    expect(screen.getByText(/exceeds the 30s motion-control limit/i)).toBeInTheDocument();
  });

  it('shows the detected duration on uploaded video-input nodes when metadata is known', () => {
    const videoInput = createWorkflowNode('video-input', { x: 0, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...videoInput,
          data: normalizeNodeData('video-input', {
            ...videoInput.data,
            durationSeconds: 12.4,
            videoUrl: 'https://example.com/reference.mp4',
            storagePath: 'generated_videos/user-1/reference.mp4',
          }),
        },
      ],
      edges: [],
    });

    renderInteractiveInspector(graph, { selectedNodeId: videoInput.id });

    expect(screen.getByText('Detected duration: 12.4s')).toBeInTheDocument();
  });

  it('renders a custom clickable upload tile for image inputs and uploads selected files', async () => {
    const imageInput = createWorkflowNode('image-input', { x: 0, y: 0 });
    const view = renderInteractiveInspector(imageInput);
    const file = new File(['image-bytes'], 'hero.png', { type: 'image/png' });

    const uploadTile = screen.getByText('Click to upload image').closest('label');
    expect(uploadTile).toHaveClass('cursor-pointer');

    fireEvent.change(screen.getByLabelText('Upload image file'), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(view.uploadAsset).toHaveBeenCalledWith(file, 'generated_images');
    });

    const previewImage = view.container.querySelector('img');
    expect(previewImage).not.toBeNull();
    expect(previewImage?.getAttribute('src')).toContain('/api/media?');
  });

  it('renders a custom clickable upload tile for audio inputs and uploads selected files', async () => {
    const audioInput = createWorkflowNode('audio-input', { x: 0, y: 0 });
    const view = renderInteractiveInspector(audioInput);
    const file = new File(['audio-bytes'], 'track.mp3', { type: 'audio/mpeg' });

    const uploadTile = screen.getByText('Click to upload audio').closest('label');
    expect(uploadTile).toHaveClass('cursor-pointer');

    fireEvent.change(screen.getByLabelText('Upload audio file'), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(view.uploadAsset).toHaveBeenCalledWith(file, 'generated_audio');
    });

    expect(view.container.querySelector('audio')).not.toBeNull();
  });

  it('renders a custom clickable upload tile for video inputs and keeps duration detection after upload', async () => {
    const videoInput = createWorkflowNode('video-input', { x: 0, y: 0 });
    const view = renderInteractiveInspector(videoInput);
    const file = new File(['video-bytes'], 'reference.mp4', { type: 'video/mp4' });
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalCreateElement = document.createElement.bind(document);

    URL.createObjectURL = vi.fn(() => 'blob:workflow-video') as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;

    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName === 'video') {
        const previewVideo = originalCreateElement('video') as HTMLVideoElement;
        Object.defineProperty(previewVideo, 'duration', {
          configurable: true,
          get: () => 12.4,
        });
        Object.defineProperty(previewVideo, 'src', {
          configurable: true,
          get: () => 'blob:workflow-video',
          set: () => {
            setTimeout(() => {
              previewVideo.dispatchEvent(new Event('loadedmetadata'));
            }, 0);
          },
        });
        previewVideo.load = vi.fn();
        return previewVideo;
      }

      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const uploadTile = screen.getByText('Click to upload video').closest('label');
    expect(uploadTile).toHaveClass('cursor-pointer');

    fireEvent.change(screen.getByLabelText('Upload video file'), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(view.uploadAsset).toHaveBeenCalledWith(file, 'generated_videos');
    });

    expect(screen.getByText('Detected duration: 12.4s')).toBeInTheDocument();
    expect(view.container.querySelector('video')).not.toBeNull();

    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  // 2026-11-04 re-review: a new upload into an input kept the asset prepared from the file before it,
  // still active, and named the new upload as its source. A run sends an active asset in the input's
  // place, so it ran the old file, and a share read the new upload as the old asset's source. A new
  // file has no asset until it is prepared.
  it.each([
    ['image-input', 'Image', 'Upload image file', new File(['image-bytes'], 'new.png', { type: 'image/png' })],
    ['video-input', 'Video', 'Upload video file', new File(['video-bytes'], 'new.mp4', { type: 'video/mp4' })],
    ['audio-input', 'Audio', 'Upload audio file', new File(['audio-bytes'], 'new.mp3', { type: 'audio/mpeg' })],
  ] as const)('clears the prepared asset of an %s when a new file is uploaded into it', async (kind, assetType, label, file) => {
    // The clip's length is read in the browser first; read as unknown here, at once.
    const originalCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => {
      throw new Error('No object URLs in this test.');
    }) as typeof URL.createObjectURL;
    try {
      const base = createWorkflowNode(kind, { x: 0, y: 0 });
      const prepared = {
        ...base,
        data: normalizeNodeData(kind, {
          ...base.data,
          seedanceAsset: {
            assetId: 'asset-old',
            assetType,
            status: 'active',
            sourceUrl: 'https://example.com/old-file',
            error: 'An old provider error',
            lastCheckedAt: '2026-11-01T00:00:00.000Z',
          },
        }),
      };
      const view = renderInteractiveInspector(prepared);
      expect(screen.getByText('asset-old')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });

      await waitFor(() => {
        expect(view.uploadAsset).toHaveBeenCalledWith(file, expect.any(String));
        expect(screen.getByText('Not prepared yet')).toBeInTheDocument();
      });
      expect(screen.queryByText('asset-old')).toBeNull();
      expect(screen.queryByText('An old provider error')).toBeNull();
      expect(screen.getAllByText('Idle').length).toBeGreaterThan(0);
      expect(screen.queryByText('Active')).toBeNull();
      // Ready to be prepared from the new file.
      expect(screen.getByRole('button', { name: /prepare asset/i })).toBeEnabled();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
    }
  });

  it('shows workflow prompt mention suggestions for reachable handled refs and inserts the selected handle', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const handledSource = createWorkflowNode('image-input', { x: 0, y: 140 });
    const anonymousSource = createWorkflowNode('image-input', { x: 0, y: 280 });
    const imageNode = createWorkflowNode('image-generate', { x: 260, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...handledSource,
          data: normalizeNodeData('image-input', {
            ...handledSource.data,
            title: 'Hero Product',
            imageUrl: 'https://example.com/hero.png',
            referenceHandle: '@hero_product',
          }),
        },
        {
          ...anonymousSource,
          data: normalizeNodeData('image-input', {
            ...anonymousSource.data,
            title: 'Mood Board',
            imageUrl: 'https://example.com/mood.png',
          }),
        },
        imageNode,
      ],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'handled-ref', source: handledSource.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
        { id: 'anonymous-ref', source: anonymousSource.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    const textarea = screen.getByLabelText('Prompt') as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: {
        value: 'Describe @',
        selectionStart: 10,
        selectionEnd: 10,
      },
    });

    expect(screen.getByText(/insert reference/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /insert @hero_product/i })).toBeInTheDocument();
    expect(screen.queryByText('Mood Board')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /insert @hero_product/i }));

    expect(screen.getByDisplayValue('Describe @hero_product')).toBeInTheDocument();
  });

  it('does not open workflow prompt mention suggestions when no handled refs are reachable', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageSource = createWorkflowNode('image-input', { x: 0, y: 140 });
    const imageNode = createWorkflowNode('image-generate', { x: 260, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        promptNode,
        {
          ...imageSource,
          data: normalizeNodeData('image-input', {
            ...imageSource.data,
            title: 'Mood Board',
            imageUrl: 'https://example.com/mood.png',
          }),
        },
        imageNode,
      ],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'anonymous-ref', source: imageSource.id, target: imageNode.id, sourceHandle: 'image', targetHandle: 'image-reference' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    fireEvent.change(screen.getByLabelText('Prompt'), {
      target: {
        value: 'Describe @',
        selectionStart: 10,
        selectionEnd: 10,
      },
    });

    expect(screen.queryByText(/insert reference/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /insert @/i })).not.toBeInTheDocument();
  });

  it('disables prompt enhancement when the prompt feeds no enhanceable generator', () => {
    // Music has no enhancement playbook, so a music-only branch stays disabled.
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const musicNode = createWorkflowNode('music-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, musicNode],
      edges: [
        { id: 'prompt-music', source: promptNode.id, target: musicNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    expect(screen.getByRole('button', { name: /enhance prompt/i })).toBeDisabled();
    expect(
      screen.getByText(/prompt enhancement works when this prompt feeds an image, video, motion, voiceover, or sound-effect generator/i)
    ).toBeInTheDocument();
  });

  it('prices the prompt enhancer from the one shared constant', () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, imageNode],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    expect(PROMPT_ENHANCEMENT_COST_CREDITS).toBe(3);
    expect(screen.getByRole('button', { name: /enhance prompt/i })).toHaveTextContent('Enhance3 credits');
  });

  it('enhances a voiceover branch as an audio script', async () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const voiceoverNode = createWorkflowNode('voiceover-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, voiceoverNode],
      edges: [
        { id: 'prompt-voice', source: promptNode.id, target: voiceoverNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    requestPromptEnhancementMock.mockResolvedValue({
      enhancedPrompt: 'Our serum is four dollars ninety-nine cents this week.',
      remainingCredits: 48,
    });

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    const enhanceButton = screen.getByRole('button', { name: /enhance prompt/i });
    expect(enhanceButton).toBeEnabled();
    fireEvent.click(enhanceButton);

    await waitFor(() => {
      expect(requestPromptEnhancementMock).toHaveBeenCalledWith(expect.objectContaining({
        medium: 'audio',
        selectedModel: 'text-to-speech-turbo-2-5',
      }), expect.objectContaining({ account: 'user-1', onBalance: expect.any(Function) }));
    });
  });

  it('enhances immediately when there is a single supported downstream target', async () => {
    const onCreditsUpdate = vi.fn();
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, imageNode],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });

    requestPromptEnhancementMock.mockResolvedValue({
      enhancedPrompt: 'Refined still-image prompt',
      remainingCredits: 48,
    });

    renderInteractiveInspector(graph, {
      onCreditsUpdate,
      selectedNodeId: promptNode.id,
    });

    fireEvent.click(screen.getByRole('button', { name: /enhance prompt/i }));

    await waitFor(() => {
      expect(requestPromptEnhancementMock).toHaveBeenCalledWith(expect.objectContaining({
        medium: 'image',
        selectedModel: 'nano-banana-2',
        context: expect.objectContaining({
          modelId: 'nano-banana-2',
          aspectRatio: '9:16',
          resolution: '1K',
          googleSearch: false,
          referenceImageCount: 0,
        }),
      }), expect.objectContaining({ account: 'user-1', onBalance: expect.any(Function) }));
    });

    expect(screen.getByDisplayValue('Refined still-image prompt')).toBeInTheDocument();
    expect(onCreditsUpdate).toHaveBeenCalledWith(48);
  });

  // The prompt stays open while the enhancer works, for up to 45 s, so an answer can
  // land on words typed since.
  it('keeps a prompt rewritten while the enhancer worked, and offers the answer beside it', async () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, imageNode],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });
    let answer: (result: { enhancedPrompt: string }) => void = () => undefined;
    requestPromptEnhancementMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });
    fireEvent.click(screen.getByRole('button', { name: /enhance prompt/i }));
    fireEvent.change(screen.getByDisplayValue('Describe the scene, offer, or instruction here.'), { target: { value: 'A bottle on oak' } });
    await act(async () => { answer({ enhancedPrompt: 'Refined still-image prompt' }); });

    expect(screen.getByDisplayValue('A bottle on oak')).toBeInTheDocument();
    expect(screen.getByText('Your edits were kept.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Use enhanced' }));
    expect(screen.getByDisplayValue('Refined still-image prompt')).toBeInTheDocument();
    expect(screen.queryByText('Your edits were kept.')).toBeNull();
  });

  // Max review of PR 1133: the node panel was not keyed by its node, so selecting another prompt node
  // while a press was written (up to three minutes) put the press, its answer or its offer on that
  // node. Re-review: stopping the press with its panel then dropped a paid prompt, so it goes on and
  // its answer goes to its own node, while that node still holds the words sent.
  function twoPromptGraph() {
    const promptA = createWorkflowNode('text-input', { x: 0, y: 0 });
    const promptB = createWorkflowNode('text-input', { x: 0, y: 240 });
    const imageA = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const imageB = createWorkflowNode('image-generate', { x: 240, y: 240 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        { ...promptA, data: { ...promptA.data, text: 'A bottle on oak' } as WorkflowNodeData },
        { ...promptB, data: { ...promptB.data, text: 'A cup on slate' } as WorkflowNodeData },
        imageA,
        imageB,
      ],
      edges: [
        { id: 'a-image', source: promptA.id, target: imageA.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'b-image', source: promptB.id, target: imageB.id, sourceHandle: 'text', targetHandle: 'prompt' },
      ],
    });
    return { graph, promptA, promptB };
  }

  function holdPress() {
    const held: { answer: (result: { enhancedPrompt: string; remainingCredits?: number }) => void; signal?: AbortSignal } = {
      answer: () => undefined,
    };
    requestPromptEnhancementMock.mockImplementationOnce((_request: unknown, press?: { signal?: AbortSignal }) => {
      held.signal = press?.signal;
      return new Promise((resolve) => { held.answer = resolve; });
    });
    return held;
  }

  it('keeps a press going when another node is selected, and puts its answer on its own node', async () => {
    const { graph, promptA, promptB } = twoPromptGraph();
    const held = holdPress();
    const onCreditsUpdate = vi.fn();
    const controls: { selectNode?: (nodeId: string) => void } = {};
    renderInteractiveInspector(graph, { selectedNodeId: promptA.id, onCreditsUpdate, controls });

    fireEvent.click(screen.getByRole('button', { name: /enhance prompt/i }));
    act(() => { controls.selectNode?.(promptB.id); });

    // B's panel is its own, with no press of A's on it; A's press goes on.
    expect(screen.getByRole('button', { name: /enhance prompt/i })).not.toHaveTextContent('Enhancing');
    expect(held.signal?.aborted ?? false).toBe(false);
    await act(async () => { held.answer({ enhancedPrompt: 'Refined still-image prompt', remainingCredits: 40 }); });

    expect(screen.getByDisplayValue('A cup on slate')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use enhanced' })).toBeNull();
    expect(onCreditsUpdate).toHaveBeenCalledWith(40);
    act(() => { controls.selectNode?.(promptA.id); });
    expect(screen.getByDisplayValue('Refined still-image prompt')).toBeInTheDocument();
  });

  it('keeps words written on its node since its panel closed, and says the answer was not used', async () => {
    const { graph, promptA, promptB } = twoPromptGraph();
    const held = holdPress();
    const onSetError = vi.fn();
    const controls: { selectNode?: (nodeId: string) => void } = {};
    renderInteractiveInspector(graph, { selectedNodeId: promptA.id, onSetError, controls });

    fireEvent.click(screen.getByRole('button', { name: /enhance prompt/i }));
    act(() => { controls.selectNode?.(promptB.id); });
    act(() => { controls.selectNode?.(promptA.id); });
    fireEvent.change(screen.getByDisplayValue('A bottle on oak'), { target: { value: 'A bottle on walnut' } });
    await act(async () => { held.answer({ enhancedPrompt: 'Refined still-image prompt', remainingCredits: 40 }); });

    expect(screen.getByDisplayValue('A bottle on walnut')).toBeInTheDocument();
    expect(onSetError).toHaveBeenCalledWith(expect.stringMatching(/changed/i));
  });

  it('opens a target picker for multiple supported branches and enhances against the chosen branch', async () => {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    const imageInputNode = createWorkflowNode('image-input', { x: 240, y: 180 });
    const videoNode = createWorkflowNode('video-generate', { x: 240, y: 360 });
    const graph = normalizeWorkflowGraph({
      nodes: [promptNode, imageNode, imageInputNode, videoNode],
      edges: [
        { id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'prompt-video', source: promptNode.id, target: videoNode.id, sourceHandle: 'text', targetHandle: 'prompt' },
        { id: 'image-ref-video', source: imageInputNode.id, target: videoNode.id, sourceHandle: 'image', targetHandle: 'reference-image' },
      ],
    });

    requestPromptEnhancementMock.mockResolvedValue({
      enhancedPrompt: 'Enhanced video branch prompt',
      remainingCredits: 61,
    });

    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    fireEvent.click(screen.getByRole('button', { name: /enhance prompt/i }));

    expect(requestPromptEnhancementMock).not.toHaveBeenCalled();
    expect(screen.getByText(/choose target branch/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enhance prompt for image generator/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enhance prompt for video generator/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /enhance prompt for video generator/i }));

    await waitFor(() => {
      expect(requestPromptEnhancementMock).toHaveBeenCalledWith(expect.objectContaining({
        medium: 'video',
        selectedModel: 'kling-3.0-video',
        context: expect.objectContaining({
          modelId: 'kling-3.0-video',
          aspectRatio: '9:16',
          duration: 5,
          mode: 'std',
          sound: false,
          hasStartImage: true,
          referenceImageCount: 1,
        }),
      }), expect.objectContaining({ account: 'user-1', onBalance: expect.any(Function) }));
    });

    expect(screen.getByDisplayValue('Enhanced video branch prompt')).toBeInTheDocument();
  });
});

/**
 * The model limits a canvas prompt is held to (provider-prompt-limits), shown where it is
 * written: a prompt node's box reads against the generator it feeds, a generator names
 * an over-limit connected prompt once its model changes, and each multi-shot shot reads
 * against its model's shot limit. Nothing typed is cut.
 */
describe('WorkflowNodeEditors prompt limits', () => {
  function promptToImage(model: string, text: string) {
    const promptNode = createWorkflowNode('text-input', { x: 0, y: 0 });
    const imageNode = createWorkflowNode('image-generate', { x: 240, y: 0 });
    return {
      promptNode,
      imageNode,
      graph: normalizeWorkflowGraph({
        nodes: [
          { ...promptNode, data: normalizeNodeData('text-input', { ...promptNode.data, text } as Partial<WorkflowNodeData>) },
          { ...imageNode, data: normalizeNodeData('image-generate', { ...imageNode.data, model } as Partial<WorkflowNodeData>) },
        ],
        edges: [{ id: 'prompt-image', source: promptNode.id, target: imageNode.id, sourceHandle: 'text', targetHandle: 'prompt' }],
      }),
    };
  }

  it('counts a prompt node against the model it feeds, and keeps text past the limit with the model’s words', () => {
    const { graph, promptNode } = promptToImage('z-image', 'A lighthouse at dawn');
    renderInteractiveInspector(graph, { selectedNodeId: promptNode.id });

    expect(screen.getByTestId('prompt-length')).toHaveTextContent('20 / 1,000');
    expect(screen.getByText('Z-Image')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'x'.repeat(1001) } });

    expect(screen.getByLabelText('Prompt')).toHaveValue('x'.repeat(1001));
    expect(screen.getByTestId('prompt-length')).toHaveTextContent('1,001 / 1,000');
    expect(screen.getByTestId('prompt-length')).toHaveAttribute('data-state', 'over');
    expect(screen.getByText('Z-Image prompts support up to 1,000 characters.')).toBeInTheDocument();
  });

  it('names an over-limit connected prompt on the generator once its model changes to a lower limit', () => {
    const { graph, imageNode } = promptToImage('nano-banana-2', 'x'.repeat(1500));
    renderInteractiveInspector(graph, { selectedNodeId: imageNode.id });
    // Far from Nano Banana 2.0's limit, the generator says nothing about it.
    expect(screen.queryByText('Connected prompt')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'z-image' } });

    expect(screen.getByText('Connected prompt')).toBeInTheDocument();
    expect(screen.getByTestId('prompt-length')).toHaveTextContent('1,500 / 1,000');
    expect(screen.getByText('Z-Image prompts support up to 1,000 characters.')).toBeInTheDocument();
  });

  it('counts each multi-shot shot against its model’s shot limit, and names the shot past it', () => {
    const videoNode = createWorkflowNode('video-generate', { x: 0, y: 0 });
    renderInteractiveInspector({
      ...videoNode,
      data: normalizeNodeData('video-generate', {
        ...videoNode.data,
        model: 'kling-3.0-video',
        isMultiShot: true,
        multiPrompts: [
          { id: 's1', prompt: 'A door opens', duration: 5 },
          { id: 's2', prompt: 'She walks in', duration: 5 },
        ],
      } as Partial<WorkflowNodeData>),
    });

    expect(screen.getAllByTestId('prompt-length').map((counter) => counter.textContent)).toEqual(['12 / 500', '12 / 500']);

    fireEvent.change(screen.getAllByLabelText('Shot prompt')[1], { target: { value: 'z'.repeat(501) } });

    expect(screen.getAllByLabelText('Shot prompt')[1]).toHaveValue('z'.repeat(501));
    expect(screen.getAllByTestId('prompt-length').map((counter) => counter.getAttribute('data-state'))).toEqual(['within', 'over']);
    expect(screen.getByText('Shot 2: Kling 3.0 Cinematic shot prompts support up to 500 characters.')).toBeInTheDocument();
  });
});
