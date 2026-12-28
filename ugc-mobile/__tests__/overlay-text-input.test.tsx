(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  Platform: { OS: 'android' },
  TextInput: (props: Record<string, unknown>) => React.createElement(FollowingTextInput, props),
  View: ({ children, ...props }: { children?: React.ReactNode }) => React.createElement('view', props, children),
}));

import { TextInput } from 'react-native';
import { Overlay, OverlayHost } from '../components/overlay-host';
import { OverlayTextInput } from '../components/overlay-text-input';
import { FollowingTextInput, followingTextInput } from './mocks/following-text-input';

type Field = typeof OverlayTextInput;

/** A sheet as the app draws one: its owner holds the text, above the host that draws the field. */
function Sheet({ field: Field, keep = (text) => text }: { field: Field; keep?: (text: string, held: string) => string }) {
  const [text, setText] = React.useState('');
  return (
    <>
      <Overlay visible>
        <Field accessibilityLabel="Name" value={text} onChangeText={(next) => setText((held) => keep(next, held))} />
      </Overlay>
      {React.createElement('clear', { onPress: () => setText('') })}
      {React.createElement('owner', { text })}
    </>
  );
}

const mounted: renderer.ReactTestRenderer[] = [];

function open(sheet: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<OverlayHost>{sheet}</OverlayHost>); });
  mounted.push(tree);
  const field = () => tree.root.find((node) => String(node.type) === 'textinput');
  return {
    field,
    owner: () => tree.root.find((node) => String(node.type) === 'owner').props.text as string,
    type: (text: string) => act(() => { field().props.onChangeText(text); }),
    clear: () => act(() => { tree.root.find((node) => String(node.type) === 'clear').props.onPress(); }),
  };
}

beforeEach(() => followingTextInput.reset());
afterEach(() => { for (const tree of mounted.splice(0)) act(() => tree.unmount()); });

describe('a text field in a sheet the overlay host draws', () => {
  // The positive control: without this the case below could pass on a double that never sets a field back.
  it('goes back to the text before every key as a plain field', () => {
    const sheet = open(<Sheet field={TextInput as unknown as Field} />);
    for (const text of ['a', 'ab', 'xab']) sheet.type(text);
    expect(followingTextInput.setTo).toEqual(['', 'a', 'a', 'ab', 'ab', 'xab']);
  });

  it('is never set to anything but what was typed', () => {
    const sheet = open(<Sheet field={OverlayTextInput} />);
    for (const text of ['a', 'ab', 'xab', 'xa']) {
      sheet.type(text);
      expect(sheet.field().props.value).toBe(text);
      expect(sheet.owner()).toBe(text);
    }
    expect(followingTextInput.setTo).toEqual([]);
  });

  it('shows what its owner makes of a key: changed, refused, or cleared later', () => {
    const lowered = open(<Sheet field={OverlayTextInput} keep={(text) => text.toLowerCase()} />);
    lowered.type('Ab');
    expect(lowered.field().props.value).toBe('ab');

    const capped = open(<Sheet field={OverlayTextInput} keep={(text, held) => (text.length > 2 ? held : text)} />);
    capped.type('ab');
    capped.type('abc');
    expect(capped.field().props.value).toBe('ab');
    capped.type('ac');
    expect(capped.field().props.value).toBe('ac');

    capped.clear();
    expect(capped.field().props.value).toBe('');
  });

  it('hands on its ref and every other prop', () => {
    const ref = React.createRef<TextInput>();
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<OverlayTextInput ref={ref} value="a" placeholder="Search models" maxLength={9} />); });
    mounted.push(tree);
    expect(tree.root.findByType(TextInput).props).toEqual(expect.objectContaining({ ref, value: 'a', placeholder: 'Search models', maxLength: 9 }));
  });
});
