import { useLayoutEffect, useState, type Ref } from 'react';
import { TextInput, type TextInputProps } from 'react-native';

/**
 * The text field of a sheet drawn through `Overlay`.
 *
 * The overlay host draws a sheet a commit after its owner's state changed. React Native's field draws itself
 * again on every key, with the `value` it was last handed, and is set to that when it is not what was typed: a
 * plain field there went back to the text before each key, then on to the new one. At the end of the text
 * nothing shows. Inside it Android's caret slipped a place back at each key, so "zx" typed in the middle of a
 * word came out "xz" (Pixel 9a emulator, 2026-12-28).
 *
 * This one shows what was typed for that one commit. The next brings the owner's answer, and the field shows
 * that, whatever the owner made of the key: kept, changed or refused, as any controlled field does. Drawn in
 * place, on a page, it is an ordinary field.
 */
export function OverlayTextInput({ value, onChangeText, ...props }: Omit<TextInputProps, 'value'> & {
  value: string;
  ref?: Ref<TextInput>;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  // The host is handed the owner's answer in this commit's layout effects too, so both are drawn by the next.
  useLayoutEffect(() => {
    if (typed !== null) setTyped(null);
  }, [typed]);

  return (
    <TextInput
      {...props}
      value={typed ?? value}
      onChangeText={(text) => {
        setTyped(text);
        onChangeText?.(text);
      }}
    />
  );
}
