import { useTheme } from './theme';

/** One header treatment for tabs and the stack inside More. */
export function useHeader() {
  const { colors } = useTheme();
  return {
    headerStyle: { backgroundColor: colors.surface },
    headerTintColor: colors.text,
    headerShadowVisible: false,
  };
}
