// Shared by the layout studio's tests: a studio's state on the sample layout.
import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
} from '@/lib/layout-studio-sample-scene';
import {
  createLayoutStudioStore,
  initialLayoutStudioState,
  type LayoutStudioState,
  type LayoutStudioStore,
} from '@/lib/layout-studio-store';

export function sampleStudioState(more: Partial<LayoutStudioState> = {}): LayoutStudioState {
  return initialLayoutStudioState({
    title: 'Street crossing',
    doc: buildSampleLayout(),
    sceneId: SAMPLE_LAYOUT_SCENE_ID,
    shotId: SAMPLE_LAYOUT_SHOT_ID,
    ...more,
  });
}

export function sampleStudioStore(more: Partial<LayoutStudioState> = {}): LayoutStudioStore {
  return createLayoutStudioStore(sampleStudioState(more));
}
