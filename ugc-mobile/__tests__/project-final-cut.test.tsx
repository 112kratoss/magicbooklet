(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

vi.mock('react-native', () => ({
  ActivityIndicator: () => React.createElement('spinner'),
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('lucide-react-native', () => ({ Clapperboard: () => null, RotateCcw: 'retry', Trash2: 'trash', Undo2: 'undo' }));
vi.mock('@/components/composer-fields', () => ({
  CompactFieldLabel: (props: MockProps) => React.createElement('field-label', props),
  FieldErrorText: ({ message }: { message?: string }) => (message ? React.createElement('field-error', { message }) : null),
}));
vi.mock('@/components/media-preview', () => ({ MediaPreview: (props: MockProps) => React.createElement('preview', props) }));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('app-text', props, children),
  IconButton: (props: MockProps) => React.createElement('icon-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
}));

import { ProjectFinalCut } from '@/components/project-final-cut';
import { PROJECT_WORDS } from '@/lib/post-project-policy/post-project-policy';
import type { FinalCut, FinalCutHandle } from '@/lib/use-final-cut';

/** The final cut in the app's project editor (owner, 2026-12-23), in each of its states. */

const view = { mediaKind: 'video' as const, url: 'file:///cut.mp4', posterUrl: null, durationSeconds: 177 };
const file = { uri: 'file:///cut.mp4' } as never;
const kept: FinalCut = { status: 'kept', mediaId: 'cut-1', view: { ...view, url: 'https://cdn.example.test/cut.mp4' } };
const handle = { pick: vi.fn(), retry: vi.fn(), remove: vi.fn(), restore: vi.fn(), refuse: vi.fn() };

let tree: renderer.ReactTestRenderer;
const draw = (over: Partial<FinalCutHandle>, disabled = false) => act(() => {
  tree = renderer.create(
    <ProjectFinalCut finalCut={{ cut: null, saved: null, changed: false, isPicking: false, refusal: null, ...handle, ...over }} disabled={disabled} width={358} />,
  );
});
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const icon = (label: string) => all('icon-button').find((node) => node.props.label === label);
const texts = () => all('app-text').map((node) => node.props.children);

beforeEach(() => vi.clearAllMocks());

describe('a project’s final cut', () => {
  it('is a place to choose one, busy while the phone hands the file over', () => {
    draw({ refusal: 'Choose a file under 200 MB.' });
    const [box] = all('pressable');
    expect(box!.props).toMatchObject({ accessibilityLabel: PROJECT_WORDS.addFinalCut, disabled: false });
    expect(all('field-error').map((node) => node.props.message)).toEqual(['Choose a file under 200 MB.']);
    act(() => { box!.props.onPress(); });
    expect(handle.pick).toHaveBeenCalledOnce();
    act(() => tree.unmount());
    draw({ isPicking: true });
    expect(all('pressable')[0]!.props).toMatchObject({ disabled: true, accessibilityState: { disabled: true, busy: true } });
    expect(all('spinner')).toHaveLength(1);
  });

  it('plays as soon as it is chosen, and says how its upload stands', () => {
    draw({ cut: { status: 'uploading', view, file, percent: 40 } });
    expect(all('preview')[0]!.props).toMatchObject({ url: view.url, kind: 'video' });
    expect(all('view').find((node) => node.props.accessibilityRole === 'progressbar')!.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 40 });
    expect(texts()).toContain('2:57 · Uploading 40%');
    act(() => tree.unmount());
    draw({ cut: { status: 'staged', view, file, staged: {} as never } });
    expect(texts()).toContain('2:57 · Ready');
  });

  it('goes up again on a press where its upload failed, saying why', () => {
    draw({ cut: { status: 'failed', view, file, message: 'The connection was lost.' } });
    expect(all('field-error').map((node) => node.props.message)).toEqual(['The connection was lost.']);
    act(() => { icon('Upload the final cut again')!.props.onPress(); });
    expect(handle.retry).toHaveBeenCalledOnce();
  });

  it('comes off the project, or gives way to the one the project has, and can be put back', () => {
    draw({ cut: kept, saved: kept });
    expect(icon(PROJECT_WORDS.backToFinalCut)).toBeUndefined();
    act(() => { icon(PROJECT_WORDS.removeFinalCut)!.props.onPress(); });
    expect(handle.remove).toHaveBeenCalledOnce();
    act(() => tree.unmount());

    draw({ cut: { status: 'staged', view, file, staged: {} as never }, saved: kept });
    expect(icon(PROJECT_WORDS.removeFinalCut)).toBeUndefined();
    expect(icon(PROJECT_WORDS.backToFinalCut)).toBeDefined();
    act(() => tree.unmount());

    draw({ cut: null, saved: kept });
    expect(texts()).toContain(PROJECT_WORDS.finalCutRemoved);
    act(() => { all('pressable').find((node) => node.props.accessibilityLabel === PROJECT_WORDS.undoRemoveFinalCut)!.props.onPress(); });
    expect(handle.restore).toHaveBeenCalledOnce();
  });

  it('is not changed while the project is saved', () => {
    draw({ cut: kept, saved: kept }, true);
    expect([...all('icon-button'), ...all('secondary-button')].every((node) => node.props.disabled === true)).toBe(true);
  });
});
