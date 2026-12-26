import AsyncStorage from '@react-native-async-storage/async-storage';
import { palettes, themePreferences, type Palette, type ThemeName, type ThemePreference } from '@omnethry/design';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

const storageKey = 'omnethry.theme';

interface Theme {
  name: ThemeName;
  colors: Palette;
  preference: ThemePreference;
  choose: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>('system');

  useEffect(() => {
    AsyncStorage.getItem(storageKey)
      .then((stored) => {
        const known = themePreferences.find((value) => value === stored);
        if (known) setPreference(known);
      })
      // Without storage the system theme stays in effect.
      .catch(() => undefined);
  }, []);

  const theme = useMemo<Theme>(() => {
    // Dark unless something says otherwise.
    const name = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;
    return {
      name,
      colors: palettes[name],
      preference,
      choose: (next) => {
        setPreference(next);
        AsyncStorage.setItem(storageKey, next).catch(() => undefined);
      },
    };
  }, [preference, system]);

  return <ThemeContext value={theme}>{children}</ThemeContext>;
}

export function useTheme(): Theme {
  const theme = use(ThemeContext);
  if (!theme) throw new Error('ThemeProvider is missing.');
  return theme;
}
