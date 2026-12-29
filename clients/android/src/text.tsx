import { fontFamily } from '@omnethry/design';
import type { ComponentProps } from 'react';
import { StyleSheet, Text as NativeText, TextInput as NativeTextInput } from 'react-native';

/**
 * React Native has no inherited default for a typeface, so all text is written through these. The
 * fonts themselves are built into the app (see `app.json`). A style given here still wins.
 */
export function Text({ style, ...props }: ComponentProps<typeof NativeText>) {
  return <NativeText {...props} style={[type.body, style]} />;
}

export function TextInput({ style, ...props }: ComponentProps<typeof NativeTextInput>) {
  return <NativeTextInput {...props} style={[type.body, style]} />;
}

export const type = StyleSheet.create({
  body: { fontFamily: fontFamily.body, fontVariant: ['tabular-nums'] },
  heading: { fontFamily: fontFamily.heading, fontWeight: '700' },
});
