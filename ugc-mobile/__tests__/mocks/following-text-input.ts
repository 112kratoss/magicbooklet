import React from 'react';

type FieldProps = Record<string, unknown> & { value?: unknown; onChangeText?: (text: string) => void };

/** `on` gives a case's fields the double below; `setTo` is every text one was set to, besides what was typed. */
export const followingTextInput = {
  on: false,
  setTo: [] as string[],
  reset() {
    this.on = false;
    this.setTo.length = 0;
  },
};

/**
 * React Native's `TextInput` as far as its text goes. It draws itself again on every key, with the `value` it
 * was last given, and sets its field to that `value` when it is not what was typed.
 */
export function FollowingTextInput(props: FieldProps) {
  const [typed, setTyped] = React.useState(props.value);
  React.useLayoutEffect(() => {
    if (props.value === typed) return;
    followingTextInput.setTo.push(String(props.value));
    setTyped(props.value);
  }, [props.value, typed]);
  return React.createElement('textinput', {
    ...props,
    onChangeText: (text: string) => {
      setTyped(text);
      props.onChangeText?.(text);
    },
  });
}
