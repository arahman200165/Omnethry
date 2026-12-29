import { fontSize } from '@omnethry/design';
import { type } from './text';
import { useTheme } from './theme';

/** One header treatment for tabs and the stack inside More. */
export function useHeader() {
  const { colors } = useTheme();
  return {
    headerStyle: { backgroundColor: colors.canvas },
    headerTintColor: colors.text,
    headerTitleStyle: { ...type.heading, fontSize: fontSize.title },
    headerShadowVisible: false,
  };
}
